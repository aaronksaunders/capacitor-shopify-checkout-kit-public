// JVM tests for customer sign-in: PKCE, the authorize URL and callback parsing (CustomerAuth),
// settings validation (CustomerAccountConfig) and the session (CustomerAccount: sign-in completion,
// storage, refresh, expiry, cart attach, sign-out), with an in-memory store, scripted HTTP and a fixed
// clock. Also covers a store that throws (session kept in memory, failures logged without values) and
// which refresh statuses expire the session (400/401 only; 408 and 429 keep it), the loginHint and locale
// sign-in options, and the throttle retry of Customer API reads (HTTP 429 with Retry-After capped at 10 s,
// THROTTLED errors, at most two retries, sleeping through an injected function). Mirrors ios/Tests/.../CustomerAccountTests.swift. The sign-in tabs and the Keystore store are
// checked on an emulator (docs/GUIDE.md).
//
// Run: `cd android && ./gradlew testDebugUnitTest` (or from demo-app/android:
// `./gradlew :capacitor-shopify-checkout-kit:testDebugUnitTest`).
package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.IOException

/** In-memory [CustomerSessionStore]. */
private class MemoryStore : CustomerSessionStore {
    /** Saved blobs by key. */
    val items = mutableMapOf<String, String>()

    /** See [CustomerSessionStore.load]. */
    override fun load(key: String) = items[key]

    /** See [CustomerSessionStore.save]. */
    override fun save(key: String, value: String) {
        items[key] = value
    }

    /** See [CustomerSessionStore.delete]. */
    override fun delete(key: String) {
        items.remove(key)
    }
}

/** Message of every [ThrowingStore] exception; must never reach the log, like real crypto messages. */
private const val STORE_DETAIL = "detail that could echo a value"

/**
 * [MemoryStore] whose calls can be made to throw, standing in for a Keystore or SharedPreferences
 * failure. Each flag makes that call throw [IllegalStateException] with [STORE_DETAIL] before touching [items].
 */
private class ThrowingStore(
    /** Throw from [load]. */
    var failLoad: Boolean = false,
    /** Throw from [save]. */
    var failSave: Boolean = false,
    /** Throw from [delete]. */
    var failDelete: Boolean = false,
) : CustomerSessionStore {
    /** Saved blobs by key. */
    val items = mutableMapOf<String, String>()

    /** See [CustomerSessionStore.load]; throws when [failLoad]. */
    override fun load(key: String): String? {
        if (failLoad) throw IllegalStateException(STORE_DETAIL)
        return items[key]
    }

    /** See [CustomerSessionStore.save]; throws when [failSave]. */
    override fun save(key: String, value: String) {
        if (failSave) throw IllegalStateException(STORE_DETAIL)
        items[key] = value
    }

    /** See [CustomerSessionStore.delete]; throws when [failDelete]. */
    override fun delete(key: String) {
        if (failDelete) throw IllegalStateException(STORE_DETAIL)
        items.remove(key)
    }
}

/** One recorded request. */
private data class Sent(val method: String, val url: String, val headers: Map<String, String>, val body: String?)

/**
 * Scripted [CustomerHttp]: replies by request-body substring, then by URL substring (first match
 * wins), and records every request.
 */
private class FakeHttp : CustomerHttp {
    /** Replies keyed by URL substring; `null` reply means a transport failure. */
    val replies = mutableListOf<Pair<String, HttpReply?>>()

    /** Replies keyed by request-body substring, checked before [replies] (GraphQL mutations share a URL). */
    val bodyReplies = mutableListOf<Pair<String, HttpReply?>>()

    /** Requests received, in order. */
    val sent = mutableListOf<Sent>()

    /** Answers a request by URL before any scripted reply; return `null` to fall through (used for sequences). */
    var dynamic: (String) -> HttpReply? = { null }

    /** See [CustomerHttp.send]. */
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
        sent += Sent(method, url, headers, body)
        dynamic(url)?.let { return it }
        val match = bodyReplies.firstOrNull { body?.contains(it.first) == true }
            ?: replies.firstOrNull { url.contains(it.first) } ?: return HttpReply(404, "")
        return match.second ?: throw IOException("offline")
    }

    /** Requests whose URL contains [fragment]. */
    fun to(fragment: String) = sent.filter { it.url.contains(fragment) }
}

/** A JSON reply. */
private fun json(status: Int, body: JSONObject) = HttpReply(status, body.toString())

/** A token response. */
private fun tokenReply(access: String, refresh: String? = "r1", id: String? = "id1") = json(
    200,
    JSONObject().put("access_token", access).put("expires_in", 3600).put("token_type", "bearer")
        .put("refresh_token", refresh).put("id_token", id),
)

/** A customer query response. */
private val customerReply = json(
    200,
    JSONObject().put(
        "data",
        JSONObject().put(
            "customer",
            JSONObject().put("id", "gid://shopify/Customer/1").put("firstName", "Ada").put("lastName", "L")
                .put("emailAddress", JSONObject().put("emailAddress", "ada@example.com")),
        ),
    ),
)

