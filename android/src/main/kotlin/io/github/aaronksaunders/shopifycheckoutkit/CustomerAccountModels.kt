package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONObject

/** Settings from `configureCustomerAccounts`. Contract: `CustomerAccountOptions` in `src/definitions.ts`. */
internal data class CustomerAccountConfig(
    /** Numeric shop ID. */
    val shopId: String,
    /** Customer Account API client ID (Public (mobile app) client). */
    val clientId: String,
    /** `<store>.myshopify.com` domain for Storefront API calls, lower-cased (see [StoreDomain]). */
    val storeDomain: String,
    /** Public Storefront API token. */
    val storefrontAccessToken: String,
    /** Storefront and Customer Account API version. */
    val apiVersion: String = DEFAULT_API_VERSION,
    /** OAuth scopes requested at sign-in. */
    val scopes: String = DEFAULT_SCOPES,
) {
    /** Key the stored session is saved under, so switching shop or client never reuses a session. */
    val storageKey: String get() = "$shopId:$clientId"

    /** Defaults and parsing. */
    companion object {
        /** Default for `apiVersion`; keep in step with `definitions.ts` and iOS. */
        const val DEFAULT_API_VERSION = "2026-10"

        /** Default for `scopes`; keep in step with `definitions.ts` and iOS. */
        const val DEFAULT_SCOPES = "openid email customer-account-api:full"

        /**
         * Reads the JavaScript options (`null` for absent keys). Throws `INVALID_OPTIONS` when a required
         * value is missing, the shop ID is not all digits, the store domain is not a `<store>.myshopify.com` host
         * (see [StoreDomain]), or `apiVersion` is malformed (see [ApiVersion]).
         */
        fun parse(option: (String) -> String?): CustomerAccountConfig {
            fun text(key: String) = option(key)?.trim()?.takeIf { it.isNotEmpty() }
            val shopId = text("shopId")?.takeIf { id -> id.all { it in '0'..'9' } }
            val clientId = text("clientId")
            val storeDomain = StoreDomain.normalize(option("storeDomain"))
            val token = text("storefrontAccessToken")
            if (shopId == null || clientId == null || storeDomain == null || token == null) {
                throw CustomerAuth.Failure(
                    "INVALID_OPTIONS",
                    "shopId (digits), clientId, storeDomain (<store>.myshopify.com) and storefrontAccessToken are required.",
                )
            }
            return CustomerAccountConfig(
                shopId, clientId, storeDomain, token,
                ApiVersion.parse(option("apiVersion")), text("scopes") ?: DEFAULT_SCOPES,
            )
        }
    }
}

/** The customer fields kept with the session. Contract: `Customer` in `src/definitions.ts`. */
internal data class StoredCustomer(
    /** Customer GID. */
    val id: String,
    /** Email address, when set. */
    val email: String? = null,
    /** First name, when set. */
    val firstName: String? = null,
    /** Last name, when set. */
    val lastName: String? = null,
)

/** What the plugin stores for a signed-in customer. Holds secrets: only ever written to [CustomerSessionStore]. */
internal data class StoredCustomerSession(
    /** Customer Account API access token (also the cart's `customerAccessToken`). */
    val accessToken: String,
    /** Refresh token; Shopify rotates it on every refresh. */
    val refreshToken: String?,
    /** ID token from sign-in, needed to log out. Refresh responses have none, so it is carried over. */
    val idToken: String?,
    /** When [accessToken] expires, in milliseconds since the epoch. */
    val expiresAtMs: Long,
    /** The customer read at sign-in. */
    val customer: StoredCustomer,
    /**
     * Store domain the session was signed in under; [CustomerAccount] uses it only with that domain. `null` only in
     * a session stored by a build older than 0.3.0, which [CustomerAccount] binds to its domain when it loads it.
     */
    val storeDomain: String? = null,
) {
    /** Serialises for [CustomerSessionStore]. */
    fun toJson(): String = JSONObject()
        .put("accessToken", accessToken).put("refreshToken", refreshToken).put("idToken", idToken)
        .put("expiresAtMs", expiresAtMs).put("storeDomain", storeDomain)
        .put(
            "customer",
            JSONObject().put("id", customer.id).put("email", customer.email)
                .put("firstName", customer.firstName).put("lastName", customer.lastName),
        )
        .toString()

    /** Parsing. */
    companion object {
        /** Parses [toJson] output; `null` when the blob is unreadable. */
        fun fromJson(text: String): StoredCustomerSession? = runCatching {
            val json = JSONObject(text)
            val customer = json.getJSONObject("customer")
            StoredCustomerSession(
                json.getString("accessToken"), json.optStringOrNull("refreshToken"), json.optStringOrNull("idToken"),
                json.getLong("expiresAtMs"),
                StoredCustomer(
                    customer.getString("id"), customer.optStringOrNull("email"),
                    customer.optStringOrNull("firstName"), customer.optStringOrNull("lastName"),
                ),
                json.optStringOrNull("storeDomain"),
            )
        }.getOrNull()
    }
}

/** `optString` that returns `null` for absent or JSON-null values instead of `""` / `"null"`. */
internal fun JSONObject.optStringOrNull(key: String): String? = if (isNull(key)) null else optString(key)

/**
 * Persists the session blob. The live implementation is [KeystoreSessionStore]; tests use memory.
 * Any method may throw (for example a Keystore failure); [CustomerAccount] catches the exception
 * and carries on with the session in memory only.
 */
internal interface CustomerSessionStore {
    /** The blob saved under [key], or `null`. May throw. */
    fun load(key: String): String?

    /** Saves (replaces) the blob under [key]. May throw. */
    fun save(key: String, value: String)

    /** Deletes the blob under [key]; no error when absent. May throw. */
    fun delete(key: String)
}
