package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject

/**
 * The Storefront API cart mutations the customer features use: setting or clearing the cart's customer
 * (`cartBuyerIdentityUpdate`) and removing the delivery addresses that attaching copies onto it
 * (`cartDeliveryAddressesRemove`). Split from [CustomerAccount] so the session code and the cart code can
 * be read and tested apart; [CustomerAccount] owns the token and the lock and calls this while holding it.
 */
internal class CartBuyerIdentity(
    /** Store domain, API version and Storefront token the mutations are sent with. */
    private val config: CustomerAccountConfig,
    /** Sends one GraphQL request (url, headers, query, variables) and returns its `data`; see `CustomerAccount.graphQL`. */
    private val graphQL: (String, Map<String, String>, String, JSONObject) -> JSONObject,
) {
    /**
     * Runs `cartBuyerIdentityUpdate`; a `null` token removes the customer and, explicitly, the email and phone
     * (Shopify copies them from the customer onto the cart. On the test store removing the token alone cleared an
     * email set directly, but whether it clears ones copied from a customer was not tested, so they are cleared explicitly). Returns the cart with
     * `checkoutUrl`, `buyerIdentity.customer.id` and `delivery.addresses[].id`. Throws
     * `CART_UPDATE_FAILED` on user errors or a missing cart, `REQUEST_FAILED` otherwise.
     */
    fun updateBuyerIdentity(cartId: String, customerAccessToken: String?): JSONObject = cartMutation(
        CART_MUTATION, "cartBuyerIdentityUpdate",
        JSONObject().put("cartId", cartId)
            .put("buyerIdentity", buyerIdentity(customerAccessToken)),
    )

    /** The `buyerIdentity` input: the token, or for a `null` token explicit nulls for token, email and phone. */
    internal fun buyerIdentity(customerAccessToken: String?): JSONObject =
        JSONObject().put("customerAccessToken", customerAccessToken ?: JSONObject.NULL).apply {
            if (customerAccessToken == null) put("email", JSONObject.NULL).put("phone", JSONObject.NULL)
        }

    /** Runs `cartDeliveryAddressesRemove` for [addressIds]. Errors as [updateBuyerIdentity]. */
    private fun removeDeliveryAddresses(cartId: String, addressIds: List<String>) {
        cartMutation(
            REMOVE_ADDRESSES_MUTATION, "cartDeliveryAddressesRemove",
            JSONObject().put("cartId", cartId).put("addressIds", JSONArray(addressIds)),
        )
    }

    /**
     * Runs a Storefront API cart mutation and returns `data[field].cart`. Throws `CART_UPDATE_FAILED`
     * on user errors or a missing cart, `REQUEST_FAILED` otherwise.
     */
    private fun cartMutation(mutation: String, field: String, variables: JSONObject): JSONObject {
        val data = graphQL(
            "https://${config.storeDomain}/api/${config.apiVersion}/graphql.json",
            mapOf("X-Shopify-Storefront-Access-Token" to config.storefrontAccessToken),
            mutation,
            variables,
        )
        val payload = data.optJSONObject(field) ?: JSONObject()
        val userErrors = payload.optJSONArray("userErrors") ?: JSONArray()
        if (userErrors.length() > 0) {
            val messages = (0 until userErrors.length()).mapNotNull {
                userErrors.optJSONObject(it)?.optStringOrNull("message")
            }
            throw CustomerAuth.Failure("CART_UPDATE_FAILED", messages.joinToString("; "))
        }
        return payload.optJSONObject("cart") ?: throw CustomerAuth.Failure("CART_UPDATE_FAILED", "Cart not found.")
    }

    /**
     * Best effort: detaches the customer from [cartId], then removes the delivery addresses the detach
     * left. Errors are ignored; the address removal is skipped when the detach failed or the cart has none.
     */
    fun removeCustomer(cartId: String) {
        val cart = runCatching { updateBuyerIdentity(cartId, null) }.getOrNull() ?: return
        val addresses = cart.optJSONObject("delivery")?.optJSONArray("addresses") ?: JSONArray()
        val ids = (0 until addresses.length()).mapNotNull { addresses.optJSONObject(it)?.optStringOrNull("id") }
        if (ids.isNotEmpty()) runCatching { removeDeliveryAddresses(cartId, ids) }
    }

    /** The cart mutations' GraphQL text. */
    private companion object {
        /** The Storefront API mutation that sets or clears the cart's customer. */
        private const val CART_MUTATION =
            "mutation(\$cartId: ID!, \$buyerIdentity: CartBuyerIdentityInput!) { " +
                "cartBuyerIdentityUpdate(cartId: \$cartId, buyerIdentity: \$buyerIdentity) { " +
                "cart { id checkoutUrl buyerIdentity { customer { id } } delivery { addresses { id } } } " +
                "userErrors { field message code } } }"

        /** The Storefront API mutation that removes delivery addresses from the cart. */
        private const val REMOVE_ADDRESSES_MUTATION =
            "mutation(\$cartId: ID!, \$addressIds: [ID!]!) { " +
                "cartDeliveryAddressesRemove(cartId: \$cartId, addressIds: \$addressIds) { " +
                "cart { id } userErrors { field message code } } }"
    }
}