/** Decoded form fields of a request body. */
private fun form(sent: Sent) = CustomerAuth.queryParameters("?" + sent.body)

/** PKCE, authorize URL, callback parsing, settings validation and form encoding. */
class CustomerAuthTest {
    @Test
    fun challengeIsBase64UrlSha256() {
        // Expected value computed independently with Node's crypto (sha256, base64url).
        assertEquals(
            "YW2TBBN8MmICOS-n4uJExqkAnsbORpCqrU2CQN7z6Ng",
            CustomerAuth.challenge("dBjftJeZ4CVP-mJ92K9DAUv7ZKC0J_ZRZNaUuj-_HyVFBRvuR6uCx3nV6sRzD4n4"),
        )
    }

    @Test
    fun attemptBuildsAuthorizeUrl() {
        val attempt = CustomerAuth.attempt("123", "client", "openid email")
        assertTrue(attempt.url.startsWith("https://shopify.com/authentication/123/oauth/authorize?"))
        val params = CustomerAuth.queryParameters(attempt.url)
        assertEquals("shop.123.app://callback", params["redirect_uri"])
        assertEquals(CustomerAuth.challenge(attempt.verifier), params["code_challenge"])
        assertEquals("S256", params["code_challenge_method"])
        assertEquals(attempt.state, params["state"])
        assertEquals("openid email", params["scope"])
        assertTrue(attempt.verifier.length >= 43)
    }

    @Test
    fun attemptAddsLoginHintAndLocaleWhenGiven() {
        val plain = CustomerAuth.queryParameters(CustomerAuth.attempt("123", "client", "openid email").url)
        assertFalse(plain.containsKey("login_hint"))
        assertFalse(plain.containsKey("locale"))
        val hinted = CustomerAuth.queryParameters(
            CustomerAuth.attempt("123", "client", "openid email", loginHint = "ada+test@example.com", locale = "fr-CA").url,
        )
        assertEquals("ada+test@example.com", hinted["login_hint"])
        assertEquals("fr-CA", hinted["locale"])
    }

    @Test
    fun signInHintsAreValidatedAndTrimmed() {
        fun hints(vararg pairs: Pair<String, Any?>) = CustomerAuth.signInHints(JSONObject(mapOf(*pairs)))
        assertEquals(Pair(null, null), hints())
        assertEquals(Pair("a@b.co", "fr"), hints("loginHint" to "  a@b.co ", "locale" to " fr "))
        assertEquals("blank values count as absent", Pair(null, null), hints("loginHint" to "  ", "locale" to ""))
        assertEquals("JSON null counts as absent", Pair(null, null), hints("loginHint" to JSONObject.NULL))
        for (bad in listOf(
            mapOf("loginHint" to "no-at-sign"), mapOf("loginHint" to "a b@c.d"), mapOf("loginHint" to "a@" + "b".repeat(260)),
            mapOf("loginHint" to 5), mapOf("locale" to "fr_CA"), mapOf("locale" to "f"), mapOf("locale" to "en-"),
            mapOf("locale" to "en&evil=1"), mapOf("locale" to 7),
        )) {
            try {
                CustomerAuth.signInHints(JSONObject(bad))
                fail("accepted $bad")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals("INVALID_OPTIONS", failure.code)
            }
        }
    }

    @Test
    fun callbackParsing() {
        assertEquals("abc", CustomerAuth.code("shop.123.app://callback?code=abc&state=s1", "s1"))
        for (bad in listOf(
            "shop.123.app://callback?error=access_denied&state=s1" to "s1",
            // A forged error: no state, or another sign-in's state, is not believed, and its text is not shown.
            "shop.123.app://callback?error=evil&error_description=call+me" to "s1",
            "shop.123.app://callback?code=abc&state=s1" to "other",
            "shop.123.app://callback?state=s1" to "s1",
        )) {
            try {
                CustomerAuth.code(bad.first, bad.second)
                fail("accepted ${bad.first}")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals("SIGN_IN_FAILED", failure.code)
            }
        }
    }

    @Test
    fun configValidation() {
        val good = mapOf("shopId" to "123", "clientId" to "c", "storeDomain" to "s.myshopify.com", "storefrontAccessToken" to "t")
        val parsed = CustomerAccountConfig.parse { good[it] }
        assertEquals(CustomerAccountConfig.DEFAULT_API_VERSION, parsed.apiVersion)
        assertEquals("123:c", parsed.storageKey)
        for ((key, bad) in listOf("shopId" to "12a", "storeDomain" to "https://s.myshopify.com", "clientId" to " ")) {
            val options = good + (key to bad)
            try {
                CustomerAccountConfig.parse { options[it] }
                fail("$key=$bad accepted")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals("INVALID_OPTIONS", failure.code)
            }
        }
    }

    @Test
    fun storeDomainMustBeAMyshopifyDomain() {
        val good = mapOf("shopId" to "123", "clientId" to "c", "storefrontAccessToken" to "t")
        fun parse(domain: String) = CustomerAccountConfig.parse { (good + ("storeDomain" to domain))[it] }
        assertEquals("my-shop1.myshopify.com", parse(" My-Shop1.MyShopify.COM\n").storeDomain)
        for (bad in BAD_STORE_DOMAINS) {
            try {
                parse(bad)
                fail("accepted $bad")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals(bad, "INVALID_OPTIONS", failure.code)
                assertTrue(failure.message.orEmpty(), failure.message.orEmpty().contains("<store>.myshopify.com"))
            }
        }
    }

