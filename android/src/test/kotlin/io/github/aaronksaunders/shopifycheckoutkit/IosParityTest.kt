package io.github.aaronksaunders.shopifycheckoutkit

import com.getcapacitor.JSObject
import com.shopify.checkoutkit.checkout.Checkout
import com.shopify.checkoutkit.checkout.CheckoutAppearance
import com.shopify.checkoutkit.checkout.CheckoutErrorCode
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutFailureEvent
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.CheckoutStartEvent
import com.shopify.checkoutkit.checkout.ColorScheme
import com.shopify.checkoutkit.checkout.Configuration
import com.shopify.checkoutkit.checkout.PreloadState
import kotlinx.serialization.json.Json
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Test

/**
 * Exact payload shapes shared with iOS.
 *
 * Every expected key set below is transcribed from `ios/Sources/ShopifyCheckoutKitPlugin/
 * CheckoutKitMapping.swift` and `CheckoutEventBridge.swift`; keep them in step when either side
 * changes. `scripts/check-ios-parity.mjs` cross-checks the key and event vocabularies against the
 * Swift sources directly.
 *
 * The one intended difference: iOS always reports `title`, because its configuration title is
 * non-optional; Android omits it while the SDK uses its localized default, which the JS contract
 * (`title?: string`) allows.
 */
class IosParityTest {

    /** The keys of a JSON object. */
    private fun keys(obj: JSONObject): Set<String> = obj.keys().asSequence().toSet()

    /** A configuration with SDK defaults. */
    private fun newConfiguration(): Configuration = Configuration::class.java.getDeclaredConstructor().newInstance()

    @Test
    fun configurationResult_keysMatchIos() {
        val configuration = newConfiguration()
        CheckoutKitMapping.apply(JSONObject("""{"title":"T"}"""), configuration)
        assertEquals(
            setOf("appearance", "title", "preloading", "telemetry", "logLevel", "allowedMessageOrigins", "sdkVersion"),
            keys(CheckoutKitMapping.configurationResult(configuration)),
        )
        assertEquals(
            setOf("appearance", "preloading", "telemetry", "logLevel", "allowedMessageOrigins", "sdkVersion"),
            keys(CheckoutKitMapping.configurationResult(newConfiguration())),
        )
    }

    @Test
    fun appearanceResult_keysMatchIos() {
        assertEquals(setOf("type"), keys(CheckoutKitMapping.appearanceResult(CheckoutAppearance.Storefront())))
        listOf(ColorScheme.Light(), ColorScheme.Dark(), ColorScheme.Automatic()).forEach {
            val result = CheckoutKitMapping.appearanceResult(CheckoutAppearance.App(it))
            assertEquals(setOf("type", "colorScheme"), keys(result))
            assertEquals(it.id, result.getString("colorScheme"))
        }
    }

    @Test
    fun appearanceValues_matchIosIds() {
        assertEquals("light", ColorScheme.Light().id)
        assertEquals("dark", ColorScheme.Dark().id)
        assertEquals("automatic", ColorScheme.Automatic().id)
    }

    @Test
    fun failurePayload_keysMatchIos() {
        val withStatus = CheckoutKitMapping.failurePayload(CheckoutException(CheckoutErrorCode.HTTP_ERROR, "m", 502))
        assertEquals(setOf("error"), keys(withStatus))
        assertEquals(setOf("code", "message", "statusCode"), keys(withStatus.getJSONObject("error")))

        val without = CheckoutKitMapping.failurePayload(CheckoutException(CheckoutErrorCode.NETWORK_ERROR, "m"))
        assertEquals(setOf("code", "message"), keys(without.getJSONObject("error")))
    }

    @Test
    fun preloadPayload_keysAndValuesMatchIos() {
        /** Asserts one failure payload against the keys iOS emits. */
        fun check(state: PreloadState, expected: Map<String, Any>) {
            val payload = CheckoutKitMapping.preloadPayload(state)
            assertEquals(expected.keys, keys(payload))
            expected.forEach { (k, v) -> assertEquals("$k of $state", v, payload.get(k)) }
        }
        check(PreloadState.Idle(), mapOf("state" to "idle"))
        check(PreloadState.Idle(PreloadState.IdleReason.Invalidated), mapOf("state" to "idle", "reason" to "invalidated"))
        check(PreloadState.Idle(PreloadState.IdleReason.Expired), mapOf("state" to "idle", "reason" to "expired"))
        check(PreloadState.Loading, mapOf("state" to "loading"))
        check(PreloadState.Ready, mapOf("state" to "ready"))
        check(
            PreloadState.Failed(PreloadState.FailureReason.HttpError(404), "m"),
            mapOf("state" to "failed", "reason" to "httpError", "statusCode" to 404),
        )
        check(
            PreloadState.Failed(PreloadState.FailureReason.NavigationFailed, "m"),
            mapOf("state" to "failed", "reason" to "navigationFailed"),
        )
        check(
            PreloadState.Failed(PreloadState.FailureReason.WebContentUnavailable, "m"),
            mapOf("state" to "failed", "reason" to "webContentUnavailable"),
        )
        check(
            PreloadState.Failed(PreloadState.FailureReason.ProtocolError, "m"),
            mapOf("state" to "failed", "reason" to "protocolError"),
        )
    }

    @Test
    fun checkoutPayload_keysMatchIos() {
        val checkout = Json.decodeFromString(Checkout.serializer(), CheckoutKitMappingTest.MINIMAL_CHECKOUT_JSON)
        assertEquals(setOf("checkout"), keys(CheckoutKitMapping.checkoutPayload(checkout)))
    }

    @Test
    fun listenerEventNamesAndPayloadKeysMatchIos() {
        val events = mutableListOf<Pair<String, JSObject>>()
        val listener = CheckoutEventListener(CheckoutLinkAction.Default, { n, p -> events += n to p }, { true }, {})
        val checkout = Json.decodeFromString(Checkout.serializer(), CheckoutKitMappingTest.MINIMAL_CHECKOUT_JSON)

        listener.onCheckoutStarted(CheckoutStartEvent(checkout))
        listener.onCheckoutFailed(CheckoutFailureEvent(CheckoutException(CheckoutErrorCode.UNKNOWN, "m")))
        listener.onCheckoutDismissed()

        assertEquals(listOf("checkoutStart", "checkoutFail", "checkoutDismiss"), events.map { it.first })
        assertEquals(listOf(setOf("checkout"), setOf("error"), emptySet()), events.map { keys(it.second) })
    }

    @Test
    fun appearance_explicitNullColorSchemeMeansAutomaticLikeIosMissingKey() {
        val result = CheckoutKitMapping.appearance(JSONObject("""{"type":"app","colorScheme":null}""")) as CheckoutAppearance.App
        assertEquals("automatic", result.colorScheme.id)
    }

    @Test
    fun apply_ignoresNonArrayOrigins() {
        val configuration = newConfiguration()
        CheckoutKitMapping.apply(JSONObject("""{"allowedMessageOrigins":"https://a.example"}"""), configuration)
        assertEquals(emptySet<String>(), configuration.allowedMessageOrigins)
    }
}
