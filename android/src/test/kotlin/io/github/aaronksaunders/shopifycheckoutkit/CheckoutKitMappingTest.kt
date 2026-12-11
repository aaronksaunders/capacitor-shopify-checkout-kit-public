package io.github.aaronksaunders.shopifycheckoutkit

import com.shopify.checkoutkit.checkout.Checkout
import com.shopify.checkoutkit.checkout.CheckoutAppearance
import com.shopify.checkoutkit.checkout.CheckoutErrorCode
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.Color
import com.shopify.checkoutkit.checkout.ColorScheme
import com.shopify.checkoutkit.checkout.Configuration
import com.shopify.checkoutkit.checkout.LogLevel
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.ShopifyCheckoutKit
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/** Unit tests for [CheckoutKitMapping]. */
class CheckoutKitMappingTest {

    /** The SDK color for an `AARRGGBB` value. */
    private fun srgb(argb: Long) = Color.SRGB(argb.toInt())

    /** Parses a JavaScript options object. */
    private fun json(text: String) = JSONObject(text)

    /**
     * A fresh default [Configuration]. Its constructor is Kotlin-`internal` to the SDK (public in
     * bytecode), so reflection keeps these tests off the SDK's global configuration.
     */
    private fun newConfiguration(): Configuration = Configuration::class.java.getDeclaredConstructor().newInstance()

    // region Colors

    @Test
    fun parseColor_acceptsSixDigitHexAsOpaque() {
        assertEquals(srgb(0xFF112233), CheckoutKitMapping.parseColor("112233"))
        assertEquals(srgb(0xFF112233), CheckoutKitMapping.parseColor("#112233"))
    }

    @Test
    fun parseColor_acceptsEightDigitHexWithAlpha() {
        assertEquals(srgb(0x80AABBCC), CheckoutKitMapping.parseColor("#80aabbcc"))
        assertEquals(srgb(0x00000000), CheckoutKitMapping.parseColor("00000000"))
    }

    @Test
    fun parseColor_trimsWhitespaceAndIgnoresCase() {
        assertEquals(srgb(0xFFABCDEF), CheckoutKitMapping.parseColor("  #AbCdEf \n"))
    }

    @Test
    fun parseColor_rejectsInvalidValues() {
        listOf<Any?>(null, 0xFFFFFF, "", "#", "fff", "#12345", "1234567", "123456789", "gg0000", "#12 345", "0x1234")
            .forEach { assertNull("expected null for <$it>", CheckoutKitMapping.parseColor(it)) }
    }

    // endregion

    // region Appearance

    @Test
    fun appearance_missingOrUnknownTypeReturnsNull() {
        assertNull(CheckoutKitMapping.appearance(null))
        assertNull(CheckoutKitMapping.appearance(json("{}")))
        assertNull(CheckoutKitMapping.appearance(json("""{"type":"neon"}""")))
    }

    @Test
    fun appearance_storefrontAppliesAllColorsIncludingDragHandle() {
        val result = CheckoutKitMapping.appearance(
            json(
                """{"type":"storefront","colors":{
                    "webViewBackgroundColor":"#010101","headerBackgroundColor":"020202",
                    "headerTitleColor":"#030303","progressIndicatorColor":"#040404",
                    "closeIconTintColor":"#050505","headerBorderColor":"#060606",
                    "dragHandleColor":"#070707","unknown":"#080808"}}""",
            ),
        )
        val expected = CheckoutAppearance.Storefront().customize {
            webViewBackgroundColor = srgb(0xFF010101)
            headerBackgroundColor = srgb(0xFF020202)
            headerTitleColor = srgb(0xFF030303)
            progressIndicatorColor = srgb(0xFF040404)
            closeIconTintColor = srgb(0xFF050505)
            headerBorderColor = srgb(0xFF060606)
            dragHandleColor = srgb(0xFF070707)
        }
        assertEquals(expected, result)
    }

    @Test
    fun appearance_storefrontWithoutColorsIsDefault() {
        assertEquals(CheckoutAppearance.Storefront(), CheckoutKitMapping.appearance(json("""{"type":"storefront"}""")))
    }