    @Test
    fun parseRejectsABadApiVersion() {
        val good = mapOf("shopId" to "123", "clientId" to "c", "storeDomain" to "s.myshopify.com", "storefrontAccessToken" to "t")
        val parsers = listOf<Pair<String, (String) -> String>>(
            "customer" to { v -> CustomerAccountConfig.parse { (good + ("apiVersion" to v))[it] }.apiVersion },
            "storefront" to { v -> StorefrontConfig.parse { (good + ("apiVersion" to v))[it] }.apiVersion },
        )
        for ((name, parse) in parsers) {
            assertEquals(name, "unstable", parse(" unstable\n"))
            assertEquals(name, "2026-07", parse("2026-07"))
            assertEquals(name, CustomerAccountConfig.DEFAULT_API_VERSION, parse("  "))
            for (bad in BAD_API_VERSIONS) {
                try {
                    parse(bad)
                    fail("$name accepted $bad")
                } catch (failure: CustomerAuth.Failure) {
                    assertEquals(bad, "INVALID_OPTIONS", failure.code)
                    assertEquals("apiVersion must be YYYY-MM or unstable.", failure.message)
                }
            }
        }
    }

    @Test
    fun formBodyEscapesPlusAndEquals() {
        assertEquals("a=1%202&b=x%2By%3Dz", CustomerAccount.formBody(mapOf("b" to "x+y=z", "a" to "1 2")))
    }
}

/** API versions neither configuration may accept: they are part of request URLs. Mirrors the web and iOS lists. */
private val BAD_API_VERSIONS = listOf(
    "2026-1", "26-10", "2026-00", "2026-13", "latest", "Unstable", "2026-10/../x", "2026-10?a", "2026 10",
    "\u0662\u0660\u0662\u0666-10",
)

/** Domains neither configuration may accept: the access tokens would be sent to them. Mirrors the web and iOS lists. */
internal val BAD_STORE_DOMAINS = listOf(
    "shop.example.com", "example.com", "myshopify.com", ".myshopify.com", "-shop.myshopify.com", "a.b.myshopify.com",
    "shop.myshopify.com.evil.com", "evilmyshopify.com", "shop.myshopify.co", "user@shop.myshopify.com",
    "shop.myshopify.com:443", "shop.myshopify.com/x", "shop.myshopify.com.", "shop.myshopify.com?x",
    "shop.myshopify.com#x", "shop_1.myshopify.com", "sh\u00f6p.myshopify.com", "shop.myshopify.com\nevil.com",
    "{your-store}.myshopify.com",
)

/** The session: sign-in completion, storage, refresh, expiry, cart attach and sign-out. */
class CustomerAccountTest {
    /** Stored blobs. */
    private lateinit var store: MemoryStore
    /** Scripted network. */
    private lateinit var http: FakeHttp
    /** Current time in ms, read by the account. */
    private var clock = 1_000_000_000L
    /** How often `onExpired` ran. */
    private var expiredCount = 0
    /** Lines the account logged (storage failures). */
    private val logged = mutableListOf<String>()
    /** Settings used by every test. */
    private val config = CustomerAccountConfig("123", "client", "shop.myshopify.com", "sf")

    /** Fresh fakes for each test. */
    @Before
    fun setUp() {
        store = MemoryStore()
        http = FakeHttp()
        clock = 1_000_000_000L
        expiredCount = 0
        logged.clear()
    }

    /** A fresh account over the shared fakes. */
    private fun account() = CustomerAccount(config, store, http, { clock }, { expiredCount++ })

    /** An account that has completed sign-in with access token `a1`. */
    private fun signedIn(): CustomerAccount {
        http.replies += "/oauth/token" to tokenReply("a1")
        http.replies += "/account/customer/api/" to customerReply
        return account().also {
            it.completeSignIn("code", "verifier")
            http.replies.clear()
            http.sent.clear()
        }
    }

    @Test
    fun signedInCustomerIdFollowsTheSessionAndIsNullOnceSignedOut() {
        val account = signedIn()
        assertEquals(account.stored!!.customer.id, account.signedInCustomerId)

        account.signOut(null)

        assertNull(account.signedInCustomerId)
    }

    @Test
    fun aRetiredAccountReportsNoSignedInCustomer() {
        val account = signedIn()

        account.retire()

        assertNull(account.signedInCustomerId)
    }

    /** Runs [block] and returns the reject code it threw. */
    private fun codeOf(block: () -> Unit): String? = failureOf(block)?.code

    /** Runs [block] and returns the [CustomerAuth.Failure] it threw, or `null`. Other exceptions propagate. */
    private fun failureOf(block: () -> Unit): CustomerAuth.Failure? = try {
        block()
        null
    } catch (failure: CustomerAuth.Failure) {
        failure
    }

