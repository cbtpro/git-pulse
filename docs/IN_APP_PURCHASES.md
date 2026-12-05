# iOS 终身版内购

码禾 在 iOS 免费下载，基础功能免费；一次购买终身版后解锁桌面贡献小组件、多账号和离线工作区。中国大陆目标售价为 **人民币 12 元**，不是订阅，不自动续费。实际支付价格由 App Store Connect 定价及用户所在商店决定，应用显示 StoreKit 返回的本地化价格，不在前端硬编码金额。

本次仅接入 iOS。Web、Android、macOS、Windows 和 Linux 保持原有功能，不展示苹果购买入口，也不将 iOS 购买状态用作这些平台的许可证。

Mac 上「来自 iPhone」的接力小组件实际由 iPhone 扩展提供，因此同样跟随该 iPhone 的终身购买权益；这与独立 macOS 应用的功能边界不同。

## 免费与增值边界

| 功能                                                 | iOS 免费版       | iOS 终身版 |
| ---------------------------------------------------- | ---------------- | ---------- |
| 单账号登录、Token/OAuth 授权、登录续期               | 支持             | 支持       |
| 仓库浏览、搜索、提交记录、源码阅读、普通 GitHub 操作 | 支持             | 支持       |
| 外观、语言、个人资料、当前账号更新授权               | 支持             | 支持       |
| 评论输入的本地草稿防丢保存                           | 支持             | 支持       |
| 保存和切换多个账号、聚合多个账号通知                 | 不支持           | 支持       |
| 桌面 2D/3D 贡献小组件                                | 仅预览和解锁提示 | 支持       |
| 自动保存离线阅读副本、离线工作区页面                 | 不支持           | 支持       |

退款或撤销购买后，停止使用增值功能，但保留现有账号、草稿、离线副本和工作区数据。当前账号继续可用；其他已保存账号可移除，重新购买后可以继续使用。更新同一账号的授权无需购买终身版。普通评论草稿继续自动保存，避免将用户输入内容的防丢能力作为收费门槛。

购买归属于 **Apple 账号**，不属于 GitHub 账号。登录不同 GitHub 账号不会改变终身购买；同一 Apple 账号的 iOS 设备可通过「恢复购买」恢复权益。

## App Store Connect 正式商品配置

代码与 StoreKit 本地测试配置已准备好，以下后台配置需要在实际开发者账号中完成；仓库配置文件不会自动创建正式内购商品。

1. 在 App Store Connect 的「商务」中完成付费 App 协议、税务和银行信息。开发者会员续费及开发者计划协议不等于完成付费 App 协议。
2. 确认 App 记录绑定 `com.chenbitao.gitpulse`。App 的「定价与销售范围」保持 **免费**。
3. 在该 App 的「App 内购买项目」中新建 **非消耗型（Non-Consumable）** 商品。
4. 按下表填写商品，产品 ID 必须与代码一致。创建后不要随意改产品 ID。
5. 设置中国大陆基础价格为 **¥12**，设置销售地区及其他地区价格，填写本地化介绍、审核截图与审核备注。
6. 在沙盒中验证真实 App Store 商品加载、购买和恢复。首个内购商品需随新的 App 版本一起提交审核，审核通过并按设置发布后才能正式销售。

| 字段             | 值                                                                              |
| ---------------- | ------------------------------------------------------------------------------- |
| 类型             | 非消耗型 / Non-Consumable                                                       |
| 参考名称         | 码禾 Pro Lifetime                                                           |
| 产品 ID          | `com.chenbitao.gitpulse.pro.lifetime`                                           |
| 简体中文显示名称 | 码禾 终身版                                                                 |
| 简体中文描述     | 一次购买，永久解锁桌面小组件、多账号和离线工作区。                              |
| 英文显示名称     | 码禾 Lifetime                                                               |
| 英文描述         | Unlock widgets, multiple accounts and the offline workspace. One-time purchase. |
| 中国大陆价格     | ¥12                                                                              |
| 家庭共享         | 本次未启用                                                                      |

审核备注可说明：在「我的 → 账号与外观」打开 码禾 终身版，购买或恢复后，桌面小组件、多账号与离线工作区立即解锁；单账号及普通 GitHub 功能无需购买。请配合审核所需的可用测试账号和功能说明。

商品尚未创建、协议未完成、未开放销售地区或网络不可用时，应用显示商品暂不可用，并禁用购买；不会伪造「支付成功」。已有购买用户仍可点击恢复购买，商品价格加载较慢不会阻止恢复。

## 实现和验证

- `src-tauri/billing/ios/Shared/LifetimeEntitlement.swift` 是主应用与小组件共用的权益规则，只接受对应产品的已验证、未撤销的非消耗型交易。
- `src-tauri/billing/ios/Host/GitPulseBillingBridge.swift` 使用 StoreKit 2 的商品、购买、恢复、未完成交易和交易更新接口。仅用户点击「恢复购买」时调用 `AppStore.sync()`，启动检查不会主动弹出 Apple 登录。
- `src-tauri/src/billing.rs` 提供受限的原生操作入口；前端无法通过命令写入购买权益。
- `src/services/billing/LifetimePurchase.ts` 在启动、返回前台和前台定时检查权益。权益只保存在内存，不信任 localStorage 或未签名的 App Group 标志。
- 小组件自己读取 StoreKit 已验证权益；未购买或退款后显示打开 App 解锁的提示。原生写入入口也检查终身权益，清空共享数据不受限制。

StoreKit 本地测试使用独立的测试宿主和 `billing/ios/Tests/GitPulse.storekit`，不调用真实付款，不包含在正式 App 包中。测试文件中的 ¥12 是本地模拟价格，不是正式商品配置。

```bash
pnpm -F @gitpulse/app test
pnpm test:scripts
pnpm test:billing:native

# 另开终端运行 Web 开发服务后，验证模拟 iOS 原生桥接界面
pnpm dev:web
pnpm test:billing:browser
```

原生测试覆盖免费状态、商品价格、验证成功、重复购买、恢复购买、退款撤权、Ask to Buy 批准、取消和验证失败。浏览器模拟验证购买入口、免费/终身功能边界、多账号保护、重启恢复、撤权及手机和桌面宽度布局。模拟交易和模拟原生桥接不替代真实 Apple 沙盒账号及正式商品的端到端验证。

相关苹果文档：[非消耗型商品](https://developer.apple.com/help/app-store-connect/reference/in-app-purchases-and-subscriptions/in-app-purchase-types)、[设置内购价格](https://developer.apple.com/help/app-store-connect/manage-in-app-purchases/set-a-price-for-an-in-app-purchase)、[提交内购审核](https://developer.apple.com/help/app-store-connect/manage-submissions-to-app-review/submit-an-in-app-purchase)、[StoreKit 测试](https://developer.apple.com/documentation/storekittest/sktestsession)。
