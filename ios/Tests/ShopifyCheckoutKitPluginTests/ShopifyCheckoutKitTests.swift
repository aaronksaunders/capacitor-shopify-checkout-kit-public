// Unit tests for the iOS plugin: option/payload mapping (CheckoutKitMapping), per-presentation event
// forwarding (CheckoutEventBridge) and the presentation/preload state machine (CheckoutPresentation, driven
// through fakes of UIKit and Checkout Kit). The plugin class itself is bridge glue covered by Maestro E2E.
//
// Run: `IOS_SIM_NAME=<simulator> node ios/scripts/verify-ios.mjs test` (or `coverage` for the >= 90% gate)
// from the repository root, or `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination ...`.

// SwiftLint: tests force casts and unwraps so that a wrong fake fails loudly, use `unowned self` in
// closures the test case outlives, and keep every test in this one file.
// swiftlint:disable force_cast force_unwrapping implicitly_unwrapped_optional unowned_variable_capture file_length

import ShopifyCheckoutKit
import UIKit
import XCTest
@testable import ShopifyCheckoutKitPlugin

// MARK: - Helpers

/// RGBA components of a color, each in 0...255.
private func rgba(_ color: UIColor?, file: StaticString = #filePath, line: UInt = #line) -> [Int]? {
    guard let color else {
        XCTFail("Expected a color", file: file, line: line)
        return nil
    }
    var red: CGFloat = 0, green: CGFloat = 0, blue: CGFloat = 0, alpha: CGFloat = 0
    XCTAssertTrue(color.getRed(&red, green: &green, blue: &blue, alpha: &alpha), file: file, line: line)
    return [red, green, blue, alpha].map { Int(($0 * 255).rounded()) }
}

/// A checkout decoded from the minimal wire payload.
private func makeCheckout(id: String = "c1") throws -> Checkout {
    let json = """
    {"id":"\(id)","status":"incomplete","currency":"USD","line_items":[],"links":[],"totals":[]}
    """
    return try JSONDecoder().decode(Checkout.self, from: Data(json.utf8))
}

// MARK: - CheckoutKitMapping

/// Color string parsing and applying a JavaScript colors object.
final class CheckoutKitMappingColorTests: XCTestCase {
    func testParsesSixDigitHexAsOpaque() {
        XCTAssertEqual(rgba(CheckoutKitMapping.parseColor("#FF8000")), [255, 128, 0, 255])
    }

    func testParsesWithoutHashAndTrimsWhitespace() {
        XCTAssertEqual(rgba(CheckoutKitMapping.parseColor("  0a0B0c \n")), [10, 11, 12, 255])
    }

    func testParsesEightDigitHexAsAARRGGBB() {
        XCTAssertEqual(rgba(CheckoutKitMapping.parseColor("#80FF0000")), [255, 0, 0, 128])
        XCTAssertEqual(rgba(CheckoutKitMapping.parseColor("00112233")), [0x11, 0x22, 0x33, 0])
    }

    func testRejectsInvalidValues() {
        for value: Any? in [nil, 123, "", "#", "#FFF", "#FFFFF", "#FFFFFFF", "#GGGGGG", "#+12345", "#FFFFFFFFF", "##FFFFFF"] {
            XCTAssertNil(CheckoutKitMapping.parseColor(value), "\(String(describing: value))")
        }
    }

    func testApplyColorsSetsEveryKnownKeyAndIgnoresInvalid() {
        var colors = CheckoutColors()
        let original = colors
        CheckoutKitMapping.applyColors([
            "webViewBackgroundColor": "#010203",
            "headerBackgroundColor": "#040506",
            "headerTitleColor": "#070809",
            "progressIndicatorColor": "#0A0B0C",
            "closeIconTintColor": "#0D0E0F",
            "headerBorderColor": "#80101112"
        ], to: &colors)
        XCTAssertEqual(rgba(colors.webViewBackgroundColor), [1, 2, 3, 255])
        XCTAssertEqual(rgba(colors.headerBackgroundColor), [4, 5, 6, 255])
        XCTAssertEqual(rgba(colors.headerTitleColor), [7, 8, 9, 255])
        XCTAssertEqual(rgba(colors.progressIndicatorColor), [10, 11, 12, 255])
        XCTAssertEqual(rgba(colors.closeIconTintColor), [13, 14, 15, 255])
        XCTAssertEqual(rgba(colors.headerBorderColor), [16, 17, 18, 128])

        var untouched = original
        CheckoutKitMapping.applyColors(["headerTitleColor": "nope", "unknown": "#FFFFFF"], to: &untouched)
        XCTAssertEqual(untouched, original)
        CheckoutKitMapping.applyColors(nil, to: &untouched)
        XCTAssertEqual(untouched, original)
    }
}

/// The `appearance` option, color schemes and the reported appearance.
final class CheckoutKitMappingAppearanceTests: XCTestCase {
    func testStorefrontAppliesColors() throws {
        let appearance = try XCTUnwrap(CheckoutKitMapping.appearance(from: [
            "type": "storefront",
            "colors": ["headerTitleColor": "#112233"]
        ]))
        guard case let .storefront(colors) = appearance else {
            return XCTFail("Expected storefront, got \(appearance)")
        }
        XCTAssertEqual(rgba(colors.headerTitleColor), [0x11, 0x22, 0x33, 255])
        XCTAssertEqual(CheckoutKitMapping.appearanceResult(appearance) as NSDictionary, ["type": "storefront"])
    }