    /** An account over [throwing] with the shared HTTP fake, clock and expiry counter, logging to [logged]. */
    private fun account(throwing: ThrowingStore) =
        CustomerAccount(config, throwing, http, { clock }, { expiredCount++ }, { logged += it })

    /** Asserts something was logged and no line carries a token, the blob or the exception message. */
    private fun assertLoggedWithoutValues() {
        assertTrue("storage failures are logged", logged.isNotEmpty())
        for (line in logged) {
            for (secret in listOf("a1", "a2", "r1", "r2", "id1", "accessToken", STORE_DETAIL)) {
                assertFalse("log line leaks '$secret': $line", line.contains(secret))
            }
            assertTrue(line, line.contains("IllegalStateException"))
        }
    }

    /** Signs in with access token `a1` and refresh token `r1` through [account]. */
    private fun signIn(account: CustomerAccount): JSONObject {
        http.replies += "/oauth/token" to tokenReply("a1")
        http.replies += "/account/customer/api/" to customerReply
        return account.completeSignIn("code", "verifier").also {
            http.replies.clear()
            http.sent.clear()
        }
    }

    /** Asserts a refresh answered with [status] fails `REQUEST_FAILED` naming the status and keeps the session. */
    private fun assertRefreshStatusKeepsSession(status: Int) {
        val account = signedIn()
        val blob = store.items["123:client"]
        http.replies += "/oauth/token" to json(status, JSONObject().put("error", "slow_down"))
        clock += 7_200_000
        val failure = failureOf { account.validAccessToken() }
        assertEquals("REQUEST_FAILED", failure?.code)
        assertTrue(failure?.message.orEmpty(), failure?.message.orEmpty().contains("HTTP $status"))
        assertEquals("a1", account.stored?.accessToken)
        assertEquals(blob, store.items["123:client"])
        assertEquals(0, expiredCount)
    }

    @Test
    fun signInExchangesCodeStoresSessionAndReturnsCustomerWithoutTokens() {
        http.replies += "/oauth/token" to tokenReply("a1")
        http.replies += "/account/customer/api/" to customerReply
        val payload = account().completeSignIn("code", "verifier")

        val token = form(http.to("/oauth/token")[0])
        assertEquals("authorization_code", token["grant_type"])
        assertEquals("verifier", token["code_verifier"])
        assertEquals("shop.123.app://callback", token["redirect_uri"])
        assertEquals("a1", http.to("/account/customer/api/2026-10/graphql")[0].headers["Authorization"])
        assertEquals(true, payload.getBoolean("signedIn"))
        assertEquals("ada@example.com", payload.getJSONObject("customer").getString("email"))
        assertEquals(clock + 3_600_000, payload.getLong("expiresAt"))
        assertFalse("tokens must not reach JavaScript", payload.toString().contains("a1"))
        assertNotNull(store.items["123:client"])
    }

    @Test
    fun sessionSurvivesANewAccountInstance() {
        signedIn()
        val reloaded = account()
        assertTrue(reloaded.sessionPayload().getBoolean("signedIn"))
        assertEquals("id1", reloaded.stored?.idToken)
    }

    @Test
    fun failedCustomerQueryStoresNothing() {
        http.replies += "/oauth/token" to tokenReply("a1")
        http.replies += "/account/customer/api/" to HttpReply(500, "")
        assertEquals("REQUEST_FAILED", codeOf { account().completeSignIn("c", "v") })
        assertTrue(store.items.isEmpty())
    }

    @Test
    fun freshTokenIsUsedWithoutRefresh() {
        val account = signedIn()
        clock += 3_600_000 - CustomerAccount.REFRESH_MARGIN_MS - 1
        assertEquals("a1", account.validAccessToken())
        assertTrue(http.sent.isEmpty())
    }

    @Test
    fun nearExpiryRefreshesOnceForConcurrentCallersAndKeepsIdToken() {
        val account = signedIn()
        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        clock += 3_600_000 - 60_000
        val tokens = (1..4).map { Thread { account.validAccessToken() }.also { it.start() } }
        tokens.forEach { it.join() }
        assertEquals("a2", account.validAccessToken())
        assertEquals(1, http.to("/oauth/token").size)
        assertEquals("r1", form(http.sent[0])["refresh_token"])
        assertEquals("r2", account.stored?.refreshToken)
        assertEquals("refresh responses carry no ID token; keep the sign-in one", "id1", account.stored?.idToken)
    }

    @Test
    fun refusedRefreshDeletesSessionAndReportsExpired() {
        val account = signedIn()
        http.replies += "/oauth/token" to json(400, JSONObject().put("error", "invalid_grant"))
        clock += 7_200_000
        assertEquals("SESSION_EXPIRED", codeOf { account.validAccessToken() })
        assertNull(account.stored)
        assertTrue(store.items.isEmpty())
        assertEquals(1, expiredCount)
    }

