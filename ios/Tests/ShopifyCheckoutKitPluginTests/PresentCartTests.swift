// Unit tests for `presentCart` up to the point of presenting (`CartCheckout.prepare`): option validation, the
// `cartCreate` request, reject codes, attaching the customer and falling back to a fresh anonymous cart when that
// fails; which store the customer may be attached to; the signed-in check just before presenting; plus the result
// shape and the plugin registering the method. Driven through a scripted HTTP fake and an
// attach closure. Presenting itself and the pending checkout record are `present`'s code path and are covered
// there and on device. Mirrors android/src/test/.../PresentCartTest.kt.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'
// -only-testing:ShopifyCheckoutKitPluginTests/PresentCartTests`.

// SwiftLint: force casts and unwraps make a wrong fake fail loudly, and the tests of this one method stay in one file.
// swiftlint:disable force_cast force_unwrapping force_try implicitly_unwrapped_optional file_length

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// `CustomerHTTP` that answers with the `queued` replies first, then every request with `reply`; records the
/// requests.
private final class CartHTTP: CustomerHTTP, @unchecked Sendable {
    /// The reply: a status and raw body, or nil for a transport failure.
    var reply: (Int, Data)?
    /// Replies used once each, in order, before `reply`.
    var queued: [(Int, Data)] = []
    /// Requests received.
    var requests: [URLRequest] = []

    /// Scripts a JSON reply.
    func answer(_ status: Int, _ json: [String: Any]) {
        reply = (status, try! JSONSerialization.data(withJSONObject: json))
    }

    /// Scripts JSON replies for the next requests, one each.
    func answerNext(_ replies: (Int, [String: Any])...) {
        queued = replies.map { ($0.0, try! JSONSerialization.data(withJSONObject: $0.1)) }
    }

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        requests.append(request)
        if !queued.isEmpty {
            let next = queued.removeFirst()
            return (next.0, next.1)
        }
        guard let reply else { throw URLError(.notConnectedToInternet) }
        return (reply.0, reply.1)
    }
}

/// Records the cart IDs passed to `attach`.
private final class AttachRecorder: @unchecked Sendable {
    /// Cart IDs, in order.
    var cartIds: [String] = []
}

/// Settings used by every test.
private let config = StorefrontConfig(storeDomain: "shop.myshopify.com", storefrontAccessToken: "sf", apiVersion: "2026-10")
/// A valid variant GID.
private let variant = "gid://shopify/ProductVariant/44713213985049"
/// ID of the cart the scripted reply creates.
private let cartId = "gid://shopify/Cart/abc?key=k1"
/// Checkout URL of the cart the scripted reply creates.
private let cartURL = "https://shop.myshopify.com/cart/c/abc?key=k1"
/// Checkout URL a successful attach returns.
private let attachedURL = "https://shop.myshopify.com/cart/c/abc?key=k2"
/// ID of the second cart, created when attaching to the first one failed.
private let freshId = "gid://shopify/Cart/def?key=k3"
/// Checkout URL of the second cart.
private let freshURL = "https://shop.myshopify.com/cart/c/def?key=k3"
/// The customer who is signed in when a cart is attached.
private let customer = "gid://shopify/Customer/1"
/// The smallest valid options.
private let oneLine: [String: Any] = ["lines": [["merchandiseId": variant, "quantity": 1]]]

/// A `cartCreate` reply with the given cart and user errors.
private func created(_ cart: Any = ["id": cartId, "checkoutUrl": cartURL],
                     userErrors: [[String: Any]] = []) -> [String: Any] {
    ["data": ["cartCreate": ["cart": cart, "userErrors": userErrors]]]
}

/// A value a `@Sendable` closure reads and writes.
private final class Box: @unchecked Sendable {
    /// The value.
    var value: String?
    /// Starts with `value`.
    init(_ value: String?) { self.value = value }
}

/// `CartCheckout`, `PreparedCartCheckout` and the bridge registration.
final class PresentCartTests: XCTestCase {
    /// Scripted network; answers with a created cart unless a test changes it.
    private var http: CartHTTP!
    /// Calls made to `attach`.
    private var attached: AttachRecorder!

