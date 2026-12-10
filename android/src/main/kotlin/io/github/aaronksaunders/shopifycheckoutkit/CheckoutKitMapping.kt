package io.github.aaronksaunders.shopifycheckoutkit

import com.getcapacitor.JSArray
import com.getcapacitor.JSObject
import com.shopify.checkoutkit.checkout.Checkout
import com.shopify.checkoutkit.checkout.CheckoutAppearance
import com.shopify.checkoutkit.checkout.CheckoutException
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.Color
import com.shopify.checkoutkit.checkout.ColorScheme
import com.shopify.checkoutkit.checkout.ColorsBuilder
import com.shopify.checkoutkit.checkout.Configuration
import com.shopify.checkoutkit.checkout.LogLevel
import com.shopify.checkoutkit.checkout.PreloadState
import com.shopify.checkoutkit.checkout.Preloading
import com.shopify.checkoutkit.checkout.ShopifyCheckoutKit
import com.shopify.checkoutkit.checkout.Telemetry
import kotlinx.serialization.json.Json
import org.json.JSONArray
import org.json.JSONObject
import java.net.URI
import java.net.URISyntaxException

/**
 * Pure conversions between the JavaScript plugin options and Checkout Kit types.
 *
 * Mirrors `CheckoutKitMapping.swift` so both platforms accept the same options and emit the same
 * payloads. Nothing here touches the bridge, an activity or the UI thread, so it can be unit tested
 * on the JVM.
 */
object CheckoutKitMapping {

    /** Serializes [Checkout] snapshots with the SDK's own wire serializer. */
    private val json = Json

    // region Colors

    /**
     * Parses `RRGGBB` or `AARRGGBB`, with an optional leading `#` and surrounding whitespace.
     *
     * @param value the raw JavaScript value; anything other than a string yields `null`.
     * @return an opaque sRGB color for six digits, the given alpha for eight, or `null` when the
     * value cannot be parsed.
     */
    fun parseColor(value: Any?): Color? {
        val hex = (value as? String)?.trim()?.removePrefix("#") ?: return null
        if (hex.length != 6 && hex.length != 8) return null
        if (!hex.all { it.isDigit() || it.lowercaseChar() in 'a'..'f' }) return null
        val parsed = hex.toLong(16)
        val argb = if (hex.length == 6) parsed or 0xFF000000L else parsed
        return Color.SRGB(argb.toInt())
    }

    /**
     * Applies every parseable color in [options] to [builder]. Unknown keys and invalid values are
     * ignored so the native default (or a value applied earlier) is kept.
     *
     * @param options a JavaScript `CheckoutColors` object, or `null` to change nothing.
     * @param builder the SDK colors builder to update.
     */
    fun applyColors(options: JSONObject?, builder: ColorsBuilder) {
        if (options == null) return
        parseColor(options.opt("webViewBackgroundColor"))?.let { builder.webViewBackgroundColor = it }
        parseColor(options.opt("headerBackgroundColor"))?.let { builder.headerBackgroundColor = it }
        parseColor(options.opt("headerTitleColor"))?.let { builder.headerTitleColor = it }
        parseColor(options.opt("progressIndicatorColor"))?.let { builder.progressIndicatorColor = it }
        parseColor(options.opt("closeIconTintColor"))?.let { builder.closeIconTintColor = it }
        parseColor(options.opt("headerBorderColor"))?.let { builder.headerBorderColor = it }
        parseColor(options.opt("dragHandleColor"))?.let { builder.dragHandleColor = it }
    }

    // endregion

    // region Appearance

    /**
     * Builds an appearance from the JavaScript `appearance` option, starting from native defaults.
     *
     * @param options the JavaScript `CheckoutAppearance` object.
     * @return the appearance, or `null` when the option is missing or cannot be read so the caller
     * keeps the current one.
     */
    fun appearance(options: JSONObject?): CheckoutAppearance? {
        if (options == null) return null
        val colors = options.opt("colors") as? JSONObject
        return when (options.opt("type") as? String) {
            "storefront" -> CheckoutAppearance.Storefront().customize { applyColors(colors, this) }
            "app" -> {
                val scheme = when (val value = options.opt("colorScheme")) {
                    null, JSONObject.NULL -> "automatic"
                    is String -> value
                    else -> return null
                }
                colorScheme(scheme, colors)?.let { CheckoutAppearance.App(it) }
            }
            else -> null
        }
    }

