// Unit tests for the production order fields of CustomerOrders (CustomerOrders+Mapping.swift): refunds, discounts,
// shipping method, billing address, payment, shipment events, truncation flags and cancel reasons. Fixtures and the
// scripted API are in CustomerOrdersTestSupport.swift. Mirrors the same cases in
// android/src/test/.../CustomerOrdersTest.kt: keep the two in step.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Tests of the receipt-level order fields.
final class CustomerOrdersReceiptTests: OrdersTestCase {
    // MARK: Production fields (refunds, discounts, payment, events, truncation)

    /// A detail node with everything the production fields need.
    private func richOrder() -> [String: Any] {
        let address: [String: Any] = ["name": "Bo", "address1": "2 Side", "city": "Town", "zip": "10002",
                                      "country": "United States"]
        return node(2001, extra: [
            "confirmationNumber": "XK7D2P9QA", "cancelReason": "INVENTORY", "cancelledAt": "2026-07-02T00:00:00Z",
            "edited": true, "requiresShipping": false,
            "totalRefunded": money("12.00"),
            "refunds": [
                ["id": "gid://shopify/Refund/2", "createdAt": "2026-07-03T00:00:00Z", "returnName": "#2001-R1",
                 "totalRefunded": money("7.00")],
                ["id": "gid://shopify/Refund/1", "createdAt": "2026-07-02T00:00:00Z", "returnName": NSNull(),
                 "totalRefunded": money("5.00")]
            ],
            "discountApplications": ["nodes": [
                ["__typename": "DiscountCodeApplication", "code": "WELCOME10"],
                ["__typename": "AutomaticDiscountApplication", "title": "Summer sale"],
                ["__typename": "ManualDiscountApplication", "title": "Loyalty"],
                ["__typename": "ScriptDiscountApplication", "title": "Bundle"],
                ["__typename": "DiscountCodeApplication", "code": "WELCOME10"],
                ["__typename": "SomethingNew"]
            ]],
            "shippingLine": ["title": "Standard (3-5 days)", "originalPrice": money("5.00")],
            "billingAddress": address,
            "paymentInformation": ["paymentStatus": "PARTIALLY_PAID", "totalPaidAmount": money("10.00"),
                                   "totalOutstandingAmount": money("14.50")],
            "returnInformation": ["returnableLineItems": ["nodes": [["__typename": "ReturnableLineItem"]]]],
            "lineItems": ["pageInfo": ["hasNextPage": true], "nodes": [
                ["name": "Shirt", "title": "ignored", "quantity": 1, "totalDiscount": money("2.00")],
                ["name": NSNull(), "title": "Custom fee", "quantity": 1, "totalDiscount": money("0.00")]
            ]],
            "fulfillments": ["pageInfo": ["hasNextPage": true], "nodes": [
                ["id": "gid://shopify/Fulfillment/9", "createdAt": "2026-07-01T00:00:00Z", "status": "SUCCESS",
                 "latestShipmentStatus": "OUT_FOR_DELIVERY", "isPickedUp": true, "trackingInformation": [[String: Any]](),
                 "events": ["nodes": [
                    ["status": "OUT_FOR_DELIVERY", "happenedAt": "2026-07-04T08:00:00Z"],
                    ["status": "LABEL_PURCHASED", "happenedAt": "2026-07-01T08:00:00Z"],
                    ["status": "BRAND_NEW_STATUS", "happenedAt": "2026-07-03T08:00:00Z"]
                 ]]]
            ]]
        ])
    }

    func testCancelReasonIsOnlyReportedForACancelledOrder() async throws {
        api.replies = [byId(node(8, extra: ["cancelReason": "CUSTOMER"]))]
        let live = try await api.orders.detail(["orderId": "gid://shopify/Order/8"])
        XCTAssertEqual(live["cancelled"] as? Bool, false)
        XCTAssertNil(live["cancelReason"])
    }

