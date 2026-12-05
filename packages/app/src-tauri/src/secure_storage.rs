use aes_gcm::{
    Aes256Gcm, KeyInit, Nonce,
    aead::{Aead, OsRng, Payload, rand_core::RngCore},
};
use std::{
    fs,
    io::Write,
    path::{Path, PathBuf},
    sync::Mutex,
};
use tauri::Manager;
use zeroize::Zeroizing;

static VAULT_LOCK: Mutex<()> = Mutex::new(());
const AAD: &[u8] = b"gitpulse/auth-vault/v1";
const LEGACY_MAGIC: &[u8] = b"GPV1";
use crate::vault_crypto;
// Credentials and account-scoped workspace data share the encrypted vault.
const MAX_SIZE: usize = 16 * 1_048_576;

fn entry(legacy: bool) -> Result<keyring::Entry, String> {
    if !cfg!(any(
        target_os = "ios",
        target_os = "macos",
        target_os = "windows",
        target_os = "linux"
    )) {
        return Err("当前平台不支持安全存储".into());
    }
    keyring::Entry::new(
        "com.chenbitao.gitpulse",
        if legacy {
            "auth-vault-master-key"
        } else {
            "auth-vault-sm4-sm3-key-v2"
        },
    )
    .map_err(|_| "无法访问系统安全存储，请稍后重试".into())
}

fn master_key(create: bool, legacy: bool) -> Result<Zeroizing<Vec<u8>>, String> {
    let entry = entry(legacy)?;
    let size = if legacy { 32 } else { vault_crypto::KEY_SIZE };
    let secret = match entry.get_secret() {
        Ok(secret) => secret,
        Err(keyring::Error::NoEntry) if create => {
            let mut key = vec![0u8; size];
            OsRng.fill_bytes(&mut key);
            entry
                .set_secret(&key)
                .map_err(|_| "无法保存加密密钥，请检查系统安全存储权限")?;
            key
        }
        Err(_) => return Err("无法读取加密密钥，请检查系统安全存储权限".into()),
    };
    if secret.len() != size {
        return Err("加密密钥无效，无法读取账号数据".into());
    }
    Ok(Zeroizing::new(secret))
}

fn seal(key: &[u8], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    let mut iv = [0u8; 16];
    OsRng.fill_bytes(&mut iv);
    vault_crypto::seal(key, &iv, plaintext)
}

fn unseal_legacy(key: &[u8], data: &[u8]) -> Result<String, String> {
    if data.len() < 32 || !data.starts_with(LEGACY_MAGIC) {
        return Err("加密账号数据已损坏，无法读取".into());
    }
    let cipher = Aes256Gcm::new_from_slice(key).map_err(|_| "加密密钥无效")?;
    let plaintext = cipher
        .decrypt(
            Nonce::from_slice(&data[4..16]),
            Payload {
                msg: &data[16..],
                aad: AAD,
            },
        )
        .map_err(|_| "加密账号数据校验失败，无法读取")?;
    String::from_utf8(plaintext).map_err(|_| "加密账号数据格式无效".into())
}

fn read_vault(path: &Path) -> Result<Option<String>, String> {
    let _guard = VAULT_LOCK.lock().map_err(|_| "安全存储暂不可用")?;
    read_vault_unlocked(path)
}
fn read_vault_unlocked(path: &Path) -> Result<Option<String>, String> {
    read_vault_with_keys(path, master_key)
}
fn read_vault_with_keys(
    path: &Path,
    load_key: impl Fn(bool, bool) -> Result<Zeroizing<Vec<u8>>, String>,
) -> Result<Option<String>, String> {
    if !path.exists() {
        return Ok(None);
    }
    if fs::metadata(path)
        .map_err(|_| "无法读取加密账号数据")?
        .len()
        > (MAX_SIZE + vault_crypto::OVERHEAD) as u64
    {
        return Err("加密账号数据大小异常".into());
    }
    let data = fs::read(path).map_err(|_| "无法读取加密账号数据")?;
    if data.starts_with(LEGACY_MAGIC) {
        // Atomic replacement only after successful authentication and encryption.
        // Any failure leaves the original vault readable; retain the legacy key.
        let legacy_key = load_key(false, true)?;
        let value = unseal_legacy(&legacy_key, &data)?;
        validate_plaintext(&value)?;
        let encrypted = seal(&load_key(true, false)?, value.as_bytes())?;
        persist_ciphertext(path, &encrypted)?;
        Ok(Some(value))
    } else {
        vault_crypto::unseal(&load_key(false, false)?, &data).map(Some)
    }
}