    func testStorefrontWithoutColorsUsesDefaults() {
        XCTAssertEqual(CheckoutKitMapping.appearance(from: ["type": "storefront"]), .storefront(colors: CheckoutColors()))
    }

    func testAppLight() throws {
        let appearance = try XCTUnwrap(CheckoutKitMapping.appearance(from: [
            "type": "app", "colorScheme": "light", "colors": ["headerTitleColor": "#FF0000"]
        ]))
        guard case let .app(.light(colors)) = appearance else {
            return XCTFail("Expected app(light), got \(appearance)")
        }
        XCTAssertEqual(rgba(colors.headerTitleColor), [255, 0, 0, 255])
        XCTAssertEqual(CheckoutKitMapping.appearanceResult(appearance) as NSDictionary, ["type": "app", "colorScheme": "light"])
    }

    func testAppDark() throws {
        let appearance = try XCTUnwrap(CheckoutKitMapping.appearance(from: [
            "type": "app", "colorScheme": "dark", "colors": ["headerTitleColor": "#00FF00"]
        ]))
        guard case let .app(.dark(colors)) = appearance else {
            return XCTFail("Expected app(dark), got \(appearance)")
        }
        XCTAssertEqual(rgba(colors.headerTitleColor), [0, 255, 0, 255])
        XCTAssertEqual(CheckoutKitMapping.appearanceResult(appearance) as NSDictionary, ["type": "app", "colorScheme": "dark"])
    }

    func testAppAutomaticAppliesSharedThenPerModeColors() throws {
        let appearance = try XCTUnwrap(CheckoutKitMapping.appearance(from: [
            "type": "app",
            "colorScheme": "automatic",
            "colors": [
                "headerTitleColor": "#010101",
                "progressIndicatorColor": "#020202",
                "light": ["headerTitleColor": "#AAAAAA"],
                "dark": ["progressIndicatorColor": "#BBBBBB"]
            ]
        ]))
        guard case let .app(.automatic(light, dark)) = appearance else {
            return XCTFail("Expected app(automatic), got \(appearance)")
        }
        XCTAssertEqual(rgba(light.headerTitleColor), [0xAA, 0xAA, 0xAA, 255])
        XCTAssertEqual(rgba(light.progressIndicatorColor), [2, 2, 2, 255])
        XCTAssertEqual(rgba(dark.headerTitleColor), [1, 1, 1, 255])
        XCTAssertEqual(rgba(dark.progressIndicatorColor), [0xBB, 0xBB, 0xBB, 255])
        XCTAssertEqual(CheckoutKitMapping.appearanceResult(appearance) as NSDictionary, ["type": "app", "colorScheme": "automatic"])
    }

    func testAppWithoutColorSchemeIsAutomatic() {
        XCTAssertEqual(CheckoutKitMapping.appearance(from: ["type": "app"]), .app(.automatic()))
    }

    func testInvalidAppearanceReturnsNil() {
        XCTAssertNil(CheckoutKitMapping.appearance(from: nil))
        XCTAssertNil(CheckoutKitMapping.appearance(from: [:]))
        XCTAssertNil(CheckoutKitMapping.appearance(from: ["type": "bogus"]))
        XCTAssertNil(CheckoutKitMapping.appearance(from: ["type": 1]))
        XCTAssertNil(CheckoutKitMapping.appearance(from: ["type": "app", "colorScheme": "sepia"]))
        XCTAssertNil(CheckoutKitMapping.appearance(from: ["type": "app", "colorScheme": 1]))
        XCTAssertNil(CheckoutKitMapping.colorScheme("", colors: nil))
    }
}

/// Applying `configure` options and the configuration result.
final class CheckoutKitMappingConfigurationTests: XCTestCase {
    func testApplySetsEveryOption() {
        var configuration = ShopifyCheckout.configuration
        CheckoutKitMapping.apply([
            "title": "Pay",
            "preloading": true,
            "telemetry": false,
            "allowedMessageOrigins": ["https://a.example", 5, "https://b.example"],
            "logLevel": "DEBUG",
            "appearance": ["type": "app", "colorScheme": "dark"]
        ], to: &configuration)

        XCTAssertEqual(configuration.title, "Pay")
        XCTAssertTrue(configuration.preloading.enabled)
        XCTAssertFalse(configuration.telemetry.enabled)
        XCTAssertEqual(configuration.allowedMessageOrigins, ["https://a.example", "https://b.example"])
        XCTAssertEqual(configuration.logLevel, .debug)
        XCTAssertEqual(configuration.appearance, .app(.dark()))

        let result = CheckoutKitMapping.configurationResult(configuration) as NSDictionary
        XCTAssertEqual(result, [
            "appearance": ["type": "app", "colorScheme": "dark"],
            "title": "Pay",
            "preloading": true,
            "telemetry": false,
            "logLevel": "debug",
            "allowedMessageOrigins": ["https://a.example", "https://b.example"],
            "sdkVersion": ShopifyCheckoutKit.version
        ])
        XCTAssertFalse(ShopifyCheckoutKit.version.isEmpty)
    }

