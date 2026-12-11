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
import com.shopify.checkoutkit.checkout.CheckoutErrorCode
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutFailureEvent
import com.shopify.checkoutkit.checkout.CheckoutLink
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.CheckoutStartEvent
import com.shopify.checkoutkit.checkout.CheckoutUpdateEvent
import kotlinx.serialization.json.Json
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import org.mockito.Mockito.mock
import org.mockito.Mockito.verify
import org.mockito.Mockito.verifyNoInteractions
import org.mockito.Mockito.`when`

/** Unit tests for [CheckoutEventListener]: event forwarding, once-only dismiss and geolocation. */
class CheckoutEventListenerTest {

    /** Events the listener under test emitted, in order. */
    private val events = mutableListOf<Pair<String, JSObject>>()
    /** Listeners that reported the end of their presentation. */
    private var finished = mutableListOf<CheckoutEventListener>()
    /** Whether the listener is told that JavaScript listens for `geolocationRequest`. */
    private var jsListensForGeolocation = true

    /** A listener that records its events into this test. */
    private fun listener(linkAction: CheckoutLinkAction = CheckoutLinkAction.Default) = CheckoutEventListener(
        linkAction = linkAction,
        emit = { name, payload -> events += name to payload },
        hasGeolocationListener = { jsListensForGeolocation },
        onFinish = { finished += it },
    )

    /** A minimal checkout snapshot for lifecycle events. */
    private val checkout: Checkout =
        Json.decodeFromString(Checkout.serializer(), CheckoutKitMappingTest.MINIMAL_CHECKOUT_JSON)

    /** Records answers to a WebView geolocation prompt. */
    private class RecordingCallback : GeolocationPermissions.Callback {
        /** Each answer as origin, allowed and remember. */
        val answers = mutableListOf<Triple<String?, Boolean, Boolean>>()
        /** Records the answer given to the WebView. */
        override fun invoke(origin: String?, allow: Boolean, retain: Boolean) {
            answers += Triple(origin, allow, retain)
        }
    }

    @Test
    fun forwardsLifecycleEventsInOrder() {
        val listener = listener()
        listener.onCheckoutStarted(CheckoutStartEvent(checkout))
        listener.onCheckoutUpdated(CheckoutUpdateEvent(checkout))
        listener.onCheckoutCompleted(CheckoutCompleteEvent(checkout))
        listener.onCheckoutDismissed()

        assertEquals(
            listOf("checkoutStart", "checkoutUpdate", "checkoutComplete", "checkoutDismiss"),
            events.map { it.first },
        )
        assertEquals("gid://shopify/Checkout/1", events[0].second.getJSONObject("checkout").getString("id"))
        assertEquals("{}", events[3].second.toString())
    }

    @Test
    fun forwardsFailure() {
        listener().onCheckoutFailed(
            CheckoutFailureEvent(CheckoutException(CheckoutErrorCode.HTTP_ERROR, "Server error", 500)),
        )
        assertEquals("checkoutFail", events.single().first)
        val error = events.single().second.getJSONObject("error")
        assertEquals("http_error", error.getString("code"))
        assertEquals(500, error.getInt("statusCode"))
    }

    @Test
    fun dismissIsEmittedOnceAndEndsThePresentation() {
        val listener = listener()
        assertFalse(listener.isFinished)

        listener.onCheckoutDismissed()
        listener.finish()
        listener.onCheckoutDismissed()

        assertTrue(listener.isFinished)
        assertEquals(listOf("checkoutDismiss"), events.map { it.first })
        assertEquals(listOf(listener), finished)
    }

    @Test
    fun onFinishRunsBeforeDismissIsEmitted() {
        var eventsAtFinish = -1
        val listener = CheckoutEventListener(
            linkAction = CheckoutLinkAction.Default,
            emit = { name, payload -> events += name to payload },
            hasGeolocationListener = { true },
            onFinish = { eventsAtFinish = events.size },
        )
        listener.finish()
        assertEquals(0, eventsAtFinish)
        assertEquals(1, events.size)
    }

    @Test
    fun emitsNothingAfterDismiss() {
        val listener = listener()
        listener.finish()
        events.clear()

        listener.onCheckoutStarted(CheckoutStartEvent(checkout))
        listener.onCheckoutUpdated(CheckoutUpdateEvent(checkout))
        listener.onCheckoutCompleted(CheckoutCompleteEvent(checkout))
        listener.onCheckoutFailed(CheckoutFailureEvent(CheckoutException(CheckoutErrorCode.UNKNOWN, "late")))

        assertTrue(events.isEmpty())
    }

    @Test
    fun geolocationRequestIsForwardedAndAnswered() {
        val listener = listener()
        val callback = RecordingCallback()

        listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback)