fn write_vault(path: &Path, value: &str) -> Result<(), String> {
    let _guard = VAULT_LOCK.lock().map_err(|_| "安全存储暂不可用")?;
    write_vault_unlocked(path, value)
}
fn write_vault_unlocked(path: &Path, value: &str) -> Result<(), String> {
    validate_plaintext(value)?;
    let encrypted = seal(&master_key(true, false)?, value.as_bytes())?;
    persist_ciphertext(path, &encrypted)
}
fn validate_plaintext(value: &str) -> Result<(), String> {
    if value.len() > MAX_SIZE || serde_json::from_str::<serde_json::Value>(value).is_err() {
        return Err("账号数据格式无效".into());
    }
    Ok(())
}

fn persist_ciphertext(path: &Path, encrypted: &[u8]) -> Result<(), String> {
    let parent = path.parent().ok_or("安全存储路径无效")?;
    fs::create_dir_all(parent).map_err(|_| "无法创建安全存储目录")?;
    let temporary = path.with_extension("pending");
    let mut options = fs::OpenOptions::new();
    options.write(true).create(true).truncate(true);
    #[cfg(unix)]
    {
        use std::os::unix::fs::OpenOptionsExt;
        options.mode(0o600);
    }
    let result = (|| {
        let mut file = options
            .open(&temporary)
            .map_err(|_| "无法保存加密账号数据")?;
        file.write_all(encrypted)
            .map_err(|_| "无法保存加密账号数据")?;
        file.sync_all().map_err(|_| "无法保存加密账号数据")?;
        fs::rename(&temporary, path).map_err(|_| "无法完成账号数据保存")
    })();
    if result.is_err() {
        let _ = fs::remove_file(&temporary);
    }
    result.map_err(String::from)
}

fn clear_vault(path: &Path) -> Result<(), String> {
    let _guard = VAULT_LOCK.lock().map_err(|_| "安全存储暂不可用")?;
    clear_vault_unlocked(path)
}
fn clear_vault_unlocked(path: &Path) -> Result<(), String> {
    match fs::remove_file(path) {
        Ok(()) => (),
        Err(error) if error.kind() == std::io::ErrorKind::NotFound => (),
        Err(_) => return Err("无法清除加密账号数据，请重试".into()),
    }
    let _ = fs::remove_file(path.with_extension("pending"));
    let mut failure = false;
    for legacy in [false, true] {
        match entry(legacy)?.delete_credential() {
            Ok(()) | Err(keyring::Error::NoEntry) => (),
            Err(_) => failure = true,
        }
    }
    if failure {
        Err("无法清除加密密钥，请重试".into())
    } else {
        Ok(())
    }
}

fn vault_path(app: &tauri::AppHandle) -> Result<PathBuf, String> {
    app.path()
        .app_local_data_dir()
        .map(|dir| dir.join("accounts.vault"))
        .map_err(|_| "无法打开安全存储目录".into())
}

#[tauri::command]
pub async fn read_auth_vault(app: tauri::AppHandle) -> Result<Option<String>, String> {
    let path = vault_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || read_vault(&path))
        .await
        .map_err(|_| "安全存储暂不可用")?
}
#[tauri::command]
pub async fn write_auth_vault(app: tauri::AppHandle, value: String) -> Result<(), String> {
    let path = vault_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || write_vault(&path, &value))
        .await
        .map_err(|_| "安全存储暂不可用")?
}
#[tauri::command]
pub async fn clear_auth_vault(app: tauri::AppHandle) -> Result<(), String> {
    let path = vault_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || clear_vault(&path))
        .await
        .map_err(|_| "安全存储暂不可用")?
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn authenticated_encryption_uses_fresh_nonces_and_rejects_tampering() {
        let key = [42u8; vault_crypto::KEY_SIZE];
        let secret = br#"{"token":"fixture-secret","profile":{"login":"example"}}"#;
        let first = seal(&key, secret).unwrap();
        let mut second = seal(&key, secret).unwrap();
        assert_ne!(first, second);
        assert!(!first.windows(14).any(|bytes| bytes == b"fixture-secret"));
        assert_eq!(
            vault_crypto::unseal(&key, &first).unwrap().as_bytes(),
            secret
        );
        second[20] ^= 1;
        assert!(vault_crypto::unseal(&key, &second).is_err());
        assert!(vault_crypto::unseal(&[0u8; vault_crypto::KEY_SIZE], &first).is_err());
    }
    #[test]
    fn legacy_migration_is_authenticated_atomic_and_preserves_data_on_failure() {
        let dir = std::env::temp_dir().join(format!(
            "mahe-vault-{}-{}",
            std::process::id(),
            std::time::SystemTime::now()
                .duration_since(std::time::UNIX_EPOCH)
                .unwrap()
                .as_nanos()
        ));
        fs::create_dir_all(&dir).unwrap();
        let path = dir.join("accounts.vault");
        let plaintext = r#"{"token":"legacy-fixture","accounts":[]}"#;
        let legacy_key = [9; 32];
        let iv = [3; 12];
        let cipher = Aes256Gcm::new_from_slice(&legacy_key).unwrap();
        let ciphertext = cipher
            .encrypt(
                Nonce::from_slice(&iv),
                Payload {
                    msg: plaintext.as_bytes(),
                    aad: AAD,
                },
            )
            .unwrap();
        let legacy = [LEGACY_MAGIC, &iv, &ciphertext].concat();
        fs::write(&path, &legacy).unwrap();
        let keys = |_: bool, old: bool| {
            Ok(Zeroizing::new(if old {
                legacy_key.to_vec()
            } else {
                vec![7; vault_crypto::KEY_SIZE]
            }))
        };
        // New key unavailable: keep the complete original encrypted file.
        assert!(
            read_vault_with_keys(&path, |create, old| if create {
                Err("keychain unavailable".into())
            } else {
                keys(create, old)
            })
            .is_err()
        );
        assert_eq!(fs::read(&path).unwrap(), legacy);
        // Failed staging write must not truncate or replace the original.
        fs::create_dir(path.with_extension("pending")).unwrap();
        assert!(read_vault_with_keys(&path, keys).is_err());
        assert_eq!(fs::read(&path).unwrap(), legacy);
        fs::remove_dir(path.with_extension("pending")).unwrap();
        assert_eq!(
            read_vault_with_keys(&path, keys).unwrap().as_deref(),
            Some(plaintext)
        );
        let migrated = fs::read(&path).unwrap();
        assert!(migrated.starts_with(vault_crypto::MAGIC));
        assert_eq!(
            read_vault_with_keys(&path, keys).unwrap().as_deref(),
            Some(plaintext)
        );
        assert!(!migrated.windows(14).any(|bytes| bytes == b"legacy-fixture"));
        let mut damaged = legacy.clone();
        damaged[20] ^= 1;
        fs::write(&path, &damaged).unwrap();
        assert!(read_vault_with_keys(&path, keys).is_err());
        assert_eq!(fs::read(&path).unwrap(), damaged);
        fs::remove_dir_all(dir).unwrap();
    }
}