    func testApplyLeavesOmittedAndInvalidOptionsUnchanged() {
        var configuration = ShopifyCheckout.configuration
        configuration.title = "Before"
        configuration.logLevel = .error
        configuration.appearance = .app(.light())
        let before = CheckoutKitMapping.configurationResult(configuration) as NSDictionary

        CheckoutKitMapping.apply([
            "title": 42,
            "preloading": "yes",
            "logLevel": "verbose",
            "appearance": ["type": "nope"]
        ], to: &configuration)
        CheckoutKitMapping.apply([:], to: &configuration)

        XCTAssertEqual(CheckoutKitMapping.configurationResult(configuration) as NSDictionary, before)
    }

    func testConfigurationResultSortsAllowedMessageOrigins() {
        var configuration = ShopifyCheckout.configuration
        CheckoutKitMapping.apply(["allowedMessageOrigins": ["https://c.example", "https://a.example", "https://b.example"]], to: &configuration)
        XCTAssertEqual(configuration.allowedMessageOrigins, ["https://c.example", "https://a.example", "https://b.example"])
        XCTAssertEqual(
            CheckoutKitMapping.configurationResult(configuration)["allowedMessageOrigins"] as? [String],
            ["https://a.example", "https://b.example", "https://c.example"]
        )
    }

    func testDefaultConfigurationResultReportsStorefrontAndSdkVersion() {
        let result = CheckoutKitMapping.configurationResult(ShopifyCheckout.configuration)
        XCTAssertEqual(result["appearance"] as? NSDictionary, ["type": "storefront"])
        XCTAssertEqual(result["sdkVersion"] as? String, "4.2.0")
    }
}

/// Link actions and checkout URL validation.
final class CheckoutKitMappingPresentationTests: XCTestCase {
    func testLinkAction() {
        XCTAssertEqual(CheckoutKitMapping.linkAction("cancel"), .cancel)
        XCTAssertEqual(CheckoutKitMapping.linkAction("handled"), .handled)
        XCTAssertEqual(CheckoutKitMapping.linkAction("default"), .default)
        XCTAssertEqual(CheckoutKitMapping.linkAction("other"), .default)
        XCTAssertEqual(CheckoutKitMapping.linkAction(nil), .default)
    }

    func testCheckoutURLAcceptsHttps() {
        XCTAssertEqual(
            CheckoutKitMapping.checkoutURL(" https://shop.example/cart/c/1?key=a "),
            URL(string: "https://shop.example/cart/c/1?key=a")
        )
        XCTAssertEqual(CheckoutKitMapping.checkoutURL("HTTPS://shop.example"), URL(string: "HTTPS://shop.example"))
        XCTAssertEqual(CheckoutKitMapping.invalidURLMessage, "A valid https checkout `url` is required.")
    }

    func testCheckoutURLRejectsInvalid() {
        let invalid: [String?] = [
            nil, "", "   ", "shop.example/cart", "/cart", "ftp://shop.example", "javascript:alert(1)", "https://",
            "mailto:a@b.c", "http://shop.example/cart/c/1", "HTTP://shop.example", "https:///cart", "https:shop.example"
        ]
        for value in invalid {
            XCTAssertNil(CheckoutKitMapping.checkoutURL(value), "\(String(describing: value))")
        }
    }
}

/// Checkout, failure and preload payloads.
final class CheckoutKitMappingEventTests: XCTestCase {
    func testFailurePayloadWithStatusCode() {
        let error = CheckoutError(code: .httpError, message: "Server error", httpStatusCode: 503)
        XCTAssertEqual(CheckoutKitMapping.failurePayload(error) as NSDictionary, [
            "error": ["code": "http_error", "message": "Server error", "statusCode": 503]
        ])
    }

    func testFailurePayloadWithoutStatusCode() {
        let error = CheckoutError(code: .cartExpired, message: "Expired")
        XCTAssertEqual(CheckoutKitMapping.failurePayload(error) as NSDictionary, [
            "error": ["code": "cart_expired", "message": "Expired"]
        ])
    }

    func testPreloadPayloadForEveryState() {
        let cases: [(PreloadState, NSDictionary)] = [
            (.idle(), ["state": "idle"]),
            (.idle(reason: .invalidated), ["state": "idle", "reason": "invalidated"]),
            (.idle(reason: .expired), ["state": "idle", "reason": "expired"]),
            (.idle(reason: .init(rawValue: "future")), ["state": "idle", "reason": "future"]),
            (.loading, ["state": "loading"]),
            (.ready, ["state": "ready"]),
            (.failed(reason: .httpError(statusCode: 404), message: "x"), ["state": "failed", "reason": "httpError", "statusCode": 404]),
            (.failed(reason: .navigationFailed, message: "x"), ["state": "failed", "reason": "navigationFailed"]),
            (.failed(reason: .webContentUnavailable, message: "x"), ["state": "failed", "reason": "webContentUnavailable"]),
            (.failed(reason: .protocolError, message: "x"), ["state": "failed", "reason": "protocolError"])
        ]
        for (state, expected) in cases {
            XCTAssertEqual(CheckoutKitMapping.preloadPayload(state) as NSDictionary, expected, "\(state)")
        }
    }

