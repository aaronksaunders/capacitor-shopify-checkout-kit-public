package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONObject

/**
 * Writes to the signed-in customer's saved addresses: `deleteCustomerAddress` and `setDefaultCustomerAddress` of
 * `src/definitions.ts`, which is the contract. iOS has the same logic in `CustomerAddresses.swift`; both are checked
 * against the same expectations.
 *
 * Plain JVM code: [api] sends one GraphQL request with the customer's access token and returns its `data` (see
 * [CustomerAccount.customerApi]), so the class is unit tested without a network. Both calls validate the ID before
 * sending anything, send one mutation, map Shopify's `userErrors` to reject codes and, on success, answer with the
 * refreshed profile from [CustomerProfileReader]. Both mutations need the `customer_write_customers` permission; a
 * store that refuses surfaces as `REQUEST_FAILED` with Shopify's message. Whatever [api] throws (`NOT_SIGNED_IN`,
 * `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through unchanged.
 */
internal class CustomerAddressWriter(
    /** Sends a GraphQL query or mutation to the Customer Account API and returns its `data`. */
    private val api: (query: String, variables: JSONObject) -> JSONObject,
) {
    /**
     * Deletes the saved address [addressId] and returns the refreshed profile JSON. Rejects `INVALID_OPTIONS` for a
     * bad ID, `ADDRESS_NOT_FOUND` for an address the customer does not have and `DEFAULT_ADDRESS_DELETE` for the
     * default address, which Shopify does not allow to be deleted.
     */
    fun delete(addressId: String): JSONObject = write(DELETE, "customerAddressDelete", addressId)

    /**
     * Makes the saved address [addressId] the default and returns the refreshed profile JSON. Rejects
     * `INVALID_OPTIONS` for a bad ID and `ADDRESS_NOT_FOUND` for an address the customer does not have.
     */
    fun setDefault(addressId: String): JSONObject = write(SET_DEFAULT, "customerAddressUpdate", addressId)

    /**
     * Sends [mutation] for [addressId], checks the [field] payload's `userErrors` and reads the profile. The
     * profile is read only after a successful write, so a refused write never costs a second request.
     */
    private fun write(mutation: String, field: String, addressId: String): JSONObject {
        if (!addressId.trim().startsWith(ADDRESS_PREFIX) || addressId.trim().length == ADDRESS_PREFIX.length) {
            throw CustomerAuth.Failure("INVALID_OPTIONS", "addressId must be a gid://shopify/CustomerAddress/... ID.")
        }
        val payload = api(mutation, JSONObject().put("id", addressId.trim())).optJSONObject(field)
            ?: throw CustomerAuth.Failure("REQUEST_FAILED", "The address request returned no result.")
        val errors = payload.optJSONArray("userErrors")
        if (errors != null && errors.length() > 0) {
            val error = errors.optJSONObject(0) ?: JSONObject()
            // optStringOrNull, not optString: on Android a JSON null reads as the text "null" with optString.
            val message = error.optStringOrNull("message") ?: "The address request was refused."
            throw when (error.optStringOrNull("code")) {
                "ADDRESS_ID_DOES_NOT_EXIST" -> CustomerAuth.Failure("ADDRESS_NOT_FOUND", message)
                "DELETING_CUSTOMER_DEFAULT_ADDRESS_NOT_ALLOWED" -> CustomerAuth.Failure("DEFAULT_ADDRESS_DELETE", message)
                else -> CustomerAuth.Failure("REQUEST_FAILED", message)
            }
        }
        return CustomerProfileReader(api).read()
    }

    /** Constants of the address mutations. */
    private companion object {
        /** Every saved address's global ID starts with this. */
        const val ADDRESS_PREFIX = "gid://shopify/CustomerAddress/"

        /** `customerAddressDelete`; `userErrors` carry the reason when nothing was deleted. */
        const val DELETE = "mutation(\$id: ID!) { customerAddressDelete(addressId: \$id) " +
            "{ deletedAddressId userErrors { field message code } } }"

        /** `customerAddressUpdate` with `defaultAddress: true` and no field changes. */
        const val SET_DEFAULT = "mutation(\$id: ID!) { customerAddressUpdate(addressId: \$id, defaultAddress: true) " +
            "{ customerAddress { id } userErrors { field message code } } }"
    }
}
