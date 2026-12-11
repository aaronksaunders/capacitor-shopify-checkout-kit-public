package io.github.aaronksaunders.shopifycheckoutkit

import android.webkit.GeolocationPermissions
import com.getcapacitor.JSObject
import com.shopify.checkoutkit.checkout.CheckoutErrorCode
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutFailureEvent
import com.shopify.checkoutkit.checkout.CheckoutHandle
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.DefaultCheckoutListener
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.PreloadStateListener
import io.github.aaronksaunders.shopifycheckoutkit.CheckoutPresenter.PresentResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Unit tests for [CheckoutPresenter], the presentation state machine behind the plugin, against a
 * fake SDK that behaves like Checkout Kit 4.1.1's `CheckoutService.present`: while a sheet is
 * showing, including while it animates away after `CheckoutHandle.dismiss()`, `present` returns the
 * existing handle and ignores the new listener.
 *
 * Run from android/: `./gradlew testDebugUnitTest --tests '*CheckoutPresenterTest'`.
 */
class CheckoutPresenterTest {

    /** A valid https checkout URL; the presenter does not validate URLs. */
    private val url = "https://shop.example.com/cart/c/1?key=k"

    /** A sheet the fake SDK has on screen. */
    private class FakeHandle(val listener: DefaultCheckoutListener) : CheckoutHandle {
        /** How often [dismiss] was called. */
        var dismissCalls = 0
        /** Counts dismissals; like the SDK, does not notify the listener. */
        override fun dismiss() {
            dismissCalls++
        }
    }

    /** A live preload of the fake SDK. */
    private class FakePreload(override var state: PreloadState) : PreloadSession {
        /** How often [detach] was called. */
        var detached = 0
        /** Records that callbacks were stopped. */
        override fun detach() {
            detached++
        }
    }

    /**
     * In-memory Checkout Kit: tracks the showing sheet, records calls, and queues delayed work
     * so tests run retries one at a time with [runNext].
     */
    private class FakeSdk : CheckoutSdk {
        /** What [isHostAvailable] returns. */
        var hostAvailable = true

        /** The sheet the SDK considers showing (open or still closing). */
        var showing: FakeHandle? = null

        /** Replaces the default presentation behaviour when set. */
        var presentOverride: ((DefaultCheckoutListener) -> CheckoutHandle?)? = null
        /** Listener of every `present` call, in order. */
        val presentCalls = mutableListOf<DefaultCheckoutListener>()

        /** Replaces the default preload behaviour when set. */
        var preloadOverride: ((PreloadStateListener) -> PreloadSession?)? = null
        /** Listener of every `preload` call, in order. */
        val preloadListeners = mutableListOf<PreloadStateListener>()
        /** Preloads created by the default behaviour, in order. */
        val preloads = mutableListOf<FakePreload>()

        /** Work posted with [postDelayed], with its delay, not yet run. */
        val scheduled = ArrayDeque<Pair<Long, () -> Unit>>()

        /** See [CheckoutSdk.isHostAvailable]. */
        override fun isHostAvailable() = hostAvailable

        /** See [CheckoutSdk.present]. */
        override fun present(url: String, listener: DefaultCheckoutListener): CheckoutHandle? {
            presentCalls += listener
            presentOverride?.let { return it(listener) }
            showing?.let { return it }
            return FakeHandle(listener).also { showing = it }
        }

        /** See [CheckoutSdk.preload]. */
        override fun preload(url: String, listener: PreloadStateListener): PreloadSession? {
            preloadListeners += listener
            preloadOverride?.let { return it(listener) }
            return FakePreload(PreloadState.Loading).also { preloads += it }
        }

        /** Queues the work so the test controls time. */
        override fun postDelayed(delayMs: Long, work: () -> Unit) {
            scheduled.addLast(delayMs to work)
        }

        /** The close animation ended; the SDK forgets the sheet. */
        fun finishClosing() {
            showing = null
        }

        /** The buyer closed the sheet: the SDK forgets it, then notifies the listener. */
        fun buyerCloses() {
            val handle = showing!!
            showing = null
            handle.listener.onCheckoutDismissed()
        }

        /** Runs the next scheduled retry and returns its delay. */
        fun runNext(): Long {
            val (delay, work) = scheduled.removeFirst()
            work()
            return delay
        }
    }