    func testCheckoutPayloadUsesWireKeys() throws {
        let payload = try CheckoutKitMapping.checkoutPayload(makeCheckout())
        let checkout = try XCTUnwrap(payload["checkout"] as? [String: Any])
        XCTAssertEqual(checkout["id"] as? String, "c1")
        XCTAssertEqual(checkout["status"] as? String, "incomplete")
        XCTAssertEqual(checkout["currency"] as? String, "USD")
        XCTAssertEqual((checkout["line_items"] as? [Any])?.count, 0)
        XCTAssertEqual((checkout["links"] as? [Any])?.count, 0)
        XCTAssertEqual((checkout["totals"] as? [Any])?.count, 0)
        XCTAssertNil(checkout["lineItems"])
        XCTAssertNil(checkout["expires_at"])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(payload))
    }

    func testCheckoutPayloadEncodesDatesAsISO8601WithFractionalSeconds() throws {
        let json = """
        {"id":"c2","status":"incomplete","currency":"CAD","line_items":[],"links":[],"totals":[],
         "expires_at":"2026-12-04T10:15:30Z"}
        """
        let decoder = JSONDecoder()
        decoder.dateDecodingStrategy = .iso8601
        let decoded = try decoder.decode(Checkout.self, from: Data(json.utf8))

        let payload = CheckoutKitMapping.checkoutPayload(decoded)
        let checkout = try XCTUnwrap(payload["checkout"] as? [String: Any])
        XCTAssertEqual(checkout["id"] as? String, "c2")
        XCTAssertEqual(checkout["expires_at"] as? String, "2026-12-04T10:15:30.000Z")
        XCTAssertNil(checkout["expiresAt"])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(payload))
    }

    /// Thrown by the failing encoder in the fallback tests.
    private struct EncodeFailure: Error {}

    func testCheckoutPayloadFallsBackToMinimalSnapshotWhenSerializationFails() throws {
        let json = """
        {"id":"c3","status":"completed","currency":"EUR","line_items":[],"links":[],"totals":[],
         "continue_url":"https://shop.example.com/c/3",
         "order":{"id":"gid://shopify/Order/9","permalink_url":"https://shop.example.com/orders/9","label":"#1009"}}
        """
        let decoded = try JSONDecoder().decode(Checkout.self, from: Data(json.utf8))

        let payload = CheckoutKitMapping.checkoutPayload(decoded) { _ in throw EncodeFailure() }
        let checkout = try XCTUnwrap(payload["checkout"] as? [String: Any])
        XCTAssertEqual(checkout["id"] as? String, "c3")
        XCTAssertEqual(checkout["status"] as? String, "completed")
        XCTAssertEqual(checkout["currency"] as? String, "EUR")
        XCTAssertEqual((checkout["line_items"] as? [Any])?.count, 0)
        XCTAssertEqual((checkout["totals"] as? [Any])?.count, 0)
        XCTAssertEqual((checkout["links"] as? [Any])?.count, 0)
        let order = try XCTUnwrap(checkout["order"] as? [String: Any])
        XCTAssertEqual(order["id"] as? String, "gid://shopify/Order/9")
        XCTAssertEqual(order["permalink_url"] as? String, "https://shop.example.com/orders/9")
        XCTAssertEqual(order["label"] as? String, "#1009")
        XCTAssertNil(checkout["continue_url"])
        XCTAssertTrue(JSONSerialization.isValidJSONObject(payload))
    }

    func testCheckoutPayloadFallbackOmitsOrderWhenThereIsNone() throws {
        let payload = try CheckoutKitMapping.checkoutPayload(makeCheckout()) { _ in throw EncodeFailure() }
        let checkout = payload["checkout"] as? [String: Any]
        XCTAssertEqual(checkout?["status"] as? String, "incomplete")
        XCTAssertNil(checkout?["order"])
    }
}

// MARK: - CheckoutEventBridge

/// Event forwarding, link actions and once-only dismiss of one presentation.
@MainActor
final class CheckoutEventBridgeTests: XCTestCase {
    /// Events the bridge emitted, in order.
    private var events: [(name: String, payload: [String: Any])] = []
    /// Bridges that reported the end of their presentation.
    private var dismissed: [CheckoutEventBridge] = []

    /// A bridge that records its events and dismissals in this test.
    private func makeBridge(linkAction: CheckoutLinkAction = .default) -> CheckoutEventBridge {
        events = []
        dismissed = []
        return CheckoutEventBridge(
            linkAction: linkAction,
            emit: { [unowned self] name, payload in self.events.append((name, payload)) },
            onDismiss: { [unowned self] bridge in self.dismissed.append(bridge) }
        )
    }

    /// Names of the emitted events.
    private var eventNames: [String] { events.map(\.name) }

