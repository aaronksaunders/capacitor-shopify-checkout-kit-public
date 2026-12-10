package io.github.aaronksaunders.shopifycheckoutkit

import androidx.activity.ComponentActivity
import com.shopify.checkoutkit.checkout.CheckoutHandle
import com.shopify.checkoutkit.checkout.CheckoutPreload
import com.shopify.checkoutkit.checkout.DefaultCheckoutListener
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.PreloadStateListener
import com.shopify.checkoutkit.checkout.ShopifyCheckout

/**
 * [CheckoutSdk] backed by the real `ShopifyCheckout` and the bridge activity: the one place the plugin touches
 * the SDK's presentation and preload calls, so [CheckoutPresenter] stays testable with a fake. Each member does
 * what [CheckoutSdk] documents; `present` and `preload` return `null` when the activity went away.
 */
internal class ShopifyCheckoutSdk(
    /** The bridge activity, or `null` when it is unavailable or finishing (see the plugin's `componentActivity`). */
    private val activity: () -> ComponentActivity?,
    /** Runs the work on the main thread after the delay (milliseconds). */
    private val postDelayedOnMain: (delayMs: Long, work: () -> Unit) -> Unit,
) : CheckoutSdk {
    /** See [CheckoutSdk.isHostAvailable]. */
    override fun isHostAvailable(): Boolean = activity() != null

    /** See [CheckoutSdk.present]. */
    override fun present(url: String, listener: DefaultCheckoutListener): CheckoutHandle? {
        val host = activity() ?: return null
        return ShopifyCheckout.present(url, host, listener)
    }

    /** See [CheckoutSdk.preload]. */
    override fun preload(url: String, listener: PreloadStateListener): PreloadSession? {
        val host = activity() ?: return null
        val preload = ShopifyCheckout.preload(url, host, listener) ?: return null
        return SdkPreloadSession(preload)
    }

    /** See [CheckoutSdk.postDelayed]. */
    override fun postDelayed(delayMs: Long, work: () -> Unit) {
        postDelayedOnMain(delayMs, work)
    }

    /** [PreloadSession] over the SDK's [CheckoutPreload]. */
    private class SdkPreloadSession(private val preload: CheckoutPreload) : PreloadSession {
        /** See [PreloadSession.state]. */
        override val state: PreloadState
            get() = preload.state

        /** Clears the SDK listener, which is how Checkout Kit stops a preload's callbacks. */
        override fun detach() {
            preload.listener = null
        }
    }
}
