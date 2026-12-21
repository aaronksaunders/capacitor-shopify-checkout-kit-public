package io.github.aaronksaunders.shopifycheckoutkit

import android.app.Activity
import android.app.Dialog
import android.net.Uri
import android.webkit.WebResourceRequest
import android.webkit.WebView
import android.webkit.WebViewClient
import java.net.URLDecoder
import java.net.URLEncoder
import java.security.MessageDigest
import java.security.SecureRandom
import java.util.Base64

/**
 * The interactive half of customer sign-in: PKCE, the authorize URL, reading the callback, and the
 * embedded sign-in dialog.
 *
 * OAuth 2.0 authorization code with PKCE against `https://shopify.com/authentication/{shopId}` and
 * the redirect `shop.{shopId}.app://callback` that Shopify registers for Public (mobile app)
 * clients. The code goes to [CustomerAccount.completeSignIn], which makes the token request
 * natively. Everything except [showEmbedded] is plain JVM code (no `android.net.Uri`), so it is unit
 * tested. Contract: `signInCustomer` in `src/definitions.ts`.
 */
internal object CustomerAuth {
    /**
     * A failure carrying a `CustomerAccountRejectCode`; [message] never holds a secret.
     *
     * [throttled] is set (always with code `REQUEST_FAILED`) when Shopify answered that the request was
     * rate limited, so [CustomerAccount.customerApi] can retry it; [retryAfterMs] is then the wait Shopify
     * asked for (already capped), or `null` when it named none and the caller should back off itself.
     */
    class Failure(
        val code: String,
        message: String,
        val throttled: Boolean = false,
        val retryAfterMs: Long? = null,
        /**
         * The HTTP status of the Customer Account API or Storefront reply that caused this failure, or `null`
         * when there was none (a transport error, or a failure not about a reply). Callers test it, never the
         * message, because Shopify's error body decides the message but not the status (for example a 401 whose
         * body holds GraphQL `errors`).
         */
        val status: Int? = null,
    ) : Exception(message)

    /**
     * Schemes the embedded sign-in WebView loads itself. Besides http and https, `about`, `data` and
     * `blob` stay inside the page (frames the sign-in page may create) and cannot open another app.
     */
    private val WEB_SCHEMES = setOf("http", "https", "about", "data", "blob")

    /** The fixed callback scheme of a Public (mobile app) client. */
    fun callbackScheme(shopId: String) = "shop.$shopId.app"

    /** The redirect URI sent in both the authorize and token requests. */
    fun redirectUri(shopId: String) = "${callbackScheme(shopId)}://callback"

    /** Shared source of randomness. */
    private val random = SecureRandom()

    /** Base64url without padding. */
    private fun base64Url(bytes: ByteArray): String = Base64.getUrlEncoder().withoutPadding().encodeToString(bytes)

    /** [size] random bytes as base64url. */
    private fun randomString(size: Int) = base64Url(ByteArray(size).also { random.nextBytes(it) })

    /** The S256 PKCE challenge for [verifier]. */
    fun challenge(verifier: String): String =
        base64Url(MessageDigest.getInstance("SHA-256").digest(verifier.toByteArray(Charsets.US_ASCII)))

    /** Percent-encodes one query component (spaces as `%20`). */
    fun encode(value: String): String = URLEncoder.encode(value, "UTF-8").replace("+", "%20")

    /** One sign-in attempt: PKCE verifier, state, and the authorize URL to show. */
    data class Attempt(val verifier: String, val state: String, val url: String)

    /**
     * Builds a fresh attempt with a random 64-character verifier, state and nonce. [loginHint] and
     * [locale], already validated by [signInHints], become Shopify's `login_hint` (prefills the email
     * field) and `locale` (language of the page and the code email); they are left out when null.
     */
    fun attempt(shopId: String, clientId: String, scope: String, loginHint: String? = null, locale: String? = null): Attempt {
        val verifier = randomString(48)
        val state = randomString(16)
        val query = listOf(
            "client_id" to clientId,
            "response_type" to "code",
            "redirect_uri" to redirectUri(shopId),
            "scope" to scope,
            "state" to state,
            "nonce" to randomString(16),
            "code_challenge" to challenge(verifier),
            "code_challenge_method" to "S256",
        ) + listOfNotNull(loginHint?.let { "login_hint" to it }, locale?.let { "locale" to it })
        val encoded = query.joinToString("&") { (key, value) -> "$key=${encode(value)}" }
        return Attempt(verifier, state, "https://shopify.com/authentication/$shopId/oauth/authorize?$encoded")
    }

    /** A BCP 47 tag as far as it matters here: a 2 or 3 letter language and hyphen-separated subtags. */
    private val LOCALE = Regex("""[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*""")

    /** Longest email address allowed by RFC 5321; a longer `loginHint` cannot be one. */
    private const val MAX_EMAIL_LENGTH = 254

