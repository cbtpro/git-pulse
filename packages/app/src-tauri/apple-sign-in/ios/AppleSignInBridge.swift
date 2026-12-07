import AuthenticationServices
import CryptoKit
import Foundation
import UIKit
import WidgetKit

@objc(MaheAppleSignInBridge)
public final class AppleSignInBridge: NSObject {
  private static let lock = NSLock()
  private static var results: [String: String] = [:]
  @objc public static func begin(_ action: String) -> String {
    let id = UUID().uuidString
    Task { @MainActor in
      let value = await AppleSignInController.shared.perform(action)
      if let data = try? JSONSerialization.data(withJSONObject: value),
        let json = String(data: data, encoding: .utf8) {
        complete(id, json)
      }
    }
    DispatchQueue.global().asyncAfter(deadline: .now() + 240) {
      lock.lock(); results.removeValue(forKey: id); lock.unlock()
    }
    return id
  }
  private static func complete(_ id: String, _ value: String) {
    lock.lock(); defer { lock.unlock() }
    results[id] = value
  }
  @objc public static func takeResult(_ id: String) -> String? {
    lock.lock(); defer { lock.unlock() }
    return results.removeValue(forKey: id)
  }
}

@MainActor
private final class AppleSignInController: NSObject, ASAuthorizationControllerDelegate,
  ASAuthorizationControllerPresentationContextProviding {
  static let shared = AppleSignInController()
  private let provider = ASAuthorizationAppleIDProvider()
  private var continuation: CheckedContinuation<AppleIdentity?, Error>?
  private var controller: ASAuthorizationController?
  private var requestState: String?
  private var revision = 0
  private var revokedObserver: NSObjectProtocol?

  override private init() {
    super.init()
    revokedObserver = NotificationCenter.default.addObserver(
      forName: ASAuthorizationAppleIDProvider.credentialRevokedNotification,
      object: nil, queue: .main
    ) { _ in
      Task { @MainActor in _ = await AppleSignInController.shared.perform("status") }
    }
  }
  private var anchor: UIWindow? {
    UIApplication.shared.connectedScenes.compactMap { $0 as? UIWindowScene }
      .filter { $0.activationState == .foregroundActive }
      .flatMap(\.windows).first(where: \.isKeyWindow)
  }
  private func snapshot(_ identity: AppleIdentity?, outcome: String = "none", error: String? = nil) -> [String: Any] {
    var result: [String: Any] = ["supported": true, "outcome": outcome]
    if let identity {
      var profile: [String: Any] = ["user": identity.user]
      if let name = identity.name { profile["name"] = name }
      if let email = identity.email { profile["email"] = email }
      result["profile"] = profile
    } else { result["profile"] = NSNull() }
    if let error { result["error"] = error }
    return result
  }
  func perform(_ action: String) async -> [String: Any] {
    do {
      switch action {
      case "cancel":
        revision += 1
        finish(.success(nil))
        return snapshot(try AppleIdentityStore.read(), outcome: "cancelled")
      case "logout", "delete":
        revision += 1
        finish(.success(nil))
        return try clearIdentity(deleteWorkspace: action == "delete")
      case "login":
        return try await login()
      case "status":
        return try await restoreIdentity()
      default: return snapshot(nil, error: "unsupported")
      }
    } catch {
      // A Keychain/network error is not a successful restore or a revocation.
      return ["supported": true, "outcome": "none", "error": "authenticationFailed"]
    }
  }
  private func clearIdentity(deleteWorkspace: Bool) throws -> [String: Any] {
    if deleteWorkspace {
      let group = Bundle.main.object(forInfoDictionaryKey: "GitPulseAppGroup") as? String
        ?? "group.com.chenbitao.gitpulse"
      if let url = FileManager.default.containerURL(forSecurityApplicationGroupIdentifier: group)?
        .appendingPathComponent("contribution-widget.json"), FileManager.default.fileExists(atPath: url.path) {
        try FileManager.default.removeItem(at: url)
      }
      WidgetCenter.shared.reloadAllTimelines()
    }
    try AppleIdentityStore.clear()
    return snapshot(nil, outcome: deleteWorkspace ? "deleted" : "signedOut")
  }
  private func login() async throws -> [String: Any] {
    guard continuation == nil else { return snapshot(nil, error: "busy") }
    revision += 1
    let generation = revision
    let identity = try await authorize()
    guard generation == revision, let identity else {
      return snapshot(try AppleIdentityStore.read(), outcome: "cancelled")
    }
    let merged = identity.merging(previous: try AppleIdentityStore.read())
    try AppleIdentityStore.save(merged)
    return snapshot(merged, outcome: "signedIn")
  }
  private func restoreIdentity() async throws -> [String: Any] {
    guard let identity = try AppleIdentityStore.read() else { return snapshot(nil) }
    let generation = revision
    let state = try await provider.credentialState(forUserID: identity.user)
    guard generation == revision else { return snapshot(try AppleIdentityStore.read()) }
    if state == .authorized { return snapshot(identity) }
    // Unknown/migrated credentials cannot silently restore a session.
    revision += 1
    try AppleIdentityStore.clear()
    return snapshot(nil, outcome: "revoked")
  }
  private func authorize() async throws -> AppleIdentity? {
    guard anchor != nil else { throw Failure.noWindow }
    let state = UUID().uuidString
    var bytes = [UInt8](repeating: 0, count: 32)
    guard SecRandomCopyBytes(kSecRandomDefault, bytes.count, &bytes) == errSecSuccess else {
      throw Failure.random
    }
    let request = provider.createRequest()
    request.requestedScopes = [.fullName, .email]
    request.state = state
    request.nonce = SHA256.hash(data: Data(bytes)).map { String(format: "%02x", $0) }.joined()
    requestState = state
    let current = ASAuthorizationController(authorizationRequests: [request])
    current.delegate = self
    current.presentationContextProvider = self
    controller = current
    return try await withCheckedThrowingContinuation { completion in
      continuation = completion
      current.performRequests()
      Task { @MainActor [weak self, weak current] in
        try? await Task.sleep(nanoseconds: 120_000_000_000)
        guard let self, let current, self.controller === current else { return }
        self.finish(.failure(Failure.timeout))
      }
    }
  }
  private func finish(_ result: Result<AppleIdentity?, Error>) {
    let pending = continuation
    continuation = nil
    let active = controller
    controller = nil
    requestState = nil
    active?.cancel()
    pending?.resume(with: result)
  }
  func presentationAnchor(for controller: ASAuthorizationController) -> ASPresentationAnchor {
    anchor ?? UIWindow()
  }
  func authorizationController(
    controller: ASAuthorizationController, didCompleteWithAuthorization authorization: ASAuthorization
  ) {
    guard self.controller === controller else { return }
    guard let credential = authorization.credential as? ASAuthorizationAppleIDCredential,
      !credential.user.isEmpty, credential.state == requestState else {
      finish(.failure(Failure.invalidCredential)); return
    }
    let name = credential.fullName.map { PersonNameComponentsFormatter().string(from: $0) }
    finish(.success(AppleIdentity(user: credential.user,
      name: name.flatMap { $0.isEmpty ? nil : $0 }, email: credential.email)))
  }
  func authorizationController(controller: ASAuthorizationController, didCompleteWithError error: Error) {
    guard self.controller === controller else { return }
    if (error as? ASAuthorizationError)?.code == .canceled { finish(.success(nil)) } else { finish(.failure(error)) }
  }
  private enum Failure: Error { case noWindow, random, timeout, invalidCredential }
}