    func testForwardsEventsWithNames() throws {
        let bridge = makeBridge()
        let checkout = try makeCheckout()

        bridge.checkoutDidStart(CheckoutStartEvent(checkout: checkout))
        bridge.checkoutDidUpdate(CheckoutUpdateEvent(checkout: checkout))
        bridge.checkoutDidComplete(CheckoutCompleteEvent(checkout: checkout))
        bridge.checkoutDidFail(CheckoutFailureEvent(error: CheckoutError(code: .unknown, message: "boom")))

        XCTAssertEqual(eventNames, ["checkoutStart", "checkoutUpdate", "checkoutComplete", "checkoutFail"])
        for event in events.prefix(3) {
            XCTAssertEqual((event.payload["checkout"] as? [String: Any])?["id"] as? String, "c1")
        }
        XCTAssertEqual(events[3].payload as NSDictionary, ["error": ["code": "unknown", "message": "boom"]])
        XCTAssertFalse(bridge.isFinished)
        XCTAssertTrue(dismissed.isEmpty)
    }

    func testDismissEmitsOnceAndStopsFurtherEvents() throws {
        let bridge = makeBridge()
        let checkout = try makeCheckout()

        bridge.checkoutDidDismiss()
        XCTAssertTrue(bridge.isFinished)
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertEqual(events[0].payload as NSDictionary, [:])
        XCTAssertEqual(dismissed.count, 1)
        XCTAssertTrue(dismissed.first === bridge)

        bridge.checkoutDidDismiss()
        bridge.checkoutDidStart(CheckoutStartEvent(checkout: checkout))
        bridge.checkoutDidUpdate(CheckoutUpdateEvent(checkout: checkout))
        bridge.checkoutDidComplete(CheckoutCompleteEvent(checkout: checkout))
        bridge.checkoutDidFail(CheckoutFailureEvent(error: CheckoutError(code: .unknown, message: "late")))

        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertEqual(dismissed.count, 1)
    }

    func testLinkClickReturnsConfiguredActionAndEmitsURL() throws {
        let url = try XCTUnwrap(URL(string: "https://shop.example/policies/refund"))
        for action in [CheckoutLinkAction.default, .cancel, .handled] {
            let bridge = makeBridge(linkAction: action)
            XCTAssertEqual(bridge.checkoutAction(for: CheckoutLink(url: url)), action)
            XCTAssertEqual(eventNames, ["checkoutLinkClick"])
            XCTAssertEqual(events[0].payload as NSDictionary, ["url": "https://shop.example/policies/refund"])
        }
    }

    func testLinkClickAfterDismissCancelsWithoutEmitting() throws {
        let bridge = makeBridge(linkAction: .handled)
        bridge.checkoutDidDismiss()

        let link = CheckoutLink(url: try XCTUnwrap(URL(string: "https://shop.example")))
        XCTAssertEqual(bridge.checkoutAction(for: link), .cancel)
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
    }
}

// MARK: - CheckoutPresentation

/// A view controller stand-in that models what UIKit does with presentation links.
@MainActor
private final class FakeNode: PresentationNode {
    /// Label for debugging failed assertions.
    let name: String
    /// The controller below this one (strong: test graphs are short-lived).
    var presentingFake: FakeNode?
    /// The controller above this one.
    var presentedFake: FakeNode?
    /// See `PresentationNode.isBeingPresented`; set by tests to model animations.
    var isBeingPresented = false
    /// See `PresentationNode.isBeingDismissed`; set while a dismissal is pending.
    var isBeingDismissed = false
    /// How many times `dismissAnimated` was called on this controller.
    private(set) var dismissCalls = 0
    /// The UIKit completion that `finishDismissal()` runs.
    private var pendingDismissal: (() -> Void)?

    /// Creates a detached controller.
    init(_ name: String) { self.name = name }

    /// See `PresentationNode.presentingNode`.
    var presentingNode: PresentationNode? { presentingFake }
    /// See `PresentationNode.presentedNode`.
    var presentedNode: PresentationNode? { presentedFake }

    /// Attaches `child` above this controller, as `present(_:animated:)` does.
    @discardableResult
    func show(_ child: FakeNode, animating: Bool = false) -> FakeNode {
        presentedFake = child
        child.presentingFake = self
        child.isBeingPresented = animating
        return child
    }

    /// Like UIKit: dismisses what this controller presented (and everything above it), or itself.
    func dismissAnimated(completion: @escaping () -> Void) {
        dismissCalls += 1
        let removed = presentedFake ?? self
        var node: FakeNode? = removed
        while let current = node {
            current.isBeingDismissed = true
            node = current.presentedFake
        }
        pendingDismissal = { removed.detach(); completion() }
    }

    /// Ends the dismissal animation started on this controller.
    func finishDismissal() {
        let pending = pendingDismissal
        pendingDismissal = nil
        pending?()
    }

    /// Removes this controller and everything above it without any completion (programmatic removal).
    func detach() {
        presentedFake?.detach()
        presentingFake?.presentedFake = nil
        presentingFake = nil
        presentedFake = nil
        isBeingDismissed = false
        isBeingPresented = false
    }
}

/// A preload handle that reports states the test feeds it.
@MainActor
private final class FakePreload: PreloadHandle {
    /// A fresh preload reports `loading` first.
    var state: PreloadState = .loading
    /// Like Checkout Kit: called immediately with the current state when set.
    var onStateChange: ((PreloadState) -> Void)? {
        didSet { onStateChange?(state) }
    }

