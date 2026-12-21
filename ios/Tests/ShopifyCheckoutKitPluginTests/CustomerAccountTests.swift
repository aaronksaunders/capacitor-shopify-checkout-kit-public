// Unit tests for customer sign-in: PKCE and callback parsing (CustomerAuth), settings validation
// (CustomerAccountConfig) and the session actor (CustomerAccount: sign-in completion, storage and a refused
// Keychain write, refresh and its single flight, which refresh statuses expire the session, a sign-out racing a
// sign-in or refresh in flight, cart attach and sign-out). Driven through an in-memory store, a scripted HTTP
// fake (plus `HeldHTTP`, which parks one request until the test releases it, so races need no sleeps) and a fixed
// clock. The sign-in sheet is covered by CustomerSignInUITests; the plugin bridge by the simulator E2E flows.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.

// SwiftLint: force casts and unwraps make a wrong fake fail loudly, `unowned self` is safe in closures the test
// case outlives, and the actor's tests stay together in this one file.
// swiftlint:disable force_cast force_unwrapping force_try implicitly_unwrapped_optional unowned_variable_capture file_length

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// In-memory `CustomerSessionStore`.
private final class MemoryStore: CustomerSessionStore, @unchecked Sendable {
    /// Saved blobs by key.
    var items: [String: Data] = [:]
    /// See `CustomerSessionStore`.
    func load(_ key: String) -> Data? { items[key] }
    /// See `CustomerSessionStore`. Always succeeds, unless `failSaves` is set: then it stores nothing and
    /// returns false, like a Keychain write that was refused.
    func save(_ data: Data, for key: String) -> Bool {
        if failSaves { return false }
        items[key] = data
        return true
    }
    /// See `CustomerSessionStore`.
    func delete(_ key: String) { items[key] = nil }
    /// When true, `save` fails.
    var failSaves = false
}

/// Messages `CustomerAccount` logged, in order.
private final class LogRecorder: @unchecked Sendable {
    /// Guards `messages`; the actor logs from its own executor.
    private let lock = NSLock()
    /// Recorded messages.
    private var recorded: [String] = []
    /// Appends `message`.
    func record(_ message: String) { lock.withLock { recorded.append(message) } }
    /// A snapshot of the recorded messages.
    var messages: [String] { lock.withLock { recorded } }
}

/// Scripted `CustomerHTTP`: answers by URL substring, records every request.
private final class FakeHTTP: CustomerHTTP, @unchecked Sendable {
    /// One scripted reply.
    enum Reply {
        /// A status and JSON body.
        case json(Int, [String: Any])
        /// A transport failure.
        case failure
    }
    /// Replies keyed by a substring of the URL; the first match wins.
    var replies: [(String, Reply)] = []
    /// Replies keyed by a substring of the request body, checked before `replies` (GraphQL mutations share a URL).
    var bodyReplies: [(String, Reply)] = []
    /// Requests received, in order.
    var requests: [URLRequest] = []
    /// Delay before replying, to let concurrent callers overlap.
    var delay: UInt64 = 0

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        requests.append(request)
        if delay > 0 { try await Task.sleep(nanoseconds: delay) }
        let url = request.url!.absoluteString
        let body = request.httpBody.map { String(bytes: $0, encoding: .utf8) ?? "" } ?? ""
        guard let reply = bodyReplies.first(where: { body.contains($0.0) })?.1
                ?? replies.first(where: { url.contains($0.0) })?.1
        else { return (404, Data()) }
        switch reply {
        case .json(let status, let body): return (status, try JSONSerialization.data(withJSONObject: body))
        case .failure: throw URLError(.notConnectedToInternet)
        }
    }

    /// Requests whose URL contains `fragment`.
    func requests(to fragment: String) -> [URLRequest] {
        requests.filter { $0.url!.absoluteString.contains(fragment) }
    }
}

/// Answers GraphQL requests from a fixed list, in order, with an optional `Retry-After`; used for the throttling
/// tests. The last answer repeats when the list runs out.
private final class SequenceHTTP: CustomerHTTP, @unchecked Sendable {
    /// One scripted answer.
    struct Answer {
        /// HTTP status.
        let status: Int
        /// JSON body.
        let body: [String: Any]
        /// Seconds from a `Retry-After` header, when the answer carries one.
        var retryAfter: TimeInterval?
    }
    /// The answers, consumed in order.
    var answers: [Answer] = []
    /// Requests made.
    private(set) var count = 0

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        let detailed = try await sendDetailed(request)
        return (detailed.status, detailed.body)
    }

    /// See `CustomerHTTP`.
    func sendDetailed(_ request: URLRequest) async throws -> CustomerHTTPReply {
        let answer = answers[min(count, answers.count - 1)]
        count += 1
        return CustomerHTTPReply(status: answer.status, body: try JSONSerialization.data(withJSONObject: answer.body),
                                 retryAfter: answer.retryAfter)
    }
}

/// Collects the delays the account asked to wait, instead of waiting.
private final class Sleeps: @unchecked Sendable {
    /// Guards `recorded`.
    private let lock = NSLock()
    /// The requested delays, in order.
    private var recorded: [TimeInterval] = []
    /// The requested delays so far.
    var seconds: [TimeInterval] { lock.withLock { recorded } }
    /// Records one delay and returns at once.
    func sleep(_ delay: TimeInterval) async { lock.withLock { recorded.append(delay) } }
}

