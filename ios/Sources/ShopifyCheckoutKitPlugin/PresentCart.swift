import Foundation

/// The cart `presentCart` has created and is about to present. When attaching failed this is the second,
/// anonymous cart, not the one the attach was tried on.
struct PreparedCartCheckout: Equatable, Sendable {
    /// GID of the new cart; the plugin passes it to the pending checkout record, as `present` does with `cartId`.
    let cartId: String
    /// URL to present: the one attaching returned when `customerAttached`, else the new cart's.
    let checkoutUrl: String
    /// Whether the signed-in customer was attached.
    let customerAttached: Bool
    /// The `linkAction` option as given (mapped with `CheckoutKitMapping.linkAction`), or nil when absent.
    let linkAction: String?
    /// ID of the customer who was signed in when the cart was attached; nil unless `customerAttached`.
    var customerId: String?

    /// The last step before presentation: calls `present`, unless the customer was attached and `signedInCustomerID`
    /// (who is signed in now) is no longer that customer, for example after a sign-out that ran once attaching had
    /// succeeded. Then nothing is presented (so nothing is recorded as pending), `removeCustomer` is called with
    /// the cart ID (best effort, must not block) and `reject` with `NOT_SIGNED_IN` (Android:
    /// `presentIfStillSignedIn`).
    @MainActor
    func presentIfStillSignedIn(_ signedInCustomerID: String?, removeCustomer: (String) -> Void,
                                reject: (CustomerAuth.Failure) -> Void, present: () -> Void) {
        if customerAttached && (customerId == nil || customerId != signedInCustomerID) {
            removeCustomer(cartId)
            reject(CustomerAuth.Failure(
                code: "NOT_SIGNED_IN", message: "The customer signed out before checkout was presented."))
        } else {
            present()
        }
    }

    /// The JavaScript `PresentCartResult`: `{presented, cartId, checkoutUrl, customerAttached}`.
    func result(presented: Bool) -> [String: Any] {
        ["presented": presented, "cartId": cartId, "checkoutUrl": checkoutUrl, "customerAttached": customerAttached]
    }
}

/// Everything `presentCart` does before presenting: validate, create the cart, attach the customer. Kept free of
/// Capacitor and UIKit so it can be unit tested (see PresentCartTests); presenting stays in the plugin, which does
/// it as `present` does. Contract: `presentCart` in `src/definitions.ts` (Android: `CartCheckout`).
struct CartCheckout: Sendable {
    /// Network transport for `cartCreate`.
    let http: CustomerHTTP
    /// Attaches the signed-in customer to a cart and returns at least `checkoutUrl` (`CustomerAccount.attach`);
    /// nil when customer accounts are not configured, or are configured for a different store than the cart's (see
    /// `attachesCustomer`), so the customer's access token is never sent to another store.
    let attach: (@Sendable (String) async throws -> [String: Any])?
    /// ID of the customer signed in right now, or nil (`CustomerAccount.signedInCustomerID`).
    var signedInCustomerID: (@Sendable () -> String?)?

    /// Largest `quantity` accepted: the largest GraphQL `Int`, which is what Shopify takes.
    private static let maxQuantity = Int(Int32.max)

    /// Whether the customer of an account configured for `accountDomain` may be attached to a cart created on
    /// `cartDomain`: only when both are known and are the same domain, ignoring case. Anything else would send the
    /// customer's access token to another store.
    static func attachesCustomer(accountDomain: String?, cartDomain: String?) -> Bool {
        guard let accountDomain, let cartDomain else { return false }
        return accountDomain.caseInsensitiveCompare(cartDomain) == .orderedSame
    }

    /// Validates `options` (`INVALID_OPTIONS`: `lines` missing or empty, a `merchandiseId` that is not
    /// `gid://shopify/ProductVariant/<digits>`, a `quantity` that is not a whole number from 1 to 2147483647), then checks
    /// `config` (`NOT_CONFIGURED` when nil), with no request in either case.
    ///
    /// Then POSTs `cartCreate` to the Storefront API of `config` with variables `{input: {lines}}`. Throws
    /// `REQUEST_FAILED` (transport error, non-2xx, GraphQL `errors`, unreadable body) or `CART_UPDATE_FAILED`
    /// (`userErrors`; no cart, cart `id` or `checkoutUrl`; or a cart whose `totalQuantity` is 0, which is how
    /// Shopify answers when nothing is in stock, with the messages of `warnings`). A cart with only some of the
    /// units is used as it is.
    ///
    /// Then, unless `attachCustomer` is false or `attach` is nil, notes who is signed in, calls `attach` with the
    /// new cart's ID and uses the `checkoutUrl` it returns. If it throws, or returns no `checkoutUrl`, that cart is
    /// abandoned, because it may carry the customer anyway (Shopify can apply the change and the reply get lost, or
    /// `attach` fails to remove them after a sign-out). A second `cartCreate` makes a fresh cart, which is returned
    /// with `customerAttached` false. Attaching itself never fails the call, but a failed second `cartCreate` throws
    /// as the first one does.
    func prepare(options: [String: Any], config: StorefrontConfig?) async throws -> PreparedCartCheckout {
        let lines = try Self.lines(options["lines"])
        guard let config else {
            throw CustomerAuth.Failure(
                code: "NOT_CONFIGURED", message: "Call configureStorefront or configureCustomerAccounts first.")
        }
        let linkAction = options["linkAction"] as? String
        let cart = try await createCart(lines: lines, config: config)
        guard let attach, !Self.isFalse(options["attachCustomer"]) else {
            return PreparedCartCheckout(
                cartId: cart.id, checkoutUrl: cart.checkoutUrl, customerAttached: false, linkAction: linkAction)
        }
        // Read before attaching, so a sign-out from here on is noticed by `presentIfStillSignedIn`.
        let customerId = signedInCustomerID?()
        // Every failure is swallowed on purpose: the buyer can still check out anonymously.
        if let url = (try? await attach(cart.id))?["checkoutUrl"] as? String, !url.isEmpty {
            return PreparedCartCheckout(
                cartId: cart.id, checkoutUrl: url, customerAttached: true, linkAction: linkAction,
                customerId: customerId)
        }
        let fresh = try await createCart(lines: lines, config: config)
        return PreparedCartCheckout(
            cartId: fresh.id, checkoutUrl: fresh.checkoutUrl, customerAttached: false, linkAction: linkAction)
    }

