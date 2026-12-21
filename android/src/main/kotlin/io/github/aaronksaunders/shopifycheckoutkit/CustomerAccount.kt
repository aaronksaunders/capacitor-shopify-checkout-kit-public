package io.github.aaronksaunders.shopifycheckoutkit

import android.util.Log
import org.json.JSONObject

/**
 * The signed-in customer's session: sign-in completion, storage, refresh, cart attach and sign-out.
 * Mirrors `CustomerAccount.swift`; keep the two in step.
 *
 * Every method blocks on the network: call it off the main thread. Methods are synchronized, so
 * concurrent callers run one at a time; a caller waiting behind a refresh then finds the refreshed
 * token, which makes refresh single-flight. Every request is made here, natively, because Shopify's
 * token and logout endpoints reject the app web view's origin. The session is loaded from [store]
 * on creation, so it survives app restarts.
 *
 * Refresh: an access token expiring within [REFRESH_MARGIN_MS] is refreshed before use. Only an
 * HTTP 400 or 401 answer, whatever its error body, deletes the session, calls [onExpired] and throws
 * `SESSION_EXPIRED`. Every other failure (a transport error, 408, 429, any other 4xx, 5xx) throws
 * `REQUEST_FAILED` with the status and keeps the session, so a slow or rate-limited token endpoint
 * never signs the customer out. A session without a refresh token expires the same way as a 400.
 *
 * Retirement: [retire] ends this account for good (used when `configureCustomerAccounts` replaces it with one for
 * different settings). A retired account never saves, clears or deletes the stored session and never calls
 * [onExpired], and its [completeSignIn] and [validAccessToken] throw `NOT_SIGNED_IN` (also when it is retired while
 * a refresh is in flight, whatever that refresh answered; as on iOS), so a request still running on it cannot undo a
 * sign-out made through its replacement or write a session the replacement does not know about.
 *
 * Store domain: a session records the [CustomerAccountConfig.storeDomain] it was signed in under. An account for
 * another domain (same shop ID and client) behaves as signed out and leaves the stored session in place, so the
 * access token is only used with the domain the customer signed in under. A session stored before 0.3.0 has no
 * domain: it is kept and bound to this account's domain when loaded, so an upgrade signs nobody out.
 *
 * Storage failures: an exception from [store] never escapes. When saving fails, the session stays
 * in memory and sign-in or refresh returns normally, but the session does not survive an app
 * restart; the account also tries to delete the stale blob, so a restart shows no session rather
 * than an older one. A failed load counts as no session, and a failed delete still clears the
 * session in memory. Each failure is logged through [log] with the exception class only, never
 * tokens, blob contents or exception messages. Mirrors iOS, where a failed Keychain save keeps the
 * session in memory and, because the Keychain store deletes before adding, leaves no older blob.
 */
