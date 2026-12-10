package io.github.aaronksaunders.shopifycheckoutkit

import android.webkit.CookieManager

/**
 * The cookie store [ShopifyCookies.clear] works on. [WebViewCookieJar] is the app's real store; tests
 * use a fake. Implementations must never log cookie values.
 */
internal interface CookieJar {
    /** Names of the cookies the store would send to [url] (for example `https://shopify.com/123`, which includes cookies on `/` and `/123`); empty when none. */
    fun cookieNames(url: String): List<String>

    /** Stores one `Set-Cookie` header value as if [url] had sent it. */
    fun setCookie(url: String, setCookie: String)

    /** Writes pending changes to disk. */
    fun flush()
}

/**
 * Removes Shopify sign-in cookies from the app-wide WebView cookie store.
 *
 * The embedded sign-in dialog (`CustomerAuth.showEmbedded`) is a plain `WebView`, so it shares the
 * global `CookieManager` with Capacitor's web view and Checkout Kit. A per-WebView store needs
 * androidx.webkit's multi-profile API, which needs a newer WebView than the plugin can rely on.
 * Without clearing, a later embedded sign-in can finish with the previous customer's Shopify
 * session (seen on an emulator: it completed 0.5 s after starting), even after sign-out when the
 * logout request failed.
 */
internal object ShopifyCookies {
    /** Customer Accounts sign-in host. */
    private const val SHOPIFY_HOST = "shopify.com"

    /** A date in the past, for WebViews that ignore `Max-Age`. */
    private const val EPOCH = "Thu, 01 Jan 1970 00:00:00 GMT"

    /**
     * The `shopify.com` paths sign-in cookies can be scoped to for [shopId]: `/` and the three paths
     * Shopify was seen to use on an API 33 emulator for `_shopify_essential` (`/{shopId}`,
     * `/{shopId}/auth`, `/authentication/{shopId}`). `CookieManager` reports a cookie only to URLs
     * under its path, and expires it only when the expiring header names the same path, so each path
     * is read and written separately.
     */
    fun paths(shopId: String): List<String> = listOf("/", "/$shopId", "/$shopId/auth", "/authentication/$shopId")

    /**
     * Expires every cookie [jar] reports for `https://shopify.com`, the Customer Accounts sign-in
     * host, at `/` and at each of [paths] for [shopId], then flushes, and returns how many distinct
     * names it expired (0 when the store reports none; then nothing is written or flushed).
     *
     * Every name found under any path is expired at every path, because the store cannot say which
     * path a name was set on. Each write has an empty value, `Max-Age=0`, a past `Expires`, `Secure`
     * (needed for `__Host-` cookies) and the path, sent to the URL of that path, in two variants:
     * host-only and `Domain=.shopify.com`, because the store cannot say which one the cookie was set
     * with. No other host is read or written: the store's own domain keeps its cookies (Checkout
     * Kit's checkout uses them), which also matches iOS, where sign-out removes only `shopify.com`
     * website data. A cookie on another path, or set for a subdomain such as `account.shopify.com`,
     * is not reported and survives. Works on the calling thread; the plugin calls it on the main
     * thread. Never reads or logs cookie values.
     */
    fun clear(jar: CookieJar, shopId: String): Int {
        val urls = paths(shopId).associateWith { path -> "https://$SHOPIFY_HOST$path" }
        val names = urls.values.flatMap { url -> jar.cookieNames(url) }.distinct()
        for (name in names) {
            for ((path, url) in urls) {
                val expired = "$name=; Max-Age=0; Expires=$EPOCH; Path=$path; Secure"
                jar.setCookie(url, expired)
                jar.setCookie(url, "$expired; Domain=.$SHOPIFY_HOST")
            }
        }
        if (names.isNotEmpty()) jar.flush()
        return names.size
    }

    /** Cookie names in a `Cookie` header such as `a=1; b=2` (values are dropped); empty for `null`. */
    fun names(cookieHeader: String?): List<String> =
        cookieHeader.orEmpty()
            .split(';')
            .map { it.substringBefore('=').trim() }
            .filter { it.isNotEmpty() }
}

/**
 * [CookieJar] over the app's [CookieManager]. `CookieManager.getInstance()` throws when no WebView
 * package is installed or it is being updated, so callers guard it. Use from the main thread.
 */
internal class WebViewCookieJar(
    /** The process-wide WebView cookie store. */
    private val manager: CookieManager = CookieManager.getInstance(),
) : CookieJar {
    /** Names from `CookieManager.getCookie`; values are discarded at once. */
    override fun cookieNames(url: String): List<String> = ShopifyCookies.names(manager.getCookie(url))

    /** See [CookieJar.setCookie]. */
    override fun setCookie(url: String, setCookie: String) {
        manager.setCookie(url, setCookie)
    }

    /** See [CookieJar.flush]. */
    override fun flush() {
        manager.flush()
    }
}
