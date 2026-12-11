// Unit tests for `deleteCustomerAddress` and `setDefaultCustomerAddress` (CustomerAddresses.swift): input
// validation, the two mutations sent, the mapping of Shopify's userErrors to reject codes, and the refreshed profile
// returned after a successful write. The Customer Account API is a scripted closure, so nothing touches the network.
// Mirrors android/src/test/.../CustomerAddressesTest.kt: keep the two in step.
//
// Run: `node ios/scripts/verify-ios.mjs test`, or `xcodebuild test -scheme CapacitorShopifyCheckoutKit
// -destination 'platform=iOS Simulator,name=<sim>'`.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Tests of `CustomerAddressWriter`.
final class CustomerAddressTests: XCTestCase {
    /// An address id Shopify would return.
    private let firstId = "gid://shopify/CustomerAddress/1"
    /// Another address id.
    private let secondId = "gid://shopify/CustomerAddress/2"

    /// A recording, scripted Customer Account API: the first call is the mutation, the second the profile read.
    private final class Script: @unchecked Sendable {
        /// What `api` answers with, in order.
        var replies: [[String: Any]]
        /// The queries and variables received.
        var requests: [(query: String, variables: [String: Any])] = []

        /// Scripts `replies`.
        init(_ replies: [[String: Any]]) { self.replies = replies }

        /// The closure handed to the writer.
        var api: @Sendable (String, [String: Any]) async throws -> [String: Any] {
            { [self] query, variables in
                requests.append((query, variables))
                return replies.isEmpty ? [:] : replies.removeFirst()
            }
        }
    }

    /// A `customer` reply for the profile read after a write: `ids` are the saved addresses, `defaultId` the default.
    private func profile(ids: [String], defaultId: String) -> [String: Any] {
        func node(_ id: String) -> [String: Any] { ["id": id, "city": "Town"] }
        let customer: [String: Any] = [
            "id": "gid://shopify/Customer/1", "displayName": "Ada",
            "defaultAddress": node(defaultId),
            "addresses": ["pageInfo": ["hasNextPage": false], "nodes": ids.map(node)]
        ]
        return ["customer": customer]
    }

    /// A mutation reply with the given userErrors.
    private func mutation(_ name: String, payload: [String: Any] = [:], errors: [[String: Any]] = []) -> [String: Any] {
        var body = payload
        body["userErrors"] = errors
        return [name: body]
    }

    /// Asserts that `block` throws a `CustomerAuth.Failure` with `code`.
    private func assertFails(_ code: String, _ block: () async throws -> Any, file: StaticString = #filePath,
                             line: UInt = #line) async {
        do {
            _ = try await block()
            XCTFail("expected \(code)", file: file, line: line)
        } catch let failure as CustomerAuth.Failure {
            XCTAssertEqual(failure.code, code, file: file, line: line)
        } catch {
            XCTFail("unexpected error \(error)", file: file, line: line)
        }
    }

    func testDeleteSendsTheMutationAndReturnsTheRefreshedProfile() async throws {
        let script = Script([mutation("customerAddressDelete", payload: ["deletedAddressId": firstId]),
                             profile(ids: [secondId], defaultId: secondId)])
        let result = try await CustomerAddressWriter(api: script.api).delete(addressId: firstId)
        XCTAssertTrue(script.requests[0].query.contains("customerAddressDelete(addressId: $id)"))
        XCTAssertEqual(script.requests[0].variables["id"] as? String, firstId)
        XCTAssertEqual(jsonArray(result["addresses"]).map { $0["id"] as? String }, [secondId])
        XCTAssertEqual(script.requests.count, 2)
    }