    @Test
    fun appearance_appDefaultsToAutomatic() {
        val result = CheckoutKitMapping.appearance(json("""{"type":"app"}""")) as CheckoutAppearance.App
        assertEquals("automatic", result.colorScheme.id)
        assertEquals(ColorScheme.Automatic(), result.colorScheme)
    }

    @Test
    fun appearance_appRejectsInvalidColorScheme() {
        assertNull(CheckoutKitMapping.appearance(json("""{"type":"app","colorScheme":"sepia"}""")))
        assertNull(CheckoutKitMapping.appearance(json("""{"type":"app","colorScheme":42}""")))
    }

    @Test
    fun appearance_appLightAndDarkApplyColors() {
        val light = CheckoutKitMapping.appearance(
            json("""{"type":"app","colorScheme":"light","colors":{"headerBackgroundColor":"#FF0000","headerTitleColor":"bad"}}"""),
        ) as CheckoutAppearance.App
        val lightScheme = light.colorScheme as ColorScheme.Light
        assertEquals(srgb(0xFFFF0000), lightScheme.colors.headerBackgroundColor)
        // An invalid value keeps the native default.
        assertEquals(ColorScheme.Light().colors.headerTitleColor, lightScheme.colors.headerTitleColor)

        val dark = CheckoutKitMapping.appearance(
            json("""{"type":"app","colorScheme":"dark","colors":{"dragHandleColor":"#00FF00"}}"""),
        ) as CheckoutAppearance.App
        assertEquals(srgb(0xFF00FF00), (dark.colorScheme as ColorScheme.Dark).colors.dragHandleColor)
    }

    @Test
    fun appearance_automaticAppliesSharedColorsThenModeOverrides() {
        val result = CheckoutKitMapping.appearance(
            json(
                """{"type":"app","colorScheme":"automatic","colors":{
                    "headerBackgroundColor":"#111111","headerTitleColor":"#222222",
                    "light":{"headerBackgroundColor":"#AAAAAA"},
                    "dark":{"headerTitleColor":"#BBBBBB"}}}""",
            ),
        ) as CheckoutAppearance.App
        val scheme = result.colorScheme as ColorScheme.Automatic
        assertEquals(srgb(0xFFAAAAAA), scheme.lightColors.headerBackgroundColor)
        assertEquals(srgb(0xFF222222), scheme.lightColors.headerTitleColor)
        assertEquals(srgb(0xFF111111), scheme.darkColors.headerBackgroundColor)
        assertEquals(srgb(0xFFBBBBBB), scheme.darkColors.headerTitleColor)
    }

    @Test
    fun colorScheme_unknownIdReturnsNull() {
        assertNull(CheckoutKitMapping.colorScheme("purple", null))
    }

    @Test
    fun appearanceResult_reportsTypeAndScheme() {
        val storefront = CheckoutKitMapping.appearanceResult(CheckoutAppearance.Storefront())
        assertEquals("storefront", storefront.getString("type"))
        assertFalse(storefront.has("colorScheme"))

        val app = CheckoutKitMapping.appearanceResult(CheckoutAppearance.App(ColorScheme.Dark()))
        assertEquals("app", app.getString("type"))
        assertEquals("dark", app.getString("colorScheme"))
    }

    // endregion

    // region Configuration

    @Test
    fun apply_setsEveryOption() {
        val configuration = newConfiguration()
        CheckoutKitMapping.apply(
            json(
                """{"title":"Pay","preloading":false,"telemetry":false,"logLevel":"DEBUG",
                    "allowedMessageOrigins":["https://a.example","https://*.b.example",7],
                    "appearance":{"type":"app","colorScheme":"light"}}""",
            ),
            configuration,
        )
        assertEquals("Pay", configuration.title)
        assertFalse(configuration.preloading.enabled)
        assertFalse(configuration.telemetry.enabled)
        assertEquals(LogLevel.DEBUG, configuration.logLevel)
        assertEquals(setOf("https://a.example", "https://*.b.example"), configuration.allowedMessageOrigins)
        assertEquals("light", (configuration.appearance as CheckoutAppearance.App).colorScheme.id)
    }

