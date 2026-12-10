package io.github.aaronksaunders.shopifycheckoutkit

import android.app.Activity
import android.content.Intent
import android.net.Uri
import android.os.Bundle

/**
 * Receives the sign-in callback `shop.{shopId}.app://callback` when sign-in ran in a Custom Tab (the
 * fallback when the browser has no Auth Tab). Declared in the plugin's manifest with the scheme from
 * the `shopifyCustomerAccountShopId` Gradle property, so apps do not touch their own activities.
 *
 * It hands the URL to [CustomerAuthRedirects], brings the activity that started sign-in back to the
 * front with `CLEAR_TOP` (which closes the Custom Tab above it), and finishes. It never shows UI.
 */
class CustomerAuthRedirectActivity : Activity() {
    /** Delivers the callback, returns to the app and finishes. */
    override fun onCreate(savedInstanceState: Bundle?) {
        super.onCreate(savedInstanceState)
        intent?.data?.let { CustomerAuthRedirects.deliver(it) }
        CustomerAuthRedirects.hostActivity?.let { host ->
            startActivity(
                Intent(this, host).addFlags(Intent.FLAG_ACTIVITY_CLEAR_TOP or Intent.FLAG_ACTIVITY_SINGLE_TOP),
            )
        }
        finish()
    }
}

/**
 * Hand-off between [CustomerAuthRedirectActivity] and the plugin. Main thread only (activities are
 * created on it). A callback arriving with no listener (after the app process was killed or the
 * activity was recreated during sign-in, see [CustomerSignIn.onActivityDestroyed]) is dropped: the sign-in call no longer exists, and the customer can sign in again.
 */
internal object CustomerAuthRedirects {
    /** Receives the next callback URL; set by the plugin while a Custom Tab sign-in is open. */
    var listener: ((Uri) -> Unit)? = null

    /** The activity class to bring back after a callback. */
    var hostActivity: Class<out Activity>? = null

    /** Passes [uri] to [listener], if any. */
    fun deliver(uri: Uri) {
        listener?.invoke(uri)
    }
}
