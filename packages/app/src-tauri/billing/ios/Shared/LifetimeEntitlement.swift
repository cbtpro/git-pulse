import Foundation
import StoreKit

// The host and widget independently consult Apple's verified, device-cached transactions.
// Never trust a JavaScript/localStorage flag or an unsigned App Group preference.
enum LifetimeEntitlement {
  static let productID = "com.chenbitao.gitpulse.pro.lifetime"

  static func isValid(_ transaction: Transaction) -> Bool {
    transaction.productID == productID && transaction.productType == .nonConsumable
      && transaction.revocationDate == nil && !transaction.isUpgraded
  }

  static func current() async -> Bool {
    for await result in Transaction.currentEntitlements {
      if case .verified(let transaction) = result, isValid(transaction) { return true }
    }
    return false
  }
}
