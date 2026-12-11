// Unit tests for the order calls (CustomerOrders.swift): option validation, the GraphQL variables and search query
// built from the options, mapping of Shopify's order JSON (statuses, money, tracking),
// lookup by order number, and the failure codes. The Customer Account API is a scripted closure that records every
// request, so nothing touches the network. Mirrors android/src/test/.../CustomerOrdersTest.kt: keep the two in step.
// Fixtures and the scripted API are in CustomerOrdersTestSupport.swift; receipt fields are in
// CustomerOrdersReceiptTests.swift.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Tests of `CustomerOrders`: list, detail and tracking.
final class CustomerOrdersTests: OrdersTestCase {
    // MARK: List

    func testListSendsDefaultsAndMapsASummary() async throws {
        api.replies = [page([node(1001)], next: "cursor-1")]
        let result = try await api.orders.list([:])
        let variables = api.requests[0].variables
        XCTAssertEqual(variables["first"] as? Int, 10)
        XCTAssertEqual(variables["sortKey"] as? String, "PROCESSED_AT")
        XCTAssertEqual(variables["reverse"] as? Bool, true)
        XCTAssertNil(variables["after"])
        XCTAssertNil(variables["query"])
        XCTAssertEqual(result["hasNextPage"] as? Bool, true)
        XCTAssertEqual(result["endCursor"] as? String, "cursor-1")
        let order = jsonArray(result["orders"])[0]
        XCTAssertEqual(order["id"] as? String, "gid://shopify/Order/1001")
        XCTAssertEqual(order["name"] as? String, "#1001")
        XCTAssertEqual(jsonObject(order["total"])["amount"] as? String, "24.50")
        XCTAssertEqual(jsonObject(order["total"])["currencyCode"] as? String, "USD")
        XCTAssertEqual(order["status"] as? String, "fulfilled")
        XCTAssertEqual(order["cancelled"] as? Bool, false)
        XCTAssertEqual(order["thumbnailUrl"] as? String, "https://img/1001.png")
    }

    func testLastPageHasNoEndCursorAndNoThumbnailWithoutAnImage() async throws {
        api.replies = [page([node(5, extra: ["lineItems": ["nodes": [[String: Any]]()]])])]
        let result = try await api.orders.list([:])
        XCTAssertEqual(result["hasNextPage"] as? Bool, false)
        XCTAssertNil(result["endCursor"])
        XCTAssertNil(jsonArray(result["orders"])[0]["thumbnailUrl"])
    }

    func testListSendsSortCursorAndSearchAsVariables() async throws {
        api.replies = [page([])]
        _ = try await api.orders.list(["first": 25, "after": "abc", "sortBy": "total", "reverse": false,
                                       "search": "blue shirt"])
        let variables = api.requests[0].variables
        XCTAssertEqual(variables["first"] as? Int, 25)
        XCTAssertEqual(variables["after"] as? String, "abc")
        XCTAssertEqual(variables["sortKey"] as? String, "TOTAL_PRICE")
        XCTAssertEqual(variables["reverse"] as? Bool, false)
        XCTAssertEqual(variables["query"] as? String, "\"blue shirt\"")
    }

    func testSortByOrderNumberMapsToORDER_NUMBER() async throws {
        api.replies = [page([])]
        _ = try await api.orders.list(["sortBy": "orderNumber"])
        XCTAssertEqual(api.requests[0].variables["sortKey"] as? String, "ORDER_NUMBER")
    }

    func testSearchIsQuotedSoOperatorsAreMatchedAsText() {
        XCTAssertEqual(CustomerOrders.buildQuery(search: "a \"b\" OR name:\\x", processedAfter: nil, processedBefore: nil),
                       "\"a \\\"b\\\" OR name:\\\\x\"")
    }

