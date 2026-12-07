//! GPV2: Encrypt-then-MAC with separate SM4 and HMAC-SM3 keys.
//! Header, random CBC IV and ciphertext are authenticated before CBC decryption.
use cbc::cipher::{BlockDecryptMut, BlockEncryptMut, KeyIvInit, block_padding::Pkcs7};
use hmac::{Hmac, Mac};
use sm3::Sm3;

pub const MAGIC: &[u8] = b"GPV2";
pub const KEY_SIZE: usize = 48;
pub const OVERHEAD: usize = 68; // header + IV + at most 16 bytes padding + MAC
const DOMAIN: &[u8] = b"gitpulse/auth-vault/v2/SM4-CBC-HMAC-SM3\0";
type Tag = Hmac<Sm3>;

pub fn seal(key: &[u8], iv: &[u8; 16], plaintext: &[u8]) -> Result<Vec<u8>, String> {
    if key.len() != KEY_SIZE {
        return Err("加密密钥无效".into());
    }
    let ciphertext = cbc::Encryptor::<sm4::Sm4>::new_from_slices(&key[..16], iv)
        .map_err(|_| "加密密钥无效")?
        .encrypt_padded_vec_mut::<Pkcs7>(plaintext);
    let mut data = [MAGIC, iv, &ciphertext].concat();
    let mut mac = Tag::new_from_slice(&key[16..]).map_err(|_| "加密密钥无效")?;
    mac.update(DOMAIN);
    mac.update(&data);
    data.extend_from_slice(&mac.finalize().into_bytes());
    Ok(data)
}

pub fn unseal(key: &[u8], data: &[u8]) -> Result<String, String> {
    let invalid = "加密账号数据校验失败，无法读取";
    if key.len() != KEY_SIZE
        || data.len() < 68
        || !data.starts_with(MAGIC)
        || !(data.len() - 52).is_multiple_of(16)
    {
        return Err(invalid.into());
    }
    let split = data.len() - 32;
    let mut mac = Tag::new_from_slice(&key[16..]).map_err(|_| invalid)?;
    mac.update(DOMAIN);
    mac.update(&data[..split]);
    // RustCrypto verifies the entire tag in constant time; no padding oracle.
    mac.verify_slice(&data[split..]).map_err(|_| invalid)?;
    let plaintext = cbc::Decryptor::<sm4::Sm4>::new_from_slices(&key[..16], &data[4..20])
        .map_err(|_| invalid)?
        .decrypt_padded_vec_mut::<Pkcs7>(&data[20..split])
        .map_err(|_| invalid)?;
    String::from_utf8(plaintext).map_err(|_| "加密账号数据格式无效".into())
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn matches_independent_openssl_fixture() {
        let fixture: serde_json::Value =
            serde_json::from_str(include_str!("../../tests/fixtures/vault-sm4-sm3.json")).unwrap();
        fn bytes(value: &str) -> Vec<u8> {
            (0..value.len())
                .step_by(2)
                .map(|i| u8::from_str_radix(&value[i..i + 2], 16).unwrap())
                .collect()
        }
        let key = bytes(fixture["key"].as_str().unwrap());
        let iv: [u8; 16] = bytes(fixture["iv"].as_str().unwrap()).try_into().unwrap();
        let expected = bytes(fixture["envelope"].as_str().unwrap());
        let plaintext = fixture["plaintext"].as_str().unwrap();
        assert_eq!(seal(&key, &iv, plaintext.as_bytes()).unwrap(), expected);
        assert_eq!(unseal(&key, &expected).unwrap(), plaintext);
        for plaintext in ["", "1", "1234567890123456", "国密🔐"] {
            assert_eq!(
                unseal(&key, &seal(&key, &iv, plaintext.as_bytes()).unwrap()).unwrap(),
                plaintext
            );
        }
    }
    #[test]
    fn rejects_every_modified_byte_and_truncation() {
        let key = [42; KEY_SIZE];
        let data = seal(&key, &[7; 16], b"fixture-secret").unwrap();
        assert_eq!(unseal(&key, &data).unwrap(), "fixture-secret");
        for index in 0..data.len() {
            let mut altered = data.clone();
            altered[index] ^= 1;
            assert!(unseal(&key, &altered).is_err(), "byte {index}");
            assert!(unseal(&key, &data[..index]).is_err(), "length {index}");
        }
        assert!(unseal(&[0; KEY_SIZE], &data).is_err());
        assert!(unseal(&key, &seal(&key, &[0; 16], &[0xff]).unwrap()).is_err());
    }
}
