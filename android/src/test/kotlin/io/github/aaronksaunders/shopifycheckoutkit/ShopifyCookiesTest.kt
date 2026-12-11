// JVM tests for ShopifyCookies.clear, which sign-out and an unsuccessful embedded sign-in use to expire
// the Shopify sign-in cookies in the app-wide cookie store. Uses a fake CookieJar; the live
// CookieManager adapter is checked on an emulator (leaf-1.3 gate G7 counts cookie names, never values).
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*ShopifyCookiesTest*'`.
package io.github.aaronksaunders.shopifycheckoutkit

import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/** In-memory [CookieJar]: names per URL, and every write and flush recorded. */
private class FakeJar(private val names: Map<String, List<String>>) : CookieJar {
    /** URLs whose cookie names were read, in order. */
    val reads = mutableListOf<String>()

    /** Writes received, as (url, Set-Cookie string). */
    val writes = mutableListOf<Pair<String, String>>()

    /** Number of [flush] calls. */
    var flushes = 0

    /** See [CookieJar.cookieNames]. */
    override fun cookieNames(url: String): List<String> {
        reads += url
        return names[url].orEmpty()
    }

    /** See [CookieJar.setCookie]. */
    override fun setCookie(url: String, setCookie: String) {
        writes += url to setCookie
    }

    /** See [CookieJar.flush]. */
    override fun flush() {
        flushes++
    }
}

/** Tests for [ShopifyCookies.clear] against a [FakeJar]: shopify.com only, every sign-in path, both domain variants. */
class ShopifyCookiesTest {
    /** A shop id; the sign-in cookie paths are derived from it. */
    private val shop = "68507795591"

    /** Every path [ShopifyCookies.clear] must cover for [shop]: the root and the three seen on a device. */
    private val paths = listOf("/", "/$shop", "/$shop/auth", "/authentication/$shop")

    /** The parsed attributes of a Set-Cookie string, names lower-cased. */
    private fun attributes(setCookie: String): Map<String, String> =
        setCookie.split(';').drop(1).associate { part ->
            part.substringBefore('=').trim().lowercase() to part.substringAfter('=', "").trim()
        }

    /** Asserts [jar] expired [name] on shopify.com at every one of [paths], host-only and for `.shopify.com`. */
    private fun assertExpiredEverywhere(jar: FakeJar, name: String) {
        val variants = jar.writes.filter { (url, value) -> url.startsWith("https://shopify.com") && value.substringBefore('=') == name }
        val seen = variants.map { attributes(it.second)["path"] to attributes(it.second)["domain"] }.toSet()
        val wanted = paths.flatMap { path -> listOf(path to null, path to ".shopify.com") }.toSet()
        assertEquals(name, wanted, seen)
        for ((url, value) in variants) {
            assertEquals(value, "", value.substringBefore(';').substringAfter('='))
            assertEquals(value, "0", attributes(value)["max-age"])
            // The write goes to a URL on the cookie's own path, or WebView refuses a Path outside the URL.
            assertEquals(value, "https://shopify.com" + attributes(value)["path"], url)
        }
    }

    @Test
    fun expiresEveryShopifyCookieVariant() {
        val jar = FakeJar(
            mapOf(
                "https://shopify.com/" to listOf("_shopify_s", "__Host-session", "customer_auth"),
                "https://ridgeline.myshopify.com" to listOf("cart", "_shopify_y"),
            ),
        )
        val count = ShopifyCookies.clear(jar, shop)

        for (name in listOf("_shopify_s", "__Host-session", "customer_auth")) assertExpiredEverywhere(jar, name)
        assertEquals(3, count)
        assertEquals(3 * paths.size * 2, jar.writes.size)
        assertEquals(1, jar.flushes)
    }

    @Test
    fun expiresPathScopedSignInCookies() {
        // Measured on an API 33 emulator: Shopify sets _shopify_essential host-only on shopify.com with
        // Path=/{shopId}, /{shopId}/auth and /authentication/{shopId}, so a lookup at "/" reports nothing.
        val jar = FakeJar(
            mapOf(
                "https://shopify.com/$shop" to listOf("_shopify_essential"),
                "https://shopify.com/$shop/auth" to listOf("_shopify_essential"),
                "https://shopify.com/authentication/$shop" to listOf("_shopify_essential"),
            ),
        )
        assertEquals(1, ShopifyCookies.clear(jar, shop))
        assertExpiredEverywhere(jar, "_shopify_essential")
        assertEquals(1, jar.flushes)
    }

    @Test
    fun leavesOtherHostsAlone() {
        val jar = FakeJar(
            mapOf(
                "https://shopify.com/" to listOf("_shopify_s"),
                "https://ridgeline.myshopify.com" to listOf("cart"),
                "https://example.com" to listOf("other"),
            ),
        )
        ShopifyCookies.clear(jar, shop)

        // Only shopify.com is read or written: the store's own domain (checkout cookies) and other hosts are kept.
        assertEquals(paths.map { "https://shopify.com$it" }, jar.reads)
        assertTrue(jar.writes.toString(), jar.writes.all { it.first.startsWith("https://shopify.com/") })
        assertTrue(jar.writes.toString(), jar.writes.none { it.second.startsWith("other=") || it.second.startsWith("cart=") })
        assertEquals(paths.size * 2, jar.writes.size)

        val empty = FakeJar(emptyMap())
        assertEquals(0, ShopifyCookies.clear(empty, shop))
        assertEquals(paths.map { "https://shopify.com$it" }, empty.reads)
        assertEquals(0, empty.writes.size)
        assertEquals(0, empty.flushes)
    }
}