    func testMissingAmountsOmitTheEntryInsteadOfReportingZero() async throws {
        let bad = node(9, extra: [
            "refunds": [["id": "gid://shopify/Refund/1", "createdAt": "2026-07-02T00:00:00Z", "totalRefunded": NSNull()],
                        ["id": "gid://shopify/Refund/2", "createdAt": "2026-07-03T00:00:00Z", "totalRefunded": money("3.00")]],
            "shippingLine": ["title": "Free", "originalPrice": NSNull()],
            "paymentInformation": ["paymentStatus": "PAID", "totalPaidAmount": money("1.00"), "totalOutstandingAmount": NSNull()],
            "discountApplications": ["nodes": [["__typename": "AutomaticDiscountApplication", "title": "Sale"],
                                               ["__typename": "AutomaticDiscountApplication", "title": "  Sale "]]]])
        api.replies = [byId(bad)]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/9"])
        XCTAssertEqual(jsonArray(order["refunds"]).map { $0["id"] as? String }, ["gid://shopify/Refund/2"])
        XCTAssertNil(order["shippingMethod"])
        XCTAssertNil(order["payment"])
        XCTAssertEqual(jsonStrings(order["discounts"]), [["kind": "automatic", "title": "Sale"]])
    }

    func testDetailMapsConfirmationCancelReasonRefundsDiscountsShippingBillingAndPayment() async throws {
        api.replies = [byId(richOrder())]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/2001"])
        XCTAssertEqual(order["confirmationNumber"] as? String, "XK7D2P9QA")
        XCTAssertEqual(order["cancelReason"] as? String, "inventory")
        XCTAssertEqual(order["edited"] as? Bool, true)
        XCTAssertEqual(order["requiresShipping"] as? Bool, false)
        XCTAssertEqual(jsonObject(order["totalRefunded"])["amount"] as? String, "12.00")
        let refunds = jsonArray(order["refunds"])
        // Oldest first, whatever order Shopify answered in.
        XCTAssertEqual(refunds.map { $0["id"] as? String }, ["gid://shopify/Refund/1", "gid://shopify/Refund/2"])
        XCTAssertEqual(jsonObject(refunds[1]["amount"])["amount"] as? String, "7.00")
        XCTAssertEqual(refunds[1]["returnName"] as? String, "#2001-R1")
        XCTAssertNil(refunds[0]["returnName"])
        // Duplicates collapse and unknown kinds are dropped.
        let discounts = jsonStrings(order["discounts"])
        XCTAssertEqual(discounts, [["kind": "code", "title": "WELCOME10"], ["kind": "automatic", "title": "Summer sale"],
                                   ["kind": "manual", "title": "Loyalty"], ["kind": "script", "title": "Bundle"]])
        let method = jsonObject(order["shippingMethod"])
        XCTAssertEqual(method["title"] as? String, "Standard (3-5 days)")
        XCTAssertEqual(jsonObject(method["price"])["amount"] as? String, "5.00")
        XCTAssertEqual(jsonObject(order["billingAddress"])["address1"] as? String, "2 Side")
        let payment = jsonObject(order["payment"])
        XCTAssertEqual(payment["status"] as? String, "partiallyPaid")
        XCTAssertEqual(jsonObject(payment["paid"])["amount"] as? String, "10.00")
        XCTAssertEqual(jsonObject(payment["outstanding"])["amount"] as? String, "14.50")
        XCTAssertEqual(order["returnable"] as? Bool, true)
    }

    func testDetailLineNamePrefersNameThenTitleAndCarriesTheLineDiscount() async throws {
        api.replies = [byId(richOrder())]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/2001"])
        let lines = jsonArray(order["lineItems"])
        XCTAssertEqual(lines[0]["title"] as? String, "Shirt")
        XCTAssertEqual(lines[1]["title"] as? String, "Custom fee")
        XCTAssertEqual(jsonObject(lines[0]["totalDiscount"])["amount"] as? String, "2.00")
        // A zero discount is no discount.
        XCTAssertNil(lines[1]["totalDiscount"])
    }

    func testDetailReportsTruncationOfLinesAndShipmentsFromPageInfo() async throws {
        api.replies = [byId(richOrder()), byId(fullOrder())]
        let truncated = try await api.orders.detail(["orderId": "gid://shopify/Order/2001"])
        XCTAssertEqual(truncated["hasMoreLineItems"] as? Bool, true)
        XCTAssertEqual(truncated["hasMoreFulfillments"] as? Bool, true)
        let whole = try await api.orders.detail(["orderId": "gid://shopify/Order/1042"])
        XCTAssertEqual(whole["hasMoreLineItems"] as? Bool, false)
        XCTAssertEqual(whole["hasMoreFulfillments"] as? Bool, false)
    }

