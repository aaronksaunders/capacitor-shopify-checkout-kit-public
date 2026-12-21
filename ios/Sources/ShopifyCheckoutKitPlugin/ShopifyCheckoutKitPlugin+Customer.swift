import Capacitor
import Foundation
import UIKit

/// The customer-account half of the Capacitor bridge: sign-in, session, cart attach, profile, order history and
/// sign-out. Split from `ShopifyCheckoutKitPlugin.swift` to keep each file small; the methods are registered in
/// that class's `pluginMethods`. Each call checks `configureCustomerAccounts` ran, then hands the work to
/// `CustomerAccount`, `CustomerOrders` or `CustomerProfileReader`, which are unit tested without Capacitor.
extension ShopifyCheckoutKitPlugin {
    /// Configures customer accounts and resolves with the session. With the same settings as the current account
    /// that account is kept: a second call (a reload, a React double effect, resume) must not start a second
    /// account over the same Keychain item, because a request still running on the first could then write a
    /// session back after a sign-out. With different settings a new `CustomerAccount` loads its stored session from
    /// the Keychain and the old one is retired (`CustomerAccount.retire`, which takes effect before the new account
    /// exists, so nothing still running on the old one can write the session). Rejects `INVALID_OPTIONS`.
    /// Replacing the account does not touch the stored session of a different shop and client.
    @objc func configureCustomerAccounts(_ call: CAPPluginCall) {
        switch CustomerAccountConfig.parse(call.options as? [String: Any] ?? [:]) {
        case .failure(let failure):
            call.reject(failure.message, failure.code)
        case .success(let config):
            let account = accountLock.withLock { () -> CustomerAccount in
                if let existing = customerAccountStorage, existing.config == config { return existing }
                let created = CustomerAccount(
                    config: config, store: KeychainSessionStore(), http: URLSessionCustomerHTTP(),
                    onExpired: { [weak self] in self?.sessionExpired() })
                customerAccountStorage?.retire()
                customerAccountStorage = created
                return created
            }
            Task { call.resolve(await account.sessionPayload()) }
        }
    }

    /// A refused refresh deleted the session: on the main thread, like every other event, emits
    /// `customerSessionChange` `expired` and clears the preloaded checkout, which may have been loaded with the
    /// customer's details (as `signOutCustomer` does).
    private func sessionExpired() {
        onMain { [weak self] in
            self?.presentation.clearPreload()
            self?.notifyListeners("customerSessionChange", data: ["signedIn": false, "reason": "expired"])
        }
    }

    /// Shows the sign-in page (`presentation` `embedded`, the default, or `system`), then completes the sign-in natively. Resolves
    /// with the session and emits `customerSessionChange` (`signedIn`). Rejects `NOT_CONFIGURED`,
    /// `INVALID_OPTIONS`, `SIGN_IN_CANCELLED` (Cancel, or the embedded sheet swiped down), `SIGN_IN_FAILED` (also
    /// while another sign-in is on screen), `NOT_SIGNED_IN` (a sign-out ran while the token exchange was in flight;
    /// see `CustomerAccount`), `REQUEST_FAILED` or `NO_VIEW_CONTROLLER`.
    @objc func signInCustomer(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        let presentation = call.getString("presentation") ?? "embedded"
        guard presentation == "system" || presentation == "embedded" else {
            call.reject("presentation must be 'system' or 'embedded'.", "INVALID_OPTIONS")
            return
        }
        guard let hints = signInHints(call) else { return }
        let config = account.config
        let attempt = CustomerAuth.attempt(shopId: config.shopId, clientId: config.clientId, scope: config.scopes,
                                           loginHint: hints.loginHint, locale: hints.locale)
        let scheme = CustomerAuth.callbackScheme(shopId: config.shopId)
        onMain { [self] in
            guard self.customerSignIn == nil else {
                call.reject("A sign-in is already in progress.", "SIGN_IN_FAILED")
                return
            }
            guard let presenter = self.bridge?.viewController, let window = presenter.view.window else {
                call.reject("No view controller is available to present sign-in.", "NO_VIEW_CONTROLLER")
                return
            }
            let session = CustomerSignInSession(anchor: window)
            self.customerSignIn = session
            let finish = self.signInFinisher(call, account: account, attempt: attempt)
            if presentation == "embedded" {
                // Inspectable only when the app's own web view is (`ios.webContentsDebuggingEnabled`, which
                // defaults to on only when Capacitor is built for Debug), so a release build hides the page.
                let inspectable = self.bridge?.config.isWebDebuggable ?? false
                session.startEmbedded(url: attempt.url, scheme: scheme, inspectable: inspectable,
                                      presenter: presenter, completion: finish)
            } else {
                session.startSystem(url: attempt.url, scheme: scheme, completion: finish)
            }
        }
    }