    /** The fake Checkout Kit behind [presenter]. */
    private val sdk = FakeSdk()
    /** Events the presenter sent to JavaScript, in order. */
    private val events = mutableListOf<Pair<String, JSObject>>()
    /** Whether JavaScript listens for `geolocationRequest`. */
    private var jsListensForGeolocation = true
    /** The presenter under test. */
    private val presenter = CheckoutPresenter(
        sdk = sdk,
        emit = { name, payload -> events += name to payload },
        hasGeolocationListener = { jsListensForGeolocation },
    )

    /** Names of the emitted events, in order. */
    private val eventNames get() = events.map { it.first }

    /** Calls [CheckoutPresenter.present] and returns the list its results are collected in. */
    private fun present(linkAction: CheckoutLinkAction = CheckoutLinkAction.Default): MutableList<PresentResult> {
        val results = mutableListOf<PresentResult>()
        presenter.present(url, linkAction) { results += it }
        return results
    }

    // region present

    @Test
    fun presentShowsCheckoutWithANewListener() {
        assertEquals(listOf(PresentResult.PRESENTED), present(CheckoutLinkAction.Handled))

        val listener = sdk.presentCalls.single() as CheckoutEventListener
        assertSame(listener, sdk.showing!!.listener)
        assertEquals(CheckoutLinkAction.Handled, listener.linkAction)
        assertTrue(presenter.isPresenting)
        assertTrue(events.isEmpty())
    }

    @Test
    fun presentWhileOpenResolvesFalseWithoutTouchingTheSdk() {
        present()
        val open = sdk.showing!!

        assertEquals(listOf(PresentResult.NOT_PRESENTED), present())
        assertEquals(1, sdk.presentCalls.size)
        assertEquals(0, open.dismissCalls)
        assertTrue(sdk.scheduled.isEmpty())

        // The open checkout still reports to JavaScript.
        (open.listener as CheckoutEventListener).onCheckoutFailed(failure())
        assertEquals(listOf("checkoutFail"), eventNames)
    }

    @Test
    fun presentWithoutActivityRejectsWithoutTouchingTheSdk() {
        sdk.hostAvailable = false
        assertEquals(listOf(PresentResult.NO_ACTIVITY), present())
        assertTrue(sdk.presentCalls.isEmpty())
        assertFalse(presenter.isPresenting)
    }

    @Test
    fun sdkReturningNullEndsThePresentationWithOneDismiss() {
        sdk.presentOverride = { null }

        assertEquals(listOf(PresentResult.PRESENTED), present())
        assertEquals(listOf("checkoutDismiss"), eventNames)
        assertFalse(presenter.isPresenting)

        // The plugin is not stuck: the next present starts a new sheet.
        sdk.presentOverride = null
        assertEquals(listOf(PresentResult.PRESENTED), present())
        assertEquals(listOf("checkoutDismiss"), eventNames)
    }

    @Test
    fun synchronousInitializationFailureEmitsFailThenOneDismiss() {
        // "WebView not supported": the SDK reports the failure and dismissal inside `present`.
        sdk.presentOverride = { listener ->
            listener.onCheckoutFailed(failure(CheckoutErrorCode.WEB_VIEW_NOT_SUPPORTED))
            listener.onCheckoutDismissed()
            null
        }

        assertEquals(listOf(PresentResult.PRESENTED), present())
        assertEquals(listOf("checkoutFail", "checkoutDismiss"), eventNames)
        assertFalse(presenter.isPresenting)
    }

    @Test
    fun buyerCloseEmitsOneDismissAndAllowsTheNextPresent() {
        present()
        sdk.buyerCloses()

        assertEquals(listOf("checkoutDismiss"), eventNames)
        assertFalse(presenter.isPresenting)
        assertEquals(listOf(PresentResult.PRESENTED), present())
        assertEquals(2, sdk.presentCalls.size)
        assertTrue(sdk.scheduled.isEmpty())
    }

    // endregion

    // region dismiss

    @Test
    fun dismissClosesTheSheetAndEmitsExactlyOneDismiss() {
        present()
        val handle = sdk.showing!!

        presenter.dismiss()
        assertEquals(1, handle.dismissCalls)
        assertEquals(listOf("checkoutDismiss"), eventNames)
        assertFalse(presenter.isPresenting)

        // A late SDK dismissal callback and a second dismiss() add nothing.
        handle.listener.onCheckoutDismissed()
        presenter.dismiss()
        assertEquals(1, handle.dismissCalls)
        assertEquals(listOf("checkoutDismiss"), eventNames)
    }

