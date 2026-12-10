import Foundation

/// Deletes a saved address or makes it the default: `deleteCustomerAddress` and `setDefaultCustomerAddress` of
/// `src/definitions.ts`, which is the contract. Android has the same logic in `CustomerAddresses.kt`; both are
/// checked against the same expectations (see `CustomerAddressTests`).
///
/// `api` sends one GraphQL request with the customer's access token and returns its `data` (see
/// `CustomerAccount.customerApi`), so the struct is unit tested without a network. Both calls need the
/// `customer_write_customers` permission; without it Shopify answers with an access error, which `api` throws as
/// `REQUEST_FAILED`. After a successful write the profile is read again and returned, so the caller never has to
/// patch its own copy.
struct CustomerAddressWriter {
    /// Sends a GraphQL query or mutation to the Customer Account API and returns its `data`.
    let api: @Sendable (_ query: String, _ variables: [String: Any]) async throws -> [String: Any]

    /// What every address id starts with; anything else is `INVALID_OPTIONS` before a request is made.
    static let idPrefix = "gid://shopify/CustomerAddress/"

    /// The delete mutation. Shopify refuses it for the default address.
    private static let deleteMutation =
        "mutation($id: ID!) { customerAddressDelete(addressId: $id) { deletedAddressId userErrors { field message code } } }"

    /// The make-default mutation: an update that changes nothing but the default flag.
    private static let setDefaultMutation =
        "mutation($id: ID!) { customerAddressUpdate(addressId: $id, defaultAddress: true) "
        + "{ customerAddress { id } userErrors { field message code } } }"

    /// Deletes `addressId` and returns the refreshed profile JSON. Rejects `INVALID_OPTIONS` for a bad id,
    /// `ADDRESS_NOT_FOUND`, `DEFAULT_ADDRESS_DELETE` for the default address, or `REQUEST_FAILED`.
    func delete(addressId: String) async throws -> [String: Any] {
        try await write(Self.deleteMutation, field: "customerAddressDelete", addressId: addressId)
    }

    /// Makes `addressId` the default and returns the refreshed profile JSON. Rejects like `delete` except for
    /// `DEFAULT_ADDRESS_DELETE`; making the current default the default again succeeds.
    func setDefault(addressId: String) async throws -> [String: Any] {
        try await write(Self.setDefaultMutation, field: "customerAddressUpdate", addressId: addressId)
    }

    /// Validates the id, sends `mutation`, maps its `userErrors` and reads the profile again.
    private func write(_ mutation: String, field: String, addressId: String) async throws -> [String: Any] {
        let id = addressId.trimmingCharacters(in: .whitespacesAndNewlines)
        guard id.hasPrefix(Self.idPrefix), id.count > Self.idPrefix.count else {
            throw CustomerAuth.Failure(code: "INVALID_OPTIONS", message: "addressId must be a customer address ID.")
        }
        let data = try await api(mutation, ["id": id])
        guard let payload = data[field] as? [String: Any] else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Address request returned no result.")
        }
        if let error = (payload["userErrors"] as? [[String: Any]])?.first { throw Self.failure(error) }
        return try await CustomerProfileReader(api: api).read()
    }

    /// The failure for one of Shopify's `userErrors`: a missing address and the refused default delete get their
    /// own codes, anything else is `REQUEST_FAILED` with Shopify's message.
    private static func failure(_ error: [String: Any]) -> CustomerAuth.Failure {
        let message = error["message"] as? String ?? "Shopify refused the address change."
        switch error["code"] as? String {
        case "ADDRESS_ID_DOES_NOT_EXIST": return CustomerAuth.Failure(code: "ADDRESS_NOT_FOUND", message: message)
        case "DELETING_CUSTOMER_DEFAULT_ADDRESS_NOT_ALLOWED":
            return CustomerAuth.Failure(code: "DEFAULT_ADDRESS_DELETE", message: message)
        default: return CustomerAuth.Failure(code: "REQUEST_FAILED", message: message)
        }
    }
}