/// `CustomerHTTP` that answers through `inner`, but once `hold(_:)` is armed it suspends the next request whose
/// URL contains the fragment until the test calls `release()`. This makes "sign out while a token request is in
/// flight" deterministic without sleeps: the test awaits `waitUntilHeld()`, acts, then releases.
private final class HeldHTTP: CustomerHTTP, @unchecked Sendable {
    /// Answers every request, including the held one once released.
    let inner: FakeHTTP
    /// Guards the fields below; `send` runs on the cooperative pool, the test on its own task.
    private let lock = NSLock()
    /// URL fragment of the next request to hold, or nil when nothing is armed.
    private var fragment: String?
    /// The held request's continuation, resumed by `release()`.
    private var held: CheckedContinuation<Void, Never>?
    /// Whether the armed request has arrived (so `waitUntilHeld` can return at once).
    private var arrived = false
    /// The test waiting in `waitUntilHeld`.
    private var arrivalWaiter: CheckedContinuation<Void, Never>?

    /// Wraps `inner`.
    init(_ inner: FakeHTTP) { self.inner = inner }

    /// Holds the next request whose URL contains `fragment`.
    func hold(_ fragment: String) {
        lock.withLock {
            self.fragment = fragment
            arrived = false
        }
    }

    /// Returns once the armed request is suspended in `send`.
    func waitUntilHeld() async {
        await withCheckedContinuation { (waiter: CheckedContinuation<Void, Never>) in
            let resumeNow = lock.withLock { () -> Bool in
                if arrived { return true }
                arrivalWaiter = waiter
                return false
            }
            if resumeNow { waiter.resume() }
        }
    }

    /// Lets the held request continue to `inner`.
    func release() {
        let continuation = lock.withLock { () -> CheckedContinuation<Void, Never>? in
            defer { held = nil }
            return held
        }
        continuation?.resume()
    }

    /// See `CustomerHTTP`. Suspends the armed request, then forwards to `inner`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        let url = request.url!.absoluteString
        let shouldHold = lock.withLock { () -> Bool in
            guard let fragment, url.contains(fragment) else { return false }
            self.fragment = nil
            return true
        }
        if shouldHold {
            await withCheckedContinuation { (continuation: CheckedContinuation<Void, Never>) in
                let waiter = lock.withLock { () -> CheckedContinuation<Void, Never>? in
                    held = continuation
                    arrived = true
                    defer { arrivalWaiter = nil }
                    return arrivalWaiter
                }
                waiter?.resume()
            }
        }
        return try await inner.send(request)
    }
}

/// Settings used by every test.
private let config = CustomerAccountConfig(
    shopId: "123", clientId: "client", storeDomain: "shop.myshopify.com", storefrontAccessToken: "sf",
    apiVersion: "2026-10", scopes: CustomerAccountConfig.defaultScopes)

/// A token response.
private func tokenReply(_ access: String, refresh: String? = "r1", id: String? = "id1", expiresIn: Int = 3600) -> FakeHTTP.Reply {
    var body: [String: Any] = ["access_token": access, "expires_in": expiresIn, "token_type": "bearer"]
    body["refresh_token"] = refresh
    body["id_token"] = id
    return .json(200, body)
}

/// A customer query response.
private let customerReply = FakeHTTP.Reply.json(200, ["data": ["customer": [
    "id": "gid://shopify/Customer/1", "firstName": "Ada", "lastName": "L",
    "emailAddress": ["emailAddress": "ada@example.com"]
]]])

/// Decoded form fields of a request body.
private func form(_ request: URLRequest) -> [String: String] {
    var components = URLComponents()
    components.percentEncodedQuery = String(data: request.httpBody!, encoding: .utf8)
    return Dictionary(uniqueKeysWithValues: components.queryItems!.map { ($0.name, $0.value ?? "") })
}

/// Decoded JSON body of a request.
private func jsonBody(_ request: URLRequest) -> [String: Any] {
    try! JSONSerialization.jsonObject(with: request.httpBody!) as! [String: Any]
}

/// A mutable clock shared with the actor.
private final class Clock: @unchecked Sendable {
    /// Current time.
    var now = Date(timeIntervalSince1970: 1_000_000)
}

/// PKCE, authorize URL, callback parsing, settings validation and form encoding.
final class CustomerAuthTests: XCTestCase {
    func testChallengeIsBase64URLSHA256() {
        // Expected value computed independently with Node's crypto (sha256, base64url).
        XCTAssertEqual(CustomerAuth.challenge(for: "dBjftJeZ4CVP-mJ92K9DAUv7ZKC0J_ZRZNaUuj-_HyVFBRvuR6uCx3nV6sRzD4n4"),
                       "YW2TBBN8MmICOS-n4uJExqkAnsbORpCqrU2CQN7z6Ng")
    }

    func testAttemptBuildsAuthorizeURL() {
        let attempt = CustomerAuth.attempt(shopId: "123", clientId: "client", scope: "openid email")
        let items = URLComponents(url: attempt.url, resolvingAgainstBaseURL: false)!.queryItems!
        let value = { (name: String) in items.first { $0.name == name }?.value }
        XCTAssertEqual(attempt.url.host, "shopify.com")
        XCTAssertEqual(attempt.url.path, "/authentication/123/oauth/authorize")
        XCTAssertEqual(value("redirect_uri"), "shop.123.app://callback")
        XCTAssertEqual(value("code_challenge"), CustomerAuth.challenge(for: attempt.verifier))
        XCTAssertEqual(value("code_challenge_method"), "S256")
        XCTAssertEqual(value("state"), attempt.state)
        XCTAssertEqual(value("scope"), "openid email")
        XCTAssertGreaterThanOrEqual(attempt.verifier.count, 43)
    }

