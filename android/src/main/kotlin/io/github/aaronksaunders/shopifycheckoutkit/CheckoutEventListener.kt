package io.github.aaronksaunders.shopifycheckoutkit

import android.net.Uri
import android.webkit.GeolocationPermissions
import android.webkit.PermissionRequest
import android.webkit.ValueCallback
import android.webkit.WebChromeClient
import android.webkit.WebView
import com.getcapacitor.JSObject
import com.shopify.checkoutkit.checkout.Checkout
import com.shopify.checkoutkit.checkout.CheckoutCompleteEvent
import com.shopify.checkoutkit.checkout.CheckoutFailureEvent
import com.shopify.checkoutkit.checkout.CheckoutLink
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.CheckoutStartEvent
import com.shopify.checkoutkit.checkout.CheckoutUpdateEvent
import com.shopify.checkoutkit.checkout.DefaultCheckoutListener

/**
 * Forwards one presentation's Checkout Kit callbacks to JavaScript.
 *
 * Android counterpart of `CheckoutEventBridge.swift`. Each `present` call gets its own listener,
 * so late callbacks from a closed checkout cannot leak into the next one. After the first
 * [onCheckoutDismissed] the listener stops emitting and denies any pending geolocation request.
 *
 * All callbacks, and [finish] / [respondToGeolocationRequest], are expected on the main thread.
 *
 * @param linkAction what the SDK does after a link click; returned from [onCheckoutLinkClicked].
 * @param emit sends an event name and payload to JavaScript.
 * @param hasGeolocationListener whether JavaScript listens for `geolocationRequest`; when it does
 * not, requests are denied immediately instead of waiting for an answer that never comes.
 * @param onFinish called once, before `checkoutDismiss` is emitted, so [CheckoutPresenter] can drop its
 * reference to this presentation.
 */
class CheckoutEventListener(
    val linkAction: CheckoutLinkAction,
    emit: (eventName: String, payload: JSObject) -> Unit,
    private val hasGeolocationListener: () -> Boolean,
    private val onFinish: (CheckoutEventListener) -> Unit,
) : DefaultCheckoutListener() {

    /** Event sink; `null` once the presentation has ended. */
    private var emit: ((String, JSObject) -> Unit)? = emit

    /** Callback of the geolocation prompt waiting for a JavaScript answer. */
    private var geolocationCallback: GeolocationPermissions.Callback? = null

    /** Origin of the geolocation prompt waiting for a JavaScript answer. */
    private var geolocationOrigin: String? = null

    /** Whether the presentation has ended and no more events will be emitted. */
    val isFinished: Boolean
        get() = emit == null

    /** Whether a geolocation prompt is waiting for [respondToGeolocationRequest]. */
    val hasPendingGeolocationRequest: Boolean
        get() = geolocationCallback != null

    /** Emits `checkoutStart`. The SDK does not guarantee this callback for every presentation. */
    override fun onCheckoutStarted(event: CheckoutStartEvent) {
        emitCheckout("checkoutStart", event.checkout)
    }

    /** Emits `checkoutUpdate` with the checkout snapshot. */
    override fun onCheckoutUpdated(event: CheckoutUpdateEvent) {
        emitCheckout("checkoutUpdate", event.checkout)
    }

    /** Emits `checkoutComplete` with the completed checkout snapshot. */
    override fun onCheckoutCompleted(event: CheckoutCompleteEvent) {
        emitCheckout("checkoutComplete", event.checkout)
    }

    /** A failure that closes checkout is followed by [onCheckoutDismissed]. */
    override fun onCheckoutFailed(event: CheckoutFailureEvent) {
        emit?.invoke("checkoutFail", CheckoutKitMapping.failurePayload(event.error))
    }

    /** Emits `checkoutLinkClick` and returns the configured [linkAction]; cancels once finished. */
    override fun onCheckoutLinkClicked(link: CheckoutLink): CheckoutLinkAction {
        val emit = emit ?: return CheckoutLinkAction.Cancel
        emit("checkoutLinkClick", JSObject().put("url", link.url.toString()))
        return linkAction
    }

    /** Called by the SDK when the buyer or checkout closes the sheet. Same as [finish]. */
    override fun onCheckoutDismissed() {
        finish()
    }

    /**
     * Ends the presentation: emits `checkoutDismiss` once, then stops emitting.
     *
     * Safe to call more than once; only the first call has an effect. [CheckoutPresenter.dismiss] calls it itself
     * after `CheckoutHandle.dismiss()`, because programmatic dismissal does not notify the listener.
     */
    fun finish() {
        val emit = emit ?: return
        this.emit = null
        try {
            onFinish(this)
            emit("checkoutDismiss", JSObject())
        } finally {
            respondToGeolocationRequest(false)
        }
    }

    /**
     * Stores the WebView's geolocation prompt and asks JavaScript with a `geolocationRequest`
     * event. Denied at once when the presentation has ended or nothing listens for the event.
     */
    override fun onGeolocationPermissionsShowPrompt(origin: String, callback: GeolocationPermissions.Callback) {
        val emit = emit
        if (emit == null || !hasGeolocationListener()) {
            callback.invoke(origin, false, false)
            return
        }
        // A newer prompt supersedes an unanswered one.
        respondToGeolocationRequest(false)
        geolocationOrigin = origin
        geolocationCallback = callback
        emit("geolocationRequest", CheckoutKitMapping.geolocationPayload(origin))
    }

    /** The WebView withdrew its prompt; a later answer is ignored. */
    override fun onGeolocationPermissionsHidePrompt() {
        geolocationCallback = null
        geolocationOrigin = null
    }

    /**
     * Denies a WebView permission request (camera, microphone, MIDI, protected media) at once.
     * The SDK default leaves it pending, which hangs the checkout feature that asked.
     */
    override fun onPermissionRequest(permissionRequest: PermissionRequest) {
        permissionRequest.deny()
    }

    /** File inputs are not supported: returning `false` makes the WebView cancel the chooser. */
    override fun onShowFileChooser(
        webView: WebView,
        filePathCallback: ValueCallback<Array<Uri>>,
        fileChooserParams: WebChromeClient.FileChooserParams,
    ): Boolean = false

    /**
     * Answers the pending geolocation prompt, if any. The answer is not remembered by the WebView.
     *
     * @param allow whether checkout may read the device location.
     * @return `true` when a pending prompt was answered.
     */
    fun respondToGeolocationRequest(allow: Boolean): Boolean {
        val callback = geolocationCallback ?: return false
        val origin = geolocationOrigin
        geolocationCallback = null
        geolocationOrigin = null
        callback.invoke(origin, allow, false)
        return true
    }

    /**
     * Emits a checkout snapshot event; dropped only once finished. A snapshot that cannot be
     * serialized is sent in minimal form (see [CheckoutKitMapping.checkoutPayload]).
     */
    private fun emitCheckout(eventName: String, checkout: Checkout) {
        val emit = emit ?: return
        emit(eventName, CheckoutKitMapping.checkoutPayload(checkout))
    }
}
