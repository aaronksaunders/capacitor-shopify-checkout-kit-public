import Foundation
import os
import Security

// Inputs and seams of `CustomerAccount`: its settings (and the storage key derived from them), the stored
// session, where it is kept (Keychain) and how requests are sent (URLSession). Tests replace the store and
// transport with in-memory fakes.

/// Settings from `configureCustomerAccounts`. Contract: `CustomerAccountOptions` in `src/definitions.ts`.
struct CustomerAccountConfig: Equatable {
    /// Numeric shop ID.
    let shopId: String
    /// Customer Account API client ID (Public (mobile app) client).
    let clientId: String
    /// `<store>.myshopify.com` domain for Storefront API calls, lower-cased (see `StoreDomain`).
    let storeDomain: String
    /// Public Storefront API token.
    let storefrontAccessToken: String
    /// Storefront and Customer Account API version.
    let apiVersion: String
    /// OAuth scopes requested at sign-in.
    let scopes: String

    /// Default for `apiVersion`; keep in step with `definitions.ts`.
    static let defaultAPIVersion = "2026-10"
    /// Default for `scopes`; keep in step with `definitions.ts`.
    static let defaultScopes = "openid email customer-account-api:full"

    /// Key the stored session is saved under, so switching shop or client never reuses a session.
    var storageKey: String { "\(shopId):\(clientId)" }

    /// Reads the JavaScript options. Fails `INVALID_OPTIONS` when a required value is missing, the shop ID is
    /// not all digits, the store domain is not a `<store>.myshopify.com` host (see `StoreDomain`), or `apiVersion`
    /// is malformed (see `ApiVersion`).
    static func parse(_ options: [String: Any]) -> Result<CustomerAccountConfig, CustomerAuth.Failure> {
        func text(_ key: String) -> String? {
            guard let value = (options[key] as? String)?.trimmingCharacters(in: .whitespaces), !value.isEmpty else {
                return nil
            }
            return value
        }
        guard let shopId = text("shopId"), shopId.allSatisfy(\.isASCII), shopId.allSatisfy(\.isNumber),
              let clientId = text("clientId"),
              let storeDomain = StoreDomain.normalize(options["storeDomain"] as? String),
              let storefrontAccessToken = text("storefrontAccessToken") else {
            return .failure(CustomerAuth.Failure(
                code: "INVALID_OPTIONS",
                message: "shopId (digits), clientId, storeDomain (<store>.myshopify.com) and "
                    + "storefrontAccessToken are required."))
        }
        return ApiVersion.parse(options["apiVersion"] as? String).map { apiVersion in
            CustomerAccountConfig(
                shopId: shopId, clientId: clientId, storeDomain: storeDomain,
                storefrontAccessToken: storefrontAccessToken, apiVersion: apiVersion,
                scopes: text("scopes") ?? defaultScopes)
        }
    }
}

/// What the plugin stores for a signed-in customer. Holds secrets: only ever written to `CustomerSessionStore`.
struct StoredCustomerSession: Codable, Equatable {
    /// Customer Account API access token (also the cart's `customerAccessToken`).
    var accessToken: String
    /// Refresh token; Shopify rotates it on every refresh.
    var refreshToken: String?
    /// ID token from sign-in, needed to log out. Refresh responses have none, so it is carried over.
    var idToken: String?
    /// When `accessToken` expires.
    var expiresAt: Date
    /// The customer read at sign-in.
    var customer: StoredCustomer
    /// Store domain the session was signed in under; `CustomerAccount` uses it only with that domain. Nil only in
    /// a session stored by a build older than 0.3.0, which `CustomerAccount` binds to its domain when it loads it.
    var storeDomain: String?
}

/// The customer fields kept with the session. Contract: `Customer` in `src/definitions.ts`.
struct StoredCustomer: Codable, Equatable {
    /// Customer GID.
    var id: String
    /// Email address, when set.
    var email: String?
    /// First name, when set.
    var firstName: String?
    /// Last name, when set.
    var lastName: String?
}

/// Persists the session blob. The live implementation is the Keychain; tests use memory.
protocol CustomerSessionStore: Sendable {
    /// The blob saved under `key`, or nil.
    func load(_ key: String) -> Data?
    /// Saves (replaces) the blob under `key`. Returns false when it could not be written; `CustomerAccount`
    /// then keeps the session in memory only.
    func save(_ data: Data, for key: String) -> Bool
    /// Deletes the blob under `key`; no error when absent.
    func delete(_ key: String)
}

/// Keychain generic-password store, readable after first unlock and never synced or migrated to another
/// device (`kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly`). Keychain items survive app deletion on iOS,
/// so a reinstalled app may find an old session; `signOutCustomer` deletes it.
struct KeychainSessionStore: CustomerSessionStore {
    /// Keychain service shared by all sessions of this plugin.
    static let service = "io.github.aaronksaunders.shopifycheckoutkit.customer-session"

