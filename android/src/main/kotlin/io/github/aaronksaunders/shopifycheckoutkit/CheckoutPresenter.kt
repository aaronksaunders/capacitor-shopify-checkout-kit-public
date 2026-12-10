package io.github.aaronksaunders.shopifycheckoutkit

import com.getcapacitor.JSObject
import com.shopify.checkoutkit.checkout.CheckoutHandle
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.DefaultCheckoutListener
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.PreloadStateListener
import java.lang.ref.WeakReference

/**
 * The Checkout Kit calls the presentation state machine needs, so it can run without Android.
 *
 * The plugin implements it with `ShopifyCheckout` and the bridge activity. Every method is called
 * on the main thread.
 */
interface CheckoutSdk {
    /** Whether an activity that can host checkout is available. */
    fun isHostAvailable(): Boolean

    /**
     * `ShopifyCheckout.present`: the new handle, the existing handle while a checkout is showing
     * (including one still animating away), or `null` when presentation cannot start.
     */
    fun present(url: String, listener: DefaultCheckoutListener): CheckoutHandle?

    /** `ShopifyCheckout.preload`, or `null` when preloading is disabled. */
    fun preload(url: String, listener: PreloadStateListener): PreloadSession?

    /** Runs [work] on the main thread after [delayMs] milliseconds. */
    fun postDelayed(delayMs: Long, work: () -> Unit)
}

/** A live preload (`CheckoutPreload`). */
interface PreloadSession {
    /** The preload's current state. */
    val state: PreloadState

    /** Stops state callbacks for this preload. */
    fun detach()
}

/**
 * Presentation and preload state for one plugin instance.
 *
 * Guarantees, per `present` call that resolves `presented: true`: exactly one `checkoutDismiss`,
 * whether the buyer, checkout or [dismiss] closes the sheet. Main thread only.
 *
 * @param sdk the Checkout Kit seam.
 * @param emit sends an event name and payload to JavaScript.
 * @param hasGeolocationListener whether JavaScript listens for `geolocationRequest`.
 */