    /// The `lines` to send, holding only `merchandiseId` and `quantity`; throws `INVALID_OPTIONS`.
    private static func lines(_ value: Any?) throws -> [[String: Any]] {
        guard let lines = value as? [Any], !lines.isEmpty else {
            throw invalid("lines must be a non-empty array.")
        }
        return try lines.map { value in
            let line = value as? [String: Any] ?? [:]
            guard let merchandiseId = line["merchandiseId"] as? String, isVariantID(merchandiseId) else {
                throw invalid("merchandiseId must be gid://shopify/ProductVariant/<digits>.")
            }
            // JavaScript booleans arrive as NSNumber too, so they are told apart by type.
            guard let number = line["quantity"] as? NSNumber, !isBoolean(number),
                  let quantity = Int(exactly: number.doubleValue), (1...maxQuantity).contains(quantity) else {
                throw invalid("quantity must be a whole number from 1 to \(maxQuantity).")
            }
            return ["merchandiseId": merchandiseId, "quantity": quantity]
        }
    }

    /// Whether `value` is `gid://shopify/ProductVariant/` followed only by ASCII digits.
    private static func isVariantID(_ value: String) -> Bool {
        let prefix = "gid://shopify/ProductVariant/"
        let id = value.dropFirst(prefix.count)
        return value.hasPrefix(prefix) && !id.isEmpty && id.allSatisfy { "0123456789".contains($0) }
    }

    /// Whether `number` holds a boolean rather than a number.
    private static func isBoolean(_ number: NSNumber) -> Bool {
        CFGetTypeID(number) == CFBooleanGetTypeID()
    }

    /// Whether `value` is the boolean `false`; `0`, strings and absence are not.
    private static func isFalse(_ value: Any?) -> Bool {
        guard let number = value as? NSNumber else { return false }
        return isBoolean(number) && !number.boolValue
    }

    /// An `INVALID_OPTIONS` failure.
    private static func invalid(_ message: String) -> CustomerAuth.Failure {
        CustomerAuth.Failure(code: "INVALID_OPTIONS", message: message)
    }

    /// Runs `cartCreate` and returns the new cart's ID and checkout URL. Throws `REQUEST_FAILED` or
    /// `CART_UPDATE_FAILED` as described on `prepare`.
    private func createCart(lines: [[String: Any]],
                            config: StorefrontConfig) async throws -> (id: String, checkoutUrl: String) {
        let mutation = """
        mutation($input: CartInput!) { cartCreate(input: $input) { \
        cart { id checkoutUrl totalQuantity } userErrors { field message code } warnings { code message } } }
        """
        var request = URLRequest(
            url: try CustomerAuth.url("https://\(config.storeDomain)/api/\(config.apiVersion)/graphql.json"))
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.setValue(config.storefrontAccessToken, forHTTPHeaderField: "X-Shopify-Storefront-Access-Token")
        request.httpBody = try JSONSerialization.data(
            withJSONObject: ["query": mutation, "variables": ["input": ["lines": lines]]])
        let reply: (status: Int, body: Data)
        do {
            reply = try await http.send(request)
        } catch {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: error.localizedDescription)
        }
        let json = (try? JSONSerialization.jsonObject(with: reply.body)) as? [String: Any] ?? [:]
        if let errors = json["errors"] as? [[String: Any]], !errors.isEmpty {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "GraphQL error: \(Self.messages(errors))")
        }
        guard (200..<300).contains(reply.status), let data = json["data"] as? [String: Any] else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "cartCreate failed: HTTP \(reply.status)")
        }
        let payload = data["cartCreate"] as? [String: Any] ?? [:]
        if let userErrors = payload["userErrors"] as? [[String: Any]], !userErrors.isEmpty {
            throw CustomerAuth.Failure(code: "CART_UPDATE_FAILED", message: Self.messages(userErrors))
        }
        guard let cart = payload["cart"] as? [String: Any],
              let id = cart["id"] as? String, !id.isEmpty,
              let checkoutUrl = cart["checkoutUrl"] as? String, !checkoutUrl.isEmpty else {
            throw CustomerAuth.Failure(
                code: "CART_UPDATE_FAILED", message: "cartCreate returned no cart with an id and checkoutUrl.")
        }
        // Missing stock is not a user error: the cart comes back, holding nothing.
        if cart["totalQuantity"] as? Int == 0 {
            let reasons = Self.messages(payload["warnings"] as? [[String: Any]] ?? [])
            throw CustomerAuth.Failure(
                code: "CART_UPDATE_FAILED",
                message: reasons.isEmpty ? "cartCreate returned an empty cart." : reasons)
        }
        return (id, checkoutUrl)
    }

    /// The `message`s of GraphQL errors, user errors or cart warnings, joined.
    private static func messages(_ errors: [[String: Any]]) -> String {
        errors.compactMap { $0["message"] as? String }.joined(separator: "; ")
    }
}
