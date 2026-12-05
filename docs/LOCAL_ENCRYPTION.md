# 本地账号库加密

版本 2 将 GitHub 凭证和按账号保存的离线工作区改为 SM4-CBC + HMAC-SM3 的 Encrypt-then-MAC。应用不收集 Apple 或 GitHub 登录密码。

## 密钥与格式

- 系统随机源生成 48 字节密钥材料：前 16 字节为 SM4 密钥，后 32 字节为独立 HMAC-SM3 密钥；不从密码、设备标识或固定常量派生。
- 每次写入生成新的 16 字节随机 IV，SM4 使用 CBC 与 PKCS#7 填充，HMAC-SM3 输出完整 32 字节校验值。
- 原生密文格式：`GPV2 (4) | IV (16) | ciphertext (16 的倍数) | tag (32)`。
- HMAC 输入为 UTF-8 `gitpulse/auth-vault/v2/SM4-CBC-HMAC-SM3\0`（最后为 NUL 字节）与上述头部、IV、密文的连接。必须先验证 HMAC，再解密与去填充。原生使用 RustCrypto 的定时无关校验；JavaScript 比较所有字节，但不声称 JS 运行时具有恒定时间保证。
- Rust 使用 RustCrypto `sm4 0.5.1`、`cbc 0.1.2`、`hmac 0.12.1`、`sm3 0.4.2`；浏览器使用固定版本 `sm-crypto-v2 1.15.1`。这是软件实现，不代表通过商用密码产品认证或独立密码审计。

## 平台差异

桌面/iOS 将 48 字节密钥保存在系统 keyring，条目名 `auth-vault-sm4-sm3-key-v2`，密文位于原账号库文件。钥匙串条目与旧 AES 密钥分开；临时文件写入并同步成功后才原子替换原文件。

Web/Android 使用同样的 SM4-CBC/HMAC-SM3 加密数据，每次写入生成新的 48 字节数据密钥。数据密钥由不可导出的 Web Crypto AES-256-GCM 密钥保护，密钥封装使用独立 AAD 与随机 12 字节 nonce。IndexedDB 只保存密文、校验值、被封装的数据密钥和不可导出 CryptoKey，不保存明文国密密钥。这里仍有 AES 用于密钥保护，不能描述成全链路纯国密或硬件 Keystore。

## 升级与并发

识别旧 `GPV1`/浏览器 version 1 AES-256-GCM 格式，仅用于解密迁移。成功认证旧数据后重新加密写入 version 2；新写入不再使用 AES 加密账号正文。旧密钥保留至清除账号库，以免失败迁移破坏数据恢复。写入、密钥访问或验证失败均不覆盖旧账号库。

原生迁移、读写与 compare-and-swap 使用同一互斥锁；Web 迁移使用 IndexedDB revision 比较与原子提交。退出后保留 revision，迟到的迁移不会恢复已退出账号。迁移后不支持旧版应用读取新的密文；需要回退版本时应重新授权。

## 边界与验证

HTTPS/TLS、Apple 登录、StoreKit、系统钥匙串及操作系统安全机制继续使用各自协议。小组件共享的是经过校验的展示快照，不保存 GitHub Token；显示数据不属于账号库密文。浏览器加密不能防御运行在同一页面中的恶意脚本；请保持 HTTPS 与依赖安全策略。

测试包含 Rust/TypeScript 与 OpenSSL 独立计算结果比对，逐字节篡改/截断/错误密钥拒绝，空内容、整块与 Unicode，旧 AES 自动迁移、写入失败保留原件，以及迁移与退出并发。测试向量仅含合成数据，不包含真实凭证。

## App Store 声明字段

实际 App Store Connect 问卷选择“应用自行提供标准加密算法”及“不在法国分发”后，苹果返回无须上传文稿。发布构建据此设置 `ITSAppUsesNonExemptEncryption = false`；此字段不表示应用没有加密，SM4/HMAC-SM3 与旧 AES 迁移均保留。后续增加算法或恢复法国销售时，须重新完成问卷并按苹果要求调整声明。
