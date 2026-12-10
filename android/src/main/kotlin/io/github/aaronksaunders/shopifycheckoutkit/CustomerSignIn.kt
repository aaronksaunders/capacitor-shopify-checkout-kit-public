package io.github.aaronksaunders.shopifycheckoutkit

import android.app.Dialog
import android.content.Intent
import android.net.Uri
import android.os.Handler
import android.util.Log
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import androidx.browser.auth.AuthTabIntent
import androidx.browser.customtabs.CustomTabsClient
import androidx.browser.customtabs.CustomTabsIntent
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall

/**
 * The state and the endings of `signInCustomer`, split from [ShopifyCheckoutKitPlugin] (which keeps the
 * `@PluginMethod`s Capacitor needs on the plugin class): the one sign-in on screen, how it finishes
 * (callback, cancel, activity destroyed), and the cookie clean-up after an embedded sign-in that ends
 * without a session. Everything here runs on the main thread except the token exchange, which is handed to
 * [runBlocking] (the plugin's single-thread customer executor).
 */
internal class CustomerSignIn(
    /** Runs a block on the main thread (`bridge.executeOnMainThread`). */
    private val runOnMain: (() -> Unit) -> Unit,
    /** Runs a block on the customer executor, off the plugin thread. */
    private val runBlocking: (() -> Unit) -> Unit,
    /** Emits `customerSessionChange` with the given payload. */
    private val emitSessionChange: (JSObject) -> Unit,
    /** The configured shop ID, or `null` before `configureCustomerAccounts`. */
    private val shopId: () -> String?,
    /** Main-thread handler for the delayed check after a Custom Tab closes. */
    private val mainHandler: Handler,
) {
    /** A sign-in waiting for its callback. Main thread only, like [current]. */
    class Pending(
        /** The JavaScript call to settle. */
        val call: PluginCall,
        /** PKCE verifier and state of this attempt. */
        val attempt: CustomerAuth.Attempt,
        /** The account the sign-in completes into. */
        val account: CustomerAccount,
        /** How the page is shown (see [chooseSignInMode]). */
        val mode: SignInMode,
    ) {
        /** The embedded sign-in dialog, so [onActivityDestroyed] can dismiss it; `null` in the other modes. */
        var dialog: Dialog? = null
    }

    /** The sign-in on screen, if any. Main thread only. */
    var current: Pending? = null
        private set

    /** Records [pending] as the sign-in on screen; the caller checked that [current] is `null`. */
    fun begin(pending: Pending) {
        current = pending
    }

    /**
     * Forgets [pending] after its page could not be shown, so the next `signInCustomer` is not refused as
     * "already in progress". Does nothing when it already ended.
     */
    fun abandon(pending: Pending) {
        if (current === pending) {
            current = null
            if (pending.mode == SignInMode.CUSTOM_TAB) CustomerAuthRedirects.listener = null
        }
    }

    /**
     * Shows the sign-in page for [attempt] in the mode [chooseSignInMode] picks for [presentation] and records
     * it as [current]. [launcher] is the Auth Tab launcher (`null` when it could not be registered). Showing the
     * page can throw (no browser for a Custom Tab, no WebView package, a window token gone); that rejects
     * `REQUEST_FAILED` and forgets the sign-in, so it cannot block every later one. Main thread, and only when
     * [current] is `null`.
     */
    fun show(
        call: PluginCall,
        activity: ComponentActivity,
        account: CustomerAccount,
        attempt: CustomerAuth.Attempt,
        presentation: String,
        launcher: ActivityResultLauncher<Intent>?,
    ) {
        val scheme = CustomerAuth.callbackScheme(account.config.shopId)
        // Only `system` needs the browser; the lookup relies on the CustomTabsService <queries> on API 30+.
        val browser = if (presentation == "system") CustomTabsClient.getPackageName(activity, null) else null
        val mode = chooseSignInMode(presentation, launcher != null, browser) {
            CustomTabsClient.isAuthTabSupported(activity, it)
        }
        val pending = Pending(call, attempt, account, mode)
        begin(pending)
        val uri = Uri.parse(attempt.url)
        val launchFailed = { message: String, code: String ->
            abandon(pending)
            call.reject(message, code)
        }
        runCustomerCall(launchFailed) {
            when (mode) {
                SignInMode.AUTH_TAB -> AuthTabIntent.Builder().build().launch(requireNotNull(launcher), uri, scheme)
                SignInMode.CUSTOM_TAB -> {
                    CustomerAuthRedirects.hostActivity = activity.javaClass
                    CustomerAuthRedirects.listener = { callback -> finish(pending, callback) }
                    CustomTabsIntent.Builder().build().launchUrl(activity, uri)
                }
                SignInMode.EMBEDDED -> pending.dialog = CustomerAuth.showEmbedded(activity, attempt.url, scheme) { finish(pending, it) }
            }
        }
    }

    /** Auth Tab result: [uri] is the callback, or `null` when the person closed the tab. Ignored in other modes. */
    fun authTabResult(uri: Uri?) {
        val pending = current?.takeIf { it.mode == SignInMode.AUTH_TAB } ?: return
        finish(pending, uri)
    }

    /**
     * Coming back from a Custom Tab without a callback means the person closed it: rejects
     * `SIGN_IN_CANCELLED`. Waits a moment because the redirect and the resume can arrive in either
     * order. Auth Tab and embedded sign-ins report cancellation themselves.
     */
    fun onResume() {
        val pending = current?.takeIf { it.mode == SignInMode.CUSTOM_TAB } ?: return
        mainHandler.postDelayed({ if (current === pending) finish(pending, null) }, 1000)
    }

    /**
     * Ends the sign-in when the activity goes away. An embedded sign-in rejects `SIGN_IN_CANCELLED` (clearing its
     * cookies, see [finish]) and its dialog is dismissed, so the window does not leak and the next sign-in is
     * not refused as "already in progress". A Custom Tab sign-in rejects `SIGN_IN_CANCELLED` too and, through
     * [finish], takes its callback listener out of [CustomerAuthRedirects]: Capacitor builds a new plugin and web
     * view when the activity is recreated, so this sign-in's call can never be answered, and a stale listener
     * would keep the old plugin alive and swallow a later callback meant for the new one. The browser itself is
     * not closed, and the callback it later delivers is dropped (the customer signs in again). An Auth Tab
     * sign-in is not touched: the result launcher belongs to the activity, and its result arrives at the new plugin.
     */
    fun onActivityDestroyed() {
        val pending = current?.takeIf { it.mode == SignInMode.EMBEDDED || it.mode == SignInMode.CUSTOM_TAB } ?: return
        finish(pending, null)
        // The window may already be detached; dismissing then throws and there is nothing left to leak.
        runCatching { pending.dialog?.dismiss() }
        pending.dialog = null
    }

    /**
     * Ends [pending] once: rejects (`null` [callback] is `SIGN_IN_CANCELLED`), or completes the
     * sign-in on the customer executor, resolving before emitting `customerSessionChange`. A later
     * call for the same [pending] does nothing. When an embedded sign-in ends, with a session or without,
     * the Shopify cookies it left are cleared on the main thread. Main thread.
     */
    fun finish(pending: Pending, callback: Uri?) {
        if (current !== pending) return
        current = null
        if (pending.mode == SignInMode.CUSTOM_TAB) CustomerAuthRedirects.listener = null
        val call = pending.call
        val embedded = pending.mode == SignInMode.EMBEDDED
        /** Rejects the call and, for an embedded sign-in, clears its cookies. Main thread. */
        fun fail(message: String, code: String) {
            if (embedded) clearSignInCookies()
            call.reject(message, code)
        }
        if (callback == null) return fail("Sign-in was cancelled.", "SIGN_IN_CANCELLED")
        val code = try {
            CustomerAuth.code(callback.toString(), pending.attempt.state)
        } catch (failure: CustomerAuth.Failure) {
            return fail(failure.message ?: "Sign-in failed.", failure.code)
        }
        val settle = SettleOnce { message, rejectCode ->
            if (embedded) runOnMain { clearSignInCookies() }
            call.reject(message, rejectCode)
        }
        runBlocking {
            runCustomerCall(settle::reject) {
                val payload = pending.account.completeSignIn(code, pending.attempt.verifier)
                // The tokens are stored natively; the page's Shopify cookies are not needed any more and would let
                // the next embedded sign-in finish as this customer without asking for an email.
                if (embedded) runOnMain { clearSignInCookies() }
                val session = JSObject.fromJSONObject(payload)
                val change = JSObject.fromJSONObject(payload).put("reason", "signedIn")
                settle.resolve { call.resolve(session) }
                emitSessionChange(change)
            }
        }
    }

    /**
     * Expires the Shopify sign-in cookies of the configured shop (see [ShopifyCookies.clear]) and logs
     * how many names it expired; does nothing before `configureCustomerAccounts`, when no sign-in can
     * have set them. Never throws: `CookieManager` can throw when the WebView package is
     * missing or updating, which is logged with the exception class only. Never logs cookie values.
     * Main thread.
     */
    fun clearSignInCookies() {
        val shopId = shopId() ?: return
        try {
            val count = ShopifyCookies.clear(WebViewCookieJar(), shopId)
            Log.d(LOG_TAG, "Expired $count Shopify sign-in cookie names")
        } catch (exception: Exception) {
            Log.w(LOG_TAG, "Could not clear Shopify sign-in cookies (${exception.javaClass.simpleName})")
        }
    }

    /** Logcat tag, the plugin's. */
    private companion object {
        /** Logcat tag. Messages never include tokens or cookie values. */
        const val LOG_TAG = "ShopifyCheckoutKit"
    }
}
