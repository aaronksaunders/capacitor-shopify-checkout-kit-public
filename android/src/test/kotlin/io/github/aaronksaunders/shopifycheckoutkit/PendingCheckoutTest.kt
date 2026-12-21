// JVM tests for lost-order detection: StorefrontConfig.parse and PendingCheckoutTracker (recording the
// cart passed to `present`, clearing it on a delivered `checkoutComplete`, and checkPendingCheckout's
// statuses, including a record made under another store and a record saved before records carried a store
// domain), with an in-memory store, a one-reply HTTP fake and a settable clock. Mirrors
// ios/Tests/.../PendingCheckoutTests.swift.
//
// Run: `cd android && ./gradlew testDebugUnitTest` (or from demo-app/android:
// `./gradlew :capacitor-shopify-checkout-kit:testDebugUnitTest`).
package io.github.aaronksaunders.shopifycheckoutkit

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

/** In-memory [PendingCheckoutStore]. */
private class MemoryPendingStore : PendingCheckoutStore {
    /** The saved text. */
    var value: String? = null

    /** See [PendingCheckoutStore.load]. */
    override fun load() = value

    /** See [PendingCheckoutStore.save]. */
    override fun save(value: String) {
        this.value = value
    }

    /** See [PendingCheckoutStore.delete]. */
    override fun delete() {
        value = null
    }
}

/** [CustomerHttp] answering every request with [reply] (`null`: transport failure); records URLs, headers and bodies. */
private class OneReplyHttp : CustomerHttp {
    /** The scripted reply. */
    var reply: HttpReply? = null

    /** Requests received: URL, headers, body. */
    val sent = mutableListOf<Triple<String, Map<String, String>, String?>>()

    /** See [CustomerHttp.send]. */
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
        sent += Triple(url, headers, body)
        return reply ?: throw IOException("offline")
    }
}

/** [StorefrontConfig] parsing and every [PendingCheckoutTracker] status. */
class PendingCheckoutTest {
    /** Settings used by every check. */
    private val config = StorefrontConfig("shop.myshopify.com", "sf", "2026-10")

    /** Backing store of [tracker]. */
    private lateinit var store: MemoryPendingStore

    /** Transport of [tracker]. */
    private lateinit var http: OneReplyHttp

    /** The time [tracker] sees. */
    private var clock = 1_800_000_000_000L

    /** The tracker under test. */
    private lateinit var tracker: PendingCheckoutTracker

    /** A fresh tracker with an empty store before every test. */
    @Before
    fun setUp() {
        store = MemoryPendingStore()
        http = OneReplyHttp()
        tracker = PendingCheckoutTracker(store, http) { clock }
    }

    @Test
    fun parseAcceptsOnlyMyshopifyDomains() {
        fun parse(domain: String) = StorefrontConfig.parse { mapOf("storeDomain" to domain, "storefrontAccessToken" to "t")[it] }
        assertEquals("shop.myshopify.com", parse(" SHOP.myshopify.com ").storeDomain)
        for (bad in BAD_STORE_DOMAINS) {
            try {
                parse(bad)
                fail("accepted $bad")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals("INVALID_OPTIONS", failure.code)
            }
        }
    }

    @Test
    fun parseRequiresDomainAndToken() {
        for (options in listOf(
            mapOf("storeDomain" to "shop.myshopify.com"),
            mapOf("storeDomain" to "https://shop.myshopify.com", "storefrontAccessToken" to "t"),
        )) {
            try {
                StorefrontConfig.parse { options[it] }
                fail("expected INVALID_OPTIONS for $options")
            } catch (failure: CustomerAuth.Failure) {
                assertEquals("INVALID_OPTIONS", failure.code)
            }
        }
        val parsed = StorefrontConfig.parse { mapOf("storeDomain" to " shop.myshopify.com ", "storefrontAccessToken" to "t")[it] }
        assertEquals(StorefrontConfig("shop.myshopify.com", "t", CustomerAccountConfig.DEFAULT_API_VERSION), parsed)
    }

