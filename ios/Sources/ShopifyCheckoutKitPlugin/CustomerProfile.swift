import Foundation

/// The signed-in customer's profile, read from the Customer Account API: `getCustomerProfile` of
/// `src/definitions.ts`, which is the contract. Android has the same logic in `CustomerProfile.kt`; both are checked
/// against the same expectations (see `CustomerProfileTests`).
///
/// `api` sends one GraphQL request with the customer's access token and returns its `data` (see
/// `CustomerAccount.customerApi`), so the struct is unit tested without a network. A reply without a customer fails
/// `REQUEST_FAILED`; whatever `api` throws (`NOT_SIGNED_IN`, `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through.
struct CustomerProfileReader {
    /// Sends a GraphQL query to the Customer Account API and returns its `data`.
    let api: @Sendable (_ query: String, _ variables: [String: Any]) async throws -> [String: Any]

    /// Saved addresses requested; `hasMoreAddresses` reports a customer who has more.
    static let addressLimit = 20

    /// The address fields selected for the default and the saved addresses.
    private static let addressSelection =
        "id firstName lastName company address1 address2 city province zoneCode zip country countryCode phoneNumber"

    /// The query. `defaultAddress` is selected separately because Shopify does not say which of `addresses` it is
    /// by position.
    private static let query =
        "{ customer { id firstName lastName displayName emailAddress { emailAddress } phoneNumber { phoneNumber } "
        + "defaultAddress { \(addressSelection) } "
        + "addresses(first: \(addressLimit)) { pageInfo { hasNextPage } nodes { \(addressSelection) } } } }"

    /// Reads the profile and returns the JSON of `CustomerProfile`.
    func read() async throws -> [String: Any] {
        let data = try await api(Self.query, [:])
        guard let customer = data["customer"] as? [String: Any], let id = customer["id"] as? String else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Profile query returned no customer.")
        }
        let email = (customer["emailAddress"] as? [String: Any])?["emailAddress"] as? String
        let phone = (customer["phoneNumber"] as? [String: Any])?["phoneNumber"] as? String
        let defaultAddress = (customer["defaultAddress"] as? [String: Any]).map(Self.address)
        let addresses = customer["addresses"] as? [String: Any]
        var saved = (addresses?["nodes"] as? [[String: Any]] ?? []).map(Self.address)
        var hasMore = (addresses?["pageInfo"] as? [String: Any])?["hasNextPage"] as? Bool ?? false
        // The default address first, so a UI can show `addresses[0]` as the main one. A default that is not on the
        // page is added in front and, when that would pass the limit, the last saved address is dropped (then there
        // are more addresses than were returned).
        if let defaultAddress, let defaultId = defaultAddress["id"] as? String {
            if let index = saved.firstIndex(where: { $0["id"] as? String == defaultId }) {
                saved.insert(saved.remove(at: index), at: 0)
            } else {
                saved.insert(defaultAddress, at: 0)
                if saved.count > Self.addressLimit {
                    saved.removeLast()
                    hasMore = true
                }
            }
        }
        var result: [String: Any] = [
            "id": id, "addresses": saved,
            "hasMoreAddresses": hasMore,
            "displayName": Self.displayName(customer, email: email, phone: phone)
        ]
        result["firstName"] = customer["firstName"] as? String
        result["lastName"] = customer["lastName"] as? String
        result["email"] = email
        result["phone"] = phone
        result["defaultAddress"] = defaultAddress
        return result
    }

    /// Shopify's display name, else the email, else the phone number, else an empty string.
    private static func displayName(_ customer: [String: Any], email: String?, phone: String?) -> String {
        for candidate in [customer["displayName"] as? String, email, phone] {
            if let candidate, !candidate.isEmpty { return candidate }
        }
        return ""
    }

    /// Maps an address node to the JSON of `CustomerSavedAddress`; absent values are left out.
    private static func address(_ node: [String: Any]) -> [String: Any] {
        var result: [String: Any] = ["id": node["id"] as? String ?? ""]
        for key in ["firstName", "lastName", "company", "address1", "address2", "city", "province", "zoneCode", "zip",
                    "country", "countryCode"] {
            if let value = node[key] as? String, !value.isEmpty { result[key] = value }
        }
        if let phone = node["phoneNumber"] as? String, !phone.isEmpty { result["phone"] = phone }
        return result
    }
}
