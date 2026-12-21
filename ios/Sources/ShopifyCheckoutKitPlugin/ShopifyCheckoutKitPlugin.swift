import Capacitor
import Foundation
import ShopifyCheckoutKit
import UIKit

/// Capacitor bridge to Shopify Checkout Kit v4.
///
/// Capacitor calls plugin methods off the main thread; every Checkout Kit call hops to the main
/// actor first. Presentation and preload state live in `CheckoutPresentation`, which is unit tested;
/// this class only translates calls and results.
@objc(ShopifyCheckoutKitPlugin)
public class ShopifyCheckoutKitPlugin: CAPPlugin, CAPBridgedPlugin {
    /// Capacitor plugin id (must match the class name registered with `@objc`).
    public let identifier = "ShopifyCheckoutKitPlugin"
    /// Name of the plugin object in JavaScript (`registerPlugin('ShopifyCheckoutKit')`).
    public let jsName = "ShopifyCheckoutKit"
    /// Methods callable from JavaScript; each returns a promise. Contract: `src/definitions.ts`.
    public let pluginMethods: [CAPPluginMethod] = [
        CAPPluginMethod(name: "configure", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getConfiguration", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "preload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "clearPreload", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "present", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "presentCart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "dismiss", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "respondToGeolocationRequest", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configureStorefront", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "checkPendingCheckout", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "configureCustomerAccounts", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signInCustomer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCustomerSession", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "attachCustomerToCart", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "signOutCustomer", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCustomerProfile", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "deleteCustomerAddress", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "setDefaultCustomerAddress", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCustomerOrders", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getCustomerOrder", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "getOrderTracking", returnType: CAPPluginReturnPromise),
        CAPPluginMethod(name: "registerDevice", returnType: CAPPluginReturnPromise)
    ]

    /// Created on first use, on the main actor.
    private var presentationStorage: CheckoutPresentation?

    /// The customer sign-in on screen, if any; cleared when it reports (callback, Cancel or swipe down), and
    /// while set every other `signInCustomer` rejects. Main actor only.
    var customerSignIn: CustomerSignInSession?

    /// The customer account from the last `configureCustomerAccounts`, or nil before it. Guarded by `accountLock`
    /// because Capacitor calls plugin methods on several threads.
    var customerAccountStorage: CustomerAccount?
    /// Settings from the last `configureStorefront`, or nil before it. Guarded by `accountLock`.
    private var storefrontStorage: StorefrontConfig?
    /// Guards `customerAccountStorage` and `storefrontStorage`.
    let accountLock = NSLock()

    /// Remembers the cart of the checkout on screen until its outcome is known (`checkPendingCheckout`).
    let pendingCheckout = PendingCheckoutTracker(
        store: UserDefaultsPendingCheckoutStore(), http: URLSessionCustomerHTTP())

    // `Configuration.platform` is left unset: Checkout Kit 4.2 only exposes `Platform.reactNative`
    // publicly (its initializer is internal), and tagging Capacitor traffic as React Native would
    // misreport it.

    /// Applies the given options on the main actor (omitted keys unchanged, invalid values ignored) and
    /// resolves with the resulting configuration.
    @objc func configure(_ call: CAPPluginCall) {
        let options = call.options as? [String: Any] ?? [:]
        onMain {
            ShopifyCheckout.configure { CheckoutKitMapping.apply(options, to: &$0) }
            call.resolve(CheckoutKitMapping.configurationResult(ShopifyCheckout.configuration))
        }
    }

    /// Resolves with the current configuration. Safe off the main thread (`ShopifyCheckout.configuration`).
    @objc func getConfiguration(_ call: CAPPluginCall) {
        call.resolve(CheckoutKitMapping.configurationResult(ShopifyCheckout.configuration))
    }

    /// Starts preloading an https checkout URL; rejects `INVALID_URL` otherwise. Resolves once started; state
    /// arrives as `preloadStateChange` events (`idle` at once when preloading is disabled).
    @objc func preload(_ call: CAPPluginCall) {
        guard let url = CheckoutKitMapping.checkoutURL(call.getString("url")) else {
            call.reject(CheckoutKitMapping.invalidURLMessage, "INVALID_URL")
            return
        }
        onMain { [self] in
            self.presentation.preload(url)
            call.resolve()
        }
    }

    /// Evicts any preloaded checkout and resolves.
    @objc func clearPreload(_ call: CAPPluginCall) {
        onMain { [self] in
            self.presentation.clearPreload()
            call.resolve()
        }
    }