    @Test
    fun apply_leavesOmittedAndMistypedKeysUnchanged() {
        val configuration = newConfiguration()
        val before = newConfiguration()
        CheckoutKitMapping.apply(
            json("""{"title":5,"preloading":"no","telemetry":null,"logLevel":"loud","appearance":{"type":"x"}}"""),
            configuration,
        )
        assertEquals(before.title, configuration.title)
        assertEquals(before.preloading, configuration.preloading)
        assertEquals(before.telemetry, configuration.telemetry)
        assertEquals(before.logLevel, configuration.logLevel)
        assertEquals(before.appearance, configuration.appearance)
        assertEquals(before.allowedMessageOrigins, configuration.allowedMessageOrigins)
    }

    @Test
    fun logLevel_mapsAllLevelsCaseInsensitively() {
        assertEquals(LogLevel.DEBUG, CheckoutKitMapping.logLevel("debug"))
        assertEquals(LogLevel.WARN, CheckoutKitMapping.logLevel("Warn"))
        assertEquals(LogLevel.ERROR, CheckoutKitMapping.logLevel("error"))
        assertEquals(LogLevel.NONE, CheckoutKitMapping.logLevel("none"))
        assertNull(CheckoutKitMapping.logLevel("verbose"))
        assertNull(CheckoutKitMapping.logLevel(null))
    }

    @Test
    fun configurationResult_hasContractShape() {
        val configuration = newConfiguration()
        CheckoutKitMapping.apply(
            json("""{"title":"Checkout now","logLevel":"error","allowedMessageOrigins":["https://z.example","https://a.example"],"appearance":{"type":"app","colorScheme":"dark"}}"""),
            configuration,
        )
        val result = CheckoutKitMapping.configurationResult(configuration, sdkVersion = "9.9.9")

        assertEquals("app", result.getJSONObject("appearance").getString("type"))
        assertEquals("dark", result.getJSONObject("appearance").getString("colorScheme"))
        assertEquals("Checkout now", result.getString("title"))
        assertEquals(configuration.preloading.enabled, result.getBoolean("preloading"))
        assertEquals(configuration.telemetry.enabled, result.getBoolean("telemetry"))
        assertEquals("error", result.getString("logLevel"))
        val origins = result.getJSONArray("allowedMessageOrigins")
        assertEquals(listOf("https://a.example", "https://z.example"), List(origins.length()) { origins.getString(it) })
        assertEquals("9.9.9", result.getString("sdkVersion"))
    }

    @Test
    fun configurationResult_omitsDefaultTitleAndUsesSdkVersion() {
        val result = CheckoutKitMapping.configurationResult(newConfiguration())
        assertFalse(result.has("title"))
        assertEquals(ShopifyCheckoutKit.VERSION, result.getString("sdkVersion"))
        assertTrue(ShopifyCheckoutKit.VERSION.isNotBlank())
        assertEquals(0, result.getJSONArray("allowedMessageOrigins").length())
        assertTrue(result.getString("logLevel") in setOf("debug", "warn", "error", "none"))
    }

    // endregion

    // region Presentation

    @Test
    fun linkAction_mapsKnownValuesAndDefaults() {
        assertEquals(CheckoutLinkAction.Cancel, CheckoutKitMapping.linkAction("cancel"))
        assertEquals(CheckoutLinkAction.Handled, CheckoutKitMapping.linkAction("handled"))
        assertEquals(CheckoutLinkAction.Default, CheckoutKitMapping.linkAction("default"))
        assertEquals(CheckoutLinkAction.Default, CheckoutKitMapping.linkAction("CANCEL"))
        assertEquals(CheckoutLinkAction.Default, CheckoutKitMapping.linkAction(null))
    }

    @Test
    fun checkoutUrl_acceptsHttps() {
        assertEquals(
            "https://shop.example.com/cart/c/abc?key=1",
            CheckoutKitMapping.checkoutUrl("  https://shop.example.com/cart/c/abc?key=1 "),
        )
        assertEquals("https://localhost:8443/c", CheckoutKitMapping.checkoutUrl("https://localhost:8443/c"))
        assertEquals("HTTPS://SHOP.EXAMPLE.COM", CheckoutKitMapping.checkoutUrl("HTTPS://SHOP.EXAMPLE.COM"))
    }

