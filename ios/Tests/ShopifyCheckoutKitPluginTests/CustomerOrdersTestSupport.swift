// Shared support for the CustomerOrders tests (CustomerOrdersTests.swift, CustomerOrdersReceiptTests.swift): the
// scripted Customer Account API, the order fixtures and JSON accessors that fail a test instead of crashing it.
// Contains no tests of its own.
//
// Run the tests: `node ios/scripts/verify-ios.mjs test` or `xcodebuild test -scheme CapacitorShopifyCheckoutKit
// -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Records the requests a `CustomerOrders` made and hands out scripted replies (the last one repeats).
final class ScriptedApi: @unchecked Sendable {
    /// Guards the arrays; the closure may run off the test's thread.
    private let lock = NSLock()
    /// Requests made, in order: the query and its variables.
    private var recorded: [(query: String, variables: [String: Any])] = []
    /// Replies in order.
    var replies: [[String: Any]] = []
    /// When set, every request throws it.
    var failure: Error?

    /// Requests made so far.
    var requests: [(query: String, variables: [String: Any])] { lock.withLock { recorded } }

    /// A `CustomerOrders` wired to this script.
    var orders: CustomerOrders {
        CustomerOrders { query, variables in
            try self.lock.withLock {
                self.recorded.append((query, variables))
                if let failure = self.failure { throw failure }
                return self.replies[min(self.recorded.count, self.replies.count) - 1]
            }
        }
    }
}

/// `value` as a JSON object; fails the test, instead of crashing, when it is not one.
func jsonObject(_ value: Any?, file: StaticString = #filePath, line: UInt = #line) -> [String: Any] {
    guard let object = value as? [String: Any] else {
        XCTFail("expected a JSON object, got \(String(describing: value))", file: file, line: line)
        return [:]
    }
    return object
}

/// `value` as a JSON array of objects; fails the test, instead of crashing, when it is not one.
func jsonArray(_ value: Any?, file: StaticString = #filePath, line: UInt = #line) -> [[String: Any]] {
    guard let array = value as? [[String: Any]] else {
        XCTFail("expected an array of JSON objects, got \(String(describing: value))", file: file, line: line)
        return []
    }
    return array
}

/// `value` as an array of string-to-string objects; fails the test, instead of crashing, when it is not one.
func jsonStrings(_ value: Any?, file: StaticString = #filePath, line: UInt = #line) -> [[String: String]] {
    guard let array = value as? [[String: String]] else {
        XCTFail("expected an array of string objects, got \(String(describing: value))", file: file, line: line)
        return []
    }
    return array
}

/// Base class of the `CustomerOrders` tests: a scripted API and order fixtures. Holds no tests itself.
class OrdersTestCase: XCTestCase {
    /// The script behind `orders`.
    var api = ScriptedApi()

    /// A fresh script for every test.
    override func setUp() {
        api = ScriptedApi()
    }

    // MARK: Fixtures

    /// `{amount, currencyCode}`.
    func money(_ amount: String, _ code: String = "USD") -> [String: Any] {
        ["amount": amount, "currencyCode": code]
    }

    /// A summary-shaped order node as Shopify returns it; `extra` overrides fields.
    func node(_ number: Int, financial: String? = "PAID", fulfillment: String = "FULFILLED",
              cancelledAt: String? = nil, extra: [String: Any] = [:]) -> [String: Any] {
        var base: [String: Any] = [
            "id": "gid://shopify/Order/\(number)", "name": "#\(number)", "processedAt": "2026-06-30T12:00:00Z",
            "totalPrice": money("24.50"), "financialStatus": (financial as Any?) ?? NSNull(), "fulfillmentStatus": fulfillment,
            "cancelledAt": (cancelledAt as Any?) ?? NSNull(), "statusPageUrl": "https://shop.example/status/\(number)",
            "lineItems": ["nodes": [["image": ["url": "https://img/\(number).png"]]]]
        ]
        for (key, value) in extra { base[key] = value }
        return base
    }

    /// A `customer.orders` reply holding `nodes`.
    func page(_ nodes: [[String: Any]], next: String? = nil) -> [String: Any] {
        ["customer": ["orders": ["pageInfo": ["hasNextPage": next != nil, "endCursor": (next as Any?) ?? NSNull()],
                                 "nodes": nodes]]]
    }

    /// A reply for `order(id)`.
    func byId(_ order: [String: Any]?) -> [String: Any] { ["order": (order as Any?) ?? NSNull()] }

    /// A full order node with two lines and two fulfillments.
    func fullOrder() -> [String: Any] {
        let lines: [[String: Any]] = [
            ["title": "Shirt", "variantTitle": "L / Blue", "quantity": 2, "price": money("10.00"),
             "totalPrice": money("20.00"), "image": ["url": "https://img/shirt.png"],
             "productId": "gid://shopify/Product/7", "variantId": "gid://shopify/ProductVariant/70", "sku": "SHIRT-L-BLUE"],
            // A deleted product: the API answers null ids, and an empty SKU counts as none.
            ["title": "Mug", "variantTitle": NSNull(), "quantity": 1, "productId": NSNull(), "variantId": NSNull(), "sku": ""]
        ]
        let fulfillments: [[String: Any]] = [
            ["id": "gid://shopify/Fulfillment/2", "createdAt": "2026-07-02T00:00:00Z", "status": "SUCCESS",
             "latestShipmentStatus": "IN_TRANSIT", "estimatedDeliveryAt": "2026-07-05T00:00:00Z",
             "trackingInformation": [["company": "UPS", "number": "1Z", "url": "https://ups/1Z"]]],
            ["id": "gid://shopify/Fulfillment/1", "createdAt": "2026-07-01T00:00:00Z", "status": "SUCCESS",
             "latestShipmentStatus": "DELIVERED", "estimatedDeliveryAt": "2026-07-03T00:00:00Z",
             "trackingInformation": [[String: Any]]()]
        ]
        return node(1042, fulfillment: "PARTIALLY_FULFILLED", extra: [
            "lineItems": ["nodes": lines], "subtotal": money("20.00"), "totalShipping": money("5.00"),
            "totalTax": NSNull(),
            "shippingAddress": ["name": "Ada", "address1": "1 Main", "address2": NSNull(), "city": "Town",
                                "zip": "10001", "country": "United States", "phoneNumber": NSNull()],
            "fulfillments": ["nodes": fulfillments]
        ])
    }

    /// The code of the `CustomerAuth.Failure` `block` throws; fails the test when it does not throw one.
    func failureCode(file: StaticString = #filePath, line: UInt = #line,
                     _ block: () async throws -> Void) async -> String {
        do {
            try await block()
        } catch let failure as CustomerAuth.Failure {
            return failure.code
        } catch {
            XCTFail("unexpected error \(error)", file: file, line: line)
        }
        return ""
    }
}
