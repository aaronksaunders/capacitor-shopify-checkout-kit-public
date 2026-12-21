package io.github.aaronksaunders.shopifycheckoutkit

import android.content.Context
import org.json.JSONObject

/** Storefront API settings used to create (`presentCart`) and look up carts. Contract: `StorefrontOptions` in `src/definitions.ts`. */
internal data class StorefrontConfig(
    /** `<store>.myshopify.com` domain, host only, lower-cased (see [StoreDomain]). */
    val storeDomain: String,
    /** Public Storefront API token. */
    val storefrontAccessToken: String,
    /** Storefront API version. */
    val apiVersion: String = CustomerAccountConfig.DEFAULT_API_VERSION,
) {
    /** Parsing. */
    companion object {
        /**
         * Reads the JavaScript options (`null` for absent keys). Throws `INVALID_OPTIONS` when the domain or
         * token is missing, the domain is not a `<store>.myshopify.com` host (see [StoreDomain]), or `apiVersion`
         * is malformed (see [ApiVersion]).
         */
        fun parse(option: (String) -> String?): StorefrontConfig {
            fun text(key: String) = option(key)?.trim()?.takeIf { it.isNotEmpty() }
            val storeDomain = StoreDomain.normalize(option("storeDomain"))
            val token = text("storefrontAccessToken")
            if (storeDomain == null || token == null) {
                throw CustomerAuth.Failure("INVALID_OPTIONS", "storeDomain (<store>.myshopify.com) and storefrontAccessToken are required.")
            }
            return StorefrontConfig(storeDomain, token, ApiVersion.parse(option("apiVersion")))
        }

        /** The Storefront settings carried by a customer account configuration. */
        fun from(config: CustomerAccountConfig) =
            StorefrontConfig(config.storeDomain, config.storefrontAccessToken, config.apiVersion)
    }
}

/** The checkout the plugin is waiting to hear the outcome of: the cart passed to `present`, when, and for which store. */
internal data class PendingCheckoutRecord(
    /** Cart GID passed as `present`'s `cartId`. */
    val cartId: String,
    /** When that checkout was presented, in milliseconds since the epoch. */
    val presentedAt: Long,
    /**
     * Storefront domain configured when the checkout was presented; `null` when none was configured, and in
     * records saved by older builds of the plugin; such records are checked against whatever store is configured.
     */
    val storeDomain: String? = null,
) {
    /** JSON form for [PendingCheckoutStore]; `storeDomain` is left out when `null`. */
    fun toJson(): String =
        JSONObject().put("cartId", cartId).put("presentedAt", presentedAt).apply { storeDomain?.let { put("storeDomain", it) } }.toString()

    /** Decoding. */
    companion object {
        /** Decodes [toJson] output, with or without `storeDomain`; `null` for anything else. */
        fun fromJson(text: String): PendingCheckoutRecord? = runCatching {
            val json = JSONObject(text)
            val storeDomain = if (json.isNull("storeDomain")) null else json.getString("storeDomain")
            PendingCheckoutRecord(json.getString("cartId"), json.getLong("presentedAt"), storeDomain)
        }.getOrNull()
    }
}

/** Persists the one pending record. The live implementation is [SharedPreferencesPendingCheckoutStore]. */
internal interface PendingCheckoutStore {
    /** The saved record text, or `null`. */
    fun load(): String?

    /** Saves (replaces) the record text. */
    fun save(value: String)

    /** Deletes the record; no error when absent. */
    fun delete()
}

/**
 * Plain shared preferences: the record holds only a cart ID, which the app stores itself anyway, so it is
 * not encrypted. Written with `commit` so a record survives the process being killed right after `present`.
 */
internal class SharedPreferencesPendingCheckoutStore(context: Context) : PendingCheckoutStore {
    /** The preferences file. */
    private val prefs = context.getSharedPreferences(FILE, Context.MODE_PRIVATE)

    /** See [PendingCheckoutStore.load]. */
    override fun load(): String? = prefs.getString(KEY, null)

    /** See [PendingCheckoutStore.save]. */
    override fun save(value: String) {
        prefs.edit().putString(KEY, value).commit()
    }

    /** See [PendingCheckoutStore.delete]. */
    override fun delete() {
        prefs.edit().remove(KEY).commit()
    }

    /** File and key names. */
    companion object {
        /** Preferences file name. */
        const val FILE = "io.github.aaronksaunders.shopifycheckoutkit.checkout"

        /** Key of the record. */
        const val KEY = "pendingCheckout"
    }
}