    /// The validated `loginHint` and `locale` options of `signInCustomer`; nil after rejecting `INVALID_OPTIONS`.
    private func signInHints(_ call: CAPPluginCall) -> (loginHint: String?, locale: String?)? {
        do {
            return try CustomerAuth.signInHints(loginHint: call.getValue("loginHint"), locale: call.getValue("locale"))
        } catch let failure as CustomerAuth.Failure {
            call.reject(failure.message, failure.code)
        } catch {
            call.reject(error.localizedDescription, "INVALID_OPTIONS")
        }
        return nil
    }

    /// The completion handler for the sign-in page: forgets the page, then either rejects `call` (cancelled, bad
    /// callback) or finishes the sign-in natively, resolves `call` with the session and emits
    /// `customerSessionChange` `signedIn`.
    private func signInFinisher(_ call: CAPPluginCall, account: CustomerAccount,
                                attempt: CustomerAuth.Attempt) -> (Result<URL, CustomerAuth.Failure>) -> Void {
        { [weak self] result in
            self?.customerSignIn = nil
            switch result.flatMap({ CustomerAuth.code(from: $0, state: attempt.state) }) {
            case .failure(let failure):
                call.reject(failure.message, failure.code)
            case .success(let code):
                // On the main actor, as before the split, so the call resolves and the event fires on the main thread.
                Task { @MainActor [weak self] in
                    do {
                        var payload = try await account.completeSignIn(code: code, verifier: attempt.verifier)
                        call.resolve(payload)
                        payload["reason"] = "signedIn"
                        self?.notifyListeners("customerSessionChange", data: payload)
                    } catch {
                        Self.reject(call, error)
                    }
                }
            }
        }
    }

    /// Resolves with the stored session; no network. Rejects `NOT_CONFIGURED`.
    @objc func getCustomerSession(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        Task { call.resolve(await account.sessionPayload()) }
    }