    /// Fresh fakes for each test.
    override func setUp() {
        http = CartHTTP()
        http.answer(200, created())
        attached = AttachRecorder()
    }

    /// A `CartCheckout` whose attach succeeds with `attachedURL`.
    private func signedIn() -> CartCheckout {
        let attached = attached!
        return CartCheckout(http: http, attach: { id in
            attached.cartIds.append(id)
            return ["checkoutUrl": attachedURL, "customerId": "gid://shopify/Customer/1"]
        })
    }

    /// A `CartCheckout` without customer accounts.
    private func anonymous() -> CartCheckout { CartCheckout(http: http, attach: nil) }

    /// The reject code `prepare` throws, or nil when it succeeds.
    private func code(_ checkout: CartCheckout, _ options: [String: Any],
                      config settings: StorefrontConfig? = config) async -> String? {
        do {
            _ = try await checkout.prepare(options: options, config: settings)
            return nil
        } catch {
            return (error as? CustomerAuth.Failure)?.code ?? "\(error)"
        }
    }

    func testSendsCartCreateWithTheLinesToTheStorefrontAPI() async throws {
        let lines: [[String: Any]] = [["merchandiseId": variant, "quantity": 2],
                                      ["merchandiseId": "gid://shopify/ProductVariant/2", "quantity": 1]]
        _ = try await anonymous().prepare(options: ["lines": lines], config: config)

        XCTAssertEqual(http.requests.count, 1)
        let request = http.requests[0]
        XCTAssertEqual(request.url?.absoluteString, "https://shop.myshopify.com/api/2026-10/graphql.json")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Shopify-Storefront-Access-Token"), "sf")
        let body = try JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
        let query = body["query"] as! String
        XCTAssertTrue(query.contains("cartCreate"))
        XCTAssertTrue(query.contains("checkoutUrl"))
        XCTAssertTrue(query.contains("userErrors"))
        XCTAssertEqual(body["variables"] as! NSDictionary, ["input": ["lines": lines]] as NSDictionary)
    }

    func testWithoutCustomerAccountsPresentsTheCartURLAnonymously() async throws {
        let prepared = try await anonymous().prepare(options: oneLine, config: config)
        XCTAssertEqual(prepared, PreparedCartCheckout(
            cartId: cartId, checkoutUrl: cartURL, customerAttached: false, linkAction: nil))
    }

    func testAttachesTheCustomerByDefaultAndPresentsTheURLAttachReturns() async throws {
        let prepared = try await signedIn().prepare(options: oneLine, config: config)
        XCTAssertEqual(attached.cartIds, [cartId])
        XCTAssertEqual(prepared, PreparedCartCheckout(
            cartId: cartId, checkoutUrl: attachedURL, customerAttached: true, linkAction: nil))
    }

    func testAttachCustomerFalseNeverAttaches() async throws {
        var options = oneLine
        options["attachCustomer"] = false
        let prepared = try await signedIn().prepare(options: options, config: config)
        XCTAssertTrue(attached.cartIds.isEmpty)
        XCTAssertEqual(prepared.checkoutUrl, cartURL)
        XCTAssertFalse(prepared.customerAttached)
    }

    /// The second cart `prepare` should fall back to.
    private var fresh: PreparedCartCheckout {
        PreparedCartCheckout(cartId: freshId, checkoutUrl: freshURL, customerAttached: false, linkAction: nil)
    }

    func testAnyAttachFailureFallsBackToAFreshAnonymousCart() async throws {
        let failures: [Error] = [
            CustomerAuth.Failure(code: "NOT_SIGNED_IN", message: "No customer is signed in."),
            CustomerAuth.Failure(code: "SESSION_EXPIRED", message: "Refresh refused."),
            CustomerAuth.Failure(code: "REQUEST_FAILED", message: "offline"),
            CustomerAuth.Failure(code: "CART_UPDATE_FAILED", message: "no"),
            URLError(.notConnectedToInternet)
        ]
        for failure in failures {
            http.requests = []
            http.answerNext((200, created()), (200, created(["id": freshId, "checkoutUrl": freshURL])))
            let checkout = CartCheckout(http: http, attach: { _ in throw failure })
            let prepared = try await checkout.prepare(options: oneLine, config: config)
            XCTAssertEqual(prepared, fresh, "\(failure)")
            XCTAssertEqual(http.requests.count, 2, "\(failure)")
            let bodies = try http.requests.map {
                try JSONSerialization.jsonObject(with: $0.httpBody!) as! NSDictionary
            }
            XCTAssertEqual(bodies.first, bodies.last, "\(failure)")
        }
    }

