# iOS 使用 Apple 登录

码禾在 iOS 提供「使用 Apple 登录」。这是一项本机应用身份功能，不创建自建服务端账号、不提供云端同步。Web、Android 和独立桌面应用继续沿用原有登录方式。

## 使用方式

- 在登录窗口，或「我的 → 账号与外观 → 码禾账号」点击「使用 Apple 登录」。授权由苹果系统界面处理，应用不读取 Apple 密码。
- Apple 身份登录后仍需单独连接 GitHub，才能访问 GitHub 账号、私有仓库和通知。已有 GitHub 连接不会因新增 Apple 身份而自动迁移或合并。
- Apple 身份、GitHub 凭证和 App Store 购买属于三个独立体系；Apple 登录本身不授予 GitHub 权限或终身购买权益。终身购买仍由 StoreKit 验证，并可独立恢复。
- 退出 Apple 登录仅移除本机 Apple 身份；GitHub 连接在其账号设置中独立管理。

## 身份与数据安全

原生 `AuthenticationServices` 发起请求，生成随机 state 和 nonce，只接受本次原生授权控制器返回、state 匹配的 Apple ID 凭据。用户标识、首次授权返回的姓名和邮箱保存在本机 Keychain，使用 `AfterFirstUnlockThisDeviceOnly`，不参与 iCloud Keychain 同步。应用不持久化身份令牌或授权码，也不向自建服务器传输它们。

姓名与邮箱通常只在首次授权时返回；同一 Apple 用户再次登录时保留初次资料，不通过邮箱匹配用户，不向另一个 Apple 用户复制资料。前端身份状态仅在内存中，不接受 localStorage、邮箱或前端布尔值作为登录依据。

恢复登录使用苹果的 credential state 检查，返回前台及前台期间定时复查，并监听系统授权撤销通知。网络或 Keychain 错误不会伪装成成功登录，也不会因一次临时失败误删身份。取消授权、超时或晚到回调不会重新登录已退出的身份。

GitHub 凭证和离线数据使用 SM4-CBC 加密、HMAC-SM3 校验的版本 2 账号库，其独立加密/校验密钥由系统安全存储保护。旧版 AES-256-GCM 账号库首次读取后原子迁移。苹果登录的系统协议及钥匙串保护不受此本地加密迁移影响。详见 [本地加密设计](./LOCAL_ENCRYPTION.md)。

## 删除本机账号

「删除本机账号」需要明确确认，永久删除本机 Apple 身份、所有 GitHub 凭证、离线副本、草稿和小组件共享数据；不会删除 GitHub 网站上的账号或仓库，不会取消 App Store 购买。偏好设置保留。

本实现没有服务端 access/refresh token，因此按苹果 TN3194 的无令牌处理流程，在删除本机数据后提示用户前往系统设置的 Apple 账号 → 使用 Apple 登录 → 码禾，手动停止使用 Apple 登录；也提供 Apple 账号管理页面入口。重新授权仍由苹果系统判断是否显示首次授权界面，不能把本机删除描述成服务端授权已自动撤销。

如果今后增加云端账号服务，必须在服务端验证身份令牌及授权码，安全保存刷新令牌，并在注销时调用苹果撤销接口。Apple 私钥和 client secret 不能放入前端或安装包。

## 签名与验证

主应用的 App ID 为 `com.chenbitao.gitpulse`，需要开启 Sign in with Apple，主应用 entitlement 为 `com.apple.developer.applesignin = [Default]`。小组件不需要此能力。更新 App ID 后要重新生成描述文件并重新打包。

```bash
pnpm -F @gitpulse/app exec vitest run tests/apple-sign-in.test.tsx
# 原生测试宿主同时检查 Keychain、身份合并和 StoreKit；不产生真实付款
pnpm test:billing:native
GITPULSE_IOS_WIDGETS=enabled pnpm build:ios --signed --export-method debugging
```

自动测试不代替真实 Apple 账号授权。真机仍需检查首次授权（共享或隐藏邮箱）、取消、重启恢复、系统撤销授权及删除本机账号。含已有个人数据的设备不要用删除账号来做无备份测试。

参考：[苹果原生认证示例](https://developer.apple.com/documentation/authenticationservices/implementing-user-authentication-with-sign-in-with-apple)、[账户删除与授权撤销 TN3194](https://developer.apple.com/documentation/technotes/tn3194-handling-account-deletions-and-revoking-tokens-for-sign-in-with-apple)。