    func testAttemptAddsLoginHintAndLocaleOnlyWhenGiven() {
        let plain = CustomerAuth.attempt(shopId: "123", clientId: "client", scope: "openid")
        let plainItems = URLComponents(url: plain.url, resolvingAgainstBaseURL: false)!.queryItems!
        XCTAssertNil(plainItems.first { $0.name == "login_hint" })
        XCTAssertNil(plainItems.first { $0.name == "locale" })
        let hinted = CustomerAuth.attempt(shopId: "123", clientId: "client", scope: "openid",
                                          loginHint: "ada@example.com", locale: "fr-CA")
        let items = URLComponents(url: hinted.url, resolvingAgainstBaseURL: false)!.queryItems!
        XCTAssertEqual(items.first { $0.name == "login_hint" }?.value, "ada@example.com")
        XCTAssertEqual(items.first { $0.name == "locale" }?.value, "fr-CA")
    }

    func testPlusInLoginHintIsPercentEncodedSoShopifyDoesNotReadItAsASpace() {
        let attempt = CustomerAuth.attempt(shopId: "123", clientId: "c", scope: "openid",
                                           loginHint: "ada+shop@example.com")

        XCTAssertTrue(attempt.url.absoluteString.contains("login_hint=ada%2Bshop@example.com")
                      || attempt.url.absoluteString.contains("login_hint=ada%2Bshop%40example.com"),
                      attempt.url.absoluteString)
        XCTAssertFalse(attempt.url.absoluteString.contains("+"))
    }

    func testSignInHintsAreValidatedAndTrimmed() throws {
        let trimmed = try CustomerAuth.signInHints(loginHint: "  ada@example.com ", locale: " fr-CA ")
        XCTAssertEqual(trimmed.loginHint, "ada@example.com")
        XCTAssertEqual(trimmed.locale, "fr-CA")
        let none = try CustomerAuth.signInHints(loginHint: nil, locale: "  ")
        XCTAssertNil(none.loginHint)
        XCTAssertNil(none.locale)
        for bad in ["not-an-email", "a b@c.com", "ada@exa mple.com", String(repeating: "a", count: 250) + "@x.co"] {
            XCTAssertThrowsError(try CustomerAuth.signInHints(loginHint: bad, locale: nil)) {
                XCTAssertEqual(($0 as? CustomerAuth.Failure)?.code, "INVALID_OPTIONS")
            }
        }
        for bad in ["fr_CA", "en US", "x", "fr-", "<script>"] {
            XCTAssertThrowsError(try CustomerAuth.signInHints(loginHint: nil, locale: bad)) {
                XCTAssertEqual(($0 as? CustomerAuth.Failure)?.code, "INVALID_OPTIONS")
            }
        }
    }

    func testSignInHintsRejectNonStringValuesAndTreatNullAsAbsent() throws {
        for bad: Any in [5, true, ["a"], 1.5] {
            XCTAssertThrowsError(try CustomerAuth.signInHints(loginHint: bad, locale: nil)) {
                XCTAssertEqual(($0 as? CustomerAuth.Failure)?.code, "INVALID_OPTIONS")
            }
            XCTAssertThrowsError(try CustomerAuth.signInHints(loginHint: nil, locale: bad)) {
                XCTAssertEqual(($0 as? CustomerAuth.Failure)?.code, "INVALID_OPTIONS")
            }
        }
        let none = try CustomerAuth.signInHints(loginHint: NSNull(), locale: NSNull())
        XCTAssertNil(none.loginHint)
        XCTAssertNil(none.locale)
    }

    func testCallbackParsing() {
        let valid = URL(string: "shop.123.app://callback?code=abc&state=s1")!
        XCTAssertEqual(try CustomerAuth.code(from: valid, state: "s1").get(), "abc")
        let error = URL(string: "shop.123.app://callback?error=access_denied&error_description=no&state=s1")!
        XCTAssertEqual(failureCode(CustomerAuth.code(from: error, state: "s1")), "SIGN_IN_FAILED")
        XCTAssertEqual(failureCode(CustomerAuth.code(from: valid, state: "other")), "SIGN_IN_FAILED")
        // A forged error (no state, or another sign-in's) is not believed, and its text never reaches the app.
        let forged = URL(string: "shop.123.app://callback?error=evil&error_description=call+me")!
        if case .failure(let failure) = CustomerAuth.code(from: forged, state: "s1") {
            XCTAssertEqual(failure.message, "state mismatch")
        } else {
            XCTFail("a callback without the sign-in's state must fail")
        }
        let noCode = URL(string: "shop.123.app://callback?state=s1")!
        XCTAssertEqual(failureCode(CustomerAuth.code(from: noCode, state: "s1")), "SIGN_IN_FAILED")
    }

    /// The failure code of a result, or nil on success.
    private func failureCode(_ result: Result<String, CustomerAuth.Failure>) -> String? {
        if case .failure(let failure) = result { return failure.code }
        return nil
    }

    func testConfigValidation() {
        let good: [String: Any] = ["shopId": "123", "clientId": "c", "storeDomain": "s.myshopify.com",
                                   "storefrontAccessToken": "t"]
        let parsed = try? CustomerAccountConfig.parse(good).get()
        XCTAssertEqual(parsed?.apiVersion, CustomerAccountConfig.defaultAPIVersion)
        XCTAssertEqual(parsed?.storageKey, "123:c")
        for (key, bad) in [("shopId", "12a"), ("storeDomain", "https://s.myshopify.com"), ("clientId", " ")] {
            var options = good
            options[key] = bad
            if case .success = CustomerAccountConfig.parse(options) { XCTFail("\(key)=\(bad) accepted") }
        }
    }