    /// Delivers a new state, as the preload cache does.
    func receive(_ state: PreloadState) {
        self.state = state
        onStateChange?(state)
    }
}

/// Stands in for UIKit and Checkout Kit; records every call.
@MainActor
private final class FakeDriver: CheckoutPresentationDriver {
    /// What `present` does: attach like UIKit, refuse silently like UIKit mid-transition, or return no controller.
    enum Mode { case attach, refuse, returnNil }

    /// The bridge view controller; `nil` models a missing bridge.
    var root: FakeNode? = FakeNode("root")
    /// Behaviour of the next `present`.
    var mode = Mode.attach
    /// When false, `preload` returns `nil` as Checkout Kit does with preloading disabled.
    var preloadingEnabled = true
    /// The presenter passed to each `present` call.
    private(set) var presenters: [FakeNode] = []
    /// Every checkout controller handed back.
    private(set) var checkouts: [FakeNode] = []
    /// Checkout Kit holds its delegate weakly; so does the fake.
    private(set) weak var lastDelegate: CheckoutEventBridge?
    /// Every handle returned by `preload`.
    private(set) var preloads: [FakePreload] = []
    /// How many times `clearPreload` was called.
    private(set) var clearCount = 0

    /// See `CheckoutPresentationDriver.rootNode()`.
    func rootNode() -> PresentationNode? { root }

    /// Creates a checkout controller and, in `.attach` mode, attaches it above `presenter` mid-animation.
    func present(checkout url: URL, from presenter: PresentationNode, delegate: CheckoutDelegate) -> PresentationNode? {
        let presenter = presenter as! FakeNode
        presenters.append(presenter)
        lastDelegate = delegate as? CheckoutEventBridge
        if mode == .returnNil { return nil }
        let checkout = FakeNode("checkout\(checkouts.count)")
        checkouts.append(checkout)
        if mode == .attach {
            presenter.show(checkout, animating: true)
        }
        return checkout
    }

    /// Returns a new `FakePreload`, or `nil` when preloading is disabled.
    func preload(checkout url: URL) -> PreloadHandle? {
        guard preloadingEnabled else { return nil }
        let preload = FakePreload()
        preloads.append(preload)
        return preload
    }

    /// Counts the call.
    func clearPreload() { clearCount += 1 }
}

/// The presentation sequences from REVIEW.md findings 1-3, plus preload handle lifetime.
@MainActor
final class CheckoutPresentationTests: XCTestCase {
    /// Events emitted to "JavaScript", in order.
    private var events: [(name: String, payload: [String: Any])] = []
    /// Fresh per test.
    private var driver: FakeDriver!
    /// The state machine under test, emitting into `events`.
    private var presentation: CheckoutPresentation!
    /// Any valid https checkout URL.
    private let url = URL(string: "https://shop.example/checkouts/cn/1")!

    /// A fresh state machine over fake UIKit and Checkout Kit for each test.
    override func setUp() {
        super.setUp()
        events = []
        driver = FakeDriver()
        presentation = CheckoutPresentation(driver: driver, emit: { [unowned self] name, payload in
            self.events.append((name, payload))
        })
    }

    /// Just the event names, for order assertions.
    private var eventNames: [String] { events.map(\.name) }
    /// The fake bridge view controller.
    private var root: FakeNode { driver.root! }

    func testPresentFromTopControllerResolvesPresented() throws {
        let modal = root.show(FakeNode("modal"))

        XCTAssertEqual(presentation.present(url, linkAction: .handled), .presented)
        XCTAssertTrue(driver.presenters.last === modal)
        let checkout = try XCTUnwrap(driver.checkouts.last)
        XCTAssertTrue(presentation.checkout === checkout)

        // The plugin keeps the delegate alive (Checkout Kit only holds it weakly) and forwards its events.
        let bridge = try XCTUnwrap(driver.lastDelegate)
        XCTAssertTrue(presentation.eventBridge === bridge)
        XCTAssertEqual(bridge.linkAction, .handled)
        bridge.checkoutDidStart(CheckoutStartEvent(checkout: try makeCheckout()))
        XCTAssertEqual(eventNames, ["checkoutStart"])
    }

    func testPresentWithoutViewController() {
        driver.root = nil
        XCTAssertEqual(presentation.present(url, linkAction: .default), .noViewController)
        XCTAssertNil(presentation.eventBridge)
        XCTAssertTrue(events.isEmpty)
    }

    func testPresentWhileOpenIsIgnored() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let first = try XCTUnwrap(driver.checkouts.first)
        first.isBeingPresented = false