    /**
     * Maps a color scheme id to a [ColorScheme] with the given colors applied.
     *
     * For `automatic`, top-level colors apply to both modes and the nested `light` / `dark` objects
     * override them for one mode.
     *
     * @param id `light`, `dark` or `automatic`.
     * @param colors the JavaScript colors object, possibly `null`.
     * @return the scheme, or `null` for an unknown id.
     */
    fun colorScheme(id: String, colors: JSONObject?): ColorScheme? = when (id) {
        "light" -> ColorScheme.Light().customize { applyColors(colors, this) }
        "dark" -> ColorScheme.Dark().customize { applyColors(colors, this) }
        "automatic" -> ColorScheme.Automatic().customize(
            {
                applyColors(colors, this)
                applyColors(colors?.opt("light") as? JSONObject, this)
            },
            {
                applyColors(colors, this)
                applyColors(colors?.opt("dark") as? JSONObject, this)
            },
        )
        else -> null
    }

    /**
     * The JavaScript `ConfiguredAppearance` for [appearance]. Colors are not reported.
     *
     * @param appearance the SDK appearance.
     * @return `{ type: 'app', colorScheme }` or `{ type: 'storefront' }`.
     */
    fun appearanceResult(appearance: CheckoutAppearance): JSObject = when (appearance) {
        is CheckoutAppearance.App -> JSObject()
            .put("type", "app")
            .put("colorScheme", appearance.colorScheme.id)
        else -> JSObject().put("type", "storefront")
    }

    // endregion

    // region Configuration

    /**
     * Applies the JavaScript `configure` options to [configuration]. Omitted keys, and keys with a
     * value of the wrong type, are left unchanged.
     *
     * @param options the `ConfigureOptions` object sent from JavaScript.
     * @param configuration the mutable SDK configuration passed to `ShopifyCheckout.configure`.
     */
    fun apply(options: JSONObject, configuration: Configuration) {
        (options.opt("title") as? String)?.let { configuration.title = it }
        (options.opt("preloading") as? Boolean)?.let { configuration.preloading = Preloading { enabled = it } }
        (options.opt("telemetry") as? Boolean)?.let { configuration.telemetry = Telemetry { enabled = it } }
        (options.opt("allowedMessageOrigins") as? JSONArray)?.let { origins ->
            configuration.allowedMessageOrigins =
                (0 until origins.length()).mapNotNull { origins.opt(it) as? String }.toSet()
        }
        logLevel(options.opt("logLevel") as? String)?.let { configuration.logLevel = it }
        appearance(options.opt("appearance") as? JSONObject)?.let { configuration.appearance = it }
    }

    /**
     * Maps a JavaScript log level (`debug`, `warn`, `error`, `none`, any case) to [LogLevel].
     *
     * @return the level, or `null` for a missing or unknown value.
     */
    fun logLevel(value: String?): LogLevel? =
        LogLevel.entries.firstOrNull { it.name.equals(value, ignoreCase = true) }

    /**
     * The configuration in the `CheckoutConfiguration` shape returned to JavaScript.
     *
     * `title` is omitted while the SDK uses its localized default (`null`).
     *
     * @param configuration the SDK configuration snapshot.
     * @param sdkVersion the native SDK version; defaults to [ShopifyCheckoutKit.VERSION].
     */
    fun configurationResult(
        configuration: Configuration,
        sdkVersion: String = ShopifyCheckoutKit.VERSION,
    ): JSObject {
        val result = JSObject()
            .put("appearance", appearanceResult(configuration.appearance))
            .put("preloading", configuration.preloading.enabled)
            .put("telemetry", configuration.telemetry.enabled)
            .put("logLevel", configuration.logLevel.name.lowercase())
            .put("allowedMessageOrigins", JSArray(configuration.allowedMessageOrigins.sorted()))
            .put("sdkVersion", sdkVersion)
        configuration.title?.let { result.put("title", it) }
        return result
    }

    // endregion

    // region Presentation

    /**
     * Maps the JavaScript `linkAction` option. Unknown or missing values use the SDK default.
     */
    fun linkAction(value: String?): CheckoutLinkAction = when (value) {
        "cancel" -> CheckoutLinkAction.Cancel
        "handled" -> CheckoutLinkAction.Handled
        else -> CheckoutLinkAction.Default
    }