    @Test
    fun dismissRecoversFromASheetThatVanishedWithoutBeingReported() {
        present()
        // The sheet is gone, but the SDK never told the listener.
        sdk.finishClosing()
        assertEquals(listOf(PresentResult.NOT_PRESENTED), present())
        assertTrue(eventNames.isEmpty())

        presenter.dismiss()
        assertEquals(listOf("checkoutDismiss"), eventNames)
        assertFalse(presenter.isPresenting)

        assertEquals(listOf(PresentResult.PRESENTED), present())
        assertEquals(2, sdk.presentCalls.size)
    }

    @Test
    fun dismissWithNothingOpenDoesNothing() {
        presenter.dismiss()
        assertTrue(events.isEmpty())
        assertTrue(sdk.presentCalls.isEmpty())
    }

    @Test
    fun lateEventsFromADismissedCheckoutDoNotReachJavaScript() {
        present()
        val old = sdk.showing!!.listener
        presenter.dismiss()
        sdk.finishClosing()
        present()

        old.onCheckoutFailed(failure())
        assertEquals(listOf("checkoutDismiss"), eventNames)
    }

    // endregion

    // region present while the previous sheet is closing (finding 4)

    @Test
    fun presentWhileClosingWaitsForTheSheetToCloseThenPresents() {
        present()
        val old = sdk.showing!!
        presenter.dismiss()

        // checkoutDismiss listener presents a fresh checkout at once, as an app would.
        val results = present()
        assertTrue("must not resolve while the old sheet animates away", results.isEmpty())
        assertFalse(presenter.isPresenting)
        assertEquals(1, sdk.scheduled.size)

        // Still closing on the first retry: keep waiting.
        assertEquals(CheckoutPresenter.RETRY_INTERVAL_MS, sdk.runNext())
        assertTrue(results.isEmpty())

        sdk.finishClosing()
        sdk.runNext()
        assertEquals(listOf(PresentResult.PRESENTED), results)
        assertTrue(presenter.isPresenting)
        val fresh = sdk.showing!!
        assertTrue(fresh !== old)
        assertSame(sdk.presentCalls.last(), fresh.listener)
        assertTrue(sdk.scheduled.isEmpty())

        // The new presentation gets its own, single dismiss.
        presenter.dismiss()
        assertEquals(listOf("checkoutDismiss", "checkoutDismiss"), eventNames)
        assertEquals(1, fresh.dismissCalls)
    }

    @Test
    fun presentWhileClosingGivesUpAfterTheWaitLimit() {
        present()
        presenter.dismiss()

        val results = present()
        var waited = 0L
        while (sdk.scheduled.isNotEmpty()) waited += sdk.runNext()

        assertEquals(listOf(PresentResult.NOT_PRESENTED), results)
        assertEquals(CheckoutPresenter.CLOSING_WAIT_MS, waited)
        // One initial call plus one per retry, then it stops.
        assertEquals(2 + (CheckoutPresenter.CLOSING_WAIT_MS / CheckoutPresenter.RETRY_INTERVAL_MS).toInt(), sdk.presentCalls.size)
        assertFalse(presenter.isPresenting)
    }

    @Test
    fun secondPresentDuringTheWaitResolvesFalseOnceTheFirstHasPresented() {
        present()
        presenter.dismiss()

        val first = present()
        val second = present()
        sdk.finishClosing()
        sdk.runNext()
        sdk.runNext()

        assertEquals(listOf(PresentResult.PRESENTED), first)
        assertEquals(listOf(PresentResult.NOT_PRESENTED), second)
        assertTrue(sdk.scheduled.isEmpty())
    }

    @Test
    fun activityGoneDuringTheWaitRejects() {
        present()
        presenter.dismiss()

        val results = present()
        sdk.hostAvailable = false
        sdk.runNext()
        assertEquals(listOf(PresentResult.NO_ACTIVITY), results)
    }

    // endregion

    // region geolocation and destroy

    @Test
    fun geolocationAnswerReachesThePresentedCheckout() {
        val answers = mutableListOf<Boolean>()
        present()
        sdk.showing!!.listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback(answers))
        assertEquals(listOf("geolocationRequest"), eventNames)