    @Test
    fun nothingRecordedIsNoneWithoutARequestOrSettings() {
        val result = tracker.check(null)
        assertEquals("none", result.getString("status"))
        assertFalse(result.has("cartId"))
        assertTrue(http.sent.isEmpty())
    }

    @Test
    fun cartGoneIsOrderedAndClearsTheRecord() {
        tracker.began("gid://shopify/Cart/1", "SHOP.myshopify.com")
        http.reply = HttpReply(200, """{"data":{"cart":null}}""")
        val result = tracker.check(config)
        assertEquals("ordered", result.getString("status"))
        assertEquals("gid://shopify/Cart/1", result.getString("cartId"))
        assertNull(tracker.record)

        val (url, headers, body) = http.sent.single()
        assertEquals("https://shop.myshopify.com/api/2026-10/graphql.json", url)
        assertEquals("sf", headers["X-Shopify-Storefront-Access-Token"])
        assertEquals("gid://shopify/Cart/1", JSONObject(body!!).getJSONObject("variables").getString("id"))
    }

    @Test
    fun recordFromAnotherStoreIsUnknown() {
        tracker.began("gid://shopify/Cart/1", "other.myshopify.com")
        http.reply = HttpReply(200, """{"data":{"cart":null}}""")
        val result = tracker.check(config)
        assertEquals("unknown", result.getString("status"))
        assertEquals("gid://shopify/Cart/1", result.getString("cartId"))
        assertEquals("other.myshopify.com", tracker.record?.storeDomain)
        assertTrue("another store's API is never asked", http.sent.isEmpty())
    }

    @Test
    fun legacyRecordWithoutStoreStillChecks() {
        store.value = """{"cartId":"gid://shopify/Cart/1","presentedAt":$clock}"""
        assertNull(tracker.record?.storeDomain)
        http.reply = HttpReply(200, """{"data":{"cart":null}}""")
        assertEquals("ordered", tracker.check(config).getString("status"))
        assertEquals(1, http.sent.size)
        assertNull(tracker.record)
    }

    @Test
    fun cartStillThereIsOpenAndKeepsTheRecord() {
        tracker.began("gid://shopify/Cart/1")
        http.reply = HttpReply(200, """{"data":{"cart":{"id":"gid://shopify/Cart/1"}}}""")
        assertEquals("open", tracker.check(config).getString("status"))
        assertEquals("gid://shopify/Cart/1", tracker.record?.cartId)
    }

    @Test
    fun failuresAreUnknownAndKeepTheRecord() {
        tracker.began("gid://shopify/Cart/1")
        for (reply in listOf(null, HttpReply(500, ""), HttpReply(200, """{"errors":[{"message":"bad"}]}"""), HttpReply(200, """{"data":{}}"""))) {
            http.reply = reply
            assertEquals("$reply", "unknown", tracker.check(config).getString("status"))
            assertNotNull(tracker.record)
        }
    }

    @Test
    fun completedClearsTheRecord() {
        tracker.began("gid://shopify/Cart/1")
        tracker.completed()
        assertEquals("none", tracker.check(config).getString("status"))
        assertTrue(http.sent.isEmpty())
    }

    @Test
    fun aNewPresentReplacesTheRecord() {
        tracker.began("gid://shopify/Cart/1")
        tracker.began("gid://shopify/Cart/2")
        assertEquals("gid://shopify/Cart/2", tracker.record?.cartId)
    }

    @Test
    fun recordOlderThanMaxAgeIsDroppedUnchecked() {
        tracker.began("gid://shopify/Cart/1")
        clock += PendingCheckoutTracker.MAX_AGE_MS + 1
        assertEquals("none", tracker.check(config).getString("status"))
        assertNull(tracker.record)
        assertTrue(http.sent.isEmpty())
    }

    @Test
    fun recordWithoutSettingsRejectsNotConfigured() {
        tracker.began("gid://shopify/Cart/1")
        try {
            tracker.check(null)
            fail("expected NOT_CONFIGURED")
        } catch (failure: CustomerAuth.Failure) {
            assertEquals("NOT_CONFIGURED", failure.code)
        }
        assertNotNull(tracker.record)
    }
}