        XCTAssertEqual(presentation.present(url, linkAction: .default), .alreadyPresented)
        XCTAssertEqual(driver.checkouts.count, 1)
        XCTAssertTrue(presentation.checkout === first)
        XCTAssertTrue(events.isEmpty)
    }

    func testPresentWhileClosingIsIgnoredUntilDetached() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let checkout = try XCTUnwrap(driver.checkouts.first)
        checkout.isBeingPresented = false

        // Checkout Kit ends the session (close button) while the sheet is still animating away.
        checkout.isBeingDismissed = true
        try XCTUnwrap(driver.lastDelegate).checkoutDidDismiss()
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertNil(presentation.eventBridge)
        XCTAssertTrue(presentation.isClosing)

        XCTAssertEqual(presentation.present(url, linkAction: .default), .alreadyPresented)
        XCTAssertEqual(driver.checkouts.count, 1)

        checkout.detach()
        XCTAssertFalse(presentation.isClosing)
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        XCTAssertEqual(driver.checkouts.count, 2)
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
    }

    func testTopNodeSkipsControllerBeingDismissed() {
        let modal = root.show(FakeNode("modal"))
        modal.isBeingDismissed = true
        XCTAssertTrue(presentation.topNode() === root)

        modal.isBeingDismissed = false
        let alert = modal.show(FakeNode("alert"))
        XCTAssertTrue(presentation.topNode() === alert)
        alert.isBeingDismissed = true
        XCTAssertTrue(presentation.topNode() === modal)

        // Presenting in the same tick as closing another modal uses the controller that stays.
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        XCTAssertTrue(driver.presenters.last === modal)
    }

    func testDismissFromPresenterClosesControllerOnTop() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let checkout = try XCTUnwrap(driver.checkouts.first)
        checkout.isBeingPresented = false
        let safari = checkout.show(FakeNode("safari"))

        presentation.dismiss()
        // UIKit is asked to dismiss from the presenter, which removes the checkout and Safari together.
        XCTAssertEqual(root.dismissCalls, 1)
        XCTAssertEqual(checkout.dismissCalls, 0)
        XCTAssertTrue(checkout.isBeingDismissed)
        XCTAssertTrue(safari.isBeingDismissed)
        XCTAssertTrue(events.isEmpty, "checkoutDismiss waits for the sheet to be gone")

        // A second dismiss while closing does not start another dismissal.
        presentation.dismiss()
        XCTAssertEqual(root.dismissCalls, 1)

        root.finishDismissal()
        XCTAssertNil(checkout.presentingNode)
        XCTAssertNil(safari.presentingNode)
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertNil(presentation.checkout)
        XCTAssertNil(presentation.eventBridge)

        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
    }

    func testDismissWithNothingOpenDoesNothing() {
        presentation.dismiss()
        XCTAssertEqual(root.dismissCalls, 0)
        XCTAssertTrue(events.isEmpty)
    }

    func testStaleCheckoutIsEndedAtNextPresent() throws {
        let modal = root.show(FakeNode("modal"))
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let stale = try XCTUnwrap(driver.checkouts.first)
        stale.isBeingPresented = false

        // The app dismisses its modal programmatically; checkout goes with it and Checkout Kit never knows.
        modal.detach()
        XCTAssertNil(stale.presentingNode)

        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        XCTAssertEqual(eventNames, ["checkoutDismiss"], "the stale presentation still gets its one dismiss")
        XCTAssertEqual(driver.checkouts.count, 2)
        XCTAssertTrue(driver.presenters.last === root)
        XCTAssertTrue(presentation.checkout === driver.checkouts.last)

        // The new checkout is the open one now.
        XCTAssertEqual(presentation.present(url, linkAction: .default), .alreadyPresented)
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
    }

    func testStaleCheckoutIsEndedByDismissWithoutUIKit() throws {
        let modal = root.show(FakeNode("modal"))
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        try XCTUnwrap(driver.checkouts.first).isBeingPresented = false
        modal.detach()

        presentation.dismiss()
        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertEqual(root.dismissCalls + modal.dismissCalls, 0)
        XCTAssertNil(presentation.eventBridge)
    }

    func testCheckoutStillBeingPresentedIsNotStale() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let checkout = try XCTUnwrap(driver.checkouts.first)
        // Not yet attached but still animating in: keep it.
        checkout.presentingFake = nil
        checkout.isBeingPresented = true

        XCTAssertEqual(presentation.present(url, linkAction: .default), .alreadyPresented)
        XCTAssertTrue(events.isEmpty)
    }

    func testRefusedPresentationFailsWithoutEvents() throws {
        driver.mode = .refuse
        XCTAssertEqual(presentation.present(url, linkAction: .default), .failed)
        XCTAssertNil(presentation.checkout)
        XCTAssertNil(presentation.eventBridge)
        XCTAssertNil(driver.lastDelegate, "the discarded delegate is released")
        XCTAssertTrue(events.isEmpty)

        // The plugin is not stuck: the next present works.
        driver.mode = .attach
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        XCTAssertTrue(events.isEmpty)
    }

    func testRefusedPresentationDelegateStaysSilent() throws {
        driver.mode = .refuse
        var bridge: CheckoutEventBridge?
        let presentation = CheckoutPresentation(driver: CapturingDriver(base: driver) { bridge = $0 }, emit: { [unowned self] name, payload in
            self.events.append((name, payload))
        })
        XCTAssertEqual(presentation.present(url, linkAction: .default), .failed)
        let late = try XCTUnwrap(bridge)
        late.checkoutDidStart(CheckoutStartEvent(checkout: try makeCheckout()))
        late.checkoutDidDismiss()
        XCTAssertTrue(late.isFinished)
        XCTAssertTrue(events.isEmpty)
    }

    func testDriverWithoutControllerFails() {
        driver.mode = .returnNil
        XCTAssertEqual(presentation.present(url, linkAction: .default), .failed)
        XCTAssertNil(presentation.eventBridge)
        XCTAssertTrue(events.isEmpty)
    }

    func testDismissIsOnceOnlyWithSdkDismissal() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let checkout = try XCTUnwrap(driver.checkouts.first)
        checkout.isBeingPresented = false
        let bridge = try XCTUnwrap(driver.lastDelegate)

        presentation.dismiss()
        // The buyer swipes at the same moment; Checkout Kit reports its own dismissal first.
        bridge.checkoutDidDismiss()
        root.finishDismissal()
        bridge.checkoutDidDismiss()

        XCTAssertEqual(eventNames, ["checkoutDismiss"])
        XCTAssertNil(presentation.eventBridge)
    }

    func testFailureThenDismissFromSdk() throws {
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
        let bridge = try XCTUnwrap(driver.lastDelegate)
        bridge.checkoutDidFail(CheckoutFailureEvent(error: CheckoutError(code: .unknown, message: "boom")))
        try XCTUnwrap(driver.checkouts.first).detach()
        bridge.checkoutDidDismiss()

        XCTAssertEqual(eventNames, ["checkoutFail", "checkoutDismiss"])
        XCTAssertFalse(presentation.isClosing)
        XCTAssertEqual(presentation.present(url, linkAction: .default), .presented)
    }

    // MARK: Preload

    func testPreloadHandleReleasedOnTerminalState() throws {
        presentation.preload(url)
        let handle = try XCTUnwrap(driver.preloads.first)
        XCTAssertTrue(presentation.preloadHandle === handle)
        XCTAssertEqual(eventNames, ["preloadStateChange"], "the current state is reported at once")
        XCTAssertEqual(events[0].payload as NSDictionary, ["state": "loading"])

        handle.receive(.ready)
        XCTAssertTrue(presentation.preloadHandle === handle)

        handle.receive(.failed(reason: .httpError(statusCode: 410), message: "gone"))
        XCTAssertNil(presentation.preloadHandle)
        XCTAssertEqual(events.map { $0.payload as NSDictionary }, [
            ["state": "loading"],
            ["state": "ready"],
            ["state": "failed", "reason": "httpError", "statusCode": 410]
        ])
    }

    func testPreloadIdleReleasesHandle() throws {
        presentation.preload(url)
        let handle = try XCTUnwrap(driver.preloads.first)
        handle.receive(.idle(reason: .invalidated))
        XCTAssertNil(presentation.preloadHandle)
        XCTAssertEqual(events.last?.payload as NSDictionary?, ["state": "idle", "reason": "invalidated"])
    }

    func testNewPreloadDetachesPreviousHandle() throws {
        presentation.preload(url)
        let first = try XCTUnwrap(driver.preloads.first)
        presentation.preload(url)
        let second = try XCTUnwrap(driver.preloads.last)
        XCTAssertFalse(first === second)
        XCTAssertNil(first.onStateChange)
        XCTAssertTrue(presentation.preloadHandle === second)

        let before = events.count
        first.receive(.ready)
        XCTAssertEqual(events.count, before, "the detached handle no longer reports")
        second.receive(.ready)
        XCTAssertEqual(events.last?.payload as NSDictionary?, ["state": "ready"])
    }

    func testPreloadingDisabledReportsIdle() {
        driver.preloadingEnabled = false
        presentation.preload(url)
        XCTAssertNil(presentation.preloadHandle)
        XCTAssertEqual(events.map { $0.payload as NSDictionary }, [["state": "idle"]])
    }

    func testClearPreloadCallsCheckoutKit() {
        presentation.clearPreload()
        XCTAssertEqual(driver.clearCount, 1)
    }
}

/// Wraps a driver to capture the delegate strongly, for checking what a discarded bridge does.
@MainActor
private final class CapturingDriver: CheckoutPresentationDriver {
    /// Does the actual work.
    let base: FakeDriver
    /// Receives each delegate before it is passed on.
    let capture: (CheckoutEventBridge) -> Void

    /// Wraps `base`, handing every delegate to `capture`.
    init(base: FakeDriver, capture: @escaping (CheckoutEventBridge) -> Void) {
        self.base = base
        self.capture = capture
    }

    /// Forwards to `base`.
    func rootNode() -> PresentationNode? { base.rootNode() }
    /// Captures the delegate, then forwards to `base`.
    func present(checkout url: URL, from presenter: PresentationNode, delegate: CheckoutDelegate) -> PresentationNode? {
        capture(delegate as! CheckoutEventBridge)
        return base.present(checkout: url, from: presenter, delegate: delegate)
    }
    /// Forwards to `base`.
    func preload(checkout url: URL) -> PreloadHandle? { base.preload(checkout: url) }
    /// Forwards to `base`.
    func clearPreload() { base.clearPreload() }
}
// swiftlint:enable force_cast force_unwrapping implicitly_unwrapped_optional unowned_variable_capture
