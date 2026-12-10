import Foundation
import ShopifyCheckoutKit
import UIKit

/// Pure conversions between the JavaScript plugin options and Checkout Kit types.
///
/// Kept free of Capacitor and UIKit presentation so it can be unit tested without a bridge.
enum CheckoutKitMapping {
    // MARK: - Colors

    /// Parses `RRGGBB` or `AARRGGBB`, with an optional leading `#` and surrounding whitespace.
    static func parseColor(_ value: Any?) -> UIColor? {
        guard var hex = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) else {
            return nil
        }
        if hex.hasPrefix("#") {
            hex.removeFirst()
        }
        guard hex.count == 6 || hex.count == 8,
              hex.allSatisfy(\.isHexDigit),
              let parsed = UInt32(hex, radix: 16)
        else { return nil }

        let argb = hex.count == 6 ? parsed | 0xFF00_0000 : parsed
        return UIColor(
            red: CGFloat((argb >> 16) & 0xFF) / 255,
            green: CGFloat((argb >> 8) & 0xFF) / 255,
            blue: CGFloat(argb & 0xFF) / 255,
            alpha: CGFloat((argb >> 24) & 0xFF) / 255
        )
    }

    /// Applies every parseable color in `options` to `colors`. Unknown or invalid values are ignored, as is
    /// `dragHandleColor`, which is Android only.
    static func applyColors(_ options: [String: Any]?, to colors: inout CheckoutColors) {
        guard let options else { return }
        if let color = parseColor(options["webViewBackgroundColor"]) {
            colors.webViewBackgroundColor = color
        }
        if let color = parseColor(options["headerBackgroundColor"]) {
            colors.headerBackgroundColor = color
        }
        if let color = parseColor(options["headerTitleColor"]) {
            colors.headerTitleColor = color
        }
        if let color = parseColor(options["progressIndicatorColor"]) {
            colors.progressIndicatorColor = color
        }
        if let color = parseColor(options["closeIconTintColor"]) {
            colors.closeIconTintColor = color
        }
        if let color = parseColor(options["headerBorderColor"]) {
            colors.headerBorderColor = color
        }
    }

    // MARK: - Appearance

    /// Builds an appearance from the JavaScript `appearance` option, starting from native defaults.
    ///
    /// Returns `nil` when the option is missing or cannot be read, so the caller keeps the current one.
    static func appearance(from options: [String: Any]?) -> CheckoutAppearance? {
        guard let options else { return nil }
        let colors = options["colors"] as? [String: Any]

        switch options["type"] as? String {
        case "storefront":
            return .storefront(colors: CheckoutColors().customize { applyColors(colors, to: &$0) })
        case "app":
            let scheme: String
            if let value = options["colorScheme"] {
                guard let value = value as? String else { return nil }
                scheme = value
            } else {
                scheme = "automatic"
            }
            return colorScheme(scheme, colors: colors).map { CheckoutAppearance.app($0) }
        default:
            return nil
        }
    }

    /// Maps a color scheme id to a `CheckoutColorScheme` with the given colors applied.
    static func colorScheme(_ id: String, colors: [String: Any]?) -> CheckoutColorScheme? {
        switch id {
        case "light":
            return CheckoutColorScheme.light().customize { applyColors(colors, to: &$0) }
        case "dark":
            return CheckoutColorScheme.dark().customize { applyColors(colors, to: &$0) }
        case "automatic":
            return CheckoutColorScheme.automatic().customize(
                light: {
                    applyColors(colors, to: &$0)
                    applyColors(colors?["light"] as? [String: Any], to: &$0)
                },
                dark: {
                    applyColors(colors, to: &$0)
                    applyColors(colors?["dark"] as? [String: Any], to: &$0)
                }
            )
        default:
            return nil
        }
    }

    /// The JavaScript representation of an appearance, without colors.
    static func appearanceResult(_ appearance: CheckoutAppearance) -> [String: Any] {
        switch appearance {
        case let .app(colorScheme):
            return ["type": "app", "colorScheme": colorScheme.id]
        case .storefront:
            return ["type": "storefront"]
        }
    }

    // MARK: - Configuration

    /// Applies the JavaScript `configure` options to `configuration`. Omitted keys, and values of the wrong
    /// type, leave the current setting unchanged.
    static func apply(_ options: [String: Any], to configuration: inout Configuration) {
        if let title = options["title"] as? String {
            configuration.title = title
        }
        if let preloading = options["preloading"] as? Bool {
            configuration.preloading.enabled = preloading
        }
        if let telemetry = options["telemetry"] as? Bool {
            configuration.telemetry.enabled = telemetry
        }
        if let origins = options["allowedMessageOrigins"] as? [Any] {
            configuration.allowedMessageOrigins = origins.compactMap { $0 as? String }
        }
        if let logLevel = (options["logLevel"] as? String).flatMap({ LogLevel(rawValue: $0.lowercased()) }) {
            configuration.logLevel = logLevel
        }
        if let appearance = appearance(from: options["appearance"] as? [String: Any]) {
            configuration.appearance = appearance
        }
    }

    /// The configuration in the shape returned to JavaScript. `allowedMessageOrigins` is sorted, as on Android.
    static func configurationResult(_ configuration: Configuration) -> [String: Any] {
        return [
            "appearance": appearanceResult(configuration.appearance),
            "title": configuration.title,
            "preloading": configuration.preloading.enabled,
            "telemetry": configuration.telemetry.enabled,
            "logLevel": configuration.logLevel.rawValue,
            "allowedMessageOrigins": configuration.allowedMessageOrigins.sorted(),
            "sdkVersion": ShopifyCheckoutKit.version
        ]
    }

    // MARK: - Presentation

    /// Maps the JavaScript `linkAction` option. Unknown values use the SDK default.
    static func linkAction(_ value: String?) -> CheckoutLinkAction {
        switch value {
        case "cancel": return .cancel
        case "handled": return .handled
        default: return .default
        }
    }

    /// Rejection message for a missing or non-https checkout URL (code `INVALID_URL`).
    static let invalidURLMessage = "A valid https checkout `url` is required."

    /// Parses a checkout URL, accepting only absolute https URLs with a host.
    ///
    /// Checkout Kit refuses anything else after presenting, so plain http is rejected up front.
    static func checkoutURL(_ value: String?) -> URL? {
        guard let value = value?.trimmingCharacters(in: .whitespacesAndNewlines),
              let url = URL(string: value),
              url.scheme?.lowercased() == "https",
              let host = url.host, !host.isEmpty
        else { return nil }
        return url
    }

    // MARK: - Events

    /// Serializes a checkout snapshot as `["checkout": <wire json>]` (snake_case keys, ISO 8601 dates).
    ///
    /// Never drops the event: when the snapshot cannot be serialized, the payload carries
    /// `minimalCheckout(_:)` instead, so a `checkoutComplete` still reaches JavaScript with its order.
    /// Same fallback as Android `CheckoutKitMapping.checkoutPayload`.
    ///
    /// - Parameter encode: turns the checkout into JSON data; replaced in tests to force a failure.
    static func checkoutPayload(
        _ checkout: Checkout,
        encode: (Checkout) throws -> Data = encodeWire
    ) -> [String: Any] {
        guard let data = try? encode(checkout),
              let object = try? JSONSerialization.jsonObject(with: data) as? [String: Any]
        else { return ["checkout": minimalCheckout(checkout)] }
        return ["checkout": object]
    }

    /// Encodes a checkout in the protocol wire format, with dates as UTC ISO 8601 with milliseconds.
    static func encodeWire(_ checkout: Checkout) throws -> Data {
        let encoder = JSONEncoder()
        encoder.dateEncodingStrategy = .custom { date, encoder in
            var container = encoder.singleValueContainer()
            try container.encode(
                date.ISO8601Format(Date.ISO8601FormatStyle(includingFractionalSeconds: true))
            )
        }
        return try encoder.encode(checkout)
    }

    /// The fields JavaScript relies on, read from the typed model: `id`, `status`, `currency`,
    /// `order` (`id`, `permalink_url`, `label`) when present, and empty `line_items`, `totals` and
    /// `links` so the documented required keys exist.
    static func minimalCheckout(_ checkout: Checkout) -> [String: Any] {
        var wire: [String: Any] = [
            "id": checkout.id,
            "status": checkout.status.rawValue,
            "currency": checkout.currency,
            "line_items": [Any](),
            "totals": [Any](),
            "links": [Any]()
        ]
        if let order = checkout.order {
            var confirmation: [String: Any] = ["id": order.id, "permalink_url": order.permalinkURL]
            if let label = order.label {
                confirmation["label"] = label
            }
            wire["order"] = confirmation
        }
        return wire
    }

    /// Serializes a terminal failure as `{ error: { code, message, statusCode? } }`.
    static func failurePayload(_ error: CheckoutError) -> [String: Any] {
        var payload: [String: Any] = [
            "code": error.code.rawValue,
            "message": error.message
        ]
        if let statusCode = error.httpStatusCode {
            payload["statusCode"] = statusCode
        }
        return ["error": payload]
    }

    /// Serializes a preload state as `{ state, reason?, statusCode? }`.
    static func preloadPayload(_ state: PreloadState) -> [String: Any] {
        switch state {
        case let .idle(reason):
            var payload: [String: Any] = ["state": "idle"]
            if let reason {
                payload["reason"] = reason.rawValue
            }
            return payload
        case .loading:
            return ["state": "loading"]
        case .ready:
            return ["state": "ready"]
        case let .failed(reason, _):
            switch reason {
            case let .httpError(statusCode):
                return ["state": "failed", "reason": "httpError", "statusCode": statusCode]
            case .navigationFailed:
                return ["state": "failed", "reason": "navigationFailed"]
            case .webContentUnavailable:
                return ["state": "failed", "reason": "webContentUnavailable"]
            case .protocolError:
                return ["state": "failed", "reason": "protocolError"]
            }
        }
    }
}