        presenter.respondToGeolocationRequest(true)
        assertEquals(listOf(true), answers)
    }

    @Test
    fun geolocationAnswerWithNothingOpenIsIgnored() {
        presenter.respondToGeolocationRequest(true)
        assertTrue(events.isEmpty())
    }

    @Test
    fun onDestroyDeniesPendingGeolocationAndReleasesThePreload() {
        val answers = mutableListOf<Boolean>()
        assertTrue(presenter.preload(url))
        val preload = livePreload()
        present()
        sdk.showing!!.listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback(answers))

        presenter.onDestroy()
        assertEquals(listOf(false), answers)
        assertEquals(1, preload.detached)
        assertFalse(presenter.hasLivePreload)
    }

    @Test
    fun onDestroyWithNothingLiveDoesNothing() {
        presenter.onDestroy()
        assertTrue(events.isEmpty())
    }

    // endregion

    // region preload

    @Test
    fun preloadKeepsTheHandleAndForwardsStates() {
        assertTrue(presenter.preload(url))
        val preload = livePreload()
        assertTrue(presenter.hasLivePreload)

        sdk.preloadListeners.single().onStateChanged(PreloadState.Ready)
        assertEquals(listOf("""{"state":"ready"}"""), events.map { it.second.toString() })
        assertTrue("ready is not terminal", presenter.hasLivePreload)
        assertEquals(0, preload.detached)
    }

    @Test
    fun terminalPreloadStateReleasesTheHandle() {
        presenter.preload(url)
        val preload = livePreload()

        sdk.preloadListeners.single().onStateChanged(
            PreloadState.Failed(PreloadState.FailureReason.HttpError(503), "down"),
        )
        assertEquals("failed", events.single().second.getString("state"))
        assertFalse(presenter.hasLivePreload)
        assertEquals(1, preload.detached)

        sdk.preloadListeners.single().onStateChanged(PreloadState.Idle(PreloadState.IdleReason.Expired))
        assertEquals(1, preload.detached)
    }

    @Test
    fun newPreloadDetachesThePreviousOne() {
        presenter.preload(url)
        val first = livePreload()
        presenter.preload(url)
        val second = livePreload()

        assertEquals(1, first.detached)
        assertEquals(0, second.detached)

        // A stray terminal callback for the replaced preload does not release the live one.
        sdk.preloadListeners.first().onStateChanged(PreloadState.Idle())
        assertTrue(presenter.hasLivePreload)
        assertEquals(0, second.detached)
    }

    @Test
    fun preloadDisabledEmitsIdleAtOnce() {
        sdk.preloadOverride = { null }
        assertTrue(presenter.preload(url))
        assertEquals(listOf("""{"state":"idle"}"""), events.map { it.second.toString() })
        assertFalse(presenter.hasLivePreload)
    }

    @Test
    fun preloadThatEndsDuringTheCallIsNotRetained() {
        val preload = FakePreload(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        sdk.preloadOverride = { listener ->
            listener.onStateChanged(preload.state)
            preload
        }
        assertTrue(presenter.preload(url))
        assertEquals(listOf("preloadStateChange"), eventNames)
        assertFalse(presenter.hasLivePreload)
        assertEquals(1, preload.detached)
    }

    @Test
    fun preloadReturnedInATerminalStateWithoutCallbackIsNotRetained() {
        val preload = FakePreload(PreloadState.Failed(PreloadState.FailureReason.NavigationFailed, "x"))
        sdk.preloadOverride = { preload }
        presenter.preload(url)
        assertFalse(presenter.hasLivePreload)
        assertEquals(1, preload.detached)
        assertTrue(events.isEmpty())
    }

    @Test
    fun preloadWithoutActivityReturnsFalse() {
        sdk.hostAvailable = false
        assertFalse(presenter.preload(url))
        assertTrue(sdk.preloadListeners.isEmpty())
        assertTrue(events.isEmpty())
    }

    // endregion

    /** The preload the fake SDK created last. */
    private fun livePreload(): FakePreload = sdk.preloads.last()

    /** A checkout failure event with [code]. */
    private fun failure(code: CheckoutErrorCode = CheckoutErrorCode.HTTP_ERROR) =
        CheckoutFailureEvent(CheckoutException(code, "failed", null))

    /** A geolocation callback that records each answer's `allow` flag. */
    private fun callback(answers: MutableList<Boolean>) = GeolocationPermissions.Callback { _, allow, _ ->
        answers += allow
    }

    @Test
    fun fakeSdkSanity() {
        // Guards the fake: while a sheet is showing, present returns it without adopting a listener.
        present()
        val open = sdk.showing
        val other = CheckoutEventListener(CheckoutLinkAction.Default, { _, _ -> }, { false }, { })
        assertSame(open, sdk.present(url, other))
        assertNull(sdk.scheduled.firstOrNull())
    }
}