    func testFormBodyEscapesPlusAndEquals() {
        let body = String(data: CustomerAccount.formBody(["b": "x+y=z", "a": "1 2"]), encoding: .utf8)
        XCTAssertEqual(body, "a=1%202&b=x%2By%3Dz")
    }
}

/// The session actor: sign-in completion, storage, refresh, expiry, cart attach and sign-out.
final class CustomerAccountTests: XCTestCase {
    /// Stored blobs.
    private var store: MemoryStore!
    /// Scripted network.
    private var http: FakeHTTP!
    /// Clock read by the account.
    private var clock: Clock!
    /// How often `onExpired` ran.
    private var expiredCount = 0
    /// What the account logged.
    private var log: LogRecorder!

    /// Fresh fakes for each test.
    override func setUp() {
        store = MemoryStore()
        http = FakeHTTP()
        clock = Clock()
        expiredCount = 0
        log = LogRecorder()
    }

    /// A fresh account over the shared fakes; `transport` replaces `http` (for example a `HeldHTTP` around it).
    private func makeAccount(transport: CustomerHTTP? = nil, sleeps: Sleeps? = nil) -> CustomerAccount {
        let clock = clock!
        let log = log!
        return CustomerAccount(config: config, store: store, http: transport ?? http, now: { clock.now },
                               onExpired: { [unowned self] in self.expiredCount += 1 },
                               log: { log.record($0) },
                               sleep: { await sleeps?.sleep($0) })
    }

    /// An account that has completed sign-in with access token `a1`.
    private func signedIn(transport: CustomerHTTP? = nil) async throws -> CustomerAccount {
        http.replies = [("/oauth/token", tokenReply("a1")), ("/account/customer/api/", customerReply)]
        let account = makeAccount(transport: transport)
        _ = try await account.completeSignIn(code: "code", verifier: "verifier")
        http.requests = []
        return account
    }

    func testSignInExchangesCodeStoresSessionAndReturnsCustomerWithoutTokens() async throws {
        http.replies = [("/oauth/token", tokenReply("a1")), ("/account/customer/api/", customerReply)]
        let payload = try await makeAccount().completeSignIn(code: "code", verifier: "verifier")

        let token = form(http.requests(to: "/oauth/token")[0])
        XCTAssertEqual([token["grant_type"], token["code_verifier"]], ["authorization_code", "verifier"])
        XCTAssertEqual(token["redirect_uri"], "shop.123.app://callback")
        XCTAssertEqual(http.requests(to: "/account/customer/api/2026-10/graphql")[0]
            .value(forHTTPHeaderField: "Authorization"), "a1")
        XCTAssertEqual(payload["signedIn"] as? Bool, true)
        XCTAssertEqual((payload["customer"] as? [String: Any])?["email"] as? String, "ada@example.com")
        XCTAssertEqual(payload["expiresAt"] as? Double, (clock.now.timeIntervalSince1970 + 3600) * 1000)
        XCTAssertFalse("\(payload)".contains("a1"), "tokens must not reach JavaScript")
        // The session is stored with its store domain (see StoreDomainTests).
        let blob = try XCTUnwrap(store.items["123:client"])
        XCTAssertEqual(try JSONDecoder().decode(StoredCustomerSession.self, from: blob).storeDomain, "shop.myshopify.com")
    }

    func testSessionSurvivesANewAccountInstance() async throws {
        _ = try await signedIn()
        let reloaded = makeAccount()
        let payload = await reloaded.sessionPayload()
        XCTAssertEqual(payload["signedIn"] as? Bool, true)
        let idToken = await reloaded.stored?.idToken
        XCTAssertEqual(idToken, "id1")
    }

