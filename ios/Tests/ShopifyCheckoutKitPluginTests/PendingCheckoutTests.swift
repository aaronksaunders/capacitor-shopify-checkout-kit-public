// Unit tests for lost-order detection: `StorefrontConfig.parse` and `PendingCheckoutTracker` (recording the cart
// passed to `present`, clearing it on a delivered `checkoutComplete`, and `checkPendingCheckout`'s statuses,
// including a record made under another store and a record saved before records carried a store domain),
// driven through an in-memory store, a scripted HTTP fake and a settable clock.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

// swiftlint:disable force_cast force_unwrapping implicitly_unwrapped_optional

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// In-memory `PendingCheckoutStore`.
private final class MemoryPendingStore: PendingCheckoutStore, @unchecked Sendable {
    /// The saved blob.
    var data: Data?
    /// See `PendingCheckoutStore`.
    func load() -> Data? { data }
    /// See `PendingCheckoutStore`.
    func save(_ data: Data) { self.data = data }
    /// See `PendingCheckoutStore`.
    func delete() { data = nil }
}

/// `CustomerHTTP` that answers every request with one scripted reply and records the requests.
private final class OneReplyHTTP: CustomerHTTP, @unchecked Sendable {
    /// The reply: a status and JSON body, or nil for a transport failure.
    var reply: (Int, [String: Any])?
    /// Requests received.
    var requests: [URLRequest] = []

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        requests.append(request)
        guard let reply else { throw URLError(.notConnectedToInternet) }
        return (reply.0, try JSONSerialization.data(withJSONObject: reply.1))
    }
}

/// A clock tests can move.
private final class Clock: @unchecked Sendable {
    /// The current time.
    var date = Date(timeIntervalSince1970: 1_800_000_000)
}

/// `StorefrontConfig` parsing and every `PendingCheckoutTracker` status.
final class PendingCheckoutTests: XCTestCase {
    /// Settings used by every check.
    private let config = StorefrontConfig(storeDomain: "shop.myshopify.com", storefrontAccessToken: "sf", apiVersion: "2026-10")
    /// Backing store of `tracker`.
    private var store: MemoryPendingStore!
    /// Transport of `tracker`.
    private var http: OneReplyHTTP!
    /// Clock of `tracker`.
    private var clock: Clock!
    /// The tracker under test.
    private var tracker: PendingCheckoutTracker!

    /// A fresh tracker with an empty store before every test.
    override func setUp() {
        store = MemoryPendingStore()
        http = OneReplyHTTP()
        clock = Clock()
        let clock = clock!
        tracker = PendingCheckoutTracker(store: store, http: http, now: { clock.date })
    }

    func testParseRequiresDomainAndToken() {
        guard case .failure(let failure) = StorefrontConfig.parse(["storeDomain": "shop.myshopify.com"]) else {
            return XCTFail("expected failure")
        }
        XCTAssertEqual(failure.code, "INVALID_OPTIONS")
        guard case .failure = StorefrontConfig.parse(["storeDomain": "https://shop.myshopify.com", "storefrontAccessToken": "t"]) else {
            return XCTFail("a URL is not a domain")
        }
        let parsed = try? StorefrontConfig.parse(["storeDomain": " shop.myshopify.com ", "storefrontAccessToken": "t"]).get()
        XCTAssertEqual(parsed, StorefrontConfig(
            storeDomain: "shop.myshopify.com", storefrontAccessToken: "t", apiVersion: CustomerAccountConfig.defaultAPIVersion))
    }

    func testNothingRecordedIsNoneWithoutARequestOrSettings() async throws {
        let result = try await tracker.check(config: nil)
        XCTAssertEqual(result["status"] as? String, "none")
        XCTAssertNil(result["cartId"])
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testCartGoneIsOrderedAndClearsTheRecord() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1", storeDomain: "SHOP.myshopify.com")
        http.reply = (200, ["data": ["cart": NSNull()]])
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "ordered")
        XCTAssertEqual(result["cartId"] as? String, "gid://shopify/Cart/1")
        XCTAssertNil(tracker.record)

        let request = http.requests[0]
        XCTAssertEqual(request.url?.absoluteString, "https://shop.myshopify.com/api/2026-10/graphql.json")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Shopify-Storefront-Access-Token"), "sf")
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
        XCTAssertEqual((body["variables"] as! [String: Any])["id"] as? String, "gid://shopify/Cart/1")
    }

    func testRecordFromAnotherStoreIsUnknown() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1", storeDomain: "other.myshopify.com")
        http.reply = (200, ["data": ["cart": NSNull()]])
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "unknown")
        XCTAssertEqual(result["cartId"] as? String, "gid://shopify/Cart/1")
        XCTAssertEqual(tracker.record?.storeDomain, "other.myshopify.com")
        XCTAssertTrue(http.requests.isEmpty, "another store's API is never asked")
    }

    func testLegacyRecordWithoutStoreStillChecks() async throws {
        // The shape 249c11f saved: JSONEncoder's default date is seconds since the reference date.
        let legacy = "{\"cartId\":\"gid://shopify/Cart/1\",\"presentedAt\":\(clock.date.timeIntervalSinceReferenceDate)}"
        store.data = Data(legacy.utf8)
        XCTAssertNotNil(tracker.record)
        XCTAssertNil(tracker.record?.storeDomain)
        http.reply = (200, ["data": ["cart": NSNull()]])
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "ordered")
        XCTAssertEqual(http.requests.count, 1)
        XCTAssertNil(tracker.record)
    }

    func testCartStillThereIsOpenAndKeepsTheRecord() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1")
        http.reply = (200, ["data": ["cart": ["id": "gid://shopify/Cart/1"]]])
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "open")
        XCTAssertEqual(tracker.record?.cartId, "gid://shopify/Cart/1")
    }

    func testFailuresAreUnknownAndKeepTheRecord() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1")
        for reply: (Int, [String: Any])? in [nil, (500, [:]), (200, ["errors": [["message": "bad"]]]), (200, ["data": [:]])] {
            http.reply = reply
            let result = try await tracker.check(config: config)
            XCTAssertEqual(result["status"] as? String, "unknown", "\(String(describing: reply))")
            XCTAssertNotNil(tracker.record)
        }
    }

    func testCompletedClearsTheRecord() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1")
        tracker.completed()
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "none")
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testANewPresentReplacesTheRecord() {
        tracker.began(cartId: "gid://shopify/Cart/1")
        tracker.began(cartId: "gid://shopify/Cart/2")
        XCTAssertEqual(tracker.record?.cartId, "gid://shopify/Cart/2")
    }

    func testRecordOlderThanMaxAgeIsDroppedUnchecked() async throws {
        tracker.began(cartId: "gid://shopify/Cart/1")
        clock.date += PendingCheckoutTracker.maxAge + 1
        let result = try await tracker.check(config: config)
        XCTAssertEqual(result["status"] as? String, "none")
        XCTAssertNil(tracker.record)
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testRecordWithoutSettingsRejectsNotConfigured() async {
        tracker.began(cartId: "gid://shopify/Cart/1")
        do {
            _ = try await tracker.check(config: nil)
            XCTFail("expected NOT_CONFIGURED")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "NOT_CONFIGURED")
        }
        XCTAssertNotNil(tracker.record)
    }
}

// swiftlint:enable force_cast force_unwrapping implicitly_unwrapped_optional