    func testBlankSearchIsIgnoredAndDateFiltersAreAddedWithSearch() {
        XCTAssertNil(CustomerOrders.buildQuery(search: "   ", processedAfter: nil, processedBefore: nil))
        XCTAssertEqual(
            CustomerOrders.buildQuery(search: "shirt", processedAfter: "2026-01-01", processedBefore: "2026-06-30T12:00:00Z"),
            "\"shirt\" processed_at:>=2026-01-01 processed_at:<=2026-06-30T12:00:00Z")
    }

    func testInvalidOptionsRejectINVALID_OPTIONSWithoutARequest() async {
        let bad: [[String: Any]] = [
            ["first": 0], ["first": 51], ["first": 2.5], ["first": "ten"], ["first": true], ["sortBy": "date"],
            ["after": ""], ["filter": ["processedAfter": "yesterday"]],
            ["filter": ["processedAfter": "2026-02-30"]], ["filter": ["processedAfter": "2026-06-30T12:00Z"]],
            ["reverse": "yes"]
        ]
        for options in bad {
            let code = await failureCode { _ = try await api.orders.list(options) }
            XCTAssertEqual(code, "INVALID_OPTIONS", "\(options)")
        }
        XCTAssertTrue(api.requests.isEmpty)
    }

    func testReverseNullCountsAsAbsentAndDateOnlyProcessedBeforeCoversThatWholeDay() async throws {
        api.replies = [page([])]
        _ = try await api.orders.list(["reverse": NSNull()])
        XCTAssertEqual(api.requests[0].variables["reverse"] as? Bool, true)
        XCTAssertEqual(CustomerOrders.buildQuery(search: nil, processedAfter: nil, processedBefore: "2026-06-30"),
                       "processed_at:<2026-07-01")
        XCTAssertEqual(CustomerOrders.buildQuery(search: nil, processedAfter: nil, processedBefore: "2026-12-31"),
                       "processed_at:<2027-01-01")
    }

    func testOrderNumberWithQuotesOrBackslashesIsRejectedBeforeAnyRequest() async {
        let quote = await failureCode { _ = try await api.orders.detail(["orderNumber": "10\"42"]) }
        let slash = await failureCode { _ = try await api.orders.detail(["orderNumber": "10\\42"]) }
        XCTAssertEqual([quote, slash], ["INVALID_OPTIONS", "INVALID_OPTIONS"])
        XCTAssertTrue(api.requests.isEmpty)
    }

    func testStatusMappingCoversCancelledRefundedPartialOpenAndUnknown() {
        XCTAssertEqual(CustomerOrders.orderStatus(node(1, cancelledAt: "2026-01-01T00:00:00Z")), "cancelled")
        XCTAssertEqual(CustomerOrders.orderStatus(node(1, financial: "REFUNDED")), "refunded")
        XCTAssertEqual(CustomerOrders.orderStatus(node(1, fulfillment: "PARTIALLY_FULFILLED")), "partiallyFulfilled")
        for open in ["UNFULFILLED", "OPEN", "IN_PROGRESS", "ON_HOLD", "SCHEDULED", "PENDING_FULFILLMENT", "RESTOCKED"] {
            XCTAssertEqual(CustomerOrders.orderStatus(node(1, fulfillment: open)), "unfulfilled", open)
        }
        XCTAssertEqual(CustomerOrders.orderStatus(node(1, fulfillment: "SOMETHING_NEW")), "unknown")
    }

    func testACancelledOrderReportsCancelledTrue() async throws {
        api.replies = [page([node(7, cancelledAt: "2026-02-01T00:00:00Z")])]
        let order = jsonArray(try await api.orders.list([:])["orders"])[0]
        XCTAssertEqual(order["cancelled"] as? Bool, true)
        XCTAssertEqual(order["status"] as? String, "cancelled")
    }

    // MARK: Detail