    func testFailedCustomerQueryStoresNothing() async {
        http.replies = [("/oauth/token", tokenReply("a1")), ("/account/customer/api/", .json(500, [:]))]
        do {
            _ = try await makeAccount().completeSignIn(code: "c", verifier: "v")
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "REQUEST_FAILED")
        }
        XCTAssertTrue(store.items.isEmpty)
    }

    func testFreshTokenIsUsedWithoutRefresh() async throws {
        let account = try await signedIn()
        clock.now += 3600 - CustomerAccount.refreshMargin - 1
        let token = try await account.validAccessToken()
        XCTAssertEqual(token, "a1")
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testNearExpiryRefreshesOnceForConcurrentCallersAndKeepsIdToken() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", tokenReply("a2", refresh: "r2", id: nil))]
        http.delay = 50_000_000
        clock.now += 3600 - 60
        async let first = account.validAccessToken()
        async let second = account.validAccessToken()
        let tokens = try await [first, second]
        XCTAssertEqual(tokens, ["a2", "a2"])
        XCTAssertEqual(http.requests(to: "/oauth/token").count, 1)
        XCTAssertEqual(form(http.requests[0])["refresh_token"], "r1")
        let stored = await account.stored
        XCTAssertEqual(stored?.refreshToken, "r2")
        XCTAssertEqual(stored?.idToken, "id1", "refresh responses carry no ID token; keep the sign-in one")
    }

    func testRefusedRefreshDeletesSessionAndReportsExpired() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", .json(400, ["error": "invalid_grant"]))]
        clock.now += 7200
        do {
            _ = try await account.validAccessToken()
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "SESSION_EXPIRED")
        }
        let remaining = await account.stored
        XCTAssertNil(remaining)
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertEqual(expiredCount, 1)
    }

    func testCustomerApiRefreshesOnceAfter401AndSendsTheQueryAgain() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", tokenReply("a2", refresh: "r2", id: nil)),
                        ("/account/customer/api/", .json(401, [:]))]
        do {
            _ = try await account.customerApi(query: "{ x }", variables: [:])
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "REQUEST_FAILED")
        }
        XCTAssertEqual(http.requests(to: "/oauth/token").count, 1)
        let calls = http.requests(to: "/account/customer/api/")
        XCTAssertEqual(calls.map { $0.value(forHTTPHeaderField: "Authorization") }, ["a1", "a2"])
        let stored = await account.stored
        XCTAssertEqual(stored?.refreshToken, "r2")
    }

    func testCustomerApiRefreshesAfter401EvenWhenTheBodyHoldsGraphQlErrors() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", tokenReply("a2", refresh: "r2", id: nil)),
                        ("/account/customer/api/", .json(401, ["errors": [["message": "Unauthorized"]]]))]
        do {
            _ = try await account.customerApi(query: "{ x }", variables: [:])
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.status, 401)
        }
        XCTAssertEqual(http.requests(to: "/oauth/token").count, 1, "the 401 must refresh whatever its body says")
        let calls = http.requests(to: "/account/customer/api/")
        XCTAssertEqual(calls.map { $0.value(forHTTPHeaderField: "Authorization") }, ["a1", "a2"])
    }

    func testCustomerApiExpiresTheSessionWhenTheRefreshAfter401IsRefused() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", .json(400, ["error": "invalid_grant"])),
                        ("/account/customer/api/", .json(401, [:]))]
        do {
            _ = try await account.customerApi(query: "{ x }", variables: [:])
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "SESSION_EXPIRED")
        }
        let remaining = await account.stored
        XCTAssertNil(remaining)
        XCTAssertEqual(expiredCount, 1)
        XCTAssertEqual(http.requests(to: "/account/customer/api/").count, 1)
    }

    func testNetworkFailureDuringRefreshKeepsSession() async throws {
        let account = try await signedIn()
        http.replies = [("/oauth/token", .failure)]
        clock.now += 7200
        do {
            _ = try await account.validAccessToken()
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "REQUEST_FAILED")
        }
        let kept = await account.stored
        XCTAssertNotNil(kept)
        XCTAssertEqual(expiredCount, 0)
    }

    func testAttachSendsTokenToStorefrontAndReturnsCheckoutUrl() async throws {
        let account = try await signedIn()
        http.replies = [("/api/2026-10/graphql.json", .json(200, ["data": ["cartBuyerIdentityUpdate": [
            "cart": ["id": "gid://shopify/Cart/1", "checkoutUrl": "https://shop/cart/c/1?key=k",
                     "buyerIdentity": ["customer": ["id": "gid://shopify/Customer/1"]]],
            "userErrors": []
        ]]]))]
        let result = try await account.attach(cartId: "gid://shopify/Cart/1")
        XCTAssertEqual(result["checkoutUrl"] as? String, "https://shop/cart/c/1?key=k")
        XCTAssertEqual(result["customerId"] as? String, "gid://shopify/Customer/1")
        let request = http.requests[0]
        XCTAssertEqual(request.url?.host, "shop.myshopify.com")
        XCTAssertEqual(request.value(forHTTPHeaderField: "X-Shopify-Storefront-Access-Token"), "sf")
        let variables = jsonBody(request)["variables"] as! [String: Any]
        XCTAssertEqual((variables["buyerIdentity"] as! [String: Any])["customerAccessToken"] as? String, "a1")
        XCTAssertNil((variables["buyerIdentity"] as! [String: Any])["email"], "an attach leaves the email alone")
    }

    func testAttachReportsUserErrorsAndSignedOutState() async throws {
        do {
            _ = try await makeAccount().attach(cartId: "x")
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "NOT_SIGNED_IN")
        }
        let account = try await signedIn()
        http.replies = [("graphql.json", .json(200, ["data": ["cartBuyerIdentityUpdate": [
            "cart": NSNull(), "userErrors": [["message": "The specified cart does not exist."]]
        ]]]))]
        do {
            _ = try await account.attach(cartId: "x")
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "CART_UPDATE_FAILED")
        }
    }

    func testSignOutDetachesCartLogsOutAndDeletesEvenWhenOffline() async throws {
        let account = try await signedIn()
        http.replies = [("graphql.json", .failure), ("/logout", .failure)]
        let hadSession = await account.signOut(cartId: "gid://shopify/Cart/1")
        XCTAssertTrue(hadSession)
        let variables = jsonBody(http.requests(to: "graphql.json")[0])["variables"] as! [String: Any]
        let detach = variables["buyerIdentity"] as! [String: Any]
        XCTAssertTrue(detach["customerAccessToken"] is NSNull)
        XCTAssertTrue(detach["email"] is NSNull, "the detach also clears the email Shopify copied onto the cart")
        XCTAssertTrue(detach["phone"] is NSNull, "the detach also clears the phone")
        let logout = URLComponents(url: http.requests(to: "/logout")[0].url!, resolvingAgainstBaseURL: false)!
        XCTAssertEqual(logout.path, "/authentication/123/logout")
        XCTAssertEqual(logout.queryItems?.first { $0.name == "id_token_hint" }?.value, "id1")
        let remaining = await account.stored
        XCTAssertNil(remaining)
        XCTAssertTrue(store.items.isEmpty)
        let again = await account.signOut(cartId: nil)
        XCTAssertFalse(again)
    }

    func testSignOutRemovesDeliveryAddressesTheDetachLeft() async throws {
        let account = try await signedIn()
        http.bodyReplies = [
            ("cartBuyerIdentityUpdate", .json(200, ["data": ["cartBuyerIdentityUpdate": [
                "cart": ["id": "gid://shopify/Cart/1", "checkoutUrl": "https://shop/cart/c/1",
                         "buyerIdentity": ["customer": NSNull()],
                         "delivery": ["addresses": [["id": "gid://shopify/CartSelectableAddress/a"]]]],
                "userErrors": []
            ]]])),
            ("cartDeliveryAddressesRemove", .json(200, ["data": ["cartDeliveryAddressesRemove": [
                "cart": ["id": "gid://shopify/Cart/1"], "userErrors": []
            ]]]))
        ]
        http.replies = [("/logout", .json(200, [:]))]
        _ = await account.signOut(cartId: "gid://shopify/Cart/1")
        let graphQL = http.requests(to: "graphql.json")
        XCTAssertEqual(graphQL.count, 2)
        let variables = jsonBody(graphQL[1])["variables"] as! [String: Any]
        XCTAssertEqual(variables["cartId"] as? String, "gid://shopify/Cart/1")
        XCTAssertEqual(variables["addressIds"] as? [String], ["gid://shopify/CartSelectableAddress/a"])
    }

    func testSignOutWithoutSessionStillCleansTheCart() async {
        let account = makeAccount()
        http.bodyReplies = [("cartBuyerIdentityUpdate", .json(200, ["data": ["cartBuyerIdentityUpdate": [
            "cart": ["id": "gid://shopify/Cart/1", "checkoutUrl": "https://shop/cart/c/1",
                     "delivery": ["addresses": []]],
            "userErrors": []
        ]]]))]
        let hadSession = await account.signOut(cartId: "gid://shopify/Cart/1")
        XCTAssertFalse(hadSession)
        XCTAssertEqual(http.requests(to: "graphql.json").count, 1)
        XCTAssertTrue(http.requests(to: "/logout").isEmpty)
    }

    func testUndecodableStoredBlobIsDeleted() async {
        store.items["123:client"] = Data("not json".utf8)
        let account = makeAccount()
        let payload = await account.sessionPayload()
        XCTAssertEqual(payload["signedIn"] as? Bool, false)
        XCTAssertTrue(store.items.isEmpty)
    }
}

