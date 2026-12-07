import Foundation
import StoreKit
import WidgetKit

// A small request/result bridge keeps StoreKit's UI and async tasks on MainActor.
// Rust polls only these bounded in-memory results; it cannot set the entitlement.
@objc(GitPulseBillingBridge)
public final class GitPulseBillingBridge: NSObject {
  private static let lock = NSLock()
  private static var results: [String: String] = [:]
  private static var unlocked = false

  @objc public static func isUnlocked() -> Int32 {
    lock.lock(); defer { lock.unlock() }
    return unlocked ? 1 : 0
  }
  static func updateEntitlement(_ value: Bool) {
    lock.lock(); let changed = unlocked != value; unlocked = value; lock.unlock()
    if changed {
      WidgetCenter.shared.reloadTimelines(ofKind: "GitPulseContributions2D")
      WidgetCenter.shared.reloadTimelines(ofKind: "GitPulseContributions3D")
    }
  }
  private static func complete(_ id: String, _ value: [String: Any]) {
    guard let data = try? JSONSerialization.data(withJSONObject: value),
      let json = String(data: data, encoding: .utf8) else { return }
    lock.lock(); results[id] = json; lock.unlock()
  }
  @objc public static func begin(_ action: String) -> String {
    let id = UUID().uuidString
    Task { @MainActor in
      let result = await BillingController.shared.perform(action)
      complete(id, result)
    }
    // A closed WebView must not leave completed requests in memory indefinitely.
    DispatchQueue.global().asyncAfter(deadline: .now() + 360) {
      lock.lock(); results.removeValue(forKey: id); lock.unlock()
    }
    return id
  }
  @objc public static func takeResult(_ id: String) -> String? {
    lock.lock(); defer { lock.unlock() }
    return results.removeValue(forKey: id)
  }
}

@MainActor
private final class BillingController {
  static let shared = BillingController()
  private var product: Product?
  private var entitled = false
  private var purchasing = false
  private var refreshVersion = 0
  private var updates: Task<Void, Never>?

  private init() {
    // Recover verified transactions left unfinished by a terminated process.
    Task { [weak self] in
      for await result in Transaction.unfinished {
        if case .verified(let transaction) = result,
          transaction.productID == LifetimeEntitlement.productID {
          await self?.refresh()
          await transaction.finish()
        }
      }
    }
    updates = Task { [weak self] in
      for await result in Transaction.updates {
        guard let self else { return }
        if case .verified(let transaction) = result,
          transaction.productID == LifetimeEntitlement.productID {
          await self.refresh()
          await transaction.finish()
        }
      }
    }
  }
  private func refresh() async {
    refreshVersion += 1
    let version = refreshVersion
    let current = await LifetimeEntitlement.current()
    guard version == refreshVersion else { return }
    entitled = current
    GitPulseBillingBridge.updateEntitlement(entitled)
  }
  private func catalog() async throws {
    let products = try await Product.products(for: [LifetimeEntitlement.productID])
    product = products.first { $0.id == LifetimeEntitlement.productID && $0.type == .nonConsumable }
  }
  private func snapshot(_ outcome: String = "none", error: String? = nil) -> [String: Any] {
    var value: [String: Any] = [
      "supported": true, "entitled": entitled, "productID": LifetimeEntitlement.productID,
      "available": product != nil, "outcome": outcome
    ]
    if let product { value["displayPrice"] = product.displayPrice }
    if let error { value["error"] = error }
    return value
  }
  private func purchase() async throws -> [String: Any] {
    guard !purchasing else { return snapshot(error: "busy") }
    purchasing = true; defer { purchasing = false }
    await refresh()
    if entitled { return snapshot("purchased") }
    try await catalog()
    guard let product else { return snapshot(error: "productUnavailable") }
    guard AppStore.canMakePayments else { return snapshot(error: "paymentsDisabled") }
    switch try await product.purchase() {
    case .success(let result):
      guard case .verified(let transaction) = result,
        LifetimeEntitlement.isValid(transaction) else {
        await refresh()
        return snapshot(error: "verificationFailed")
      }
      await refresh()
      // The verified entitlement is available before acknowledging delivery.
      await transaction.finish()
      return snapshot(entitled ? "purchased" : "notPurchased")
    case .pending: return snapshot("pending")
    case .userCancelled: return snapshot("cancelled")
    @unknown default: return snapshot(error: "purchaseFailed")
    }
  }
  func perform(_ action: String) async -> [String: Any] {
    do {
      switch action {
      case "status":
        await refresh()
      case "catalog":
        try await catalog()
        await refresh()
      case "restore":
        guard !purchasing else { return snapshot(error: "busy") }
        purchasing = true; defer { purchasing = false }
        // Only an explicit user tap calls sync(), which may request Apple authentication.
        try await AppStore.sync()
        await refresh()
        return snapshot(entitled ? "restored" : "notPurchased")
      case "purchase":
        return try await purchase()
      default: return snapshot(error: "invalidAction")
      }
      return snapshot()
    } catch StoreKitError.userCancelled {
      return snapshot("cancelled")
    } catch {
      // Preserve known ownership during a catalog/network failure; do not invent a purchase.
      return snapshot(error: "storeUnavailable")
    }
  }
}