    func testDetailByIdMapsLinesTotalsAddressAndFulfillmentsOldestFirst() async throws {
        api.replies = [byId(fullOrder())]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/1042"])
        XCTAssertEqual(api.requests[0].variables["id"] as? String, "gid://shopify/Order/1042")
        let lines = jsonArray(order["lineItems"])
        XCTAssertEqual(lines.count, 2)
        XCTAssertEqual(lines[0]["variantTitle"] as? String, "L / Blue")
        XCTAssertEqual(jsonObject(lines[0]["totalPrice"])["amount"] as? String, "20.00")
        XCTAssertEqual(lines[0]["imageUrl"] as? String, "https://img/shirt.png")
        XCTAssertEqual(lines[0]["productId"] as? String, "gid://shopify/Product/7")
        XCTAssertEqual(lines[0]["variantId"] as? String, "gid://shopify/ProductVariant/70")
        XCTAssertEqual(lines[0]["sku"] as? String, "SHIRT-L-BLUE")
        XCTAssertNil(lines[1]["productId"])
        XCTAssertNil(lines[1]["variantId"])
        XCTAssertNil(lines[1]["sku"])
        XCTAssertNil(lines[1]["variantTitle"])
        XCTAssertNil(lines[1]["price"])
        XCTAssertEqual(jsonObject(order["shipping"])["amount"] as? String, "5.00")
        XCTAssertNil(order["tax"])
        let address = jsonObject(order["shippingAddress"])
        XCTAssertEqual(address["address1"] as? String, "1 Main")
        XCTAssertNil(address["address2"])
        XCTAssertEqual(address["country"] as? String, "United States")
        let shipments = jsonArray(order["fulfillments"])
        XCTAssertEqual(shipments[0]["id"] as? String, "gid://shopify/Fulfillment/1")
        XCTAssertEqual(shipments[0]["status"] as? String, "delivered")
        XCTAssertEqual(shipments[1]["status"] as? String, "inTransit")
        XCTAssertEqual(shipments[1]["carrier"] as? String, "UPS")
        XCTAssertEqual(shipments[1]["trackingNumber"] as? String, "1Z")
        XCTAssertEqual(shipments[1]["trackingUrl"] as? String, "https://ups/1Z")
        XCTAssertEqual(order["status"] as? String, "partiallyFulfilled")
    }

    func testDetailRejectsORDER_NOT_FOUNDForAMissingOrder() async {
        api.replies = [byId(nil)]
        let code = await failureCode { _ = try await api.orders.detail(["orderId": "gid://shopify/Order/9"]) }
        XCTAssertEqual(code, "ORDER_NOT_FOUND")
    }

    func testLookupNeedsExactlyOneOfOrderIdAndOrderNumber() async {
        let orders = api.orders
        let both = await failureCode { _ = try await orders.detail(["orderId": "gid://shopify/Order/1", "orderNumber": "1"]) }
        let neither = await failureCode { _ = try await orders.detail([:]) }
        let blank = await failureCode { _ = try await orders.tracking(["orderId": "  "]) }
        let notGid = await failureCode { _ = try await orders.detail(["orderId": "not-a-gid"]) }
        XCTAssertEqual([both, neither, blank, notGid], Array(repeating: "INVALID_OPTIONS", count: 4))
        XCTAssertTrue(api.requests.isEmpty)
    }

    func testDetailByNumberSearchesTheNameAndTakesTheExactMatch() async throws {
        api.replies = [page([node(10420), fullOrder()])]
        let order = try await api.orders.detail(["orderNumber": "#1042"])
        XCTAssertEqual(api.requests[0].variables["query"] as? String, "name:\"#1042\"")
        XCTAssertEqual(order["id"] as? String, "gid://shopify/Order/1042")
        api.replies = [page([node(10420)])]
        let code = await failureCode { _ = try await api.orders.detail(["orderNumber": "1042"]) }
        XCTAssertEqual(code, "ORDER_NOT_FOUND")
    }