/// Races with sign-out (through `HeldHTTP`), which refresh statuses expire the session, and a refused store write.
/// An extension only to keep each type body within SwiftLint's length limit; it shares the class's fakes.
extension CustomerAccountTests {
    /// The `CustomerAuth.Failure` code `body` throws, or nil when it returns.
    private func failureCode<T>(_ body: () async throws -> T) async -> String? {
        do {
            _ = try await body()
            return nil
        } catch {
            return (error as? CustomerAuth.Failure)?.code ?? "\(error)"
        }
    }

    func testSignOutDuringHeldRefreshLeavesNoSession() async throws {
        let held = HeldHTTP(http)
        let account = try await signedIn(transport: held)
        http.replies = [("/oauth/token", tokenReply("a2", refresh: "r2")), ("/logout", .json(200, [:]))]
        clock.now += 7200
        held.hold("/oauth/token")
        let attach = Task { await self.failureCode { try await account.attach(cartId: "gid://shopify/Cart/1") } }
        await held.waitUntilHeld()
        // Joins the held refresh, or (if it runs after the sign-out) finds no session: NOT_SIGNED_IN either way.
        let waiter = Task { await self.failureCode { try await account.validAccessToken() } }
        let hadSession = await account.signOut(cartId: nil)
        held.release()
        let attachCode = await attach.value
        let waiterCode = await waiter.value

        XCTAssertTrue(hadSession)
        XCTAssertEqual(attachCode, "NOT_SIGNED_IN")
        XCTAssertEqual(waiterCode, "NOT_SIGNED_IN")
        let remaining = await account.stored
        XCTAssertNil(remaining, "a refresh answered after sign-out must not restore the session")
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertEqual(expiredCount, 0)
        XCTAssertTrue(http.requests(to: "graphql.json").isEmpty, "the stale token must not reach the cart")
    }

    func testSignOutDuringHeldAttachRemovesTheCustomerFromTheCartAgain() async throws {
        let held = HeldHTTP(http)
        let account = try await signedIn(transport: held)
        http.replies = [("/api/2026-10/graphql.json", .json(200, ["data": ["cartBuyerIdentityUpdate": [
            "cart": ["id": "gid://shopify/Cart/1", "checkoutUrl": "https://shop/cart/c/1?key=k",
                     "buyerIdentity": ["customer": ["id": "gid://shopify/Customer/1"]]],
            "userErrors": []
        ]]])), ("/logout", .json(200, [:]))]
        held.hold("graphql.json")
        let attach = Task { await self.failureCode { try await account.attach(cartId: "gid://shopify/Cart/1") } }
        await held.waitUntilHeld()
        let hadSession = await account.signOut(cartId: nil)
        held.release()
        let code = await attach.value

        XCTAssertTrue(hadSession)
        XCTAssertEqual(code, "NOT_SIGNED_IN")
        let cartRequests = http.requests(to: "graphql.json")
        XCTAssertEqual(cartRequests.count, 2, "the attach, then a detach once the sign-out was noticed")
        let detach = (jsonBody(cartRequests[1])["variables"] as! [String: Any])["buyerIdentity"] as! [String: Any]
        XCTAssertTrue(detach["customerAccessToken"] is NSNull)
    }

