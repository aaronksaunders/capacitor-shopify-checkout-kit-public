import Foundation
import ShopifyCheckoutKit

// Presentation and preload state for the plugin, kept free of Capacitor and of real UIKit presentation so
// every sequence can be unit tested (see CheckoutPresentationTests). Everything here runs on the main actor.

// MARK: - Seam

/// The parts of a view controller the presentation state machine reads and drives.
///
/// `UIViewController` conforms (see `ShopifyCheckoutKitPlugin.swift`); tests use fakes, so every
/// sequence below can be exercised without UIKit actually presenting anything.
@MainActor
protocol PresentationNode: AnyObject {
    /// The controller that presented this one, while it is attached.
    var presentingNode: PresentationNode? { get }
    /// The controller this one is presenting, if any.
    var presentedNode: PresentationNode? { get }
    /// True while the controller's presentation animation runs (`UIViewController.isBeingPresented`).
    var isBeingPresented: Bool { get }
    /// True while the controller's dismissal animation runs (`UIViewController.isBeingDismissed`).
    var isBeingDismissed: Bool { get }
    /// Dismisses whatever this controller presented (or itself, when it presents nothing), animated.
    func dismissAnimated(completion: @escaping () -> Void)
}

/// A preload handle whose state callback the plugin owns.
@MainActor
protocol PreloadHandle: AnyObject {
    /// Called with the current state as soon as it is set, then on every change (`CheckoutPreload.onStateChange`).
    var onStateChange: ((PreloadState) -> Void)? { get set }
}

/// The calls into the host app and Checkout Kit that the state machine needs.
@MainActor
protocol CheckoutPresentationDriver: AnyObject {
    /// The controller hosting the web view (Capacitor's bridge view controller).
    func rootNode() -> PresentationNode?
    /// Asks Checkout Kit to present `url` from `presenter`. Returns the checkout controller it handed back.
    func present(checkout url: URL, from presenter: PresentationNode, delegate: CheckoutDelegate) -> PresentationNode?
    /// Starts a preload; `nil` when preloading is disabled.
    func preload(checkout url: URL) -> PreloadHandle?
    /// Evicts any cached preload (`ShopifyCheckout.clearPreload()`).
    func clearPreload()
}

// MARK: - State machine

/// Owns one checkout presentation at a time and the current preload handle.
///
/// Invariants:
/// - JavaScript sees exactly one `checkoutDismiss` per `present` that resolved `.presented`.
/// - `dismiss()` removes the checkout and anything presented above it (for example the
///   `SFSafariViewController` Checkout Kit opens for links).
/// - A checkout that disappeared without Checkout Kit noticing is detected and ended at the next call.
@MainActor
final class CheckoutPresentation {
    /// The outcome of `present(_:linkAction:)`, mapped by the plugin to a resolve or a reject code.
    enum PresentResult: Equatable {
        /// The sheet is on its way up.
        case presented
        /// A checkout is open or still closing; nothing was presented.
        case alreadyPresented
        /// There is no view controller to present from.
        case noViewController
        /// UIKit refused the presentation (plugin rejects `PRESENTATION_FAILED`). No events will follow.
        case failed
    }

    /// UIKit and Checkout Kit, or a fake in tests.
    private let driver: CheckoutPresentationDriver
    /// Sends `checkout*` and `preloadStateChange` events to JavaScript.
    private let emit: CheckoutEventBridge.Emit

    /// The presented checkout, while it is on screen.
    private(set) var checkout: PresentationNode?
    /// Delegate of the presented checkout.
    private(set) var eventBridge: CheckoutEventBridge?
    /// A checkout that is still animating away after it ended.
    private weak var closing: PresentationNode?
    /// Retained so preload state changes keep arriving.
    private(set) var preloadHandle: PreloadHandle?

    /// Creates an idle state machine. Nothing is presented or preloaded until asked.
    init(driver: CheckoutPresentationDriver, emit: @escaping CheckoutEventBridge.Emit) {
        self.driver = driver
        self.emit = emit
    }

    // MARK: Presentation

    /// Presents checkout above the top-most controller that is not being dismissed.
    ///
    /// A stale checkout (removed without Checkout Kit noticing) is ended first, emitting its `checkoutDismiss`.
    /// Returns `.alreadyPresented` while a checkout is open or still animating away, and `.failed` (with no
    /// events, ever) when UIKit did not attach the returned controller.
    func present(_ url: URL, linkAction: CheckoutLinkAction) -> PresentResult {
        endStalePresentation()
        if eventBridge != nil || isClosing {
            return .alreadyPresented
        }
        guard let presenter = topNode() else {
            return .noViewController
        }

        let bridge = CheckoutEventBridge(
            linkAction: linkAction,
            emit: emit,
            onDismiss: { [weak self] ended in
                guard let self, self.eventBridge === ended else { return }
                self.closing = self.checkout
                self.checkout = nil
                self.eventBridge = nil
            }
        )
        guard let presented = driver.present(checkout: url, from: presenter, delegate: bridge),
              presented.presentingNode != nil
        else {
            // UIKit logged a warning and did nothing (for example the presenter is mid-dismissal).
            bridge.invalidate()
            return .failed
        }
        eventBridge = bridge
        checkout = presented
        return .presented
    }

    /// Closes the checkout and anything above it. `checkoutDismiss` follows once UIKit has removed it.
    /// Does nothing when no checkout is open or it is already being dismissed; a stale checkout is ended at once.
    func dismiss() {
        endStalePresentation()
        guard let checkout, let bridge = eventBridge, !checkout.isBeingDismissed else { return }
        // Dismissing the checkout itself would only close what it presented (such as Safari); dismissing
        // from its presenter removes the whole stack. Programmatic dismissal does not call the delegate,
        // so the bridge is ended here.
        let target = checkout.presentingNode ?? checkout
        target.dismissAnimated {
            bridge.checkoutDidDismiss()
        }
    }

    /// Whether a checkout that ended is still attached or animating.
    var isClosing: Bool {
        guard let closing else { return false }
        return closing.presentingNode != nil || closing.isBeingDismissed || closing.isBeingPresented
    }

    /// The top-most controller that can present, skipping any controller on its way out.
    func topNode() -> PresentationNode? {
        var top = driver.rootNode()
        while let presented = top?.presentedNode, !presented.isBeingDismissed {
            top = presented
        }
        return top
    }

    /// Ends a stored checkout that is no longer attached, so JavaScript still gets its `checkoutDismiss`.
    private func endStalePresentation() {
        guard let checkout, let bridge = eventBridge,
              checkout.presentingNode == nil, !checkout.isBeingPresented
        else { return }
        bridge.checkoutDidDismiss()
    }

    // MARK: Preload

    /// Replaces the current preload. Emits `preloadStateChange` for every state, starting with the current one.
    func preload(_ url: URL) {
        preloadHandle?.onStateChange = nil
        preloadHandle = nil

        guard let handle = driver.preload(checkout: url) else {
            // Preloading is disabled.
            emit("preloadStateChange", ["state": "idle"])
            return
        }
        preloadHandle = handle
        handle.onStateChange = { [weak self, weak handle] state in
            guard let self else { return }
            switch state {
            case .idle, .failed:
                if self.preloadHandle === handle {
                    self.preloadHandle = nil
                }
            case .loading, .ready:
                break
            }
            self.emit("preloadStateChange", CheckoutKitMapping.preloadPayload(state))
        }
    }

    /// Evicts the cached preload. The current handle, if any, reports `idle` (`invalidated`) and is released.
    func clearPreload() {
        driver.clearPreload()
    }
}