    @Test
    fun customerApiRefreshesOnceAfter401AndSendsTheQueryAgain() {
        val account = signedIn()
        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        http.replies += "/account/customer/api/" to json(401, JSONObject())
        assertEquals("REQUEST_FAILED", codeOf { account.customerApi("{ x }", JSONObject()) })
        assertEquals(1, http.to("/oauth/token").size)
        val calls = http.to("/account/customer/api/")
        assertEquals(listOf("a1", "a2"), calls.map { it.headers["Authorization"] })
        assertEquals("r2", account.stored?.refreshToken)
    }

    @Test
    fun customerApiExpiresTheSessionWhenTheRefreshAfter401IsRefused() {
        val account = signedIn()
        http.replies += "/oauth/token" to json(400, JSONObject().put("error", "invalid_grant"))
        http.replies += "/account/customer/api/" to json(401, JSONObject())
        assertEquals("SESSION_EXPIRED", codeOf { account.customerApi("{ x }", JSONObject()) })
        assertNull(account.stored)
        assertEquals(1, expiredCount)
        assertEquals(1, http.to("/account/customer/api/").size)
    }

    /** Delays the account asked to sleep, in ms; the injected sleep records instead of waiting. */
    private val slept = mutableListOf<Long>()

    /** [signedIn] but with a recording sleep, so retry tests run instantly. */
    private fun signedInRecordingSleep(): CustomerAccount {
        http.replies += "/oauth/token" to tokenReply("a1")
        http.replies += "/account/customer/api/" to customerReply
        val account = CustomerAccount(config, store, http, { clock }, { expiredCount++ }, { logged += it }, { slept += it })
        account.completeSignIn("code", "verifier")
        http.replies.clear()
        http.sent.clear()
        slept.clear()
        return account
    }

    /** A successful GraphQL answer. */
    private fun ok() = json(200, JSONObject().put("data", JSONObject().put("customer", JSONObject().put("id", "c"))))

    /** A 200 answer carrying a cost-throttle error. */
    private fun costThrottled() = json(
        200,
        JSONObject().put(
            "errors",
            JSONArray().put(JSONObject().put("message", "Throttled").put("extensions", JSONObject().put("code", "THROTTLED"))),
        ),
    )

    /** A 429 answer with an optional `Retry-After`. */
    private fun tooMany(retryAfter: String?) =
        HttpReply(429, "{}", if (retryAfter == null) emptyMap() else mapOf("Retry-After" to retryAfter))

    /** Replies handed out for the Customer API in order; the last one repeats. */
    private fun scriptApi(vararg answers: HttpReply) {
        var i = 0
        http.dynamic = { url -> if (url.contains("/account/customer/api/")) answers[minOf(i++, answers.size - 1)] else null }
    }

    @Test
    fun customerApiRetriesAfterHttp429HonouringRetryAfter() {
        val account = signedInRecordingSleep()
        scriptApi(tooMany("3"), ok())
        assertEquals("c", account.customerApi("{ x }", JSONObject()).getJSONObject("customer").getString("id"))
        assertEquals(listOf(3_000L), slept)
        assertEquals(2, http.to("/account/customer/api/").size)
    }

    @Test
    fun customerApiRefreshesOnlyOnceWhenThrottledAfterA401() {
        val account = signedInRecordingSleep()
        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        scriptApi(json(401, JSONObject()), costThrottled(), tooMany(null), ok())
        assertEquals("c", account.customerApi("{ x }", JSONObject()).getJSONObject("customer").getString("id"))
        assertEquals("the 401 refreshes once; the throttle retries reuse that token", 1, http.to("/oauth/token").size)
        assertEquals(listOf("a1", "a2", "a2", "a2"), http.to("/account/customer/api/").map { it.headers["Authorization"] })
    }

    @Test
    fun customerApiCapsRetryAfterAtTenSeconds() {
        val account = signedInRecordingSleep()
        scriptApi(tooMany("60"), ok())
        account.customerApi("{ x }", JSONObject())
        assertEquals(listOf(10_000L), slept)
    }

    @Test
    fun customerApiBacksOffOnCostThrottlingAndOnAMissingRetryAfter() {
        val account = signedInRecordingSleep()
        scriptApi(costThrottled(), tooMany(null), ok())
        account.customerApi("{ x }", JSONObject())
        assertEquals("1 s, then 2 s", listOf(1_000L, 2_000L), slept)
    }

    @Test
    fun customerApiGivesUpAfterTwoRetries() {
        val account = signedInRecordingSleep()
        scriptApi(tooMany("1"))
        val failure = failureOf { account.customerApi("{ x }", JSONObject()) }
        assertEquals("REQUEST_FAILED", failure?.code)
        assertEquals("one try and two retries", 3, http.to("/account/customer/api/").size)
        assertEquals(2, slept.size)
        assertNotNull(account.stored)
    }

    @Test
    fun customerApiIgnoresAnUnparsableRetryAfter() {
        val account = signedInRecordingSleep()
        scriptApi(tooMany("Wed, 21 Oct 2026 07:28:00 GMT"), ok())
        account.customerApi("{ x }", JSONObject())
        assertEquals("falls back to the 1 s backoff", listOf(1_000L), slept)
    }

