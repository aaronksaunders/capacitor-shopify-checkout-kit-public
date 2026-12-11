package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import kotlin.math.floor

/**
 * The cart `presentCart` has created and is about to present. When attaching failed this is the second,
 * anonymous cart, not the one the attach was tried on.
 */
internal data class PreparedCartCheckout(
    /** GID of the new cart; the plugin passes it to the pending checkout record, as `present` does with `cartId`. */
    val cartId: String,
    /** URL to present: the one attaching returned when [customerAttached], else the new cart's. */
    val checkoutUrl: String,
    /** Whether the signed-in customer was attached. */
    val customerAttached: Boolean,
    /** The `linkAction` option as given (mapped with [CheckoutKitMapping.linkAction]), or `null` when absent. */
    val linkAction: String?,
    /** ID of the customer who was signed in when the cart was attached; `null` unless [customerAttached]. */
    val customerId: String? = null,
) {
    /**
     * The last step before presentation, on the main thread: calls [present], unless the customer was attached and
     * [signedInCustomerId] (who is signed in now) is no longer that customer, for example after a sign-out that ran
     * once attaching had succeeded. Then nothing is presented (so nothing is recorded as pending), [removeCustomer]
     * is called with the cart ID (best effort, must not block) and [reject] with `NOT_SIGNED_IN`.
     */
    fun presentIfStillSignedIn(
        signedInCustomerId: String?,
        removeCustomer: (String) -> Unit,
        reject: (CustomerAuth.Failure) -> Unit,
        present: () -> Unit,
    ) {
        if (customerAttached && (customerId == null || customerId != signedInCustomerId)) {
            removeCustomer(cartId)
            reject(CustomerAuth.Failure("NOT_SIGNED_IN", "The customer signed out before checkout was presented."))
        } else {
            present()
        }
    }

    /** The JavaScript `PresentCartResult`: `{presented, cartId, checkoutUrl, customerAttached}`. */
    fun result(presented: Boolean): JSONObject = JSONObject()
        .put("presented", presented)
        .put("cartId", cartId)
        .put("checkoutUrl", checkoutUrl)
        .put("customerAttached", customerAttached)
}

/**
 * Everything `presentCart` does before presenting: validate, create the cart, attach the customer. Kept free of
 * Capacitor and the activity so it runs in JVM tests (see PresentCartTest); presenting stays in the plugin, which
 * does it as `present` does. Contract: `presentCart` in `src/definitions.ts` (iOS: `CartCheckout`).
 */