    func testShipmentsCarryPickedUpAndEventsOldestFirstWithUnknownStatusesKept() async throws {
        api.replies = [byId(richOrder())]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/2001"])
        let shipment = jsonArray(order["fulfillments"])[0]
        XCTAssertEqual(shipment["isPickedUp"] as? Bool, true)
        let events = jsonArray(shipment["events"])
        XCTAssertEqual(events.map { $0["status"] as? String }, ["labelPurchased", "unknown", "outForDelivery"])
        XCTAssertEqual(events[0]["happenedAt"] as? String, "2026-07-01T08:00:00Z")
    }

    func testTrackingReturnsTheShipmentEvents() async throws {
        api.replies = [byId(richOrder())]
        let tracking = try await api.orders.tracking(["orderId": "gid://shopify/Order/2001"])
        let shipment = jsonArray(tracking["fulfillments"])[0]
        XCTAssertEqual(jsonArray(shipment["events"]).count, 3)
    }

    func testPlainOrdersGetSafeDefaultsForTheNewFields() async throws {
        api.replies = [byId(fullOrder())]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/1042"])
        XCTAssertNil(order["confirmationNumber"])
        XCTAssertNil(order["cancelReason"])
        XCTAssertEqual((order["refunds"] as? [[String: Any]])?.count, 0)
        XCTAssertNil(order["totalRefunded"])
        XCTAssertEqual(order["discounts"] as? [[String: String]] ?? [["x": "y"]], [])
        XCTAssertNil(order["shippingMethod"])
        XCTAssertNil(order["billingAddress"])
        XCTAssertNil(order["payment"])
        XCTAssertEqual(order["edited"] as? Bool, false)
        XCTAssertEqual(order["requiresShipping"] as? Bool, true)
        XCTAssertEqual(order["returnable"] as? Bool, false)
        let shipment = jsonArray(order["fulfillments"])[0]
        XCTAssertEqual(shipment["isPickedUp"] as? Bool, false)
        XCTAssertEqual((shipment["events"] as? [[String: Any]])?.count, 0)
    }

    func testZeroRefundTotalIsAbsentAndAnUnknownCancelReasonIsOther() async throws {
        api.replies = [byId(node(5, extra: ["totalRefunded": money("0.00"), "cancelReason": "SOMETHING_NEW",
                                            "cancelledAt": "2026-07-02T00:00:00Z"]))]
        let order = try await api.orders.detail(["orderId": "gid://shopify/Order/5"])
        XCTAssertNil(order["totalRefunded"])
        XCTAssertEqual(order["cancelReason"] as? String, "other")
    }

    func testListSummaryCarriesConfirmationNumberAndCancelReason() async throws {
        api.replies = [page([node(7, cancelledAt: "2026-07-02T00:00:00Z", extra: ["confirmationNumber": "ABC", "cancelReason": "CUSTOMER"])])]
        let order = jsonArray(try await api.orders.list([:])["orders"])[0]
        XCTAssertEqual(order["confirmationNumber"] as? String, "ABC")
        XCTAssertEqual(order["cancelReason"] as? String, "customer")
    }

    func testQueriesAskForTheProductionFields() async throws {
        api.replies = [byId(richOrder()), page([node(7)])]
        _ = try await api.orders.detail(["orderId": "gid://shopify/Order/2001"])
        _ = try await api.orders.list([:])
        let detail = api.requests[0].query
        for field in ["confirmationNumber", "cancelReason", "totalRefunded", "refunds {", "discountApplications(first: 20)",
                      "shippingLine { title", "billingAddress {", "paymentInformation { paymentStatus",
                      "returnableLineItems(first: 1)", "pageInfo { hasNextPage }", "events(first: 20)", "isPickedUp",
                      "totalDiscount", "name title", "edited", "requiresShipping"] {
            XCTAssertTrue(detail.contains(field), "detail query lacks \(field)")
        }
        XCTAssertTrue(api.requests[1].query.contains("confirmationNumber cancelReason"))
    }
}
