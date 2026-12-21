// The store-domain rule (StoreDomain.swift) in both configurations, and the binding of a stored session to the
// domain it was signed in under (CustomerAccount.loadSession). Fakes only; nothing touches the network or the
// Keychain. Mirrors the store-domain tests of android/src/test/.../CustomerAccountTest.kt and PendingCheckoutTest.kt.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Domains neither configuration may accept: the access tokens would be sent to them. Mirrors the web and Android lists.
private let badStoreDomains = [
    "shop.example.com", "example.com", "myshopify.com", ".myshopify.com", "-shop.myshopify.com", "a.b.myshopify.com",
    "shop.myshopify.com.evil.com", "evilmyshopify.com", "shop.myshopify.co", "user@shop.myshopify.com",
    "shop.myshopify.com:443", "shop.myshopify.com/x", "shop.myshopify.com.", "shop.myshopify.com?x",
    "shop.myshopify.com#x", "shop_1.myshopify.com", "sh\u{00f6}p.myshopify.com", "shop.myshopify.com\nevil.com",
    "{your-store}.myshopify.com"
]

/// API versions neither configuration may accept: they are part of request URLs. Mirrors the web and Android lists.
private let badAPIVersions = [
    "2026-1", "26-10", "2026-00", "2026-13", "latest", "Unstable", "2026-10/../x", "2026-10?a", "2026 10",
    "\u{0662}\u{0660}\u{0662}\u{0666}-10"
]

/// One session blob in memory; `failSaves` refuses writes, as a Keychain can.
private final class BlobStore: CustomerSessionStore, @unchecked Sendable {
    /// Saved blobs by key.
    var items: [String: Data] = [:]
    /// Makes `save` store nothing and return false.
    var failSaves = false
    /// See `CustomerSessionStore`.
    func load(_ key: String) -> Data? { items[key] }
    /// See `CustomerSessionStore`.
    func save(_ data: Data, for key: String) -> Bool {
        if failSaves { return false }
        items[key] = data
        return true
    }
    /// See `CustomerSessionStore`.
    func delete(_ key: String) { items[key] = nil }
}

/// Counts requests. Fails them unless `reply` is set, which answers every request with HTTP 200 and that body.
private final class NoHTTP: CustomerHTTP, @unchecked Sendable {
    /// Requests attempted.
    var count = 0
    /// Body to answer with.
    var reply: Data?
    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        count += 1
        guard let reply else { throw URLError(.notConnectedToInternet) }
        return (200, reply)
    }
}

/// Accepted and refused domains, and which stored session a configured domain may use.
final class StoreDomainTests: XCTestCase {
    /// Stored blobs.
    private let store = BlobStore()
    /// Network: unused unless a test sets a reply.
    private let http = NoHTTP()

    /// An account configured for `domain`.
    private func account(_ domain: String = "shop.myshopify.com") -> CustomerAccount {
        CustomerAccount(
            config: CustomerAccountConfig(
                shopId: "123", clientId: "client", storeDomain: domain, storefrontAccessToken: "sf",
                apiVersion: "2026-10", scopes: CustomerAccountConfig.defaultScopes),
            store: store, http: http)
    }

    /// Stores a fresh session with access token `a1`, signed in under `domain` (nil: saved before 0.3.0).
    private func storeSession(domain: String?) throws {
        let session = StoredCustomerSession(
            accessToken: "a1", refreshToken: "r1", idToken: "id1", expiresAt: Date().addingTimeInterval(3600),
            customer: StoredCustomer(id: "gid://shopify/Customer/1"), storeDomain: domain)
        store.items["123:client"] = try JSONEncoder().encode(session)
    }