    func testAttachWithoutACheckoutURLFallsBackToAFreshAnonymousCart() async throws {
        http.answerNext((200, created()), (200, created(["id": freshId, "checkoutUrl": freshURL])))
        let checkout = CartCheckout(http: http, attach: { _ in [:] })
        let prepared = try await checkout.prepare(options: oneLine, config: config)
        XCTAssertEqual(prepared, fresh)
    }

    func testWhenTheFreshCartCannotBeCreatedItsErrorRejects() async {
        let checkout = CartCheckout(http: http, attach: { _ in
            throw CustomerAuth.Failure(code: "NOT_SIGNED_IN", message: "no")
        })
        let replies: [((Int, [String: Any]), String)] = [
            ((500, [:]), "REQUEST_FAILED"),
            ((200, created(userErrors: [["message": "Sold out."]])), "CART_UPDATE_FAILED")
        ]
        for (second, expected) in replies {
            http.answerNext((200, created()), second)
            let rejected = await code(checkout, oneLine)
            XCTAssertEqual(rejected, expected)
        }
    }

    func testLinkActionIsCarriedToPresentation() async throws {
        var options = oneLine
        options["linkAction"] = "cancel"
        let prepared = try await anonymous().prepare(options: options, config: config)
        XCTAssertEqual(prepared.linkAction, "cancel")
    }

