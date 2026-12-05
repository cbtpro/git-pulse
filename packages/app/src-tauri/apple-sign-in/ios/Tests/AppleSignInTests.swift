import Foundation
import XCTest

final class AppleSignInTests: XCTestCase {
  override func setUpWithError() throws { try AppleIdentityStore.clear() }
  override func tearDownWithError() throws { try AppleIdentityStore.clear() }

  func testSecureIdentityRoundTripAndDeletion() throws {
    XCTAssertNil(try AppleIdentityStore.read())
    let profile = AppleIdentity(user: "native-test-user", name: "Tester", email: "test@privaterelay.appleid.com")
    try AppleIdentityStore.save(profile)
    XCTAssertEqual(try AppleIdentityStore.read(), profile)
    let updated = AppleIdentity(user: profile.user, name: "Updated", email: nil)
    try AppleIdentityStore.save(updated)
    XCTAssertEqual(try AppleIdentityStore.read(), updated)
    try AppleIdentityStore.clear()
    XCTAssertNil(try AppleIdentityStore.read())
  }
  func testReturningUserRetainsInitialConsentFields() {
    let first = AppleIdentity(user: "one", name: "Tester", email: "one@example.com")
    let returning = AppleIdentity(user: "one", name: nil, email: nil)
    XCTAssertEqual(returning.merging(previous: first), first)
  }
  func testDifferentUsersNeverMergeEvenWithSameEmail() {
    let previous = AppleIdentity(user: "one", name: "Previous", email: "shared@example.com")
    let next = AppleIdentity(user: "two", name: nil, email: "shared@example.com")
    XCTAssertEqual(next.merging(previous: previous), next)
  }
  @MainActor
  func testBridgeSignOutClearsNativeIdentityAndResultIsSingleUse() async throws {
    try AppleIdentityStore.save(AppleIdentity(user: "test-user", name: nil, email: nil))
    let id = AppleSignInBridge.begin("logout")
    var response: String?
    for _ in 0..<100 {
      if let value = AppleSignInBridge.takeResult(id) { response = value; break }
      try await Task.sleep(nanoseconds: 20_000_000)
    }
    let data = try XCTUnwrap(response?.data(using: .utf8))
    let value = try XCTUnwrap(JSONSerialization.jsonObject(with: data) as? [String: Any])
    XCTAssertEqual(value["outcome"] as? String, "signedOut")
    XCTAssertNil(try AppleIdentityStore.read())
    XCTAssertNil(AppleSignInBridge.takeResult(id))
  }
}
