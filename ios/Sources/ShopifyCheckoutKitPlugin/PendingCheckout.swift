import Foundation

/// Storefront API settings used to create (`presentCart`) and look up carts. Contract: `StorefrontOptions` in `src/definitions.ts`.
struct StorefrontConfig: Equatable {
    /// `<store>.myshopify.com` domain, host only, lower-cased (see `StoreDomain`).
    let storeDomain: String
    /// Public Storefront API token.
    let storefrontAccessToken: String
    /// Storefront API version.
    let apiVersion: String

    /// Reads the JavaScript options. Fails `INVALID_OPTIONS` when the domain or token is missing, or the domain
    /// is not a `<store>.myshopify.com` host (see `StoreDomain`), or `apiVersion` is malformed (see `ApiVersion`,
    /// which also gives its default).
    static func parse(_ options: [String: Any]) -> Result<StorefrontConfig, CustomerAuth.Failure> {
        func text(_ key: String) -> String? {
            guard let value = (options[key] as? String)?.trimmingCharacters(in: .whitespaces), !value.isEmpty else {
                return nil
            }
            return value
        }
        guard let storeDomain = StoreDomain.normalize(options["storeDomain"] as? String),
              let token = text("storefrontAccessToken") else {
            return .failure(CustomerAuth.Failure(
                code: "INVALID_OPTIONS", message: "storeDomain (<store>.myshopify.com) and storefrontAccessToken are required."))
        }
        return ApiVersion.parse(options["apiVersion"] as? String).map { apiVersion in
            StorefrontConfig(storeDomain: storeDomain, storefrontAccessToken: token, apiVersion: apiVersion)
        }
    }
}

/// Building `StorefrontConfig` from customer account settings, so `checkPendingCheckout`, `present` and `presentCart`
/// can fall back to `configureCustomerAccounts` when `configureStorefront` was not called.
extension StorefrontConfig {
    /// The Storefront settings carried by a customer account configuration (Android: `StorefrontConfig.from`).
    init(from config: CustomerAccountConfig) {
        self.init(storeDomain: config.storeDomain, storefrontAccessToken: config.storefrontAccessToken,
                  apiVersion: config.apiVersion)
    }
}

/// The checkout the plugin is waiting to hear the outcome of: the cart passed to `present`, when, and for which
/// store. Decodes records saved by older builds, which have no `storeDomain`.
struct PendingCheckoutRecord: Codable, Equatable {
    /// Cart GID passed as `present`'s `cartId`.
    var cartId: String
    /// When that checkout was presented.
    var presentedAt: Date
    /// Storefront domain configured when the checkout was presented; nil when none was configured, and in records
    /// saved by older builds of the plugin, which are checked against whatever store is configured.
    var storeDomain: String?
}

/// Persists the one pending record. The live implementation is `UserDefaults`; tests use memory.
protocol PendingCheckoutStore: Sendable {
    /// The saved record, or nil.
    func load() -> Data?
    /// Saves (replaces) the record.
    func save(_ data: Data)
    /// Deletes the record; no error when absent.
    func delete()
}

/// `UserDefaults.standard` under one key. The record holds only a cart ID, which the app stores itself anyway,
/// so it is not kept in the Keychain.
struct UserDefaultsPendingCheckoutStore: PendingCheckoutStore {
    /// The defaults key.
    static let key = "io.github.aaronksaunders.shopifycheckoutkit.pendingCheckout"

    /// See `PendingCheckoutStore`.
    func load() -> Data? { UserDefaults.standard.data(forKey: Self.key) }
    /// See `PendingCheckoutStore`.
    func save(_ data: Data) { UserDefaults.standard.set(data, forKey: Self.key) }
    /// See `PendingCheckoutStore`.
    func delete() { UserDefaults.standard.removeObject(forKey: Self.key) }
}

