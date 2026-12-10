import Foundation

/// The cart half of `CustomerAccount`: attaching the signed-in customer to a cart and removing them again, through
/// the Storefront API's `cartBuyerIdentityUpdate` and `cartDeliveryAddressesRemove`. Split from
/// `CustomerAccount.swift` to keep each file small; the concurrency notes there apply here too.
extension CustomerAccount {
    /// Sets the cart's buyer to the signed-in customer and returns `checkoutUrl` and `customerId`. When the customer
    /// signed out (or another customer signed in) while the cart request was running, the customer is removed from
    /// the cart again (best effort) and this fails `NOT_SIGNED_IN`. The customer is on it for the moment between
    /// the two requests. See the type comment of `CustomerAccount` for the cases this does not cover.
    func attach(cartId: String) async throws -> [String: Any] {
        let token = try await validAccessToken()
        // Read with no await since `validAccessToken` returned, so it is the customer that token belongs to.
        let customer = stored?.customer
        let cart = try await updateBuyerIdentity(cartId: cartId, customerAccessToken: token)
        guard customer != nil, stored?.customer == customer else {
            await removeCustomer(fromCart: cartId)
            throw Self.superseded
        }
        guard let checkoutUrl = cart["checkoutUrl"] as? String else {
            throw CustomerAuth.Failure(code: "CART_UPDATE_FAILED", message: "The cart has no checkoutUrl.")
        }
        var result: [String: Any] = ["checkoutUrl": checkoutUrl]
        result["customerId"] = ((cart["buyerIdentity"] as? [String: Any])?["customer"] as? [String: Any])?["id"]
        return result
    }

    /// Runs `cartBuyerIdentityUpdate`; a nil token removes the customer and, explicitly, the email and phone
    /// (Shopify copies them from the customer onto the cart. On the test store removing the token alone cleared an
    /// email set directly, but whether it clears ones copied from a customer was not tested, so they are cleared explicitly). Returns the cart with `checkoutUrl`,
    /// `buyerIdentity.customer.id` and `delivery.addresses[].id`. Fails `CART_UPDATE_FAILED` on user errors or a
    /// missing cart, `REQUEST_FAILED` otherwise.
    func updateBuyerIdentity(cartId: String, customerAccessToken: String?) async throws -> [String: Any] {
        let mutation = """
        mutation($cartId: ID!, $buyerIdentity: CartBuyerIdentityInput!) { \
        cartBuyerIdentityUpdate(cartId: $cartId, buyerIdentity: $buyerIdentity) { \
        cart { id checkoutUrl buyerIdentity { customer { id } } delivery { addresses { id } } } \
        userErrors { field message code } } }
        """
        var identity: [String: Any] = ["customerAccessToken": customerAccessToken ?? NSNull()]
        if customerAccessToken == nil { identity["email"] = NSNull(); identity["phone"] = NSNull() }
        return try await cartMutation(
            mutation, field: "cartBuyerIdentityUpdate", variables: ["cartId": cartId, "buyerIdentity": identity])
    }

    /// Runs `cartDeliveryAddressesRemove` for `addressIds`. Errors as `updateBuyerIdentity`.
    func removeDeliveryAddresses(cartId: String, addressIds: [String]) async throws {
        let mutation = """
        mutation($cartId: ID!, $addressIds: [ID!]!) { \
        cartDeliveryAddressesRemove(cartId: $cartId, addressIds: $addressIds) { \
        cart { id } userErrors { field message code } } }
        """
        _ = try await cartMutation(
            mutation, field: "cartDeliveryAddressesRemove", variables: ["cartId": cartId, "addressIds": addressIds])
    }

    /// Runs a Storefront API cart mutation and returns `data[field].cart`. Fails `CART_UPDATE_FAILED` on user
    /// errors or a missing cart, `REQUEST_FAILED` otherwise.
    private func cartMutation(_ mutation: String, field: String, variables: [String: Any]) async throws -> [String: Any] {
        let url = try CustomerAuth.url("https://\(config.storeDomain)/api/\(config.apiVersion)/graphql.json")
        let data = try await graphQL(
            url: url, headers: ["X-Shopify-Storefront-Access-Token": config.storefrontAccessToken],
            query: mutation, variables: variables)
        let payload = data[field] as? [String: Any] ?? [:]
        let userErrors = payload["userErrors"] as? [[String: Any]] ?? []
        if !userErrors.isEmpty {
            let messages = userErrors.compactMap { $0["message"] as? String }.joined(separator: "; ")
            throw CustomerAuth.Failure(code: "CART_UPDATE_FAILED", message: messages)
        }
        guard let cart = payload["cart"] as? [String: Any] else {
            throw CustomerAuth.Failure(code: "CART_UPDATE_FAILED", message: "Cart not found.")
        }
        return cart
    }
}