    /// Attaches the signed-in customer to `cartId` and resolves `{checkoutUrl, customerId}`. Rejects
    /// `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after emitting
    /// `customerSessionChange` `expired`), `REQUEST_FAILED` or `CART_UPDATE_FAILED`.
    @objc func attachCustomerToCart(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        guard let cartId = call.getString("cartId"), !cartId.isEmpty else {
            call.reject("cartId is required.", "INVALID_OPTIONS")
            return
        }
        Task {
            do {
                call.resolve(try await account.attach(cartId: cartId))
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Reads the signed-in customer's profile: name, email, phone and saved addresses (see
    /// `CustomerProfileReader.read`). Rejects like `getCustomerOrders` apart from `INVALID_OPTIONS` and
    /// `ORDER_NOT_FOUND`.
    @objc func getCustomerProfile(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        let reader = CustomerProfileReader { text, variables in try await account.customerApi(query: text, variables: variables) }
        Task {
            do {
                call.resolve(try await reader.read())
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Registers this device and its push tokens with the app's server, authenticated with the signed-in customer's
    /// access token, read natively (see `DeviceRegistrar`). Resolves `{ok: true}` on HTTP 200. Rejects
    /// `NOT_CONFIGURED` (also when `plugins.ShopifyCheckoutKit.deviceServerOrigins` in `capacitor.config` lists no usable
    /// origin), `INVALID_ARGUMENT`, `FORBIDDEN_SERVER` (`serverUrl` is not one of those origins), `NOT_SIGNED_IN`,
    /// `SESSION_EXPIRED`, `UNAUTHORIZED`, `SERVER_ERROR`, `NETWORK_ERROR` or `REQUEST_FAILED` (the token refresh failed
    /// or an unexpected native error). The token never reaches JavaScript.
    @objc func registerDevice(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        let options = call.options as? [String: Any] ?? [:]
        // `getConfig()` is the plugin's own section of capacitor.config. A non-string entry is dropped (fewer origins,
        // never more); Android treats such a config as unusable altogether. Both fail closed.
        let registrar = DeviceRegistrar(token: { forceRefresh in try await account.validAccessToken(forceRefresh: forceRefresh) },
                                        allowedOrigins: getConfig().getArray("deviceServerOrigins")?.compactMap { $0 as? String } ?? [],
                                        http: NoRedirectHTTP())
        Task {
            do {
                call.resolve(try await registrar.register(options))
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Deletes the saved address `addressId` and resolves with the refreshed profile (see
    /// `CustomerAddressWriter.delete`). Rejects `INVALID_OPTIONS` (no `addressId`), `ADDRESS_NOT_FOUND`,
    /// `DEFAULT_ADDRESS_DELETE`, `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` or `REQUEST_FAILED`.
    @objc func deleteCustomerAddress(_ call: CAPPluginCall) {
        writeAddress(call) { writer, id in try await writer.delete(addressId: id) }
    }

    /// Makes the saved address `addressId` the default and resolves with the refreshed profile (see
    /// `CustomerAddressWriter.setDefault`). Rejects like `deleteCustomerAddress` apart from `DEFAULT_ADDRESS_DELETE`.
    @objc func setDefaultCustomerAddress(_ call: CAPPluginCall) {
        writeAddress(call) { writer, id in try await writer.setDefault(addressId: id) }
    }

    /// Shared body of the two address calls: reads `addressId`, runs `operation` and resolves or rejects `call`.
    private func writeAddress(_ call: CAPPluginCall,
                              _ operation: @escaping @Sendable (CustomerAddressWriter, String) async throws -> [String: Any]) {
        guard let account = configuredAccount(call) else { return }
        guard let addressId = call.getString("addressId") else {
            call.reject("addressId is required.", "INVALID_OPTIONS")
            return
        }
        let writer = CustomerAddressWriter { text, variables in try await account.customerApi(query: text, variables: variables) }
        Task {
            do {
                call.resolve(try await operation(writer, addressId))
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Reads one page of the signed-in customer's orders and resolves `{orders, hasNextPage, endCursor}` (see
    /// `CustomerOrders.list`). Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`, `SESSION_EXPIRED`
    /// (after emitting `customerSessionChange` `expired`) or `REQUEST_FAILED`.
    @objc func getCustomerOrders(_ call: CAPPluginCall) {
        orderCall(call) { orders, options in try await orders.list(options) }
    }

    /// Reads one order in full (see `CustomerOrders.detail`). Rejects like `getCustomerOrders`, plus
    /// `ORDER_NOT_FOUND`.
    @objc func getCustomerOrder(_ call: CAPPluginCall) {
        orderCall(call) { orders, options in try await orders.detail(options) }
    }

    /// Reads the tracking view of one order (see `CustomerOrders.tracking`). Rejects like `getCustomerOrder`.
    @objc func getOrderTracking(_ call: CAPPluginCall) {
        orderCall(call) { orders, options in try await orders.tracking(options) }
    }

    /// Runs one order query and resolves with its JSON. A missing `configureCustomerAccounts` rejects
    /// `NOT_CONFIGURED` first; a `CustomerAuth.Failure` rejects with its code, anything else `REQUEST_FAILED`.
    func orderCall(_ call: CAPPluginCall,
                   _ query: @escaping @Sendable (CustomerOrders, [String: Any]) async throws -> [String: Any]) {
        guard let account = configuredAccount(call) else { return }
        let options = call.options as? [String: Any] ?? [:]
        let orders = CustomerOrders { text, variables in try await account.customerApi(query: text, variables: variables) }
        Task {
            do {
                call.resolve(try await query(orders, options))
            } catch {
                Self.reject(call, error)
            }
        }
    }

    /// Signs out (see `CustomerAccount.signOut`), removes Shopify sign-in data that older builds left in the
    /// default website data store (`CustomerSignInSession.removeLegacyShopifyWebsiteData`), then clears the
    /// preloaded checkout, which may have been loaded with the customer's details, and the pending checkout record
    /// (so the next person is not offered this customer's unfinished checkout), and resolves. Emits
    /// `customerSessionChange` `signedOut` only when a session existed. Rejects `NOT_CONFIGURED`.
    @objc func signOutCustomer(_ call: CAPPluginCall) {
        guard let account = configuredAccount(call) else { return }
        let cartId = call.getString("cartId").flatMap { $0.isEmpty ? nil : $0 }
        Task { [weak self] in
            let hadSession = await account.signOut(cartId: cartId)
            await CustomerSignInSession.removeLegacyShopifyWebsiteData()
            self?.onMain { [weak self] in
                self?.presentation.clearPreload()
                self?.pendingCheckout.completed()
                call.resolve()
                if hadSession {
                    self?.notifyListeners("customerSessionChange", data: ["signedIn": false, "reason": "signedOut"])
                }
            }
        }
    }

    /// The configured account, or nil after rejecting `NOT_CONFIGURED`.
    func configuredAccount(_ call: CAPPluginCall) -> CustomerAccount? {
        guard let account = accountLock.withLock({ customerAccountStorage }) else {
            call.reject("Call configureCustomerAccounts first.", "NOT_CONFIGURED")
            return nil
        }
        return account
    }

    /// Rejects with a `CustomerAuth.Failure`'s code, or `REQUEST_FAILED` for anything else.
    static func reject(_ call: CAPPluginCall, _ error: Error) {
        if let failure = error as? CustomerAuth.Failure {
            call.reject(failure.message, failure.code)
        } else {
            call.reject(error.localizedDescription, "REQUEST_FAILED")
        }
    }
}