    func testOrderNumberMatchingIgnoresTheHashAndCaseAndTrims() {
        XCTAssertTrue(CustomerOrders.sameOrderNumber("#EN1042", " en1042 "))
        XCTAssertTrue(CustomerOrders.sameOrderNumber("#1042", "1042"))
        XCTAssertFalse(CustomerOrders.sameOrderNumber("#10420", "1042"))
    }

    // MARK: Tracking

    func testTrackingReturnsStatusShipmentsAndTheLatestEstimateOfUndeliveredOnes() async throws {
        api.replies = [byId(fullOrder())]
        let tracking = try await api.orders.tracking(["orderId": "gid://shopify/Order/1042"])
        XCTAssertEqual(tracking["orderId"] as? String, "gid://shopify/Order/1042")
        XCTAssertEqual(tracking["name"] as? String, "#1042")
        XCTAssertEqual(tracking["status"] as? String, "partiallyFulfilled")
        XCTAssertEqual(jsonArray(tracking["fulfillments"]).count, 2)
        // The delivered shipment's 07-03 estimate is ignored; the in-transit one's 07-05 counts.
        XCTAssertEqual(tracking["estimatedDeliveryAt"] as? String, "2026-07-05T00:00:00Z")
        XCTAssertFalse(api.requests[0].query.contains("lineItems(first: 50)"))
    }

    func testTrackingWithoutShipmentsHasAnEmptyListAndNoEstimate() async throws {
        api.replies = [byId(node(3, fulfillment: "UNFULFILLED", extra: ["fulfillments": ["nodes": [[String: Any]]()]]))]
        let tracking = try await api.orders.tracking(["orderId": "gid://shopify/Order/3"])
        XCTAssertEqual(jsonArray(tracking["fulfillments"]).count, 0)
        XCTAssertNil(tracking["estimatedDeliveryAt"])
    }

    func testShipmentStatusPrefersTheLatestEventAndFallsBackToTheFulfillmentStatus() {
        func status(_ status: String?, _ event: String?) -> String { CustomerOrders.shipmentStatus(status: status, latestEvent: event) }
        XCTAssertEqual(status("SUCCESS", "DELIVERED"), "delivered")
        XCTAssertEqual(status("SUCCESS", "PICKED_UP"), "delivered")
        XCTAssertEqual(status("SUCCESS", "OUT_FOR_DELIVERY"), "inTransit")
        XCTAssertEqual(status("SUCCESS", "ATTEMPTED_DELIVERY"), "inTransit")
        XCTAssertEqual(status("SUCCESS", "LABEL_PURCHASED"), "pending")
        XCTAssertEqual(status("SUCCESS", "READY_FOR_PICKUP"), "pending")
        XCTAssertEqual(status("SUCCESS", "FAILURE"), "failed")
        XCTAssertEqual(status("SUCCESS", nil), "inTransit")
        XCTAssertEqual(status("OPEN", nil), "pending")
        XCTAssertEqual(status("CANCELLED", nil), "failed")
        XCTAssertEqual(status("ERROR", nil), "failed")
        XCTAssertEqual(status("CANCELLED", "IN_TRANSIT"), "failed")
        XCTAssertEqual(status("FAILURE", "DELIVERED"), "failed")
        XCTAssertEqual(status(nil, nil), "unknown")
        XCTAssertEqual(status("WHAT", "WHO"), "unknown")
    }

    func testAnApiFailurePassesThroughAndAReplyWithoutCustomerIsREQUEST_FAILED() async {
        api.failure = CustomerAuth.Failure(code: "SESSION_EXPIRED", message: "gone")
        let expired = await failureCode { _ = try await api.orders.list([:]) }
        XCTAssertEqual(expired, "SESSION_EXPIRED")
        api.failure = nil
        api.replies = [[:]]
        let empty = await failureCode { _ = try await api.orders.list([:]) }
        XCTAssertEqual(empty, "REQUEST_FAILED")
    }
}