class CheckoutPresenter(
    private val sdk: CheckoutSdk,
    private val emit: (eventName: String, payload: JSObject) -> Unit,
    private val hasGeolocationListener: () -> Boolean,
) {

    /** Outcome of [present]; the plugin maps it to `{ presented }` or a `NO_ACTIVITY` rejection. */
    enum class PresentResult {
        /** Checkout was presented, or presentation failed and `checkoutDismiss` was already emitted. */
        PRESENTED,

        /** A checkout is open (or did not finish closing within [CLOSING_WAIT_MS]); nothing changed. */
        NOT_PRESENTED,

        /** No activity can host checkout. */
        NO_ACTIVITY,
    }

    /** Listener of the presented checkout, while it is on screen. */
    private var checkoutListener: CheckoutEventListener? = null

    /** Handle of the presented checkout, while it is on screen. */
    private var checkoutHandle: CheckoutHandle? = null

    /**
     * Handle of a checkout that ended but may still be animating away. While it closes, the SDK
     * returns it from `present` and ignores the new listener. Weak, so a closed sheet is not kept.
     */
    private var closingHandle: WeakReference<CheckoutHandle>? = null

    /** Retained so preload state changes keep arriving. */
    private var checkoutPreload: PreloadSession? = null

    /** The listener given to the SDK for [checkoutPreload]. */
    private var preloadListener: PreloadStateListener? = null

    /** Whether a checkout is on screen (and has not ended). */
    val isPresenting: Boolean
        get() = checkoutListener != null

    /** Whether a preload is live and reporting state changes. */
    val hasLivePreload: Boolean
        get() = checkoutPreload != null

    /**
     * Presents checkout and reports the outcome once through [result].
     *
     * Resolves [PresentResult.NOT_PRESENTED] while a checkout is open. While the previous checkout
     * is still closing, retries every [RETRY_INTERVAL_MS] for up to [CLOSING_WAIT_MS] and then
     * presents; if it is still there after that, resolves [PresentResult.NOT_PRESENTED].
     */
    fun present(url: String, linkAction: CheckoutLinkAction, result: (PresentResult) -> Unit) {
        attemptPresent(url, linkAction, result, waitedMs = 0)
    }

    /**
     * One presentation attempt; reschedules itself through [CheckoutSdk.postDelayed] while the
     * previous sheet is closing. Re-checks the open checkout and the activity on every attempt, so
     * a second `present` during the wait resolves `NOT_PRESENTED` once the first has presented.
     *
     * @param waitedMs how long this call has already waited for a closing sheet.
     */
    private fun attemptPresent(
        url: String,
        linkAction: CheckoutLinkAction,
        result: (PresentResult) -> Unit,
        waitedMs: Long,
    ) {
        if (checkoutListener != null) return result(PresentResult.NOT_PRESENTED)
        if (!sdk.isHostAvailable()) return result(PresentResult.NO_ACTIVITY)

        val listener = CheckoutEventListener(
            linkAction = linkAction,
            emit = emit,
            hasGeolocationListener = hasGeolocationListener,
            onFinish = { ended -> finishPresentation(ended) },
        )
        checkoutListener = listener
        val handle = sdk.present(url, listener)

        // Initialization can fail synchronously and already end the presentation.
        if (checkoutListener !== listener) return result(PresentResult.PRESENTED)

        val closing = closingHandle?.get()
        if (handle != null && handle === closing) {
            // The previous checkout is still animating away; the SDK ignored our listener.
            checkoutListener = null
            if (waitedMs >= CLOSING_WAIT_MS) return result(PresentResult.NOT_PRESENTED)
            sdk.postDelayed(RETRY_INTERVAL_MS) {
                attemptPresent(url, linkAction, result, waitedMs + RETRY_INTERVAL_MS)
            }
            return
        }
        closingHandle = null
        checkoutHandle = handle
        if (handle == null) {
            // Presentation could not start; close the event sequence for JavaScript.
            listener.finish()
        }
        result(PresentResult.PRESENTED)
    }

    /**
     * Closes the presented checkout, if any. `checkoutDismiss` is emitted here because the SDK does
     * not notify the listener of programmatic dismissal; the sheet is still animating away.
     *
     * Also ends a presentation whose sheet vanished without the SDK reporting it: the listener is
     * finished either way, so [present] stops resolving [PresentResult.NOT_PRESENTED].
     */
    fun dismiss() {
        val handle = checkoutHandle
        val listener = checkoutListener
        handle?.dismiss()
        listener?.finish()
    }

    /** Answers the latest geolocation prompt of the presented checkout, if any. */
    fun respondToGeolocationRequest(allow: Boolean) {
        checkoutListener?.respondToGeolocationRequest(allow)
    }

    /**
     * Starts a preload, replacing the previous one, and emits `preloadStateChange` for its states.
     *
     * @return `false` when no activity is available (nothing was started).
     */
    fun preload(url: String): Boolean {
        if (!sdk.isHostAvailable()) return false

        releasePreload()
        val listener = object : PreloadStateListener {
            /** Emits every state; releases this preload on a terminal one unless a newer preload replaced it. */
            override fun onStateChanged(state: PreloadState) {
                if (CheckoutKitMapping.isTerminalPreloadState(state) && preloadListener === this) {
                    releasePreload()
                }
                emit(PRELOAD_STATE_CHANGE, CheckoutKitMapping.preloadPayload(state))
            }
        }
        preloadListener = listener
        val preload = sdk.preload(url, listener)
        if (preload == null) {
            // Preloading is disabled.
            preloadListener = null
            emit(PRELOAD_STATE_CHANGE, JSObject().put("state", "idle"))
        } else if (preloadListener !== listener || CheckoutKitMapping.isTerminalPreloadState(preload.state)) {
            // Ended while `preload` ran; its terminal state was already delivered.
            preload.detach()
            if (preloadListener === listener) preloadListener = null
        } else {
            checkoutPreload = preload
        }
        return true
    }

    /** Stops preload callbacks and denies any pending geolocation prompt; the activity is going away. */
    fun onDestroy() {
        releasePreload()
        checkoutListener?.respondToGeolocationRequest(false)
    }

    /** Drops the references to a presentation that has ended. */
    private fun finishPresentation(ended: CheckoutEventListener) {
        if (checkoutListener !== ended) return
        checkoutHandle?.let { closingHandle = WeakReference(it) }
        checkoutHandle = null
        checkoutListener = null
    }

    /** Stops listening to the current preload, if any. */
    private fun releasePreload() {
        checkoutPreload?.detach()
        checkoutPreload = null
        preloadListener = null
    }

    /** Timing of the closing-sheet retry and the preload event name. */
    companion object {
        /** Interval between `present` retries while the previous sheet closes. */
        const val RETRY_INTERVAL_MS = 50L

        /** Longest a `present` call waits for the previous sheet to close. */
        const val CLOSING_WAIT_MS = 1_000L

        /** Event emitted for every preload state, including the immediate `idle` when disabled. */
        const val PRELOAD_STATE_CHANGE = "preloadStateChange"
    }
}