    @Test
    fun otherGraphQlErrorsAreNotRetried() {
        val account = signedInRecordingSleep()
        scriptApi(json(200, JSONObject().put("errors", JSONArray().put(JSONObject().put("message", "boom")))))
        assertEquals("REQUEST_FAILED", codeOf { account.customerApi("{ x }", JSONObject()) })
        assertEquals(1, http.to("/account/customer/api/").size)
        assertTrue(slept.isEmpty())
    }

    @Test
    fun networkFailureDuringRefreshKeepsSession() {
        val account = signedIn()
        http.replies += "/oauth/token" to null
        clock += 7_200_000
        assertEquals("REQUEST_FAILED", codeOf { account.validAccessToken() })
        assertNotNull(account.stored)
        assertEquals(0, expiredCount)
    }

    @Test
    fun attachSendsTokenToStorefrontAndReturnsCheckoutUrl() {
        val account = signedIn()
        http.replies += "/api/2026-10/graphql.json" to json(
            200,
            JSONObject().put(
                "data",
                JSONObject().put(
                    "cartBuyerIdentityUpdate",
                    JSONObject().put("userErrors", org.json.JSONArray()).put(
                        "cart",
                        JSONObject().put("id", "gid://shopify/Cart/1").put("checkoutUrl", "https://shop/cart/c/1?key=k")
                            .put("buyerIdentity", JSONObject().put("customer", JSONObject().put("id", "gid://shopify/Customer/1"))),
                    ),
                ),
            ),
        )
        val result = account.attach("gid://shopify/Cart/1")
        assertEquals("https://shop/cart/c/1?key=k", result.getString("checkoutUrl"))
        assertEquals("gid://shopify/Customer/1", result.getString("customerId"))
        val request = http.sent[0]
        assertTrue(request.url.startsWith("https://shop.myshopify.com/"))
        assertEquals("sf", request.headers["X-Shopify-Storefront-Access-Token"])
        val identity = JSONObject(request.body!!).getJSONObject("variables").getJSONObject("buyerIdentity")
        assertEquals("a1", identity.getString("customerAccessToken"))
        assertFalse("an attach leaves the email and phone alone", identity.has("email") || identity.has("phone"))
    }

    @Test
    fun attachReportsUserErrorsAndSignedOutState() {
        assertEquals("NOT_SIGNED_IN", codeOf { account().attach("x") })
        val account = signedIn()
        http.replies += "graphql.json" to json(
            200,
            JSONObject().put(
                "data",
                JSONObject().put(
                    "cartBuyerIdentityUpdate",
                    JSONObject().put("cart", JSONObject.NULL).put(
                        "userErrors",
                        org.json.JSONArray().put(JSONObject().put("message", "The specified cart does not exist.")),
                    ),
                ),
            ),
        )
        assertEquals("CART_UPDATE_FAILED", codeOf { account.attach("x") })
    }

    @Test
    fun aForgedErrorCallbackReportsAStateMismatchNotTheAttackersText() {
        val failure = failureOf { CustomerAuth.code("shop.123.app://callback?error=evil&error_description=call+me", "s1") }
        assertEquals("state mismatch", failure?.message)
    }

    @Test
    fun aMalformedPercentEscapeInTheCallbackFailsSignInInsteadOfCrashing() {
        for (bad in listOf("code=%zz&state=s1", "code=abc&state=%", "code=abc&state=s1&x=%2", "%g1=a&state=s1")) {
            val failure = failureOf { CustomerAuth.code("shop.123.app://callback?$bad", "s1") }
            assertEquals(bad, "SIGN_IN_FAILED", failure?.code)
            assertEquals(bad, "callback URL was malformed", failure?.message)
        }
    }

    @Test
    fun signOutDeletesTheSessionBeforeAnyRequestIsSent() {
        val account = signedIn()
        val seenAtRequest = mutableListOf<Pair<String, Boolean>>()
        http.dynamic = { url ->
            seenAtRequest += url to (store.items.isEmpty() && account.stored == null)
            null
        }
        http.replies += "graphql.json" to null
        http.replies += "/logout" to null
        account.signOut("gid://shopify/Cart/1")
        assertTrue(seenAtRequest.isNotEmpty())
        assertTrue("every request ran after the session was deleted: $seenAtRequest", seenAtRequest.all { it.second })
        assertEquals("the deleted session's ID token still reaches the logout request", "id1",
            CustomerAuth.queryParameters(http.to("/logout")[0].url)["id_token_hint"])
    }

    @Test
    fun aRetiredAccountNeverTouchesTheStoreOrExpiresAndRefusesSignIn() {
        val account = signedIn()
        val saved = store.items.toMap()
        account.retire()
        // Sign-out, expiry and a new sign-in on the old account must leave the shared store alone.
        http.replies += "/oauth/token" to json(401, JSONObject())
        clock += 7_200_000
        assertEquals("NOT_SIGNED_IN", codeOf { account.validAccessToken() })
        assertTrue("a retired account sends nothing for a token", http.sent.isEmpty())
        assertEquals(0, expiredCount)
        assertEquals(saved, store.items)
        assertEquals("NOT_SIGNED_IN", codeOf { account.completeSignIn("code", "verifier") })
        account.signOut(null)
        assertEquals(saved, store.items)
    }