        assertEquals("geolocationRequest", events.single().first)
        assertEquals("https://shop.example.com", events.single().second.getString("origin"))
        assertTrue(listener.hasPendingGeolocationRequest)
        assertTrue(callback.answers.isEmpty())

        assertTrue(listener.respondToGeolocationRequest(true))
        assertEquals(listOf(Triple<String?, Boolean, Boolean>("https://shop.example.com", true, false)), callback.answers)
        assertFalse(listener.hasPendingGeolocationRequest)
        // A second answer has nothing to answer.
        assertFalse(listener.respondToGeolocationRequest(false))
        assertEquals(1, callback.answers.size)
    }

    @Test
    fun geolocationIsDeniedImmediatelyWithoutJavaScriptListener() {
        jsListensForGeolocation = false
        val listener = listener()
        val callback = RecordingCallback()

        listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback)

        assertTrue(events.isEmpty())
        assertEquals(listOf(Triple<String?, Boolean, Boolean>("https://shop.example.com", false, false)), callback.answers)
        assertFalse(listener.hasPendingGeolocationRequest)
    }

    @Test
    fun geolocationIsDeniedAfterDismiss() {
        val listener = listener()
        listener.finish()
        events.clear()
        val callback = RecordingCallback()

        listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback)

        assertTrue(events.isEmpty())
        assertEquals(false, callback.answers.single().second)
    }

    @Test
    fun pendingGeolocationIsDeniedOnDismiss() {
        val listener = listener()
        val callback = RecordingCallback()
        listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback)

        listener.finish()

        assertEquals(false, callback.answers.single().second)
        assertFalse(listener.hasPendingGeolocationRequest)
    }

    @Test
    fun newerGeolocationPromptDeniesTheUnansweredOne() {
        val listener = listener()
        val first = RecordingCallback()
        val second = RecordingCallback()
        listener.onGeolocationPermissionsShowPrompt("https://a.example", first)
        listener.onGeolocationPermissionsShowPrompt("https://b.example", second)

        assertEquals(false, first.answers.single().second)
        listener.respondToGeolocationRequest(true)
        assertEquals(Triple<String?, Boolean, Boolean>("https://b.example", true, false), second.answers.single())
    }

    @Test
    fun hiddenGeolocationPromptIsNotAnswered() {
        val listener = listener()
        val callback = RecordingCallback()
        listener.onGeolocationPermissionsShowPrompt("https://shop.example.com", callback)

        listener.onGeolocationPermissionsHidePrompt()

        assertFalse(listener.respondToGeolocationRequest(true))
        assertTrue(callback.answers.isEmpty())
    }

    /**
     * A [CheckoutLink] for [url]. Its constructor is SDK-internal and `android.net.Uri` is a stub on
     * the JVM, so both are mocked.
     */
    private fun link(url: String): CheckoutLink {
        val uri = mock(Uri::class.java)
        `when`(uri.toString()).thenReturn(url)
        val link = mock(CheckoutLink::class.java)
        `when`(link.url).thenReturn(uri)
        return link
    }

    @Test
    fun linkClickEmitsUrlAndReturnsConfiguredAction() {
        CheckoutLinkAction.entries.forEach { action ->
            events.clear()
            val result = listener(action).onCheckoutLinkClicked(link("https://shop.example.com/policies/refund"))

            assertEquals(action, result)
            assertEquals("checkoutLinkClick", events.single().first)
            val payload = events.single().second
            assertEquals(listOf("url"), payload.keys().asSequence().toList())
            assertEquals("https://shop.example.com/policies/refund", payload.getString("url"))
        }
    }

    @Test
    fun linkClickAfterDismissIsCancelledSilently() {
        val listener = listener(CheckoutLinkAction.Handled)
        listener.finish()
        events.clear()

        assertEquals(CheckoutLinkAction.Cancel, listener.onCheckoutLinkClicked(link("https://shop.example.com")))
        assertTrue(events.isEmpty())
    }

    @Test
    fun keepsConfiguredLinkAction() {
        assertEquals(CheckoutLinkAction.Handled, listener(CheckoutLinkAction.Handled).linkAction)
    }

    @Test
    fun webPermissionRequestIsDeniedExplicitly() {
        val request = mock(PermissionRequest::class.java)
        listener().onPermissionRequest(request)
        verify(request).deny()
        assertTrue(events.isEmpty())
    }

    @Test
    @Suppress("UNCHECKED_CAST")
    fun fileChooserIsNotSupported() {
        val callback = mock(ValueCallback::class.java) as ValueCallback<Array<Uri>>
        val handled = listener().onShowFileChooser(
            mock(WebView::class.java),
            callback,
            mock(WebChromeClient.FileChooserParams::class.java),
        )
        assertFalse(handled)
        verifyNoInteractions(callback)
        assertTrue(events.isEmpty())
    }
}
