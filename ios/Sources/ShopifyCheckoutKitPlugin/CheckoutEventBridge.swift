import Foundation
import ShopifyCheckoutKit

/// Forwards one presentation's Checkout Kit delegate callbacks to JavaScript.
///
/// Each `present` call gets its own bridge, so late callbacks from a closed checkout cannot leak
/// into the next one. After `checkoutDidDismiss` the bridge stops emitting.
@MainActor
final class CheckoutEventBridge: CheckoutDelegate {
    /// Sends an event name and payload to JavaScript.
    typealias Emit = (_ eventName: String, _ payload: [String: Any]) -> Void

    /// `nil` once the presentation has ended or was invalidated; nothing is emitted after that.
    private var emit: Emit?
    /// Tells the owner this presentation ended, before `checkoutDismiss` is emitted.
    private let onDismiss: (CheckoutEventBridge) -> Void
    /// Returned for every link the buyer opens (`present`'s `linkAction` option).
    let linkAction: CheckoutLinkAction

    /// Whether the presentation has ended and no more events will be emitted.
    var isFinished: Bool { emit == nil }

    /// Creates a live bridge for one presentation.
    init(linkAction: CheckoutLinkAction, emit: @escaping Emit, onDismiss: @escaping (CheckoutEventBridge) -> Void) {
        self.linkAction = linkAction
        self.emit = emit
        self.onDismiss = onDismiss
    }

    /// Emits `checkoutStart` with the checkout snapshot. Not guaranteed for every presentation (SDK).
    func checkoutDidStart(_ event: CheckoutStartEvent) {
        emitCheckout("checkoutStart", event.checkout)
    }

    /// Emits `checkoutUpdate` with the checkout snapshot.
    func checkoutDidUpdate(_ event: CheckoutUpdateEvent) {
        emitCheckout("checkoutUpdate", event.checkout)
    }

    /// Emits `checkoutComplete` with the completed checkout snapshot.
    func checkoutDidComplete(_ event: CheckoutCompleteEvent) {
        emitCheckout("checkoutComplete", event.checkout)
    }

    /// Emits `checkoutFail`. A failure that closes checkout is followed by `checkoutDidDismiss()`.
    func checkoutDidFail(_ event: CheckoutFailureEvent) {
        emit?("checkoutFail", CheckoutKitMapping.failurePayload(event.error))
    }

    /// Emits `checkoutLinkClick` and returns the configured action; `.cancel` after the presentation ended.
    func checkoutAction(for link: CheckoutLink) -> CheckoutLinkAction {
        guard let emit else { return .cancel }
        emit("checkoutLinkClick", ["url": link.url.absoluteString])
        return linkAction
    }

    /// Ends the presentation. Safe to call more than once; only the first call emits.
    func checkoutDidDismiss() {
        guard let emit else { return }
        self.emit = nil
        onDismiss(self)
        emit("checkoutDismiss", [:])
    }

    /// Stops all events without emitting `checkoutDismiss`, for a presentation that never started.
    func invalidate() {
        emit = nil
    }

    /// Emits a checkout snapshot event; dropped only once the presentation has ended. A snapshot that
    /// cannot be serialized is sent in minimal form (see `CheckoutKitMapping.checkoutPayload`).
    private func emitCheckout(_ eventName: String, _ checkout: Checkout) {
        guard let emit else { return }
        emit(eventName, CheckoutKitMapping.checkoutPayload(checkout))
    }
}