    /**
     * Validates a checkout URL, accepting only absolute https URLs with a host. Checkout Kit
     * refuses plain http, so it is rejected here instead of failing after presentation.
     *
     * @param value the raw `url` option.
     * @return the trimmed URL, or `null` when it is missing or not an https URL.
     */
    fun checkoutUrl(value: String?): String? {
        val trimmed = value?.trim()?.takeIf { it.isNotEmpty() } ?: return null
        val uri = try {
            URI(trimmed)
        } catch (_: URISyntaxException) {
            return null
        }
        val scheme = uri.scheme?.lowercase() ?: return null
        if (scheme != "https") return null
        if (uri.host.isNullOrEmpty()) return null
        return trimmed
    }

    // endregion

    // region Events

    /**
     * Serializes a checkout snapshot as `{ checkout: <wire json> }`, using the SDK's serializer so
     * keys stay in the protocol's snake_case wire format.
     *
     * Never drops the event: when the snapshot cannot be serialized, returns the minimal snapshot
     * from [minimalCheckout] instead, so a `checkoutComplete` still reaches JavaScript with its
     * order. Same fallback as iOS `CheckoutKitMapping.checkoutPayload`.
     *
     * @param encode turns the checkout into wire JSON; replaced in tests to force a failure.
     */
    fun checkoutPayload(
        checkout: Checkout,
        encode: (Checkout) -> String = { json.encodeToString(Checkout.serializer(), it) },
    ): JSObject {
        val wire = try {
            JSONObject(encode(checkout))
        } catch (_: Exception) {
            minimalCheckout(checkout)
        }
        return JSObject().put("checkout", wire)
    }

    /**
     * The fields JavaScript relies on, read from the typed model: `id`, `status`, `currency`,
     * `order` (`id`, `permalink_url`, `label`) when present, and empty `line_items`, `totals` and
     * `links` so the documented required keys exist.
     */
    fun minimalCheckout(checkout: Checkout): JSONObject {
        val wire = JSONObject()
            .put("id", checkout.id)
            .put("status", checkout.status.value)
            .put("currency", checkout.currency)
            .put("line_items", JSONArray())
            .put("totals", JSONArray())
            .put("links", JSONArray())
        checkout.order?.let { order ->
            val confirmation = JSONObject()
                .put("id", order.id)
                .put("permalink_url", order.permalinkURL)
            order.label?.let { confirmation.put("label", it) }
            wire.put("order", confirmation)
        }
        return wire
    }

    /**
     * Serializes a terminal failure as `{ error: { code, message, statusCode? } }`.
     *
     * `code` is the SDK's [com.shopify.checkoutkit.checkout.CheckoutErrorCode] in snake_case, which
     * matches the JavaScript `CheckoutErrorCode` strings.
     */
    fun failurePayload(error: CheckoutException): JSObject {
        val payload = JSObject()
            .put("code", error.code.name.lowercase())
            .put("message", error.message ?: "")
        error.httpStatusCode?.let { payload.put("statusCode", it) }
        return JSObject().put("error", payload)
    }

    /** Serializes a preload state as `{ state, reason?, statusCode? }`. */
    fun preloadPayload(state: PreloadState): JSObject = when (state) {
        is PreloadState.Idle -> JSObject().put("state", "idle").also { payload ->
            state.reason?.let { payload.put("reason", it.rawValue) }
        }
        is PreloadState.Loading -> JSObject().put("state", "loading")
        is PreloadState.Ready -> JSObject().put("state", "ready")
        is PreloadState.Failed -> {
            val payload = JSObject().put("state", "failed")
            when (val reason = state.reason) {
                is PreloadState.FailureReason.HttpError ->
                    payload.put("reason", "httpError").put("statusCode", reason.statusCode)
                is PreloadState.FailureReason.NavigationFailed -> payload.put("reason", "navigationFailed")
                is PreloadState.FailureReason.WebContentUnavailable ->
                    payload.put("reason", "webContentUnavailable")
                is PreloadState.FailureReason.ProtocolError -> payload.put("reason", "protocolError")
            }
        }
    }

    /**
     * Whether a preload has ended (`idle` or `failed`), after which no further state changes come
     * and [CheckoutPresenter] stops retaining it.
     */
    fun isTerminalPreloadState(state: PreloadState): Boolean =
        state is PreloadState.Idle || state is PreloadState.Failed

    /** The `{ origin }` payload of a `geolocationRequest` event. */
    fun geolocationPayload(origin: String): JSObject = JSObject().put("origin", origin)

    // endregion
}