    /// Presents checkout for an https URL. Resolves `{presented: true}` when the sheet is going up, or
    /// `{presented: false}` while one is open or closing. Rejects `INVALID_URL`, `NO_VIEW_CONTROLLER`, or
    /// `PRESENTATION_FAILED` when UIKit refuses (no events follow a rejection). With a non-empty `cartId`, a
    /// presented checkout replaces the pending checkout record (see `PendingCheckoutTracker`), tagged with the store
    /// domain of `configureStorefront`, else of `configureCustomerAccounts` (none when neither was called).
    @objc func present(_ call: CAPPluginCall) {
        guard let url = CheckoutKitMapping.checkoutURL(call.getString("url")) else {
            call.reject(CheckoutKitMapping.invalidURLMessage, "INVALID_URL")
            return
        }
        let linkAction = CheckoutKitMapping.linkAction(call.getString("linkAction"))
        let cartId = call.getString("cartId").flatMap { $0.isEmpty ? nil : $0 }

        onMain { [self] in
            let pending = cartId.map { (cartId: $0, storeDomain: self.currentStorefront()?.storeDomain) }
            self.show(url, linkAction: linkAction, pending: pending, call: call) { ["presented": $0] }
        }
    }

    /// Creates a cart and presents its checkout. Contract: `presentCart` in `src/definitions.ts`.
    ///
    /// The cart is prepared off the main thread by `CartCheckout` (rejects `INVALID_OPTIONS`, `NOT_CONFIGURED`,
    /// `REQUEST_FAILED`, `CART_UPDATE_FAILED`), with the settings read when the call arrives; it does not wait for
    /// other customer calls (Android queues it behind them). The customer is attached only when customer accounts
    /// are configured for the same store domain as the cart (`CartCheckout.attachesCustomer`). On the main thread,
    /// an attached cart is presented only while that customer is still signed in, else this rejects `NOT_SIGNED_IN`
    /// (`PreparedCartCheckout.presentIfStillSignedIn`). Presents like `present`, with the same reject codes,
    /// resolving `PresentCartResult`; a presented cart replaces the pending checkout record, tagged with the domain
    /// it was created on. Rejects `PRESENTATION_FAILED` if the plugin is gone by the time the cart is ready.
    @objc func presentCart(_ call: CAPPluginCall) {
        let options = call.options as? [String: Any] ?? [:]
        let config = currentStorefront()
        let account = accountLock.withLock { customerAccountStorage }.flatMap { account in
            CartCheckout.attachesCustomer(accountDomain: account.config.storeDomain, cartDomain: config?.storeDomain)
                ? account : nil
        }
        let checkout = CartCheckout(
            http: URLSessionCustomerHTTP(),
            attach: account.map { account in { try await account.attach(cartId: $0) } },
            signedInCustomerID: { account?.signedInCustomerID })
        Task { [weak self] in
            do {
                let prepared = try await checkout.prepare(options: options, config: config)
                guard let url = CheckoutKitMapping.checkoutURL(prepared.checkoutUrl) else {
                    call.reject(CheckoutKitMapping.invalidURLMessage, "INVALID_URL")
                    return
                }
                guard let self else {
                    // Without the plugin nothing can present; the promise must still settle.
                    call.reject("Checkout could not be presented.", "PRESENTATION_FAILED")
                    return
                }
                self.onMain {
                    prepared.presentIfStillSignedIn(
                        account?.signedInCustomerID,
                        removeCustomer: { cartId in Task { await account?.removeCustomer(fromCart: cartId) } },
                        reject: { Self.reject(call, $0) },
                        present: {
                            self.show(url, linkAction: CheckoutKitMapping.linkAction(prepared.linkAction),
                                      pending: (prepared.cartId, config?.storeDomain), call: call,
                                      result: prepared.result(presented:))
                        })
                }
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// The presentation step shared by `present` and `presentCart`: presents `url` and settles `call`, resolving
    /// with `result(presented)` or rejecting `NO_VIEW_CONTROLLER` or `PRESENTATION_FAILED`. Only a presented
    /// checkout is recorded as pending: `pending` is its cart and the store domain to tag it with, or nil.
    @MainActor
    private func show(_ url: URL, linkAction: CheckoutLinkAction, pending: (cartId: String, storeDomain: String?)?,
                      call: CAPPluginCall, result: (Bool) -> [String: Any]) {
        switch presentation.present(url, linkAction: linkAction) {
        case .presented:
            if let pending { pendingCheckout.began(cartId: pending.cartId, storeDomain: pending.storeDomain) }
            call.resolve(result(true))
        case .alreadyPresented:
            call.resolve(result(false))
        case .noViewController:
            call.reject("No view controller is available to present checkout.", "NO_VIEW_CONTROLLER")
        case .failed:
            call.reject("Checkout could not be presented.", "PRESENTATION_FAILED")
        }
    }

    /// Closes the open checkout and anything above it. Resolves at once; `checkoutDismiss` fires once the
    /// sheet is gone. Resolves with no event when nothing is open. A checkout that disappeared without
    /// being reported closed gets its `checkoutDismiss` here (see `CheckoutPresentation.dismiss()`).
    @objc func dismiss(_ call: CAPPluginCall) {
        onMain { [self] in
            self.presentation.dismiss()
            call.resolve()
        }
    }

    /// No-op on iOS, which shows the system location prompt itself. Exists for parity with Android.
    @objc func respondToGeolocationRequest(_ call: CAPPluginCall) {
        // iOS handles the location permission natively.
        call.resolve()
    }

    // MARK: - Pending checkout

    /// Stores the Storefront API settings `checkPendingCheckout` and `presentCart` use and resolves. Rejects `INVALID_OPTIONS`.
    @objc func configureStorefront(_ call: CAPPluginCall) {
        switch StorefrontConfig.parse(call.options as? [String: Any] ?? [:]) {
        case .failure(let failure):
            call.reject(failure.message, failure.code)
        case .success(let config):
            accountLock.withLock { storefrontStorage = config }
            call.resolve()
        }
    }

    /// Resolves with the outcome of the recorded checkout (see `PendingCheckoutTracker.check`). Uses the settings
    /// of `configureStorefront`, else those of `configureCustomerAccounts`. Rejects `NOT_CONFIGURED` when a record
    /// exists and neither was called.
    @objc func checkPendingCheckout(_ call: CAPPluginCall) {
        let config = currentStorefront()
        Task { [pendingCheckout] in
            do {
                call.resolve(try await pendingCheckout.check(config: config))
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Storefront settings of `configureStorefront`, else of `configureCustomerAccounts`; nil before either.
    /// Takes `accountLock`, so do not call it while holding the lock.
    private func currentStorefront() -> StorefrontConfig? {
        accountLock.withLock { storefrontStorage ?? customerAccountStorage.map { StorefrontConfig(from: $0.config) } }
    }

    // MARK: - Helpers

    /// The state machine, created on first use so it can capture `self` weakly.
    @MainActor
    var presentation: CheckoutPresentation {
        if let presentationStorage { return presentationStorage }
        let created = CheckoutPresentation(
            driver: LiveCheckoutDriver(plugin: self),
            emit: { [weak self] eventName, payload in
                guard let self else { return }
                // Only a delivered `checkoutComplete` settles the pending checkout; without a listener the record
                // stays, so `checkPendingCheckout` can still report the order.
                if eventName == "checkoutComplete", self.hasListeners(eventName) {
                    self.pendingCheckout.completed()
                }
                self.notifyListeners(eventName, data: payload)
            }
        )
        presentationStorage = created
        return created
    }

    /// Runs `work` on the main actor, immediately when already on the main thread.
    func onMain(_ work: @escaping @MainActor () -> Void) {
        if Thread.isMainThread {
            MainActor.assumeIsolated(work)
        } else {
            DispatchQueue.main.async { MainActor.assumeIsolated(work) }
        }
    }
}

// MARK: - Live seam

/// Connects `CheckoutPresentation` to UIKit, Capacitor and Checkout Kit.
@MainActor
private final class LiveCheckoutDriver: CheckoutPresentationDriver {
    /// Weak: the plugin owns the state machine, which owns this driver.
    private weak var plugin: CAPPlugin?

    /// Creates a driver that presents from `plugin`'s bridge view controller.
    init(plugin: CAPPlugin) {
        self.plugin = plugin
    }

    /// Capacitor's bridge view controller, or `nil` before the bridge is attached.
    func rootNode() -> PresentationNode? {
        plugin?.bridge?.viewController
    }

    /// Calls `ShopifyCheckout.present`, which returns an existing checkout in the hierarchy instead of a duplicate.
    /// `nil` only if the presenter is not a real view controller (never with `rootNode()`).
    func present(checkout url: URL, from presenter: PresentationNode, delegate: CheckoutDelegate) -> PresentationNode? {
        guard let presenter = presenter as? UIViewController else { return nil }
        return ShopifyCheckout.present(checkout: url, from: presenter, delegate: delegate)
    }

    /// See `ShopifyCheckout.preload(checkout:)`.
    func preload(checkout url: URL) -> PreloadHandle? {
        ShopifyCheckout.preload(checkout: url)
    }

    /// See `ShopifyCheckout.clearPreload()`.
    func clearPreload() {
        ShopifyCheckout.clearPreload()
    }
}

/// Lets the state machine read and drive real controllers.
extension UIViewController: PresentationNode {
    /// See `PresentationNode.presentingNode`.
    var presentingNode: PresentationNode? { presentingViewController }
    /// See `PresentationNode.presentedNode`.
    var presentedNode: PresentationNode? { presentedViewController }

    /// UIKit ignores a dismissal requested mid-transition (for example `dismiss()` right after `present()`),
    /// so wait for a running transition to end first.
    func dismissAnimated(completion: @escaping () -> Void) {
        guard let coordinator = transitionCoordinator else {
            dismiss(animated: true, completion: completion)
            return
        }
        coordinator.animate(alongsideTransition: nil) { [weak self] _ in
            guard let self else { return completion() }
            self.dismiss(animated: true, completion: completion)
        }
    }
}

/// `CheckoutPreload.onStateChange` already has the required shape.
extension CheckoutPreload: PreloadHandle {}