    func testRetiredAccountNeverWritesTheStoreExpiresOrSignsIn() async throws {
        let account = try await signedIn()
        let saved = store.items
        account.retire()
        http.replies = [("/oauth/token", .json(401, [:]))]
        clock.now += 7200
        let refreshCode = await failureCode { try await account.validAccessToken() }
        let signInCode = await failureCode { try await account.completeSignIn(code: "c", verifier: "v") }
        _ = await account.signOut(cartId: nil)

        XCTAssertEqual(refreshCode, "NOT_SIGNED_IN", "a refresh in flight on a retired account is superseded")
        XCTAssertEqual(signInCode, "NOT_SIGNED_IN")
        XCTAssertEqual(store.items, saved, "a retired account must leave the shared Keychain item alone")
        XCTAssertEqual(expiredCount, 0)
    }

    func testRetiredAccountsHeldRefreshCannotWriteTheSessionBackAfterTheReplacementSignedOut() async throws {
        let held = HeldHTTP(http)
        let old = try await signedIn(transport: held)
        let replacement = makeAccount()
        http.replies = [("/oauth/token", tokenReply("a2", refresh: "r2"))]
        clock.now += 7200
        held.hold("/oauth/token")
        let refresh = Task { await self.failureCode { try await old.validAccessToken() } }
        await held.waitUntilHeld()
        old.retire()
        let hadSession = await replacement.signOut(cartId: nil)
        held.release()
        let code = await refresh.value

        XCTAssertTrue(hadSession)
        XCTAssertEqual(code, "NOT_SIGNED_IN")
        XCTAssertTrue(store.items.isEmpty, "the retired account's refresh must not restore the signed-out session")
        XCTAssertEqual(expiredCount, 0)
    }

    func testSignOutDuringHeldSignInLeavesNoSession() async {
        let held = HeldHTTP(http)
        let account = makeAccount(transport: held)
        http.replies = [("/oauth/token", tokenReply("a1")), ("/account/customer/api/", customerReply)]
        held.hold("/oauth/token")
        let signIn = Task { await self.failureCode { try await account.completeSignIn(code: "c", verifier: "v") } }
        await held.waitUntilHeld()
        let hadSession = await account.signOut(cartId: nil)
        held.release()
        let signInCode = await signIn.value

        XCTAssertFalse(hadSession)
        XCTAssertEqual(signInCode, "NOT_SIGNED_IN")
        let remaining = await account.stored
        XCTAssertNil(remaining, "a sign-in completed after sign-out must not store a session")
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertEqual(expiredCount, 0)
    }

    /// Signs in, answers the refresh with `status`, and returns the failure code of `validAccessToken`.
    private func refreshCode(status: Int) async throws -> (account: CustomerAccount, code: String?) {
        let account = try await signedIn()
        http.replies = [("/oauth/token", .json(status, ["error": "whatever"]))]
        clock.now += 7200
        return (account, await failureCode { try await account.validAccessToken() })
    }

    func testRateLimitedRefreshKeepsSession() async throws {
        let (account, code) = try await refreshCode(status: 429)
        XCTAssertEqual(code, "REQUEST_FAILED")
        let kept = await account.stored
        XCTAssertNotNil(kept)
        XCTAssertNotNil(store.items["123:client"])
        XCTAssertEqual(expiredCount, 0)
    }

    func testTimeoutStatusRefreshKeepsSession() async throws {
        let (account, code) = try await refreshCode(status: 408)
        XCTAssertEqual(code, "REQUEST_FAILED")
        let kept = await account.stored
        XCTAssertNotNil(kept)
        XCTAssertNotNil(store.items["123:client"])
        XCTAssertEqual(expiredCount, 0)
    }

    func testFailedStoreSaveKeepsSessionInMemory() async throws {
        store.failSaves = true
        let account = try await signedIn()
        let payload = await account.sessionPayload()
        XCTAssertEqual(payload["signedIn"] as? Bool, true, "sign-in still resolves when the Keychain write fails")
        let token = try await account.validAccessToken()
        XCTAssertEqual(token, "a1")
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertEqual(log.messages.count, 1)
        for secret in ["a1", "r1", "id1", "ada@example.com", "Ada", "Customer/1"] {
            XCTAssertFalse(log.messages.joined().contains(secret), "the log must not carry \(secret)")
        }
        let reloaded = await makeAccount().sessionPayload()
        XCTAssertEqual(reloaded["signedIn"] as? Bool, false, "nothing was persisted, so a restart is signed out")
    }

    func testUnauthorizedRefreshExpires() async throws {
        let (account, code) = try await refreshCode(status: 401)
        XCTAssertEqual(code, "SESSION_EXPIRED")
        let remaining = await account.stored
        XCTAssertNil(remaining)
        XCTAssertTrue(store.items.isEmpty)
        XCTAssertEqual(expiredCount, 1)
    }
}

/// Throttling: HTTP 429 with `Retry-After` and cost-throttled answers are retried twice, other failures are not.
/// An extension only to keep each type body within SwiftLint's length limit; it shares the class's fakes.
extension CustomerAccountTests {
    /// What `throttledAccount` builds: the account under test, its fake transport and the recorded delays.
    private struct ThrottledSetup {
        /// A signed-in account that uses `transport` and `sleeps`.
        let account: CustomerAccount
        /// The fake transport answering with the given answers.
        let transport: SequenceHTTP
        /// The delays the account asked to wait.
        let sleeps: Sleeps
    }

    /// A signed-in account over `answers`, with the delays it asks for recorded in `sleeps`.
    private func throttledAccount(_ answers: [SequenceHTTP.Answer]) async throws -> ThrottledSetup {
        _ = try await signedIn()
        let transport = SequenceHTTP()
        transport.answers = answers
        let sleeps = Sleeps()
        return ThrottledSetup(account: makeAccount(transport: transport, sleeps: sleeps), transport: transport, sleeps: sleeps)
    }