/**
 * Notices orders whose `checkoutComplete` never reached JavaScript. Mirrors `PendingCheckout.swift`; keep the
 * two in step.
 *
 * `checkoutComplete` can be lost when the app is killed while the buyer approves the payment in another app,
 * or when the sheet is closed before checkout reports the order (the plugin emits nothing after
 * `checkoutDismiss`). Closing during "Processing" still delivered it in an iOS test; a real lost order has not
 * been reproduced yet. So `present` with a `cartId`, and `presentCart`, record that cart, a delivered `checkoutComplete` deletes the
 * record, and [check] asks the Storefront API for the recorded cart: Shopify deletes a cart when its order is
 * created, so a cart that is gone means the order was (almost certainly) placed. A cart also disappears when it
 * expires, after days of inactivity, so records older than [MAX_AGE_MS] are dropped instead of checked.
 *
 * Results (`status`): `none` (nothing recorded, or too old), `ordered` (cart gone; record deleted), `open`
 * (cart still exists; record kept, because an order still being processed may delete it shortly), `unknown`
 * (request failed, or the record was made for another store; record kept). The record carries the store domain
 * configured at `present`: another store's Storefront API answers `cart: null` for a cart it never had, which
 * would read as a false `ordered`, so a record whose domain differs (ignoring case) from [check]'s settings is
 * reported `unknown` without a request. Records without a domain (none configured at `present`, or saved before
 * the domain was recorded) are checked against whatever store is configured, as before. Methods are synchronized; [check] blocks on the network, so call it off the
 * main thread.
 */
internal class PendingCheckoutTracker(
    /** Where the record is persisted. */
    private val store: PendingCheckoutStore,
    /** Network transport. */
    private val http: CustomerHttp = UrlConnectionHttp,
    /** Clock in milliseconds, injectable for tests. */
    private val now: () -> Long = System::currentTimeMillis,
) {
    /** The saved record; text that does not decode counts as none. */
    val record: PendingCheckoutRecord?
        @Synchronized get() = store.load()?.let(PendingCheckoutRecord::fromJson)

    /**
     * Records that checkout for [cartId] was presented, replacing any earlier record. [storeDomain] is the
     * Storefront domain configured at that moment (`null` when none is).
     */
    @Synchronized
    fun began(cartId: String, storeDomain: String? = null) {
        store.save(PendingCheckoutRecord(cartId, now(), storeDomain).toJson())
    }

    /** Deletes the record: JavaScript received `checkoutComplete`. */
    @Synchronized
    fun completed() {
        store.delete()
    }

    /**
     * Looks up the recorded cart (see the class documentation for the statuses). Throws `NOT_CONFIGURED`
     * when a record exists but [config] is `null`; never throws for network or API errors (`unknown`).
     */
    fun check(config: StorefrontConfig?): JSONObject {
        val record = record ?: return JSONObject().put("status", "none")
        if (now() - record.presentedAt > MAX_AGE_MS) {
            completed()
            return JSONObject().put("status", "none")
        }
        config ?: throw CustomerAuth.Failure("NOT_CONFIGURED", "Call configureStorefront or configureCustomerAccounts first.")
        if (record.storeDomain != null && !record.storeDomain.equals(config.storeDomain, ignoreCase = true)) {
            return JSONObject().put("status", "unknown").put("cartId", record.cartId)
        }
        val status = when (cartExists(record.cartId, config)) {
            false -> {
                // Only delete the record that was checked; a `present` meanwhile replaced it.
                synchronized(this) { if (this.record == record) store.delete() }
                "ordered"
            }
            true -> "open"
            null -> "unknown"
        }
        return JSONObject().put("status", status).put("cartId", record.cartId)
    }

    /**
     * Whether the Storefront API still returns the cart: `false` for `cart: null`, `null` when the request
     * fails, returns a non-2xx status or GraphQL errors.
     */
    private fun cartExists(cartId: String, config: StorefrontConfig): Boolean? {
        val body = JSONObject()
            .put("query", CART_QUERY)
            .put("variables", JSONObject().put("id", cartId))
            .toString()
        val reply = runCatching {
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
        }.getOrNull() ?: return null
        if (reply.status !in 200..299) return null
        val json = runCatching { JSONObject(reply.body) }.getOrNull() ?: return null
        if ((json.optJSONArray("errors")?.length() ?: 0) > 0) return null
        val data = json.optJSONObject("data") ?: return null
        if (!data.has("cart")) return null
        return !data.isNull("cart")
    }

    /** Limits and the query. */
    companion object {
        /** Records older than this are dropped by [check], since an expired cart also disappears. */
        const val MAX_AGE_MS = 24L * 60 * 60 * 1000

        /** Storefront API query for the recorded cart. */
        const val CART_QUERY = "query PendingCheckoutCart(\$id: ID!) { cart(id: \$id) { id } }"
    }
}