    @Test
    fun checkoutUrl_rejectsInvalidUrls() {
        listOf(null, "", "   ", "shop.example.com/cart", "/cart/c/1", "ftp://shop.example.com", "javascript:alert(1)",
            "https://", "https:///path", "https://exa mple.com", "file:///etc/hosts",
            "http://shop.example.com/cart/c/abc", "HTTP://SHOP.EXAMPLE.COM", " http://localhost:8080/c ")
            .forEach { assertNull("expected null for <$it>", CheckoutKitMapping.checkoutUrl(it)) }
    }

    // endregion

    // region Events

    @Test
    fun checkoutPayload_serializesWireFormatThroughSdkSerializer() {
        val checkout = Json.decodeFromString(Checkout.serializer(), MINIMAL_CHECKOUT_JSON)
        assertEquals("gid://shopify/Checkout/1", checkout.id)

        val wire = CheckoutKitMapping.checkoutPayload(checkout).getJSONObject("checkout")
        assertEquals("gid://shopify/Checkout/1", wire.getString("id"))
        assertEquals("USD", wire.getString("currency"))
        assertEquals("incomplete", wire.getString("status"))
        assertTrue(wire.get("line_items") is JSONArray)
        assertTrue(wire.get("totals") is JSONArray)
        assertEquals("https://shop.example.com/c/1", wire.getString("continue_url"))
        // Unknown extension fields pass through unchanged.
        assertEquals("kept", wire.getJSONObject("x_extension").getString("value"))
        // Wire format stays snake_case.
        assertFalse(wire.has("lineItems"))
        assertFalse(wire.has("continueURL"))
    }

    @Test
    fun checkoutPayload_fallsBackToMinimalSnapshotWhenSerializationFails() {
        val checkout = Json.decodeFromString(Checkout.serializer(), COMPLETED_CHECKOUT_JSON)

        val wire = CheckoutKitMapping.checkoutPayload(checkout) { error("serializer broke") }
            .getJSONObject("checkout")

        assertEquals("gid://shopify/Checkout/2", wire.getString("id"))
        assertEquals("completed", wire.getString("status"))
        assertEquals("EUR", wire.getString("currency"))
        assertEquals(0, wire.getJSONArray("line_items").length())
        assertEquals(0, wire.getJSONArray("totals").length())
        assertEquals(0, wire.getJSONArray("links").length())
        val order = wire.getJSONObject("order")
        assertEquals("gid://shopify/Order/9", order.getString("id"))
        assertEquals("https://shop.example.com/orders/9", order.getString("permalink_url"))
        assertEquals("#1009", order.getString("label"))
        // Only the minimal keys: nothing from the wire format leaks in.
        assertFalse(wire.has("continue_url"))
    }

    @Test
    fun checkoutPayload_fallbackOmitsOrderWhenThereIsNone() {
        val checkout = Json.decodeFromString(Checkout.serializer(), MINIMAL_CHECKOUT_JSON)

        val wire = CheckoutKitMapping.checkoutPayload(checkout) { error("serializer broke") }
            .getJSONObject("checkout")

        assertEquals("incomplete", wire.getString("status"))
        assertFalse(wire.has("order"))
    }

    @Test
    fun failurePayload_includesStatusCodeOnlyWhenPresent() {
        val http = CheckoutKitMapping.failurePayload(
            CheckoutException(CheckoutErrorCode.HTTP_ERROR, "Not found", 404),
        ).getJSONObject("error")
        assertEquals("http_error", http.getString("code"))
        assertEquals("Not found", http.getString("message"))
        assertEquals(404, http.getInt("statusCode"))

        val expired = CheckoutKitMapping.failurePayload(
            CheckoutException(CheckoutErrorCode.CART_EXPIRED, "Expired"),
        ).getJSONObject("error")
        assertEquals("cart_expired", expired.getString("code"))
        assertFalse(expired.has("statusCode"))
    }

