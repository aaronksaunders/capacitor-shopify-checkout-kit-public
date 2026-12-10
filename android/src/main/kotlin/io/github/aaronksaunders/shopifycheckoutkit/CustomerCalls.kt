package io.github.aaronksaunders.shopifycheckoutkit

import java.util.concurrent.atomic.AtomicBoolean

// Plain JVM helpers for the customer-account methods of ShopifyCheckoutKitPlugin. They take lambdas
// instead of a Capacitor PluginCall or an Activity, so CustomerCallsTest runs them without Android.

/** How the sign-in page of a customer sign-in is shown. Chosen by [chooseSignInMode]. */
internal enum class SignInMode {
    /** Auth Tab: the result comes back through the plugin's Auth Tab activity-result launcher. */
    AUTH_TAB,

    /** Custom Tab: the callback comes through [CustomerAuthRedirectActivity]; closing it is detected on resume. */
    CUSTOM_TAB,

    /** WebView dialog inside the app ([CustomerAuth.showEmbedded]). */
    EMBEDDED,
}

/**
 * Picks how `signInCustomer` shows the page. [presentation] is the already validated option
 * (`embedded` or `system`).
 *
 * - `embedded` gives [SignInMode.EMBEDDED]; [authTabSupported] is not called.
 * - `system` gives [SignInMode.AUTH_TAB] only when the Auth Tab launcher was registered
 *   ([hasLauncher]), a Custom Tabs browser was found ([browser], from `CustomTabsClient.getPackageName`)
 *   and [authTabSupported] says that browser supports Auth Tab (Chrome 137 or later). Otherwise
 *   [SignInMode.CUSTOM_TAB].
 *
 * `system` has not been exercised end to end on Android yet (Auth Tab or Custom Tab).
 */
internal fun chooseSignInMode(
    presentation: String,
    hasLauncher: Boolean,
    browser: String?,
    authTabSupported: (String) -> Boolean,
): SignInMode = when {
    presentation == "embedded" -> SignInMode.EMBEDDED
    hasLauncher && browser != null && authTabSupported(browser) -> SignInMode.AUTH_TAB
    else -> SignInMode.CUSTOM_TAB
}

/**
 * Runs [block], the body of one customer-account task, and turns anything it throws into a
 * rejection, so no exception escapes to the executor thread (where Android's default handler would
 * kill the app) and no call is left unsettled.
 *
 * - [CustomerAuth.Failure]: `reject(failure.message, failure.code)`; those messages never hold a secret.
 * - Any other [Exception] (Keystore, `JSONException`, an unexpected `RuntimeException`): one
 *   `reject(..., "REQUEST_FAILED")` whose message names only the exception class, because exception
 *   messages can carry tokens, cart IDs or other values. iOS maps unexpected errors the same way.
 * - [Error]s (out of memory and so on) are not caught.
 *
 * [block] settles the call itself on success. If it can throw after settling (for example
 * `notifyListeners` after `resolve`), pass a [SettleOnce]'s `reject` so the call is not settled
 * twice; the late exception is then dropped. Runs on the caller's thread.
 */
internal fun runCustomerCall(reject: (String, String) -> Unit, block: () -> Unit) {
    try {
        block()
    } catch (failure: CustomerAuth.Failure) {
        reject(failure.message ?: "Customer account request failed.", failure.code)
    } catch (exception: Exception) {
        reject("Customer account request failed (${exception.javaClass.simpleName}).", "REQUEST_FAILED")
    }
}

/**
 * Settles one call at most once: the first of [resolve] or [reject] wins and later ones do nothing.
 * Thread-safe, so a call can be resolved on the main thread and guarded on the executor.
 */
internal class SettleOnce(
    /** The call's real reject, as (message, code). */
    private val rejectCall: (String, String) -> Unit,
) {
    /** Whether the call has been settled (or a settle attempt has started). */
    private val settled = AtomicBoolean(false)

    /** Runs [resolveCall] if the call is not settled yet. If it throws, the call still counts as settled. */
    fun resolve(resolveCall: () -> Unit) {
        if (settled.compareAndSet(false, true)) resolveCall()
    }

    /** Rejects with [message] and [code] if the call is not settled yet. */
    fun reject(message: String, code: String) {
        if (settled.compareAndSet(false, true)) rejectCall(message, code)
    }
}