    /// Query identifying the item for `key`.
    private func query(_ key: String) -> [String: Any] {
        [kSecClass as String: kSecClassGenericPassword,
         kSecAttrService as String: Self.service,
         kSecAttrAccount as String: key]
    }

    /// See `CustomerSessionStore`.
    func load(_ key: String) -> Data? {
        var request = query(key)
        request[kSecReturnData as String] = true
        request[kSecMatchLimit as String] = kSecMatchLimitOne
        var result: AnyObject?
        guard SecItemCopyMatching(request as CFDictionary, &result) == errSecSuccess else { return nil }
        return result as? Data
    }

    /// See `CustomerSessionStore`. Deletes first so the accessibility class is always the one set here, so a
    /// failed add leaves no item at all (never the previous session). Returns whether `SecItemAdd` succeeded and
    /// logs its `OSStatus` when it did not (only the status, never the data).
    func save(_ data: Data, for key: String) -> Bool {
        delete(key)
        var item = query(key)
        item[kSecValueData as String] = data
        item[kSecAttrAccessible as String] = kSecAttrAccessibleAfterFirstUnlockThisDeviceOnly
        let status = SecItemAdd(item as CFDictionary, nil)
        if status != errSecSuccess {
            CustomerLog.logger.error("Keychain write of the customer session failed: OSStatus \(status, privacy: .public)")
        }
        return status == errSecSuccess
    }

    /// See `CustomerSessionStore`.
    func delete(_ key: String) {
        SecItemDelete(query(key) as CFDictionary)
    }
}

/// Where the customer-session code logs. Messages never contain tokens or customer data.
enum CustomerLog {
    /// Unified logging channel (subsystem: the plugin, category: CustomerAccount).
    static let logger = Logger(subsystem: "io.github.aaronksaunders.shopifycheckoutkit", category: "CustomerAccount")
}

/// An HTTP answer with the one header the GraphQL calls read.
struct CustomerHTTPReply {
    /// HTTP status code; 0 when the response was not HTTP.
    let status: Int
    /// Response body.
    let body: Data
    /// The `Retry-After` header in seconds, when the response has a valid one (see
    /// `URLSessionCustomerHTTP.retryAfter(header:)`).
    let retryAfter: TimeInterval?
}

/// Sends one HTTP request. The live implementation is `URLSession`; tests record requests and reply with fixtures.
protocol CustomerHTTP: Sendable {
    /// Performs `request` and returns the status code and body. Throws only for transport failures.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data)
    /// Like `send`, and also returns the `Retry-After` header in seconds when the response has one. Only the
    /// GraphQL requests read it (to honour a throttled answer). Defaults to `send` with no header, so transports
    /// that cannot see headers keep working; the retry then falls back to its own delays.
    func sendDetailed(_ request: URLRequest) async throws -> CustomerHTTPReply
}

/// Default for `sendDetailed`, so existing transports and test fakes need no change.
extension CustomerHTTP {
    /// See `CustomerHTTP.sendDetailed`: `send` without a `Retry-After`.
    func sendDetailed(_ request: URLRequest) async throws -> CustomerHTTPReply {
        let reply = try await send(request)
        return CustomerHTTPReply(status: reply.status, body: reply.body, retryAfter: nil)
    }
}

/// URLSession transport on an ephemeral session with no URL cache and no cookie storage, so nothing of a customer's
/// requests (the logout URL carries the ID token in its query) is written to the app's `Cache.db` or cookie store
/// where it would outlive sign-out. `URLSession.shared` would persist both.
struct URLSessionCustomerHTTP: CustomerHTTP {
    /// The one session every request uses.
    private static let session: URLSession = {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        return URLSession(configuration: configuration)
    }()

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        let (data, response) = try await Self.session.data(for: request)
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
    }

    /// See `CustomerHTTP.sendDetailed`. `Retry-After` is read as a number of seconds; an HTTP date is ignored.
    func sendDetailed(_ request: URLRequest) async throws -> CustomerHTTPReply {
        let (data, response) = try await Self.session.data(for: request)
        let http = response as? HTTPURLResponse
        return CustomerHTTPReply(status: http?.statusCode ?? 0, body: data,
                                 retryAfter: Self.retryAfter(header: http?.value(forHTTPHeaderField: "Retry-After")))
    }

    /// `Retry-After` as seconds: only a finite number of at least 0 counts. A negative, `nan`, infinite or HTTP-date
    /// value is nil (the caller then uses its own back-off), so a bad header can never reach a sleep.
    static func retryAfter(header: String?) -> TimeInterval? {
        guard let text = header?.trimmingCharacters(in: .whitespaces), let seconds = TimeInterval(text),
              seconds.isFinite, seconds >= 0 else { return nil }
        return seconds
    }
}