    @Test
    fun failurePayload_codesMatchJavaScriptContract() {
        val contract = setOf(
            "storefront_password_required", "customer_account_required", "cart_expired", "cart_completed",
            "invalid_cart", "http_error", "network_error", "web_view_not_supported",
            "web_content_process_terminated", "sdk_error", "unknown",
        )
        val mapped = CheckoutErrorCode.entries.map {
            CheckoutKitMapping.failurePayload(CheckoutException(it, "m")).getJSONObject("error").getString("code")
        }.toSet()
        assertEquals(contract, mapped)
    }

    @Test
    fun preloadPayload_coversEveryState() {
        assertEquals("""{"state":"idle"}""", CheckoutKitMapping.preloadPayload(PreloadState.Idle()).toString())
        val invalidated = CheckoutKitMapping.preloadPayload(PreloadState.Idle(PreloadState.IdleReason.Invalidated))
        assertEquals("idle", invalidated.getString("state"))
        assertEquals("invalidated", invalidated.getString("reason"))
        assertEquals(
            "expired",
            CheckoutKitMapping.preloadPayload(PreloadState.Idle(PreloadState.IdleReason.Expired)).getString("reason"),
        )
        assertEquals("""{"state":"loading"}""", CheckoutKitMapping.preloadPayload(PreloadState.Loading).toString())
        assertEquals("""{"state":"ready"}""", CheckoutKitMapping.preloadPayload(PreloadState.Ready).toString())

        val http = CheckoutKitMapping.preloadPayload(
            PreloadState.Failed(PreloadState.FailureReason.HttpError(503), "down"),
        )
        assertEquals("failed", http.getString("state"))
        assertEquals("httpError", http.getString("reason"))
        assertEquals(503, http.getInt("statusCode"))

        mapOf(
            PreloadState.FailureReason.NavigationFailed to "navigationFailed",
            PreloadState.FailureReason.WebContentUnavailable to "webContentUnavailable",
            PreloadState.FailureReason.ProtocolError to "protocolError",
        ).forEach { (reason, expected) ->
            val payload = CheckoutKitMapping.preloadPayload(PreloadState.Failed(reason, "m"))
            assertEquals("failed", payload.getString("state"))
            assertEquals(expected, payload.getString("reason"))
            assertFalse(payload.has("statusCode"))
        }
    }

    @Test
    fun isTerminalPreloadState_onlyIdleAndFailed() {
        assertTrue(CheckoutKitMapping.isTerminalPreloadState(PreloadState.Idle()))
        assertTrue(CheckoutKitMapping.isTerminalPreloadState(PreloadState.Idle(PreloadState.IdleReason.Expired)))
        assertTrue(
            CheckoutKitMapping.isTerminalPreloadState(PreloadState.Failed(PreloadState.FailureReason.ProtocolError, "m")),
        )
        assertFalse(CheckoutKitMapping.isTerminalPreloadState(PreloadState.Loading))
        assertFalse(CheckoutKitMapping.isTerminalPreloadState(PreloadState.Ready))
    }

    @Test
    fun geolocationPayload_hasOrigin() {
        assertEquals("https://shop.example.com", CheckoutKitMapping.geolocationPayload("https://shop.example.com").getString("origin"))
    }

    // endregion

    /** Wire payloads shared by the tests. */
    companion object {
        /** A minimal checkout in the protocol wire format, plus one unknown extension field. */
        const val MINIMAL_CHECKOUT_JSON = """
            {
              "id": "gid://shopify/Checkout/1",
              "status": "incomplete",
              "currency": "USD",
              "line_items": [],
              "totals": [],
              "links": [],
              "continue_url": "https://shop.example.com/c/1",
              "x_extension": {"value": "kept"}
            }
        """

        /** A completed checkout with an order confirmation, for the minimal-snapshot fallback. */
        const val COMPLETED_CHECKOUT_JSON = """
            {
              "id": "gid://shopify/Checkout/2",
              "status": "completed",
              "currency": "EUR",
              "line_items": [],
              "totals": [],
              "links": [],
              "continue_url": "https://shop.example.com/c/2",
              "order": {
                "id": "gid://shopify/Order/9",
                "permalink_url": "https://shop.example.com/orders/9",
                "label": "#1009"
              }
            }
        """
    }
}