/// Notices orders whose `checkoutComplete` never reached JavaScript.
///
/// `checkoutComplete` can be lost when the app is killed while the buyer approves the payment in another app, or
/// when the sheet is closed before checkout reports the order (the plugin emits nothing after `checkoutDismiss`).
/// Closing during "Processing" still delivered it in a test; a real lost order has not been reproduced yet. So `present` with a `cartId`, and `presentCart`, record that cart, a delivered `checkoutComplete` deletes the record,
/// and `checkPendingCheckout` asks the Storefront API for the recorded cart: Shopify deletes a cart when its order
/// is created, so a cart that is gone means the order was (almost certainly) placed. A cart also disappears when it
/// expires, after days of inactivity, so records older than `maxAge` are dropped instead of checked.
///
/// Results (`status`): `none` (nothing recorded, or too old), `ordered` (cart gone; record deleted), `open` (cart
/// still exists; record kept, because an order still being processed may delete it shortly), `unknown` (request
/// failed, or the record was made for another store; record kept). The record carries the store domain configured
/// at `present`: another store's Storefront API answers `cart: null` for a cart it never had, which would read as a
/// false `ordered`, so a record whose domain differs (ignoring case) from `check`'s settings is reported `unknown`
/// without a request. Records without a domain (none configured at `present`, or saved before the domain was
/// recorded) are checked against whatever store is configured, as before. Thread-safe: `began` and `completed` are called on the main thread, `check` anywhere.
final class PendingCheckoutTracker: @unchecked Sendable {
    /// Records older than this are dropped by `check`, since an expired cart also disappears.
    static let maxAge: TimeInterval = 24 * 60 * 60

    /// Where the record is persisted.
    private let store: PendingCheckoutStore
    /// Network transport.
    private let http: CustomerHTTP
    /// Clock, injectable for tests.
    private let now: @Sendable () -> Date
    /// Guards `store` access, so a `completed` cannot interleave with `began`'s write.
    private let lock = NSLock()

    /// Creates a tracker over `store`.
    init(store: PendingCheckoutStore, http: CustomerHTTP, now: @escaping @Sendable () -> Date = { Date() }) {
        self.store = store
        self.http = http
        self.now = now
    }

    /// The saved record; a blob that does not decode counts as none.
    var record: PendingCheckoutRecord? {
        lock.withLock { store.load().flatMap { try? JSONDecoder().decode(PendingCheckoutRecord.self, from: $0) } }
    }

    /// Records that checkout for `cartId` was presented, replacing any earlier record. `storeDomain` is the
    /// Storefront domain configured at that moment (nil when none is).
    func began(cartId: String, storeDomain: String? = nil) {
        let record = PendingCheckoutRecord(cartId: cartId, presentedAt: now(), storeDomain: storeDomain)
        guard let data = try? JSONEncoder().encode(record) else { return }
        lock.withLock { store.save(data) }
    }

    /// Deletes the record: JavaScript received `checkoutComplete`.
    func completed() {
        lock.withLock { store.delete() }
    }

    /// Looks up the recorded cart (see the type documentation for the statuses). Throws `NOT_CONFIGURED` when a
    /// record exists but `config` is nil; never throws for network or API errors (`unknown`).
    func check(config: StorefrontConfig?) async throws -> [String: Any] {
        guard let record else { return ["status": "none"] }
        guard now().timeIntervalSince(record.presentedAt) <= Self.maxAge else {
            completed()
            return ["status": "none"]
        }
        guard let config else {
            throw CustomerAuth.Failure(
                code: "NOT_CONFIGURED", message: "Call configureStorefront or configureCustomerAccounts first.")
        }
        if let recorded = record.storeDomain, recorded.caseInsensitiveCompare(config.storeDomain) != .orderedSame {
            return ["status": "unknown", "cartId": record.cartId]
        }
        let status: String
        switch await cartExists(record.cartId, config: config) {
        case .some(false):
            status = "ordered"
            // Only delete the record that was checked; a `present` meanwhile replaced it.
            lock.withLock {
                if store.load().flatMap({ try? JSONDecoder().decode(PendingCheckoutRecord.self, from: $0) }) == record {
                    store.delete()
                }
            }
        case .some(true):
            status = "open"
        case .none:
            status = "unknown"
        }
        return ["status": status, "cartId": record.cartId]
    }

    /// Whether the Storefront API still returns the cart: `false` for `cart: null`, nil when the settings do not
    /// form a URL, or the request fails, returns a non-2xx status or GraphQL errors.
    private func cartExists(_ cartId: String, config: StorefrontConfig) async -> Bool? {
        guard let url = URL(string: "https://\(config.storeDomain)/api/\(config.apiVersion)/graphql.json") else { return nil }
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(config.storefrontAccessToken, forHTTPHeaderField: "X-Shopify-Storefront-Access-Token")
        request.httpBody = try? JSONSerialization.data(withJSONObject: [
            "query": "query PendingCheckoutCart($id: ID!) { cart(id: $id) { id } }",
            "variables": ["id": cartId]
        ])
        guard let (status, body) = try? await http.send(request), (200..<300).contains(status),
              let json = (try? JSONSerialization.jsonObject(with: body)) as? [String: Any],
              (json["errors"] as? [Any] ?? []).isEmpty,
              let data = json["data"] as? [String: Any], data.keys.contains("cart")
        else { return nil }
        return data["cart"] is [String: Any]
    }
}