    @Test
    fun aRetiredAccountRefusesItsTokenEvenWhileItIsStillFresh() {
        val account = signedIn()
        account.retire()
        assertEquals("NOT_SIGNED_IN", codeOf { account.validAccessToken() })
        assertEquals("NOT_SIGNED_IN", codeOf { account.validAccessToken(forceRefresh = true) })
        assertTrue(http.sent.isEmpty())
    }

    @Test
    fun anAccountRetiredDuringARefreshNeitherReturnsTheTokenNorWritesTheSessionBack() {
        // A successful refresh and a refused one both end NOT_SIGNED_IN once the account was retired, as on iOS.
        for (reply in listOf(tokenReply("a2", refresh = "r2", id = null), json(401, JSONObject()))) {
            val old = signedIn()
            val replacement = account()
            http.dynamic = { url ->
                if (!url.contains("/oauth/token")) null else {
                    old.retire()
                    // The replacement signs out while the old account's refresh is in flight.
                    replacement.signOut(null)
                    reply
                }
            }
            assertEquals("NOT_SIGNED_IN", codeOf { old.validAccessToken(forceRefresh = true) })
            assertTrue("the retired account must not have saved a session", store.items.isEmpty())
            assertEquals(0, expiredCount)
            http.dynamic = { null }
            http.sent.clear()
        }
    }

    @Test
    fun signInRecordsTheStoreDomainAndARefreshKeepsIt() {
        val account = signedIn()
        assertEquals("shop.myshopify.com", JSONObject(store.items.getValue("123:client")).getString("storeDomain"))
        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        account.validAccessToken(forceRefresh = true)
        assertEquals("shop.myshopify.com", JSONObject(store.items.getValue("123:client")).getString("storeDomain"))
    }

    @Test
    fun aSessionIsNotUsedWithAnotherStoreDomainButIsKept() {
        signedIn()
        val saved = store.items.toMap()
        val other = CustomerAccount(config.copy(storeDomain = "other.myshopify.com"), store, http, { clock })
        assertFalse(other.sessionPayload().getBoolean("signedIn"))
        assertNull(other.signedInCustomerId)
        assertEquals("NOT_SIGNED_IN", codeOf { other.validAccessToken(forceRefresh = true) })
        assertTrue(http.sent.isEmpty())
        assertEquals("the right settings still find it", saved, store.items)
        assertTrue(account().sessionPayload().getBoolean("signedIn"))
    }

    @Test
    fun aSessionStoredBeforeDomainsWereRecordedStaysSignedInAndIsBound() {
        signedIn()
        val legacy = JSONObject(store.items.getValue("123:client")).apply { remove("storeDomain") }
        store.items["123:client"] = legacy.toString()
        assertEquals("a1", account().validAccessToken())
        assertEquals("shop.myshopify.com", JSONObject(store.items.getValue("123:client")).getString("storeDomain"))
    }

    @Test
    fun aLegacySessionSurvivesAStoreThatCannotRecordTheDomain() {
        val throwing = ThrowingStore()
        signIn(account(throwing))
        val legacy = JSONObject(throwing.items.getValue("123:client")).apply { remove("storeDomain") }.toString()
        throwing.items["123:client"] = legacy
        throwing.failSave = true
        assertEquals("a1", account(throwing).validAccessToken())
        assertEquals("the old blob is not deleted", legacy, throwing.items["123:client"])
    }

    @Test
    fun customerApiRefreshesOnA401EvenWhenTheBodyHoldsGraphQlErrors() {
        val account = signedInRecordingSleep()
        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        val errorBody = json(401, JSONObject().put("errors", JSONArray().put(JSONObject().put("message", "Unauthorized"))))
        scriptApi(errorBody, ok())
        assertEquals("c", account.customerApi("{ x }", JSONObject()).getJSONObject("customer").getString("id"))
        assertEquals(1, http.to("/oauth/token").size)
        assertEquals(listOf("a1", "a2"), http.to("/account/customer/api/").map { it.headers["Authorization"] })
    }

    @Test
    fun signOutDetachesCartLogsOutAndDeletesEvenWhenOffline() {
        val account = signedIn()
        http.replies += "graphql.json" to null
        http.replies += "/logout" to null
        assertTrue(account.signOut("gid://shopify/Cart/1"))
        val identity = JSONObject(http.to("graphql.json")[0].body!!).getJSONObject("variables").getJSONObject("buyerIdentity")
        assertTrue(identity.isNull("customerAccessToken"))
        assertTrue("the detach also clears the email Shopify copied onto the cart", identity.has("email") && identity.isNull("email"))
        assertTrue("the detach also clears the phone", identity.has("phone") && identity.isNull("phone"))
        val logout = http.to("/logout")[0].url
        assertTrue(logout.startsWith("https://shopify.com/authentication/123/logout?"))
        assertEquals("id1", CustomerAuth.queryParameters(logout)["id_token_hint"])
        assertNull(account.stored)
        assertTrue(store.items.isEmpty())
        assertFalse(account.signOut(null))
    }

