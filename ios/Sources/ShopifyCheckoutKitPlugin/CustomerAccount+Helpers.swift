import Foundation

/// Stateless helpers of `CustomerAccount`: loading the stored session, token-endpoint and `NOT_SIGNED_IN` failures, and form encoding. Kept
/// out of the actor body because they touch no actor state. The lock-protected values the actor shares with other
/// threads are at the end of the file.
extension CustomerAccount {
    /// `REQUEST_FAILED` for a non-2xx token reply, carrying the status and Shopify's `error` field.
    static func tokenFailure(_ reply: (status: Int, json: [String: Any])) -> CustomerAuth.Failure {
        CustomerAuth.Failure(code: "REQUEST_FAILED",
                             message: "Token request failed: HTTP \(reply.status): \(errorField(reply.json))")
    }

    /// Shopify's OAuth `error` code from a token reply (for example `invalid_grant`), or "no error field".
    static func errorField(_ json: [String: Any]) -> String {
        json["error"] as? String ?? "no error field"
    }

    /// `application/x-www-form-urlencoded` body with keys sorted (stable for tests). Escapes everything outside
    /// the unreserved set, so `+` and `=` in tokens survive.
    static func formBody(_ form: [String: String]) -> Data {
        var allowed = CharacterSet.alphanumerics
        allowed.insert(charactersIn: "-._~")
        // `addingPercentEncoding` returns nil only for strings that are not valid Unicode, which Swift strings are.
        let pairs = form.sorted { $0.key < $1.key }.map { key, value in
            "\(key.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")="
                + (value.addingPercentEncoding(withAllowedCharacters: allowed) ?? "")
        }
        return Data(pairs.joined(separator: "&").utf8)
    }

    /// The session stored for `config.storageKey`, or nil. A blob that does not decode is deleted.
    ///
    /// Store domain: a session records the `CustomerAccountConfig.storeDomain` it was signed in under. For another
    /// domain (same shop ID and client) this returns nil and leaves the stored session in place, so the access token
    /// is only used with the domain the customer signed in under. A session stored before 0.3.0 has no domain: it is
    /// kept and bound to this one, so an upgrade signs nobody out. When that write fails, `log` gets a line without
    /// any values and the session is kept in memory.
    static func loadSession(config: CustomerAccountConfig, store: CustomerSessionStore,
                            log: (String) -> Void) -> StoredCustomerSession? {
        guard let data = store.load(config.storageKey) else { return nil }
        guard var session = try? JSONDecoder().decode(StoredCustomerSession.self, from: data) else {
            store.delete(config.storageKey)
            return nil
        }
        guard session.storeDomain == nil else {
            return session.storeDomain == config.storeDomain ? session : nil
        }
        session.storeDomain = config.storeDomain
        if !((try? JSONEncoder().encode(session)).map { store.save($0, for: config.storageKey) } ?? false) {
            log("Customer session not persisted; it is kept in memory until the app exits.")
        }
        return session
    }

    /// `NOT_SIGNED_IN` because no session is stored.
    static var notSignedIn: CustomerAuth.Failure {
        CustomerAuth.Failure(code: "NOT_SIGNED_IN", message: "No customer is signed in.")
    }

    /// `NOT_SIGNED_IN` because the session was cleared or replaced while a request was in flight (see the type doc).
    static var superseded: CustomerAuth.Failure {
        CustomerAuth.Failure(code: "NOT_SIGNED_IN", message: "The customer signed out (or in again) during the request.")
    }
}

/// A flag that is set once and read from any thread; see `CustomerAccount.retire`.
final class RetiredFlag: @unchecked Sendable {
    /// Guards `value`.
    private let lock = NSLock()
    /// Whether `set` was called.
    private var value = false

    /// Whether `set` was called.
    var isSet: Bool { lock.withLock { value } }

    /// Sets the flag for good.
    func set() { lock.withLock { value = true } }
}

/// An optional string that is written and read from any thread; see `CustomerAccount.signedInCustomerID`.
final class LockedString: @unchecked Sendable {
    /// Guards `stored`.
    private let lock = NSLock()
    /// The current string.
    private var stored: String?

    /// The string from the last `set`; nil before it.
    var value: String? { lock.withLock { stored } }

    /// Replaces the string.
    func set(_ value: String?) { lock.withLock { stored = value } }
}