    /// A GraphQL success answer.
    private var okAnswer: SequenceHTTP.Answer { .init(status: 200, body: ["data": ["customer": ["id": "x"]]]) }
    /// A cost-throttled answer: HTTP 200 with a THROTTLED error.
    private var costThrottled: SequenceHTTP.Answer {
        .init(status: 200, body: ["errors": [["message": "Throttled", "extensions": ["code": "THROTTLED"]]]])
    }

    func testCustomerApiRetriesAfterHttp429HonouringRetryAfter() async throws {
        let setup = try await throttledAccount(
            [.init(status: 429, body: [:], retryAfter: 3), okAnswer])
        let data = try await setup.account.customerApi(query: "{ x }", variables: [:])
        XCTAssertNotNil(data["customer"])
        XCTAssertEqual(setup.transport.count, 2)
        XCTAssertEqual(setup.sleeps.seconds, [3])
    }

    func testRetryAfterIsCappedAtTenSecondsAndDefaultsToOneSecond() async throws {
        let capped = try await throttledAccount([.init(status: 429, body: [:], retryAfter: 60), okAnswer])
        _ = try await capped.account.customerApi(query: "{ x }", variables: [:])
        XCTAssertEqual(capped.sleeps.seconds, [10])
        for unsafe in [-5, .nan, .infinity] {
            let unsafeSetup = try await throttledAccount([.init(status: 429, body: [:], retryAfter: unsafe), okAnswer])
            _ = try await unsafeSetup.account.customerApi(query: "{ x }", variables: [:])
            XCTAssertEqual(unsafeSetup.sleeps.seconds, [1], "Retry-After \(unsafe) falls back to the back-off")
        }
        let plain = try await throttledAccount([.init(status: 429, body: [:]), okAnswer])
        _ = try await plain.account.customerApi(query: "{ x }", variables: [:])
        XCTAssertEqual(plain.sleeps.seconds, [1])
    }

    func testRetryAfterHeaderIsParsedToFiniteNonNegativeSecondsOnly() {
        XCTAssertEqual(URLSessionCustomerHTTP.retryAfter(header: "5"), 5)
        XCTAssertEqual(URLSessionCustomerHTTP.retryAfter(header: " 3 "), 3)
        XCTAssertEqual(URLSessionCustomerHTTP.retryAfter(header: "0"), 0)
        for bad in ["-5", "nan", "NaN", "inf", "-inf", "Wed, 21 Oct 2026 07:28:00 GMT", "", "abc"] {
            XCTAssertNil(URLSessionCustomerHTTP.retryAfter(header: bad), bad)
        }
        XCTAssertNil(URLSessionCustomerHTTP.retryAfter(header: nil))
    }

    func testSleepNanosecondsNeverTrap() {
        XCTAssertEqual(CustomerAccount.nanoseconds(2), 2_000_000_000)
        XCTAssertEqual(CustomerAccount.nanoseconds(-1), 0)
        XCTAssertEqual(CustomerAccount.nanoseconds(.nan), 0)
        XCTAssertEqual(CustomerAccount.nanoseconds(.infinity), UInt64(10) * 1_000_000_000)
        XCTAssertEqual(CustomerAccount.nanoseconds(1e300), UInt64(10) * 1_000_000_000)
    }

    func testCustomerApiRetriesACostThrottledAnswerWithGrowingDelays() async throws {
        let setup = try await throttledAccount([costThrottled, costThrottled, okAnswer])
        _ = try await setup.account.customerApi(query: "{ x }", variables: [:])
        XCTAssertEqual(setup.transport.count, 3)
        XCTAssertEqual(setup.sleeps.seconds, [1, 2])
    }

    func testCustomerApiGivesUpAfterTwoRetriesWithREQUEST_FAILED() async throws {
        let setup = try await throttledAccount([costThrottled])
        do {
            _ = try await setup.account.customerApi(query: "{ x }", variables: [:])
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "REQUEST_FAILED")
        }
        XCTAssertEqual(setup.transport.count, 3)
        XCTAssertEqual(setup.sleeps.seconds, [1, 2])
    }

    func testOtherGraphQLErrorsAreNotRetried() async throws {
        let setup = try await throttledAccount(
            [.init(status: 200, body: ["errors": [["message": "bad", "extensions": ["code": "ACCESS_DENIED"]]]])])
        do {
            _ = try await setup.account.customerApi(query: "{ x }", variables: [:])
            XCTFail("expected failure")
        } catch {
            XCTAssertEqual((error as? CustomerAuth.Failure)?.code, "REQUEST_FAILED")
        }
        XCTAssertEqual(setup.transport.count, 1)
        XCTAssertTrue(setup.sleeps.seconds.isEmpty)
    }
}

/// The synchronous signed-in customer lookup `presentCart` uses.
extension CustomerAccountTests {
    func testSignedInCustomerIDFollowsTheSession() async throws {
        XCTAssertNil(makeAccount().signedInCustomerID)
        let account = try await signedIn()
        let stored = await account.stored
        XCTAssertNotNil(account.signedInCustomerID)
        XCTAssertEqual(account.signedInCustomerID, stored?.customer.id)
        XCTAssertEqual(makeAccount().signedInCustomerID, stored?.customer.id, "loaded from the store")

        _ = await account.signOut(cartId: nil)

        XCTAssertNil(account.signedInCustomerID)
    }

    func testARetiredAccountReportsNoSignedInCustomer() async throws {
        let account = try await signedIn()

        account.retire()

        XCTAssertNil(account.signedInCustomerID)
    }
}

// swiftlint:enable force_cast force_unwrapping force_try implicitly_unwrapped_optional unowned_variable_capture file_length
