import XCTest
import StoreKit
import StoreKitTest

@MainActor
final class GitPulseBillingTests: XCTestCase {
  private func prepare() throws -> SKTestSession {
    let url = try XCTUnwrap(Bundle(for: Self.self).url(forResource: "GitPulse", withExtension: "storekit"))
    let session = try SKTestSession(contentsOf: url)
    session.resetToDefaultState()
    session.clearTransactions()
    session.disableDialogs = true
    session.storefront = "CHN"
    session.locale = Locale(identifier: "zh_CN")
    return session
  }
  private func call(_ action: String) async throws -> [String: Any] {
    let id = GitPulseBillingBridge.begin(action)
    for _ in 0..<1000 {
      if let response = GitPulseBillingBridge.takeResult(id) {
        return try XCTUnwrap(JSONSerialization.jsonObject(with: Data(response.utf8)) as? [String: Any])
      }
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    XCTFail("StoreKit bridge timed out: \(action)")
    return [:]
  }
  private func waitForOwnership(_ expected: Bool) async throws {
    for _ in 0..<100 {
      let status = try await call("status")
      if status["entitled"] as? Bool == expected { return }
      try await Task.sleep(nanoseconds: 100_000_000)
    }
    XCTFail("Expected verified ownership: \(expected)")
  }
  func testFreeUserAndLocalizedProduct() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    let status = try await call("status")
    XCTAssertEqual(status["entitled"] as? Bool, false)
    let catalog = try await call("catalog")
    XCTAssertEqual(catalog["available"] as? Bool, true)
    XCTAssertEqual(catalog["productID"] as? String, LifetimeEntitlement.productID)
    XCTAssertTrue((catalog["displayPrice"] as? String)?.contains("12") == true)
  }
  func testPurchaseIsVerifiedAndDoesNotChargeTwice() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    _ = try await call("status")
    let purchase = try await call("purchase")
    XCTAssertEqual(purchase["outcome"] as? String, "purchased")
    XCTAssertEqual(purchase["entitled"] as? Bool, true)
    let count = session.allTransactions().count
    let again = try await call("purchase")
    XCTAssertEqual(again["entitled"] as? Bool, true)
    XCTAssertEqual(session.allTransactions().count, count)
    XCTAssertEqual(GitPulseBillingBridge.isUnlocked(), 1)
  }
  func testRestoreExistingNonConsumable() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    _ = try await session.buyProduct(identifier: LifetimeEntitlement.productID)
    let restore = try await call("restore")
    XCTAssertEqual(restore["entitled"] as? Bool, true)
    XCTAssertEqual(restore["outcome"] as? String, "restored")
  }
  func testRefundRemovesNativeEntitlement() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    let transaction = try await session.buyProduct(identifier: LifetimeEntitlement.productID)
    try await waitForOwnership(true)
    try session.refundTransaction(identifier: UInt(transaction.id))
    try await waitForOwnership(false)
    XCTAssertEqual(GitPulseBillingBridge.isUnlocked(), 0)
  }
  func testAskToBuyWaitsForApproval() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    session.askToBuyEnabled = true
    _ = try await call("status")
    let purchase = try await call("purchase")
    XCTAssertEqual(purchase["outcome"] as? String, "pending")
    XCTAssertEqual(purchase["entitled"] as? Bool, false)
    let pending = try XCTUnwrap(session.allTransactions().first)
    try session.approveAskToBuyTransaction(identifier: pending.identifier)
    try await waitForOwnership(true)
  }
  func testUnverifiedTransactionDoesNotUnlock() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    try await session.setSimulatedError(.verification(.invalidSignature), forAPI: .verification)
    _ = try await call("status")
    let purchase = try await call("purchase")
    XCTAssertEqual(purchase["entitled"] as? Bool, false)
    XCTAssertEqual(purchase["error"] as? String, "verificationFailed")
    XCTAssertEqual(GitPulseBillingBridge.isUnlocked(), 0)
  }
  func testCancellationDoesNotUnlock() async throws {
    let session = try prepare()
    defer { session.clearTransactions() }
    try await session.setSimulatedError(.generic(.userCancelled), forAPI: .purchase)
    _ = try await call("status")
    let purchase = try await call("purchase")
    XCTAssertEqual(purchase["outcome"] as? String, "cancelled")
    XCTAssertEqual(purchase["entitled"] as? Bool, false)
  }
}