    @Test
    fun undecodableStoredBlobIsDeleted() {
        store.items["123:client"] = "not json"
        assertFalse(account().sessionPayload().getBoolean("signedIn"))
        assertTrue(store.items.isEmpty())
    }

    @Test
    fun signOutRemovesDeliveryAddressesTheDetachLeft() {
        val account = signedIn()
        http.bodyReplies += "cartBuyerIdentityUpdate" to json(200, cartPayload(listOf("gid://shopify/CartSelectableAddress/a")))
        http.bodyReplies += "cartDeliveryAddressesRemove" to json(
            200,
            JSONObject().put(
                "data",
                JSONObject().put(
                    "cartDeliveryAddressesRemove",
                    JSONObject().put("cart", JSONObject().put("id", "gid://shopify/Cart/1")).put("userErrors", JSONArray()),
                ),
            ),
        )
        http.replies += "/logout" to json(200, JSONObject())
        account.signOut("gid://shopify/Cart/1")
        val graphQL = http.to("graphql.json")
        assertEquals(2, graphQL.size)
        val variables = JSONObject(graphQL[1].body!!).getJSONObject("variables")
        assertEquals("gid://shopify/Cart/1", variables.getString("cartId"))
        assertEquals("gid://shopify/CartSelectableAddress/a", variables.getJSONArray("addressIds").getString(0))
    }

    @Test
    fun signOutWithoutSessionStillCleansTheCart() {
        val account = account()
        http.bodyReplies += "cartBuyerIdentityUpdate" to json(200, cartPayload(emptyList()))
        assertFalse(account.signOut("gid://shopify/Cart/1"))
        assertEquals(1, http.to("graphql.json").size)
        assertTrue(http.to("/logout").isEmpty())
    }

    /** A `cartBuyerIdentityUpdate` response with no customer and the given delivery address ids. */
    private fun cartPayload(addressIds: List<String>) = JSONObject().put(
        "data",
        JSONObject().put(
            "cartBuyerIdentityUpdate",
            JSONObject().put(
                "cart",
                JSONObject().put("id", "gid://shopify/Cart/1").put("checkoutUrl", "https://shop/cart/c/1").put(
                    "delivery",
                    JSONObject().put(
                        "addresses",
                        JSONArray(addressIds.map { JSONObject().put("id", it) }),
                    ),
                ),
            ).put("userErrors", JSONArray()),
        ),
    )

    @Test
    fun throwingStoreSaveKeepsSessionInMemory() {
        val throwing = ThrowingStore()
        signIn(account(throwing))
        assertNotNull("an earlier session was persisted", throwing.items["123:client"])

        throwing.failSave = true
        val account = account(throwing)
        val payload = signIn(account)
        assertTrue(payload.getBoolean("signedIn"))
        assertEquals("a1", account.stored?.accessToken)
        assertEquals("a1", account.validAccessToken())
        assertNull("the stale blob is removed so a restart cannot restore it", throwing.items["123:client"])

        http.replies += "/oauth/token" to tokenReply("a2", refresh = "r2", id = null)
        clock += 7_200_000
        assertEquals("a2", account.validAccessToken())
        assertEquals("r2", account.stored?.refreshToken)
        assertEquals(0, expiredCount)
        assertFalse("nothing survives a restart", account(throwing).sessionPayload().getBoolean("signedIn"))
        assertLoggedWithoutValues()
    }

    @Test
    fun throwingStoreLoadAndDeleteAreTolerated() {
        val throwing = ThrowingStore(failLoad = true, failDelete = true)
        throwing.items["123:client"] = "not json"
        val account = account(throwing)
        assertFalse(account.sessionPayload().getBoolean("signedIn"))

        throwing.failLoad = false
        assertFalse("an undecodable blob whose delete fails reads as signed out", account(throwing).sessionPayload().getBoolean("signedIn"))

        signIn(account)
        assertTrue(account.signOut(null))
        assertNull(account.stored)
        assertFalse(account.signOut(null))

        signIn(account)
        http.replies += "/oauth/token" to json(401, JSONObject())
        clock += 7_200_000
        assertEquals("SESSION_EXPIRED", codeOf { account.validAccessToken() })
        assertNull(account.stored)
        assertEquals(1, expiredCount)
        assertLoggedWithoutValues()
    }

    @Test
    fun rateLimitedRefreshKeepsSession() = assertRefreshStatusKeepsSession(429)

    @Test
    fun timeoutStatusRefreshKeepsSession() = assertRefreshStatusKeepsSession(408)

    @Test
    fun unauthorizedRefreshExpires() {
        val account = signedIn()
        http.replies += "/oauth/token" to HttpReply(401, "")
        clock += 7_200_000
        val failure = failureOf { account.validAccessToken() }
        assertEquals("SESSION_EXPIRED", failure?.code)
        assertTrue(failure?.message.orEmpty(), failure?.message.orEmpty().contains("HTTP 401"))
        assertNull(account.stored)
        assertTrue(store.items.isEmpty())
        assertEquals(1, expiredCount)
    }
}