internal class CustomerAccount(
    /** Settings this account was created with. */
    val config: CustomerAccountConfig,
    /** Where the session is persisted. */
    private val store: CustomerSessionStore,
    /** Network transport. */
    private val http: CustomerHttp = UrlConnectionHttp,
    /** Clock in milliseconds, injectable for tests. */
    private val now: () -> Long = System::currentTimeMillis,
    /** Called after a refused refresh deleted the session. */
    private val onExpired: () -> Unit = {},
    /**
     * Receives one line per storage failure; never given tokens or values. Defaults to logcat
     * warnings. Injectable because `android.util.Log` throws in JVM unit tests (the build does not
     * set `unitTests.returnDefaultValues`).
     */
    private val log: (String) -> Unit = { message -> Log.w(LOG_TAG, message) },
    /** Waits for the given milliseconds between throttle retries; injectable so tests do not wait. */
    private val sleep: (Long) -> Unit = { Thread.sleep(it) },
) {
    /** The Storefront API cart calls (attach and detach the customer), sent through [graphQL]. */
    private val carts = CartBuyerIdentity(config) { url, headers, query, variables -> graphQL(url, headers, query, variables) }

    /** Set by [retire]; see "Retirement" above. */
    @Volatile
    private var retired = false

    /** The current session, mirrored to [store] while the store works (see "Storage failures" above). */
    @Volatile
    var stored: StoredCustomerSession? = null
        private set

    /**
     * Loads the saved session. A store that throws counts as no session; an unreadable blob is deleted. See "Store
     * domain" above for a session of another domain, or of none. A failed write of the domain keeps the old blob.
     */
    init {
        val blob = storeCall("load") { store.load(config.storageKey) }
        if (blob != null) {
            val session = StoredCustomerSession.fromJson(blob)
            when {
                session == null -> storeCall("delete") { store.delete(config.storageKey) }
                session.storeDomain == null -> {
                    val bound = session.copy(storeDomain = config.storeDomain)
                    stored = bound
                    storeCall("save") { store.save(config.storageKey, bound.toJson()) }
                }
                session.storeDomain == config.storeDomain -> stored = session
            }
        }
    }

    /**
     * ID of the signed-in customer, or `null` when nobody is signed in or this account is retired. Does not take
     * the lock, so `presentCart` can read it on the main thread without waiting for a request in flight.
     */
    val signedInCustomerId: String? get() = if (retired) null else stored?.customer?.id

    /** The session in the `CustomerSession` shape of `definitions.ts` (no tokens). */
    fun sessionPayload(): JSONObject = payload(stored)

    /**
     * Exchanges the authorization code for tokens, reads the customer, then stores the session
     * (replacing any earlier one). Nothing is stored when either request fails (`REQUEST_FAILED`).
     * A store that fails to save does not fail sign-in: the session is then kept in memory only.
     */
    @Synchronized
    fun completeSignIn(code: String, verifier: String): JSONObject {
        if (retired) throw superseded()
        val json = tokenRequest(
            mapOf(
                "grant_type" to "authorization_code", "client_id" to config.clientId,
                "redirect_uri" to CustomerAuth.redirectUri(config.shopId), "code" to code, "code_verifier" to verifier,
            ),
            expiredOnClientError = false,
        )
        val accessToken = json.optStringOrNull("access_token")
            ?: throw CustomerAuth.Failure("REQUEST_FAILED", "Token response had no access_token.")
        val session = StoredCustomerSession(
            accessToken, json.optStringOrNull("refresh_token"), json.optStringOrNull("id_token"), expiry(json),
            fetchCustomer(accessToken), config.storeDomain,
        )
        save(session)
        return payload(session)
    }

    /** Reads id, email and names from the Customer Account API. */
    private fun fetchCustomer(accessToken: String): StoredCustomer {
        val data = graphQL(
            "https://shopify.com/${config.shopId}/account/customer/api/${config.apiVersion}/graphql",
            mapOf("Authorization" to accessToken),
            "{ customer { id firstName lastName emailAddress { emailAddress } } }",
            JSONObject(),
        )
        val customer = data.optJSONObject("customer")
        val id = customer?.optStringOrNull("id")
            ?: throw CustomerAuth.Failure("REQUEST_FAILED", "Customer query returned no customer.")
        return StoredCustomer(
            id, customer.optJSONObject("emailAddress")?.optStringOrNull("emailAddress"),
            customer.optStringOrNull("firstName"), customer.optStringOrNull("lastName"),
        )
    }

    /**
     * A usable access token, refreshing first when it expires within [REFRESH_MARGIN_MS], or always
     * with [forceRefresh] (used when Shopify rejected the token before its local expiry). Throws
     * `NOT_SIGNED_IN`, `SESSION_EXPIRED` or `REQUEST_FAILED`. On a retired account it always throws `NOT_SIGNED_IN`:
     * without a request when already retired, and in place of the refresh's result when retired during it.
     */
    @Synchronized
    fun validAccessToken(forceRefresh: Boolean = false): String {
        if (retired) throw superseded()
        val session = stored ?: throw CustomerAuth.Failure("NOT_SIGNED_IN", "No customer is signed in.")
        if (!forceRefresh && session.expiresAtMs - now() > REFRESH_MARGIN_MS) return session.accessToken
        val refreshed = runCatching { refresh(session) }
        // [retire] does not take the lock, so it can run while the request is in flight.
        if (retired) throw superseded()
        return refreshed.getOrThrow().accessToken
    }

    /** The failure of a call on a retired account. */
    private fun superseded() = CustomerAuth.Failure("NOT_SIGNED_IN", "This account was replaced by a new configuration.")

    /**
     * Sends one query to the Customer Account API with a valid access token (refreshing it first when
     * needed) and returns its `data`. Used by [CustomerOrders], [CustomerProfileReader] and [CustomerAddressWriter]. When Shopify answers HTTP 401 (a token
     * revoked before its local expiry, for example after a sign-out on another device) the token is
     * refreshed once and the query sent again; if the refresh is refused the session is deleted,
     * `customerSessionChange` `expired` fires and this throws `SESSION_EXPIRED`. Throws what
     * [validAccessToken] and the request throw. The token lookup is synchronized; the request is not.
     * Customer calls share one executor (see `customerExecutor`), so a slow request still delays a
     * sign-out queued behind it.
     *
     * Throttling: Shopify rate limits this API per query cost (HTTP 200 with a `THROTTLED` error) and per
     * customer (HTTP 429 with `Retry-After`). Both are retried up to [MAX_THROTTLE_RETRIES] times, waiting
     * `Retry-After` seconds (at most [MAX_RETRY_AFTER_MS]) or backing off 1 s then 2 s, then fail
     * `REQUEST_FAILED`. The order and profile reads and the two address mutations (`customerAddressDelete`,
     * `customerAddressUpdate`) go through here. Retrying a write is safe because a retry happens only after an
     * answer that says the request was not run (HTTP 429, a `THROTTLED` error, or a 401), never after a timeout
     * or a network error; and both address mutations are idempotent anyway (deleting an address that is
     * already gone answers `ADDRESS_ID_DOES_NOT_EXIST`, which becomes `ADDRESS_NOT_FOUND`). The cart
     * mutations use their own path and are not retried. The session is kept.
     */
    fun customerApi(query: String, variables: JSONObject): JSONObject {
        val url = "https://shopify.com/${config.shopId}/account/customer/api/${config.apiVersion}/graphql"
        var refreshed = false
        // Forces a token refresh for the next attempt only: the 401 retry, not the throttle retries after it.
        var forceNext = false
        var throttles = 0
        while (true) {
            try {
                val token = validAccessToken(forceRefresh = forceNext)
                forceNext = false
                return graphQL(url, mapOf("Authorization" to token), query, variables)
            } catch (failure: CustomerAuth.Failure) {
                val unauthorized = failure.code == "REQUEST_FAILED" && failure.status == 401
                if (unauthorized && !refreshed) {
                    refreshed = true
                    forceNext = true
                    continue
                }
                if (!failure.throttled || throttles >= MAX_THROTTLE_RETRIES) throw failure
                // Without a Retry-After, back off 1 s then 2 s: Shopify's cost bucket refills within seconds.
                sleep(failure.retryAfterMs ?: (THROTTLE_BACKOFF_MS shl throttles))
                throttles++
            }
        }
    }

    /** Trades the refresh token for new tokens, keeping the ID token and customer, and stores the result. */
    private fun refresh(session: StoredCustomerSession): StoredCustomerSession {
        val refreshToken = session.refreshToken ?: run {
            expire()
            throw CustomerAuth.Failure("SESSION_EXPIRED", "The session has no refresh token.")
        }
        val json = tokenRequest(
            mapOf("grant_type" to "refresh_token", "client_id" to config.clientId, "refresh_token" to refreshToken),
            expiredOnClientError = true,
        )
        val accessToken = json.optStringOrNull("access_token")
            ?: throw CustomerAuth.Failure("REQUEST_FAILED", "Refresh response had no access_token.")
        val updated = session.copy(
            accessToken = accessToken,
            refreshToken = json.optStringOrNull("refresh_token") ?: refreshToken,
            idToken = json.optStringOrNull("id_token") ?: session.idToken,
            expiresAtMs = expiry(json),
        )
        save(updated)
        return updated
    }

    /**
     * POSTs a form to the token endpoint. A 400 or 401 with [expiredOnClientError] deletes the session
     * and throws `SESSION_EXPIRED`; any other failure (including 408 and 429) is `REQUEST_FAILED` with
     * the status and Shopify's `error`, and leaves the session alone.
     */
    private fun tokenRequest(form: Map<String, String>, expiredOnClientError: Boolean): JSONObject {
        val reply = send(
            "POST", "https://shopify.com/authentication/${config.shopId}/oauth/token",
            mapOf("Content-Type" to "application/x-www-form-urlencoded", "Accept" to "application/json"),
            formBody(form),
        )
        val json = runCatching { JSONObject(reply.body) }.getOrDefault(JSONObject())
        if (reply.status !in 200..299) {
            val reason = json.optStringOrNull("error") ?: "no error field"
            if (expiredOnClientError && reply.status in EXPIRED_STATUSES) {
                expire()
                throw CustomerAuth.Failure("SESSION_EXPIRED", "Refresh refused: HTTP ${reply.status}: $reason")
            }
            throw CustomerAuth.Failure("REQUEST_FAILED", "Token request failed: HTTP ${reply.status}: $reason")
        }
        return json
    }

    /** Expiry from `expires_in`, or one hour (what Shopify sends today) when absent. */
    private fun expiry(json: JSONObject): Long = now() + json.optLong("expires_in", 3600) * 1000

    /** Sets the cart's buyer to the signed-in customer and returns `checkoutUrl` and `customerId`. */
    @Synchronized
    fun attach(cartId: String): JSONObject {
        val cart = carts.updateBuyerIdentity(cartId, validAccessToken())
        val checkoutUrl = cart.optStringOrNull("checkoutUrl")
            ?: throw CustomerAuth.Failure("CART_UPDATE_FAILED", "The cart has no checkoutUrl.")
        val result = JSONObject().put("checkoutUrl", checkoutUrl)
        cart.optJSONObject("buyerIdentity")?.optJSONObject("customer")?.optStringOrNull("id")
            ?.let { result.put("customerId", it) }
        return result
    }

    /** Best effort: removes the customer from [cartId]; see [CartBuyerIdentity.removeCustomer]. */
    @Synchronized
    fun removeCustomer(cartId: String) = carts.removeCustomer(cartId)

    /**
     * Signs out. Deletes the local session first, before any network request, so a slow or failing network
     * (or the app being ended meanwhile) can never bring the signed-out customer back on the next launch; the
     * requests below use the deleted session's ID token. Then, with [cartId], removes the customer from that
     * cart and then every delivery address on it, because attaching copies the customer's saved address onto
     * the cart and detaching leaves it there (seen on a dev store, Storefront API 2026-10). The cart is cleaned
     * even when no session was stored, so a session that expired earlier cannot leave a customer on it. Then
     * logs out at Shopify. Network failures are ignored. Returns whether a session existed. Same order as iOS.
     */
    @Synchronized
    fun signOut(cartId: String?): Boolean {
        val session = stored
        clear()
        if (cartId != null) carts.removeCustomer(cartId)
        if (session == null) return false
        session.idToken?.let { idToken ->
            runCatching {
                send(
                    "GET",
                    "https://shopify.com/authentication/${config.shopId}/logout?id_token_hint=${CustomerAuth.encode(idToken)}",
                    emptyMap(), null,
                )
            }
        }
        return true
    }

    /** Ends this account for good; see "Retirement" in the class comment. Safe to call more than once. */
    fun retire() {
        retired = true
    }

    /** POSTs a GraphQL request and returns `data`. HTTP errors and GraphQL `errors` throw `REQUEST_FAILED`. */
    private fun graphQL(url: String, headers: Map<String, String>, query: String, variables: JSONObject): JSONObject {
        val reply = send(
            "POST", url,
            headers + mapOf("Content-Type" to "application/json", "Accept" to "application/json"),
            JSONObject().put("query", query).put("variables", variables).toString(),
        )
        val json = runCatching { JSONObject(reply.body) }.getOrDefault(JSONObject())
        val errors = json.optJSONArray("errors")
        val costThrottled = errors != null && (0 until errors.length()).any {
            errors.optJSONObject(it)?.optJSONObject("extensions")?.optStringOrNull("code") == "THROTTLED"
        }
        if (reply.status == 429 || costThrottled) {
            throw CustomerAuth.Failure(
                "REQUEST_FAILED", "GraphQL request throttled: HTTP ${reply.status}",
                throttled = true, retryAfterMs = retryAfterMs(reply), status = reply.status,
            )
        }
        if (errors != null && errors.length() > 0) {
            val messages = (0 until errors.length()).mapNotNull { errors.optJSONObject(it)?.optStringOrNull("message") }
            throw CustomerAuth.Failure(
                "REQUEST_FAILED", "GraphQL error: ${messages.joinToString("; ")}", status = reply.status,
            )
        }
        val data = json.optJSONObject("data")
        if (reply.status !in 200..299 || data == null) {
            throw CustomerAuth.Failure("REQUEST_FAILED", "GraphQL request failed: HTTP ${reply.status}", status = reply.status)
        }
        return data
    }

    /** Sends through [http], mapping transport errors to `REQUEST_FAILED`. */
    private fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply = try {
        http.send(method, url, headers, body)
    } catch (error: Exception) {
        throw CustomerAuth.Failure("REQUEST_FAILED", error.toString())
    }

    /**
     * Stores [session] in memory and in [store], unless this account is retired. Never throws: when the store fails, the session stays
     * in memory only and the previous blob is deleted (best effort) so a restart cannot bring it back.
     */
    private fun save(session: StoredCustomerSession) {
        if (retired) return
        stored = session
        val saved = storeCall("save") { store.save(config.storageKey, session.toJson()) } != null
        if (!saved) storeCall("delete") { store.delete(config.storageKey) }
    }

    /**
     * Deletes the session from memory, then from [store] (both skipped when retired). Never throws; memory is
     * cleared either way.
     */
    private fun clear() {
        if (retired) return
        stored = null
        storeCall("delete") { store.delete(config.storageKey) }
    }

    /**
     * Runs one [store] call, returning its result or `null` when it threw an [Exception] (an [Error]
     * still propagates). A failure is logged as "[operation] failed" with the exception class only,
     * because messages from crypto and storage code can echo values.
     */
    private fun <T : Any> storeCall(operation: String, block: () -> T?): T? = try {
        block()
    } catch (exception: Exception) {
        log("Customer session store $operation failed (${exception.javaClass.simpleName})")
        null
    }

    /** Deletes the session after Shopify refused it and reports that through [onExpired]. */
    private fun expire() {
        if (retired) return
        clear()
        onExpired()
    }

    companion object {
        /** Tokens expiring sooner than this are refreshed before use. */
        const val REFRESH_MARGIN_MS = 300_000L

        /**
         * Token endpoint statuses that end the session on refresh. Narrow on purpose: Shopify's error
         * body for a revoked refresh token has not been measured, and 408, 429 and other 4xx are
         * transient or not about the token.
         */
        private val EXPIRED_STATUSES = setOf(400, 401)

        /** How many times a throttled Customer Account API call is retried before it fails. */
        const val MAX_THROTTLE_RETRIES = 2

        /** First back-off (ms) when Shopify names no `Retry-After`; doubles on the second retry. */
        const val THROTTLE_BACKOFF_MS = 1_000L

        /** Longest wait (ms) honoured from a `Retry-After` header, so a hostile value cannot stall a call. */
        const val MAX_RETRY_AFTER_MS = 10_000L

        /**
         * The wait Shopify asked for in [reply]'s `Retry-After` (whole seconds, header name matched
         * case-insensitively) in milliseconds capped at [MAX_RETRY_AFTER_MS]; `null` when absent or not a
         * non-negative integer (HTTP dates are not supported), so the caller backs off itself.
         */
        fun retryAfterMs(reply: HttpReply): Long? {
            val seconds = reply.headers.entries.firstOrNull { it.key.equals("Retry-After", ignoreCase = true) }
                ?.value?.trim()?.toLongOrNull() ?: return null
            if (seconds < 0) return null
            return minOf(seconds * 1000, MAX_RETRY_AFTER_MS)
        }

        /** Logcat tag, the same as the plugin's. Messages never include tokens or session values. */
        private const val LOG_TAG = "ShopifyCheckoutKit"

        /** `application/x-www-form-urlencoded` body, keys sorted, every reserved character escaped. */
        fun formBody(form: Map<String, String>): String =
            form.keys.sorted().joinToString("&") { "${CustomerAuth.encode(it)}=${CustomerAuth.encode(form.getValue(it))}" }

        /** Maps a stored session to the JavaScript `CustomerSession` (no tokens). */
        fun payload(session: StoredCustomerSession?): JSONObject {
            if (session == null) return JSONObject().put("signedIn", false)
            val customer = JSONObject().put("id", session.customer.id)
            session.customer.email?.let { customer.put("email", it) }
            session.customer.firstName?.let { customer.put("firstName", it) }
            session.customer.lastName?.let { customer.put("lastName", it) }
            return JSONObject().put("signedIn", true).put("customer", customer).put("expiresAt", session.expiresAtMs)
        }
    }
}