    func testInvalidOptionsRejectWithoutARequest() async {
        func line(_ merchandiseId: Any, _ quantity: Any) -> [String: Any] {
            ["lines": [["merchandiseId": merchandiseId, "quantity": quantity]]]
        }
        let bad: [[String: Any]] = [
            [:],
            ["lines": [Any]()],
            ["lines": "x"],
            ["lines": [NSNull()]],
            ["lines": [["quantity": 1]]],
            ["lines": [["merchandiseId": variant]]],
            line("", 1),
            line(44, 1),
            line("44713213985049", 1),
            line("gid://shopify/Product/1", 1),
            line("gid://shopify/ProductVariant/", 1),
            line("gid://shopify/ProductVariant/abc", 1),
            line(variant + "/x", 1),
            line(" x" + variant, 1),
            line(variant, 0),
            line(variant, -1),
            line(variant, 1.5),
            line(variant, "1"),
            line(variant, true),
            line(variant, Double.nan),
            line(variant, Double.infinity),
            line(variant, 2_147_483_648),
            line(variant, 1e19),
            ["lines": [["merchandiseId": variant, "quantity": 1], ["merchandiseId": variant, "quantity": 0]]]
        ]
        for options in bad {
            let rejected = await code(signedIn(), options)
            XCTAssertEqual(rejected, "INVALID_OPTIONS", "\(options)")
        }
        XCTAssertTrue(http.requests.isEmpty)
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    func testAcceptsTheLargestGraphQLIntAsQuantity() async throws {
        let lines: [[String: Any]] = [["merchandiseId": variant, "quantity": 2_147_483_647]]
        _ = try await anonymous().prepare(options: ["lines": lines], config: config)
        let body = try JSONSerialization.jsonObject(with: http.requests[0].httpBody!) as! [String: Any]
        XCTAssertEqual(body["variables"] as! NSDictionary, ["input": ["lines": lines]] as NSDictionary)
    }

    func testNotConfiguredRejectsWithoutARequest() async {
        let rejected = await code(signedIn(), oneLine, config: nil)
        XCTAssertEqual(rejected, "NOT_CONFIGURED")
        XCTAssertTrue(http.requests.isEmpty)
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    func testOptionsAreCheckedBeforeTheConfiguration() async {
        let rejected = await code(anonymous(), ["lines": [Any]()], config: nil)
        XCTAssertEqual(rejected, "INVALID_OPTIONS")
    }

    func testFailedRequestsRejectREQUEST_FAILED() async throws {
        let replies: [(Int, Data)?] = [
            nil,
            (500, Data("oops".utf8)),
            (401, try JSONSerialization.data(withJSONObject: created())),
            (200, try JSONSerialization.data(withJSONObject: ["errors": [["message": "bad token"]]])),
            (200, Data("<html>".utf8)),
            (200, Data("{}".utf8))
        ]
        for reply in replies {
            http.reply = reply
            let rejected = await code(signedIn(), oneLine)
            XCTAssertEqual(rejected, "REQUEST_FAILED", "\(String(describing: reply))")
        }
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    func testUserErrorsRejectCART_UPDATE_FAILEDWithTheirMessagesEvenWithACart() async {
        http.answer(200, created(userErrors: [["message": "The merchandise does not exist."]]))
        do {
            _ = try await signedIn().prepare(options: oneLine, config: config)
            XCTFail("expected CART_UPDATE_FAILED")
        } catch {
            let failure = error as? CustomerAuth.Failure
            XCTAssertEqual(failure?.code, "CART_UPDATE_FAILED")
            XCTAssertTrue(failure?.message.contains("The merchandise does not exist.") ?? false)
        }
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    func testMissingCartIdOrCheckoutURLRejectsCART_UPDATE_FAILED() async {
        let carts: [Any] = [NSNull(), ["id": cartId], ["checkoutUrl": cartURL]]
        for cart in carts {
            http.answer(200, created(cart))
            let rejected = await code(signedIn(), oneLine)
            XCTAssertEqual(rejected, "CART_UPDATE_FAILED", "\(cart)")
        }
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    /// A `cartCreate` reply whose cart holds `total` units, with one warning saying `warning`.
    private func stocked(_ total: Int, warning: String) -> [String: Any] {
        let cart: [String: Any] = ["id": cartId, "checkoutUrl": cartURL, "totalQuantity": total]
        let warnings = [["code": "MERCHANDISE_OUT_OF_STOCK", "message": warning]]
        return ["data": ["cartCreate": ["cart": cart, "userErrors": [Any](), "warnings": warnings]]]
    }

    func testAsksCartCreateForTheTotalQuantityAndTheWarnings() async throws {
        _ = try await anonymous().prepare(options: oneLine, config: config)

        let body = try JSONSerialization.jsonObject(with: http.requests[0].httpBody!) as! [String: Any]
        let query = body["query"] as! String
        XCTAssertTrue(query.contains("totalQuantity"))
        XCTAssertTrue(query.contains("warnings { code message }"))
    }

    func testAnEmptyCartRejectsCART_UPDATE_FAILEDWithTheWarnings() async {
        http.answer(200, stocked(0, warning: "The product is already sold out."))
        do {
            _ = try await signedIn().prepare(options: oneLine, config: config)
            XCTFail("expected a failure")
        } catch {
            let failure = error as? CustomerAuth.Failure
            XCTAssertEqual(failure?.code, "CART_UPDATE_FAILED")
            XCTAssertTrue(failure?.message.contains("The product is already sold out.") ?? false)
        }
        XCTAssertTrue(attached.cartIds.isEmpty)
    }

    func testAnEmptyCartWithoutAWarningRejectsCART_UPDATE_FAILED() async {
        http.answer(200, created(["id": cartId, "checkoutUrl": cartURL, "totalQuantity": 0]))
        let rejected = await code(anonymous(), oneLine)
        XCTAssertEqual(rejected, "CART_UPDATE_FAILED")
    }

    func testPreparesACartThatHasFewerUnitsThanAskedFor() async throws {
        http.answer(200, stocked(1, warning: "Only 1 item was added."))
        let prepared = try await anonymous().prepare(options: oneLine, config: config)
        XCTAssertEqual(prepared.cartId, cartId)
    }

    func testResultHasTheJavaScriptShape() {
        let prepared = PreparedCartCheckout(cartId: cartId, checkoutUrl: cartURL, customerAttached: true, linkAction: "cancel")
        for presented in [true, false] {
            XCTAssertEqual(prepared.result(presented: presented) as NSDictionary,
                           ["presented": presented, "cartId": cartId, "checkoutUrl": cartURL,
                            "customerAttached": true] as NSDictionary)
        }
    }

    func testPluginRegistersPresentCart() {
        let plugin = ShopifyCheckoutKitPlugin()
        XCTAssertTrue(plugin.pluginMethods.contains { $0.name == "presentCart" })
        XCTAssertTrue(plugin.responds(to: NSSelectorFromString("presentCart:")))
    }
}

/// Which store the customer may be attached to, and the signed-in check just before presenting.
extension PresentCartTests {
    func testAttachesOnlyWhenTheAccountsStoreIsTheCartsStore() {
        let shop = "shop.myshopify.com"
        XCTAssertTrue(CartCheckout.attachesCustomer(accountDomain: shop, cartDomain: shop))
        XCTAssertTrue(CartCheckout.attachesCustomer(accountDomain: "Shop.MyShopify.com", cartDomain: shop))
        XCTAssertFalse(CartCheckout.attachesCustomer(accountDomain: "other.myshopify.com", cartDomain: shop))
        XCTAssertFalse(CartCheckout.attachesCustomer(accountDomain: nil, cartDomain: shop))
        XCTAssertFalse(CartCheckout.attachesCustomer(accountDomain: shop, cartDomain: nil))
        XCTAssertFalse(CartCheckout.attachesCustomer(accountDomain: nil, cartDomain: nil))
    }

    func testRemembersWhoWasSignedInWhenItAttached() async throws {
        let signedInNow = Box(customer)
        let checkout = CartCheckout(http: http, attach: { _ in
            // A sign-out right after Shopify answered must not change who the cart belongs to.
            signedInNow.value = nil
            return ["checkoutUrl": attachedURL]
        }, signedInCustomerID: { signedInNow.value })
        let prepared = try await checkout.prepare(options: oneLine, config: config)
        XCTAssertEqual(prepared.customerId, customer)
    }

    func testAnAnonymousCartRemembersNoCustomer() async throws {
        let checkout = CartCheckout(http: http, attach: nil, signedInCustomerID: { customer })
        let prepared = try await checkout.prepare(options: oneLine, config: config)
        XCTAssertNil(prepared.customerId)
    }

    /// What `presentIfStillSignedIn` did, in order.
    @MainActor
    private func gate(_ prepared: PreparedCartCheckout, signedInNow: String?) -> [String] {
        var done: [String] = []
        prepared.presentIfStillSignedIn(
            signedInNow,
            removeCustomer: { done.append("remove \($0)") },
            reject: { done.append("reject \($0.code)") },
            present: { done.append("present") })
        return done
    }

    /// A cart attached while `customer` was signed in.
    private var attachedCart: PreparedCartCheckout {
        PreparedCartCheckout(cartId: cartId, checkoutUrl: attachedURL, customerAttached: true, linkAction: nil,
                             customerId: customer)
    }

    @MainActor
    func testPresentsAnAttachedCartWhileTheSameCustomerIsSignedIn() {
        XCTAssertEqual(gate(attachedCart, signedInNow: customer), ["present"])
    }

    @MainActor
    func testRefusesAnAttachedCartOnceThatCustomerIsNoLongerSignedIn() {
        let refused = ["remove \(cartId)", "reject NOT_SIGNED_IN"]
        XCTAssertEqual(gate(attachedCart, signedInNow: nil), refused)
        XCTAssertEqual(gate(attachedCart, signedInNow: "gid://shopify/Customer/2"), refused)
        var unknown = attachedCart
        unknown.customerId = nil
        XCTAssertEqual(gate(unknown, signedInNow: nil), refused)
    }

    @MainActor
    func testPresentsAnAnonymousCartWhoeverIsSignedIn() {
        XCTAssertEqual(gate(fresh, signedInNow: nil), ["present"])
        XCTAssertEqual(gate(fresh, signedInNow: customer), ["present"])
    }
}

// swiftlint:enable force_cast force_unwrapping force_try implicitly_unwrapped_optional file_length