internal class CartCheckout(
    /** Network transport for `cartCreate`. */
    private val http: CustomerHttp = UrlConnectionHttp,
    /** ID of the customer signed in right now, or `null` ([CustomerAccount.signedInCustomerId]). */
    private val signedInCustomerId: () -> String? = { null },
    /**
     * Attaches the signed-in customer to a cart and returns at least `checkoutUrl` ([CustomerAccount.attach]);
     * `null` when customer accounts are not configured, or are configured for a different store than the cart's
     * (see [attachesCustomer]), so the customer's access token is never sent to another store.
     */
    private val attach: ((String) -> JSONObject)? = null,
) {
    /**
     * Validates [options] (`INVALID_OPTIONS`: `lines` missing or empty, a `merchandiseId` that is not
     * `gid://shopify/ProductVariant/<digits>`, a `quantity` that is not a whole number from 1 to 2147483647), then checks
     * [config] (`NOT_CONFIGURED` when `null`), with no request in either case.
     *
     * Then POSTs `cartCreate` to the Storefront API of [config] with variables `{input: {lines}}`. Throws
     * `REQUEST_FAILED` (transport error, non-2xx, GraphQL `errors`, unreadable body) or `CART_UPDATE_FAILED`
     * (`userErrors`; no cart, cart `id` or `checkoutUrl`; or a cart whose `totalQuantity` is 0, which is how
     * Shopify answers when nothing is in stock, with the messages of `warnings`). A cart with only some of the
     * units is used as it is.
     *
     * Then, unless `attachCustomer` is false or [attach] is `null`, notes who is signed in, calls [attach] with the
     * new cart's ID and uses the `checkoutUrl` it returns. If it throws, or returns no `checkoutUrl`, that cart is
     * abandoned, because it may carry the customer anyway (Shopify can apply the change and the reply get lost). A
     * second `cartCreate` makes a fresh cart, which is returned with `customerAttached` false. Attaching itself
     * never fails the call, but a failed second `cartCreate` throws as the first one does. Blocks on the network,
     * so call it off the main thread.
     */
    fun prepare(options: JSONObject, config: StorefrontConfig?): PreparedCartCheckout {
        val lines = lines(options.opt("lines"))
        config ?: throw CustomerAuth.Failure("NOT_CONFIGURED", "Call configureStorefront or configureCustomerAccounts first.")
        val linkAction = options.opt("linkAction") as? String
        val (cartId, cartUrl) = createCart(lines, config)
        val attachCart = attach?.takeIf { options.opt("attachCustomer") != false }
            ?: return PreparedCartCheckout(cartId, cartUrl, customerAttached = false, linkAction = linkAction)
        // Read before attaching, so a sign-out from here on is noticed by `presentIfStillSignedIn`.
        val customerId = signedInCustomerId()
        // Every exception is swallowed on purpose: the buyer can still check out anonymously.
        val attachedUrl = runCatchingException { attachCart(cartId).optStringOrNull("checkoutUrl") }
            ?.takeIf { it.isNotEmpty() }
        if (attachedUrl != null) {
            return PreparedCartCheckout(cartId, attachedUrl, customerAttached = true, linkAction = linkAction, customerId = customerId)
        }
        val (freshId, freshUrl) = createCart(lines, config)
        return PreparedCartCheckout(freshId, freshUrl, customerAttached = false, linkAction = linkAction)
    }

    /** [block]'s result, or `null` when it threw an [Exception]; an [Error] still propagates. */
    private fun <T> runCatchingException(block: () -> T): T? = try {
        block()
    } catch (_: Exception) {
        null
    }

    /** The `lines` to send, holding only `merchandiseId` and `quantity`; throws `INVALID_OPTIONS`. */
    private fun lines(value: Any?): JSONArray {
        val lines = value as? JSONArray
        if (lines == null || lines.length() == 0) throw invalid("lines must be a non-empty array.")
        return JSONArray(
            (0 until lines.length()).map { index ->
                val line = lines.optJSONObject(index)
                val merchandiseId = (line?.opt("merchandiseId") as? String)?.takeIf(VARIANT_ID::matches)
                    ?: throw invalid("merchandiseId must be gid://shopify/ProductVariant/<digits>.")
                // `opt` and a cast, because `optInt` would accept the string "1" and truncate 1.5.
                val quantity = (line.opt("quantity") as? Number)?.toDouble()
                    ?.takeIf { it >= 1 && it <= MAX_QUANTITY && it == floor(it) }
                    ?: throw invalid("quantity must be a whole number from 1 to $MAX_QUANTITY.")
                JSONObject().put("merchandiseId", merchandiseId).put("quantity", quantity.toLong())
            },
        )
    }

    /** An `INVALID_OPTIONS` failure. */
    private fun invalid(message: String) = CustomerAuth.Failure("INVALID_OPTIONS", message)

    /**
     * Runs `cartCreate` and returns the new cart's ID and checkout URL. Throws `REQUEST_FAILED` or
     * `CART_UPDATE_FAILED` as described on [prepare].
     */
    private fun createCart(lines: JSONArray, config: StorefrontConfig): Pair<String, String> {
        val body = JSONObject()
            .put("query", CART_CREATE_MUTATION)
            .put("variables", JSONObject().put("input", JSONObject().put("lines", lines)))
            .toString()
        val reply = try {
            http.send(
                "POST",
                "https://${config.storeDomain}/api/${config.apiVersion}/graphql.json",
                mapOf(
                    "Content-Type" to "application/json",
                    "Accept" to "application/json",
                    "X-Shopify-Storefront-Access-Token" to config.storefrontAccessToken,
                ),
                body,
            )
        } catch (error: Exception) {
            throw CustomerAuth.Failure("REQUEST_FAILED", error.toString())
        }
        val json = runCatching { JSONObject(reply.body) }.getOrDefault(JSONObject())
        val errors = json.optJSONArray("errors")
        if (errors != null && errors.length() > 0) {
            throw CustomerAuth.Failure("REQUEST_FAILED", "GraphQL error: ${messages(errors)}")
        }
        val data = json.optJSONObject("data")
        if (reply.status !in 200..299 || data == null) {
            throw CustomerAuth.Failure("REQUEST_FAILED", "cartCreate failed: HTTP ${reply.status}")
        }
        val payload = data.optJSONObject("cartCreate")
        val userErrors = payload?.optJSONArray("userErrors")
        if (userErrors != null && userErrors.length() > 0) {
            throw CustomerAuth.Failure("CART_UPDATE_FAILED", messages(userErrors))
        }
        val cart = payload?.optJSONObject("cart")
        val id = cart?.optStringOrNull("id")?.takeIf { it.isNotEmpty() }
        val checkoutUrl = cart?.optStringOrNull("checkoutUrl")?.takeIf { it.isNotEmpty() }
        if (id == null || checkoutUrl == null) {
            throw CustomerAuth.Failure("CART_UPDATE_FAILED", "cartCreate returned no cart with an id and checkoutUrl.")
        }
        // Missing stock is not a user error: the cart comes back, holding nothing.
        if ((cart.opt("totalQuantity") as? Number)?.toInt() == 0) {
            val reasons = payload.optJSONArray("warnings")?.let(::messages).orEmpty()
            throw CustomerAuth.Failure("CART_UPDATE_FAILED", reasons.ifEmpty { "cartCreate returned an empty cart." })
        }
        return id to checkoutUrl
    }

    /** The `message`s of GraphQL errors, user errors or cart warnings, joined. */
    private fun messages(errors: JSONArray): String =
        (0 until errors.length()).mapNotNull { errors.optJSONObject(it)?.optStringOrNull("message") }.joinToString("; ")

    /** The store check, the accepted input and the mutation. */
    companion object {
        /**
         * Whether the customer of an account configured for [accountDomain] may be attached to a cart created on
         * [cartDomain]: only when both are known and are the same domain, ignoring case. Anything else would send
         * the customer's access token to another store.
         */
        fun attachesCustomer(accountDomain: String?, cartDomain: String?): Boolean =
            accountDomain != null && accountDomain.equals(cartDomain, ignoreCase = true)

        /** Largest `quantity` accepted: the largest GraphQL `Int`, which is what Shopify takes. */
        private const val MAX_QUANTITY = Int.MAX_VALUE

        /** The only `merchandiseId` form accepted. */
        private val VARIANT_ID = Regex("gid://shopify/ProductVariant/[0-9]+")

        /** The Storefront API mutation that creates the cart. */
        private const val CART_CREATE_MUTATION =
            "mutation(\$input: CartInput!) { cartCreate(input: \$input) { " +
                "cart { id checkoutUrl totalQuantity } userErrors { field message code } warnings { code message } } }"
    }
}
