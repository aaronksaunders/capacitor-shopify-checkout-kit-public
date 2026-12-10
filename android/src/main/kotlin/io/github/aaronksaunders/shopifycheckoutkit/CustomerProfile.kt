package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject

/**
 * The signed-in customer's profile, read from the Customer Account API: `getCustomerProfile` of
 * `src/definitions.ts`, which is the contract. iOS has the same logic in `CustomerProfile.swift`; both are
 * checked against the same expectations.
 *
 * Plain JVM code: [api] sends one GraphQL request with the customer's access token and returns its `data`
 * (see [CustomerAccount.customerApi]), so the class is unit tested without a network. A reply without a
 * customer fails `REQUEST_FAILED`; whatever [api] throws (`NOT_SIGNED_IN`, `SESSION_EXPIRED`,
 * `REQUEST_FAILED`) passes through unchanged.
 */
internal class CustomerProfileReader(
    /** Sends a GraphQL query to the Customer Account API and returns its `data`. */
    private val api: (query: String, variables: JSONObject) -> JSONObject,
) {
    /** Reads the profile and returns the JSON of `CustomerProfile`. */
    fun read(): JSONObject {
        val customer = api(QUERY, JSONObject()).optJSONObject("customer")
        val id = customer?.optStringOrNull("id")
        if (customer == null || id == null) {
            throw CustomerAuth.Failure("REQUEST_FAILED", "Profile query returned no customer.")
        }
        val email = customer.optJSONObject("emailAddress")?.text("emailAddress")
        val phone = customer.optJSONObject("phoneNumber")?.text("phoneNumber")
        val defaultAddress = customer.optJSONObject("defaultAddress")?.let(::address)
        val connection = customer.optJSONObject("addresses")
        val nodes = connection?.optJSONArray("nodes") ?: JSONArray()
        val others = (0 until nodes.length()).map { address(nodes.getJSONObject(it)) }
            .filter { defaultAddress == null || it.optString("id") != defaultAddress.optString("id") }
        val defaultOnPage = defaultAddress != null && others.size < nodes.length()
        // The default address leads, so a UI can show addresses[0] as the main one, even when it is not on the page.
        // The list never exceeds ADDRESS_LIMIT: a default from outside a full page pushes the last saved address out.
        val ordered = if (defaultAddress == null) others else listOf(defaultAddress) + others
        val saved = JSONArray()
        ordered.take(ADDRESS_LIMIT).forEach { saved.put(it) }
        // More exist when Shopify has another page, or when the default came from outside a page that is full.
        val hasMore = connection?.optJSONObject("pageInfo")?.optBoolean("hasNextPage", false) == true ||
            (defaultAddress != null && !defaultOnPage && nodes.length() >= ADDRESS_LIMIT)
        val result = JSONObject().put("id", id).put("addresses", saved)
            .put("hasMoreAddresses", hasMore)
            .put("displayName", customer.text("displayName") ?: email ?: phone ?: "")
        customer.text("firstName")?.let { result.put("firstName", it) }
        customer.text("lastName")?.let { result.put("lastName", it) }
        email?.let { result.put("email", it) }
        phone?.let { result.put("phone", it) }
        defaultAddress?.let { result.put("defaultAddress", it) }
        return result
    }

    /** The non-empty string at [key], or null when absent, JSON null or empty. */
    private fun JSONObject.text(key: String): String? = optStringOrNull(key)?.takeIf { it.isNotEmpty() }

    /** Maps an address node to the JSON of `CustomerSavedAddress`; absent and empty values are left out. */
    private fun address(node: JSONObject): JSONObject {
        val result = JSONObject().put("id", node.optString("id"))
        for (key in listOf("firstName", "lastName", "company", "address1", "address2", "city", "province", "zoneCode", "zip", "country", "countryCode")) {
            node.text(key)?.let { result.put(key, it) }
        }
        node.text("phoneNumber")?.let { result.put("phone", it) }
        return result
    }

    /** Constants of the profile query. */
    private companion object {
        /**
         * Address fields for the default and the saved addresses. `countryCode` exists from Customer
         * Account API 2026-10 (the default `apiVersion`); it replaced the deprecated `territoryCode`, so an
         * older `apiVersion` makes the profile query fail `REQUEST_FAILED`.
         */
        const val ADDRESS = "id firstName lastName company address1 address2 city province zoneCode zip country countryCode phoneNumber"

        /** Saved addresses requested; `hasMoreAddresses` reports a customer who has more. */
        const val ADDRESS_LIMIT = 20

        /** The query. `defaultAddress` is selected separately because Shopify does not say which of `addresses` it is. */
        const val QUERY =
            "{ customer { id firstName lastName displayName emailAddress { emailAddress } phoneNumber { phoneNumber } " +
                "defaultAddress { $ADDRESS } " +
                "addresses(first: $ADDRESS_LIMIT) { pageInfo { hasNextPage } nodes { $ADDRESS } } } }"
    }
}