    func testABadAPIVersionIsRejected() {
        let good = [
            "shopId": "123", "clientId": "c", "storeDomain": "s.myshopify.com", "storefrontAccessToken": "t"
        ]
        /// The version each configuration ends up with for `value`, or its failure message.
        func parsed(_ value: String) -> [String] {
            let options = good.merging(["apiVersion": value]) { _, new in new }
            var results: [String] = []
            switch CustomerAccountConfig.parse(options) {
            case .success(let config): results.append(config.apiVersion)
            case .failure(let failure): results.append("\(failure.code): \(failure.message)")
            }
            switch StorefrontConfig.parse(options) {
            case .success(let config): results.append(config.apiVersion)
            case .failure(let failure): results.append("\(failure.code): \(failure.message)")
            }
            return results
        }
        XCTAssertEqual(parsed(" unstable\n"), ["unstable", "unstable"])
        XCTAssertEqual(parsed("2026-07"), ["2026-07", "2026-07"])
        XCTAssertEqual(parsed("  "), ["2026-10", "2026-10"])
        let refused = "INVALID_OPTIONS: apiVersion must be YYYY-MM or unstable."
        for bad in badAPIVersions { XCTAssertEqual(parsed(bad), [refused, refused], bad) }
    }

    /// The domain recorded in the stored blob.
    private func storedDomain() throws -> String? {
        let data = try XCTUnwrap(store.items["123:client"])
        return try JSONDecoder().decode(StoredCustomerSession.self, from: data).storeDomain
    }

    /// The failure of `result`, or nil when it succeeded.
    private func failure<T>(_ result: Result<T, CustomerAuth.Failure>) -> CustomerAuth.Failure? {
        if case .failure(let failure) = result { return failure }
        return nil
    }

    func testBothConfigurationsAcceptOnlyMyshopifyDomains() {
        var options: [String: Any] = ["shopId": "123", "clientId": "c", "storefrontAccessToken": "t",
                                      "storeDomain": " My-Shop1.MyShopify.COM\n"]
        XCTAssertEqual(try? CustomerAccountConfig.parse(options).get().storeDomain, "my-shop1.myshopify.com")
        XCTAssertEqual(try? StorefrontConfig.parse(options).get().storeDomain, "my-shop1.myshopify.com")
        for bad in badStoreDomains {
            options["storeDomain"] = bad
            let failures = [failure(CustomerAccountConfig.parse(options)), failure(StorefrontConfig.parse(options))]
            for failure in failures {
                XCTAssertEqual(failure?.code, "INVALID_OPTIONS", bad)
                XCTAssertTrue(failure?.message.contains("<store>.myshopify.com") == true, bad)
            }
        }
    }

    func testASessionIsNotUsedWithAnotherStoreDomainButIsKept() async throws {
        try storeSession(domain: "shop.myshopify.com")
        let saved = store.items
        let other = account("other.myshopify.com")
        XCTAssertNil(other.signedInCustomerID)
        do {
            _ = try await other.validAccessToken(forceRefresh: true)
            XCTFail("the session of another store domain was used")
        } catch let failure as CustomerAuth.Failure {
            XCTAssertEqual(failure.code, "NOT_SIGNED_IN")
        }
        XCTAssertEqual(http.count, 0)
        XCTAssertEqual(store.items, saved)
        XCTAssertNotNil(account().signedInCustomerID)
    }

    func testASessionStoredBeforeDomainsWereRecordedStaysSignedInAndIsBound() async throws {
        try storeSession(domain: nil)
        let token = try await account().validAccessToken()
        XCTAssertEqual(token, "a1")
        XCTAssertEqual(try storedDomain(), "shop.myshopify.com")
        XCTAssertNil(account("other.myshopify.com").signedInCustomerID)
    }

    func testARefreshKeepsTheStoreDomain() async throws {
        try storeSession(domain: "shop.myshopify.com")
        http.reply = Data(#"{"access_token":"a2","refresh_token":"r2","expires_in":3600}"#.utf8)
        let token = try await account().validAccessToken(forceRefresh: true)
        XCTAssertEqual(token, "a2")
        XCTAssertEqual(try storedDomain(), "shop.myshopify.com")
    }

    func testALegacySessionSurvivesAStoreThatCannotRecordTheDomain() async throws {
        try storeSession(domain: nil)
        let saved = store.items
        store.failSaves = true
        let token = try await account().validAccessToken()
        XCTAssertEqual(token, "a1")
        XCTAssertEqual(store.items, saved)
    }
}