    func testSetDefaultSendsTheMutationAndReturnsTheProfileWithTheNewDefaultFirst() async throws {
        let script = Script([mutation("customerAddressUpdate", payload: ["customerAddress": ["id": secondId]]),
                             profile(ids: [firstId, secondId], defaultId: secondId)])
        let result = try await CustomerAddressWriter(api: script.api).setDefault(addressId: secondId)
        XCTAssertTrue(script.requests[0].query.contains("customerAddressUpdate(addressId: $id, defaultAddress: true)"))
        XCTAssertEqual(script.requests[0].variables["id"] as? String, secondId)
        XCTAssertEqual(jsonObject(result["defaultAddress"])["id"] as? String, secondId)
        XCTAssertEqual(jsonArray(result["addresses"]).map { $0["id"] as? String }, [secondId, firstId])
    }

    func testTheAddressIdIsTrimmedAndTheTrimmedValueIsSent() async throws {
        let script = Script([mutation("customerAddressDelete", payload: ["deletedAddressId": firstId]),
                             profile(ids: [secondId], defaultId: secondId)])
        _ = try await CustomerAddressWriter(api: script.api).delete(addressId: "  \(firstId)\n")
        XCTAssertEqual(script.requests[0].variables["id"] as? String, firstId)
    }

    func testABadAddressIdIsInvalidOptionsAndNothingIsSent() async {
        let script = Script([])
        let writer = CustomerAddressWriter(api: script.api)
        for bad in ["", "   ", "gid://shopify/Order/1", "1", "gid://shopify/CustomerAddress/"] {
            await assertFails("INVALID_OPTIONS") { try await writer.delete(addressId: bad) }
            await assertFails("INVALID_OPTIONS") { try await writer.setDefault(addressId: bad) }
        }
        XCTAssertTrue(script.requests.isEmpty)
    }

    func testAnUnknownAddressIsAddressNotFound() async {
        let missing = mutation("customerAddressDelete", errors: [
            ["field": ["addressId"], "message": "Address does not exist", "code": "ADDRESS_ID_DOES_NOT_EXIST"]])
        let writer = CustomerAddressWriter(api: Script([missing]).api)
        await assertFails("ADDRESS_NOT_FOUND") { try await writer.delete(addressId: firstId) }
        let missingUpdate = mutation("customerAddressUpdate", errors: [
            ["field": ["addressId"], "message": "Address does not exist", "code": "ADDRESS_ID_DOES_NOT_EXIST"]])
        let updater = CustomerAddressWriter(api: Script([missingUpdate]).api)
        await assertFails("ADDRESS_NOT_FOUND") { try await updater.setDefault(addressId: firstId) }
    }

    func testDeletingTheDefaultAddressIsDefaultAddressDelete() async {
        let refused = mutation("customerAddressDelete", errors: [
            ["field": ["addressId"], "message": "Cannot delete the default address",
             "code": "DELETING_CUSTOMER_DEFAULT_ADDRESS_NOT_ALLOWED"]])
        let writer = CustomerAddressWriter(api: Script([refused]).api)
        await assertFails("DEFAULT_ADDRESS_DELETE") { try await writer.delete(addressId: firstId) }
    }

    func testAnyOtherUserErrorIsRequestFailedWithItsMessage() async {
        let other = mutation("customerAddressUpdate", errors: [["message": "Something else", "code": "INVALID"]])
        let writer = CustomerAddressWriter(api: Script([other]).api)
        do {
            _ = try await writer.setDefault(addressId: firstId)
            XCTFail("expected a failure")
        } catch let failure as CustomerAuth.Failure {
            XCTAssertEqual(failure.code, "REQUEST_FAILED")
            XCTAssertTrue(failure.message.contains("Something else"))
        } catch {
            XCTFail("unexpected error \(error)")
        }
    }

    func testAReplyWithoutThePayloadIsRequestFailedAndNoProfileIsRead() async {
        let script = Script([[:]])
        let writer = CustomerAddressWriter(api: script.api)
        await assertFails("REQUEST_FAILED") { try await writer.delete(addressId: firstId) }
        XCTAssertEqual(script.requests.count, 1)
    }

    func testAnApiFailurePassesThrough() async {
        let writer = CustomerAddressWriter { _, _ in throw CustomerAuth.Failure(code: "SESSION_EXPIRED", message: "expired") }
        await assertFails("SESSION_EXPIRED") { try await writer.delete(addressId: firstId) }
    }
}
