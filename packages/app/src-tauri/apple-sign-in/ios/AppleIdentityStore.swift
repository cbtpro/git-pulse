import Foundation
import Security

struct AppleIdentity: Codable, Equatable {
  let user: String
  var name: String?
  var email: String?
  // Apple supplies these fields only at initial consent, never merge identities
  // by email (including relay email) or copy fields from another Apple account.
  func merging(previous: AppleIdentity?) -> AppleIdentity {
    guard let previous, previous.user == user else { return self }
    return AppleIdentity(user: user, name: name ?? previous.name, email: email ?? previous.email)
  }
}

// Device-local identity only. Neither an authorization code nor an identity token
// is persisted or used to authorize GitHub requests or StoreKit purchases.
enum AppleIdentityStore {
  private static let query: [String: Any] = [
    kSecClass as String: kSecClassGenericPassword,
    kSecAttrService as String: "com.chenbitao.gitpulse.apple-identity",
    kSecAttrAccount as String: "current-user",
    kSecAttrSynchronizable as String: false,
  ]
  static func read() throws -> AppleIdentity? {
    var request = query
    request[kSecReturnData as String] = true
    request[kSecMatchLimit as String] = kSecMatchLimitOne
    var value: CFTypeRef?
    let status = SecItemCopyMatching(request as CFDictionary, &value)
    if status == errSecItemNotFound { return nil }
    guard status == errSecSuccess, let data = value as? Data else { throw Failure.keychain }
    return try JSONDecoder().decode(AppleIdentity.self, from: data)
  }
  static func save(_ identity: AppleIdentity) throws {
    let data = try JSONEncoder().encode(identity)
    let status = SecItemUpdate(query as CFDictionary, [kSecValueData as String: data] as CFDictionary)
    if status == errSecItemNotFound {
      var item = query
      item[kSecValueData as String] = data
      item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
      guard SecItemAdd(item as CFDictionary, nil) == errSecSuccess else { throw Failure.keychain }
    } else if status != errSecSuccess { throw Failure.keychain }
  }
  static func clear() throws {
    let status = SecItemDelete(query as CFDictionary)
    guard status == errSecSuccess || status == errSecItemNotFound else { throw Failure.keychain }
  }
  enum Failure: Error { case keychain }
}
