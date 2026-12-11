// Unit tests for `getCustomerProfile` (CustomerProfile.swift): the query, the mapping of Shopify's customer JSON
// (names, email, phone, default address first, truncation of saved addresses) and the failure when the reply has no
// customer. The Customer Account API is a scripted closure, so nothing touches the network. Mirrors
// android/src/test/.../CustomerProfileTest.kt: keep the two in step.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Tests of `CustomerProfileReader`.
final class CustomerProfileTests: XCTestCase {
    /// A saved address as Shopify returns it.
    private func address(_ id: String, city: String = "Town") -> [String: Any] {
        ["id": id, "firstName": "Ada", "lastName": "Lovelace", "company": NSNull(), "address1": "1 Main",
         "address2": NSNull(), "city": city, "province": "Iowa", "zoneCode": "IA", "zip": "51503",
         "country": "United States", "countryCode": "US", "phoneNumber": "+15551234567"]
    }

    /// A `customer` reply; `extra` overrides fields.
    private func reply(extra: [String: Any] = [:]) -> [String: Any] {
        var customer: [String: Any] = [
            "id": "gid://shopify/Customer/1", "firstName": "Ada", "lastName": "Lovelace", "displayName": "Ada Lovelace",
            "emailAddress": ["emailAddress": "ada@example.com"], "phoneNumber": ["phoneNumber": "+15551234567"],
            "defaultAddress": address("gid://shopify/CustomerAddress/2"),
            "addresses": ["pageInfo": ["hasNextPage": false], "nodes": [
                address("gid://shopify/CustomerAddress/1", city: "Other"), address("gid://shopify/CustomerAddress/2")
            ]]
        ]
        for (key, value) in extra { customer[key] = value }
        return ["customer": customer]
    }

    /// The reader over one scripted reply, recording the query.
    private func reader(_ data: [String: Any], queries: Box? = nil) -> CustomerProfileReader {
        CustomerProfileReader { query, _ in
            queries?.value = query
            return data
        }
    }

    /// A mutable cell for the closure above.
    private final class Box: @unchecked Sendable {
        /// The last query.
        var value = ""
    }

    func testMapsNamesEmailPhoneAndPutsTheDefaultAddressFirst() async throws {
        let profile = try await reader(reply()).read()
        XCTAssertEqual(profile["id"] as? String, "gid://shopify/Customer/1")
        XCTAssertEqual(profile["firstName"] as? String, "Ada")
        XCTAssertEqual(profile["displayName"] as? String, "Ada Lovelace")
        XCTAssertEqual(profile["email"] as? String, "ada@example.com")
        XCTAssertEqual(profile["phone"] as? String, "+15551234567")
        XCTAssertEqual(jsonObject(profile["defaultAddress"])["id"] as? String, "gid://shopify/CustomerAddress/2")
        let addresses = jsonArray(profile["addresses"])
        XCTAssertEqual(addresses.map { $0["id"] as? String }, ["gid://shopify/CustomerAddress/2", "gid://shopify/CustomerAddress/1"])
        XCTAssertEqual(addresses[0]["zoneCode"] as? String, "IA")
        XCTAssertEqual(addresses[0]["countryCode"] as? String, "US")
        XCTAssertEqual(addresses[0]["phone"] as? String, "+15551234567")
        XCTAssertNil(addresses[0]["company"])
        XCTAssertEqual(profile["hasMoreAddresses"] as? Bool, false)
    }

    func testReportsMoreAddressesAndToleratesAMissingDefault() async throws {
        let data = reply(extra: ["defaultAddress": NSNull(), "emailAddress": NSNull(), "phoneNumber": NSNull(),
                                 "addresses": ["pageInfo": ["hasNextPage": true], "nodes": [address("gid://shopify/CustomerAddress/9")]]])
        let profile = try await reader(data).read()
        XCTAssertNil(profile["defaultAddress"])
        XCTAssertNil(profile["email"])
        XCTAssertNil(profile["phone"])
        XCTAssertEqual(profile["hasMoreAddresses"] as? Bool, true)
        XCTAssertEqual(jsonArray(profile["addresses"]).count, 1)
    }

    func testADefaultAddressOutsideTheFirstPageStaysFirstAndTheListStaysAtTwenty() async throws {
        let page = (1...20).map { address("gid://shopify/CustomerAddress/\($0)") }
        let outside = address("gid://shopify/CustomerAddress/99", city: "Default")
        let full = reply(extra: ["defaultAddress": outside, "addresses": ["pageInfo": ["hasNextPage": false], "nodes": page]])
        let profile = try await reader(full).read()
        let addresses = jsonArray(profile["addresses"])
        XCTAssertEqual(addresses.count, 20)
        XCTAssertEqual(addresses[0]["id"] as? String, "gid://shopify/CustomerAddress/99")
        XCTAssertEqual(addresses[19]["id"] as? String, "gid://shopify/CustomerAddress/19")
        XCTAssertEqual(profile["hasMoreAddresses"] as? Bool, true, "the 20th saved address was dropped")
        // A short page keeps everything, and a default on the page is only moved.
        let short = reply(extra: ["defaultAddress": outside, "addresses": ["pageInfo": ["hasNextPage": false], "nodes": [page[0]]]])
        let shortProfile = try await reader(short).read()
        XCTAssertEqual(jsonArray(shortProfile["addresses"]).count, 2)
        XCTAssertEqual(shortProfile["hasMoreAddresses"] as? Bool, false)
    }

    func testDisplayNameFallsBackToTheEmailThenEmpty() async throws {
        let noName = reply(extra: ["displayName": NSNull(), "firstName": NSNull(), "lastName": NSNull()])
        let named = try await reader(noName).read()
        XCTAssertEqual(named["displayName"] as? String, "ada@example.com")
        let nothing = reply(extra: ["displayName": NSNull(), "emailAddress": NSNull(), "phoneNumber": NSNull()])
        let unnamed = try await reader(nothing).read()
        XCTAssertEqual(unnamed["displayName"] as? String, "")
    }

    func testAskForTwentyAddressesWithPageInfo() async throws {
        let queries = Box()
        _ = try await reader(reply(), queries: queries).read()
        for field in ["addresses(first: 20)", "pageInfo { hasNextPage }", "defaultAddress", "phoneNumber { phoneNumber }",
                      "emailAddress { emailAddress }", "displayName", "zoneCode", "countryCode"] {
            XCTAssertTrue(queries.value.contains(field), "profile query lacks \(field)")
        }
    }

    func testAReplyWithoutACustomerIsREQUEST_FAILED() async {
        do {
            _ = try await reader([:]).read()
            XCTFail("expected a failure")
        } catch let failure as CustomerAuth.Failure {
            XCTAssertEqual(failure.code, "REQUEST_FAILED")
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}