// Keep the read and conditional commit under the same lock used by all vault commands.
fn compare_vault(
    expected: Option<String>,
    read: impl FnOnce() -> Result<Option<String>, String>,
    commit: impl FnOnce() -> Result<(), String>,
) -> Result<bool, String> {
    let _guard = VAULT_LOCK.lock().map_err(|_| "安全存储暂不可用")?;
    if read()? != expected {
        return Ok(false);
    }
    commit()?;
    Ok(true)
}

/// Atomic compare-and-swap for read/modify/write across WebView callers.
#[tauri::command]
pub async fn compare_auth_vault(
    app: tauri::AppHandle,
    expected: Option<String>,
    value: Option<String>,
) -> Result<bool, String> {
    let path = vault_path(&app)?;
    tauri::async_runtime::spawn_blocking(move || {
        compare_vault(
            expected,
            || read_vault_unlocked(&path),
            || match value {
                Some(value) => write_vault_unlocked(&path, &value),
                None => clear_vault_unlocked(&path),
            },
        )
    })
    .await
    .map_err(|_| "安全存储暂不可用")?
}

#[cfg(test)]
mod compare_tests {
    use super::*;
    use std::sync::{Arc, Barrier};

    #[test]
    fn concurrent_callers_cannot_both_commit_the_same_snapshot() {
        let value = Arc::new(Mutex::new(Some("before".to_owned())));
        let barrier = Arc::new(Barrier::new(8));
        let callers: Vec<_> = (0..8)
            .map(|index| {
                let value = value.clone();
                let barrier = barrier.clone();
                std::thread::spawn(move || {
                    barrier.wait();
                    compare_vault(
                        Some("before".to_owned()),
                        || Ok(value.lock().unwrap().clone()),
                        || {
                            *value.lock().unwrap() = Some(index.to_string());
                            Ok(())
                        },
                    )
                    .unwrap()
                })
            })
            .collect();
        let commits = callers
            .into_iter()
            .map(|caller| usize::from(caller.join().unwrap()))
            .sum::<usize>();
        assert_eq!(commits, 1);
        assert_ne!(value.lock().unwrap().as_deref(), Some("before"));
    }

    #[test]
    fn stale_expectations_and_read_errors_do_not_commit() {
        let stale = compare_vault(
            Some("removed-account".into()),
            || Ok(Some("logout-generation".into())),
            || panic!("stale credentials must not be written"),
        );
        assert_eq!(stale, Ok(false));
        let unreadable = compare_vault(
            None,
            || Err("unreadable".into()),
            || panic!("unreadable vault must not be replaced"),
        );
        assert_eq!(unreadable, Err("unreadable".into()));
        let failed_write = compare_vault(None, || Ok(None), || Err("write failed".into()));
        assert_eq!(failed_write, Err("write failed".into()));
    }
}