    /**
     * Reads and validates the `loginHint` and `locale` options of `signInCustomer` from [options]:
     * `Pair(loginHint, locale)`, each trimmed, and null when absent, JSON null or blank. `loginHint` must
     * look like an email (an `@`, no whitespace, at most 254 characters) and `locale` like a BCP 47 tag
     * (`fr`, `fr-CA`); anything else, including a non-string, is `INVALID_OPTIONS`. Checked before the
     * page is shown, and strictly, because both values end up in Shopify's authorize URL.
     */
    fun signInHints(options: org.json.JSONObject): Pair<String?, String?> {
        fun text(key: String): String? {
            if (!options.has(key) || options.isNull(key)) return null
            val value = (options.opt(key) as? String) ?: throw Failure("INVALID_OPTIONS", "$key must be a string.")
            return value.trim().takeIf { it.isNotEmpty() }
        }
        val loginHint = text("loginHint")
        if (loginHint != null && (!loginHint.contains('@') || loginHint.any { it.isWhitespace() } || loginHint.length > MAX_EMAIL_LENGTH)) {
            throw Failure("INVALID_OPTIONS", "loginHint must be an email address.")
        }
        val locale = text("locale")
        if (locale != null && !LOCALE.matches(locale)) {
            throw Failure("INVALID_OPTIONS", "locale must be a language tag such as fr or fr-CA.")
        }
        return Pair(loginHint, locale)
    }

    /**
     * Decoded query parameters of [url]; the first value wins for repeated names. A malformed percent-escape
     * (`%zz`, a lone `%`) in any name or value throws a `SIGN_IN_FAILED` [Failure]: any app can fire the sign-in
     * callback, and `URLDecoder`'s `IllegalArgumentException` would otherwise crash the app on the main thread.
     * The message never holds the URL.
     */
    fun queryParameters(url: String): Map<String, String> {
        val query = url.substringAfter('?', "").substringBefore('#')
        if (query.isEmpty()) return emptyMap()
        fun decode(component: String): String = try {
            URLDecoder.decode(component, "UTF-8")
        } catch (_: IllegalArgumentException) {
            throw Failure("SIGN_IN_FAILED", "callback URL was malformed")
        }
        val out = LinkedHashMap<String, String>()
        for (pair in query.split('&')) {
            if (pair.isEmpty()) continue
            val key = decode(pair.substringBefore('='))
            val value = decode(pair.substringAfter('=', ""))
            out.putIfAbsent(key, value)
        }
        return out
    }

    /**
     * The `code` from a callback URL, or a `SIGN_IN_FAILED` [Failure] for a malformed URL (see
     * [queryParameters]), a state mismatch (checked before anything else in it is read, so
     * a forged callback cannot inject an `error` message), Shopify's `error`, or a missing code.
     */
    fun code(callback: String, state: String): String {
        val params = queryParameters(callback)
        // State first: any app can fire this callback URL, so an `error` (whose text reaches the app's UI) is only
        // believed when the callback carries the state of the sign-in on screen.
        if (params["state"] != state) throw Failure("SIGN_IN_FAILED", "state mismatch")
        params["error"]?.let { throw Failure("SIGN_IN_FAILED", "$it: ${params["error_description"] ?: ""}") }
        return params["code"] ?: throw Failure("SIGN_IN_FAILED", "callback had no code")
    }

    /**
     * Shows [url] full screen in an embedded WebView dialog, returns the dialog, and calls [onDone]
     * once: with the first navigation to [scheme], or with `null` when the dialog is dismissed any
     * other way (Back, which in the emulator is a right click, or the caller dismissing the returned
     * dialog). Navigations to any other scheme than [scheme] and those in [WEB_SCHEMES] (`intent:`,
     * `mailto:`, app links such as a Shop app hand-off) are ignored rather than loaded, so the page
     * does not show `ERR_UNKNOWN_URL_SCHEME` and no other app is opened. The WebView shares the
     * app-wide `CookieManager` (see [ShopifyCookies]). Main thread only.
     */
    fun showEmbedded(activity: Activity, url: String, scheme: String, onDone: (Uri?) -> Unit): Dialog {
        val dialog = Dialog(activity, android.R.style.Theme_DeviceDefault_Light_NoActionBar)
        val webView = WebView(activity)
        webView.settings.javaScriptEnabled = true
        webView.settings.domStorageEnabled = true
        var reported = false
        webView.webViewClient = object : WebViewClient() {
            /** Stops at the callback scheme and reports it; loads [WEB_SCHEMES]; ignores every other scheme. */
            override fun shouldOverrideUrlLoading(view: WebView, request: WebResourceRequest): Boolean {
                val target = request.url.scheme?.lowercase()
                if (target == scheme.lowercase()) {
                    reported = true
                    onDone(request.url)
                    dialog.dismiss()
                    return true
                }
                return target !in WEB_SCHEMES
            }
        }
        dialog.setOnDismissListener {
            if (!reported) onDone(null)
            webView.destroy()
        }
        dialog.setContentView(webView)
        dialog.show()
        webView.loadUrl(url)
        return dialog
    }
}
