import Foundation

/// The signed-in customer's session: sign-in completion, storage, refresh, cart attach and sign-out.
///
/// Every request is made here, natively: Shopify's token and logout endpoints reject the app web view's origin
/// (CORS), as the Phase 1 spike observed. The session is loaded from the store when the account is created, so it
/// survives app restarts.
///
/// Concurrency: the actor protects its state between awaits only. Actors are reentrant, so another call
/// (typically `signOut`) can run while a request is in flight. `generation` makes the outcome safe: every save and
/// clear bumps it, and `signOut` clears before its first await. `completeSignIn` and a refresh note it before their
/// requests; when it has changed by the time the network answers (or fails), they store nothing, never expire the
/// session or call `onExpired`, and fail `NOT_SIGNED_IN`. So a sign-out always wins over a sign-in or refresh in
/// flight, and an old refresh never overwrites a session saved meanwhile (that refresh also fails `NOT_SIGNED_IN`).
/// `attach` checks, after its cart request succeeds, that the same customer is still signed in; if not (a sign-out
/// ran meanwhile) it removes the customer from the cart again and fails `NOT_SIGNED_IN`. The cart request itself
/// cannot be cancelled, so the customer is on the cart for a moment. When the cart request fails, `attach` throws
/// that error without removing anything, although Shopify may have applied the change. Android's synchronized
/// `CustomerAccount` runs the two one after the other.
///
/// Refresh: an access token expiring within `refreshMargin` is refreshed before use; concurrent callers share one
/// refresh. Only an HTTP 400 or 401 reply (whatever the error body) means Shopify refused the refresh token: the
/// session is deleted, `onExpired` runs and the call fails `SESSION_EXPIRED`. A transport failure or any other
/// non-2xx (408, 429, 5xx ...) fails `REQUEST_FAILED` with the status in the message and keeps the session.
///
/// Retirement: `retire()` ends an account for good (used when `configureCustomerAccounts` replaces it with one for
/// different settings). A retired account never saves, clears or deletes the stored session and never calls
/// `onExpired`, and a sign-in or refresh in flight on it fails `NOT_SIGNED_IN`, so it cannot undo a sign-out made
/// through its replacement or write back a session the replacement does not know about. An `attach` already waiting
/// on its cart request is not stopped: its session check cannot see a sign-out made through the replacement.
///
/// Storage: when `store.save` reports a failure, the session is kept in memory, so the sign-in or refresh still
/// succeeds but does not survive an app restart; the failure is logged through `log` without any values.
actor CustomerAccount {
    /// Settings this account was created with.
    let config: CustomerAccountConfig
    /// Where the session is persisted.
    private let store: CustomerSessionStore
    /// Network transport.
    private let http: CustomerHTTP
    /// Waits between throttled retries; replaced in tests so they do not wait.
    private let sleep: @Sendable (TimeInterval) async -> Void
    /// Clock, injectable for tests.
    private let now: @Sendable () -> Date
    /// Called (on this actor) after a refused refresh deleted the session. Never called for a refresh that a
    /// sign-out or a new sign-in overtook.
    private let onExpired: @Sendable () -> Void
    /// Receives value-free diagnostics (today only "session not persisted"); defaults to `CustomerLog`.
    private let log: @Sendable (String) -> Void
    /// The current session, mirrored to `store` (memory only when the store refused the write).
    private(set) var stored: StoredCustomerSession? {
        didSet { customerIDMirror.set(stored?.customer.id) }
    }
    /// `stored`'s customer ID, readable without `await` (see `signedInCustomerID`).
    nonisolated private let customerIDMirror = LockedString()
    /// Bumped by every `save` and `clear`. A request that started under an older value must not touch the session.
    private(set) var generation: UInt64 = 0
    /// Set by `retire()`; see "Retirement" in the type comment. Lives outside the actor's isolation so that
    /// `retire()` takes effect the moment it returns, not when the actor next gets to run.
    nonisolated private let retiredFlag = RetiredFlag()
    /// Whether `retire()` was called.
    nonisolated private var retired: Bool { retiredFlag.isSet }
    /// The refresh in flight and the generation it started under. Only callers of the same generation join it,
    /// so a caller after a sign-out or a new sign-in never waits on (or gets the token of) an older session.
    private var refreshTask: (generation: UInt64, task: Task<StoredCustomerSession, Error>)?

    /// Tokens expiring sooner than this are refreshed before use.
    static let refreshMargin: TimeInterval = 300

    /// Creates the account and loads any stored session for `config.storageKey`. A blob that does not decode
    /// is deleted.
    init(config: CustomerAccountConfig, store: CustomerSessionStore, http: CustomerHTTP,
         now: @escaping @Sendable () -> Date = { Date() }, onExpired: @escaping @Sendable () -> Void = {},
         log: @escaping @Sendable (String) -> Void = { CustomerLog.logger.error("\($0, privacy: .public)") },
         sleep: @escaping @Sendable (TimeInterval) async -> Void = { try? await Task.sleep(nanoseconds: CustomerAccount.nanoseconds($0)) }) {
        self.config = config
        self.store = store
        self.http = http
        self.now = now
        self.onExpired = onExpired
        self.log = log
        self.sleep = sleep
        if let data = store.load(config.storageKey) {
            if let session = try? JSONDecoder().decode(StoredCustomerSession.self, from: data) {
                stored = session
                // Property observers do not run in an initializer.
                customerIDMirror.set(session.customer.id)
            } else {
                store.delete(config.storageKey)
            }
        }
    }

    /// ID of the signed-in customer, or nil when nobody is signed in or this account is retired. Synchronous, so
    /// `presentCart` can check it on the main thread just before presenting.
    nonisolated var signedInCustomerID: String? { retired ? nil : customerIDMirror.value }

    /// The session in the `CustomerSession` shape of `definitions.ts`.
    func sessionPayload() -> [String: Any] {
        Self.payload(stored)
    }

    /// Maps a stored session to the JavaScript `CustomerSession` (no tokens).
    static func payload(_ session: StoredCustomerSession?) -> [String: Any] {
        guard let session else { return ["signedIn": false] }
        var customer: [String: Any] = ["id": session.customer.id]
        customer["email"] = session.customer.email
        customer["firstName"] = session.customer.firstName
        customer["lastName"] = session.customer.lastName
        return ["signedIn": true, "customer": customer,
                "expiresAt": (session.expiresAt.timeIntervalSince1970 * 1000).rounded()]
    }

    // MARK: Sign-in

    /// Exchanges the authorization code for tokens, reads the customer, then stores the session (replacing any
    /// earlier one). Nothing is stored when either request fails (`REQUEST_FAILED`), or when a sign-out (or
    /// another save) happened while they were in flight (`NOT_SIGNED_IN`).
    func completeSignIn(code: String, verifier: String) async throws -> [String: Any] {
        guard !retired else { throw Self.superseded }
        let started = generation
        let reply = try await unlessSuperseded(since: started) {
            try await tokenRequest([
                "grant_type": "authorization_code", "client_id": config.clientId,
                "redirect_uri": CustomerAuth.redirectURI(shopId: config.shopId),
                "code": code, "code_verifier": verifier
            ])
        }
        let json = reply.json
        guard (200..<300).contains(reply.status) else { throw Self.tokenFailure(reply) }
        guard let accessToken = json["access_token"] as? String else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Token response had no access_token.")
        }
        let customer = try await unlessSuperseded(since: started) { try await fetchCustomer(accessToken: accessToken) }
        let session = StoredCustomerSession(
            accessToken: accessToken, refreshToken: json["refresh_token"] as? String,
            idToken: json["id_token"] as? String, expiresAt: expiry(json), customer: customer)
        save(session)
        return Self.payload(session)
    }

    /// Reads id, email and names from the Customer Account API.
    private func fetchCustomer(accessToken: String) async throws -> StoredCustomer {
        let url = try CustomerAuth.url("https://shopify.com/\(config.shopId)/account/customer/api/\(config.apiVersion)/graphql")
        let data = try await graphQL(url: url, headers: ["Authorization": accessToken],
                                     query: "{ customer { id firstName lastName emailAddress { emailAddress } } }",
                                     variables: [:])
        guard let customer = data["customer"] as? [String: Any], let id = customer["id"] as? String else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Customer query returned no customer.")
        }
        return StoredCustomer(
            id: id, email: (customer["emailAddress"] as? [String: Any])?["emailAddress"] as? String,
            firstName: customer["firstName"] as? String, lastName: customer["lastName"] as? String)
    }

    // MARK: Tokens

    /// A usable access token, refreshing first when it expires within `refreshMargin`, or always with
    /// `forceRefresh` (used when Shopify rejected the token before its local expiry). Fails `NOT_SIGNED_IN`
    /// (also on a retired account, and when a sign-out or new sign-in overtook the refresh, for the caller that started it and every caller
    /// that joined it), `SESSION_EXPIRED` or `REQUEST_FAILED`.
    func validAccessToken(forceRefresh: Bool = false) async throws -> String {
        guard !retired, let session = stored else { throw Self.notSignedIn }
        if !forceRefresh, session.expiresAt.timeIntervalSince(now()) > Self.refreshMargin { return session.accessToken }
        let started = generation
        let task: Task<StoredCustomerSession, Error>
        if let shared = refreshTask, shared.generation == started {
            task = shared.task
        } else {
            task = Task { try await self.refresh(session, since: started) }
            refreshTask = (started, task)
        }
        // Only while the record is still this task: a later refresh may already have replaced it.
        defer { if refreshTask?.task == task { refreshTask = nil } }
        let refreshed = try await task.value
        // The refresh saved `refreshed`; a sign-out or sign-in may have replaced it before this caller resumed.
        guard stored == refreshed else { throw Self.superseded }
        return refreshed.accessToken
    }

    /// Sends one query to the Customer Account API with a valid access token (refreshing it first when needed)
    /// and returns its `data`. Used by `CustomerOrders`, `CustomerProfileReader` and `CustomerAddressWriter`. When Shopify answers HTTP 401 (a token revoked before
    /// its local expiry, for example after a sign-out on another device) the token is refreshed once and the
    /// query sent again; if the refresh is refused the session is deleted, `customerSessionChange` `expired`
    /// fires and this throws `SESSION_EXPIRED`. Throws what `validAccessToken` and the request throw.
    ///
    /// Throttling: when Shopify throttles the request (HTTP 429, or a `THROTTLED` error in an HTTP 200 answer) the
    /// query is sent again up to twice, after `Retry-After` seconds (at most 10; a missing or invalid header counts as none) for a 429, and
    /// after none the waits are 1 then 2 seconds, as for a cost throttle (Shopify gives no wait time for those); the third throttled answer fails
    /// `REQUEST_FAILED`. Order and profile reads and the two address mutations go through here. Retrying a write is
    /// safe: a retry follows only an answer saying the request was not run (429, `THROTTLED`, 401), never a timeout
    /// or network error, and both mutations are idempotent (a repeated delete answers `ADDRESS_NOT_FOUND`). The
    /// cart mutations use their own path and do not retry.
    func customerApi(query: String, variables: [String: Any]) async throws -> [String: Any] {
        let url = try CustomerAuth.url("https://shopify.com/\(config.shopId)/account/customer/api/\(config.apiVersion)/graphql")
        var retries = 0
        while true {
            do {
                return try await authorizedGraphQL(url: url, query: query, variables: variables)
            } catch let failure as CustomerAuth.Failure where failure.throttled && retries < Self.maxThrottleRetries {
                retries += 1
                let hinted = failure.retryAfter.flatMap { $0.isFinite && $0 >= 0 ? min($0, Self.maxRetryAfter) : nil }
                await sleep(hinted ?? Double(retries))
            }
        }
    }

    /// `seconds` as nanoseconds for `Task.sleep`, clamped to 0...`maxRetryAfter` so a negative, `nan` or huge value
    /// cannot trap the `UInt64` conversion or hang the call.
    static func nanoseconds(_ seconds: TimeInterval) -> UInt64 {
        guard !seconds.isNaN else { return 0 }
        return UInt64(min(max(seconds, 0), maxRetryAfter) * 1_000_000_000)
    }

    /// Retries allowed after a throttled answer.
    private static let maxThrottleRetries = 2
    /// Longest `Retry-After` honoured, in seconds, so a hostile or mistaken header cannot hang a call.
    static let maxRetryAfter: TimeInterval = 10

    /// One send with the 401 handling described on `customerApi`.
    private func authorizedGraphQL(url: URL, query: String, variables: [String: Any]) async throws -> [String: Any] {
        do {
            return try await graphQL(url: url, headers: ["Authorization": try await validAccessToken()],
                                     query: query, variables: variables)
        } catch let failure as CustomerAuth.Failure where failure.code == "REQUEST_FAILED" && failure.status == 401 {
            return try await graphQL(url: url, headers: ["Authorization": try await validAccessToken(forceRefresh: true)],
                                     query: query, variables: variables)
        }
    }

    /// Trades the refresh token for new tokens, keeping the ID token and customer, and stores the result.
    /// `started` is the generation `session` was read under; see the type doc for what happens when it changes.
    private func refresh(_ session: StoredCustomerSession, since started: UInt64) async throws -> StoredCustomerSession {
        // The task may start after a sign-out that ran between its creation and its first turn on the actor.
        guard generation == started else { throw Self.superseded }
        guard let refreshToken = session.refreshToken else {
            expire()
            throw CustomerAuth.Failure(code: "SESSION_EXPIRED", message: "The session has no refresh token.")
        }
        let reply = try await unlessSuperseded(since: started) {
            try await tokenRequest(["grant_type": "refresh_token", "client_id": config.clientId,
                                    "refresh_token": refreshToken])
        }
        let json = reply.json
        guard (200..<300).contains(reply.status) else {
            // 400 (invalid_grant) and 401 mean the refresh token is dead. 408, 429 and 5xx are worth retrying.
            guard reply.status == 400 || reply.status == 401 else { throw Self.tokenFailure(reply) }
            expire()
            throw CustomerAuth.Failure(code: "SESSION_EXPIRED",
                                       message: "Refresh refused: HTTP \(reply.status): \(Self.errorField(json))")
        }
        guard let accessToken = json["access_token"] as? String else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Refresh response had no access_token.")
        }
        var updated = session
        updated.accessToken = accessToken
        updated.refreshToken = json["refresh_token"] as? String ?? refreshToken
        updated.idToken = json["id_token"] as? String ?? session.idToken
        updated.expiresAt = expiry(json)
        save(updated)
        return updated
    }

    /// POSTs a form to the token endpoint and returns the status and the JSON body (empty when it is not JSON).
    /// Throws only `REQUEST_FAILED` for a transport failure; the caller decides what a non-2xx status means.
    private func tokenRequest(_ form: [String: String]) async throws -> (status: Int, json: [String: Any]) {
        var request = URLRequest(url: try CustomerAuth.url("https://shopify.com/authentication/\(config.shopId)/oauth/token"))
        request.httpMethod = "POST"
        request.setValue("application/x-www-form-urlencoded", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        request.httpBody = Self.formBody(form)
        let (status, body) = try await send(request)
        return (status, (try? JSONSerialization.jsonObject(with: body)) as? [String: Any] ?? [:])
    }

    /// Expiry from `expires_in`, or one hour (what Shopify sends today) when absent.
    private func expiry(_ json: [String: Any]) -> Date {
        let seconds = (json["expires_in"] as? NSNumber)?.doubleValue ?? 3600
        return now().addingTimeInterval(seconds)
    }

    // MARK: Sign-out

    /// Signs out. Deletes the local session first, then, with `cartId`, removes the customer from that cart and
    /// every delivery address on it, because attaching copies the customer's saved address onto the cart and
    /// detaching leaves it there (seen on a dev store, Storefront API 2026-10). The cart is cleaned even when no
    /// session is stored, so a session that expired earlier cannot leave a customer on it. Then logs out at
    /// Shopify with the deleted session's ID token. Network failures are ignored. Returns whether a session existed.
    ///
    /// Clearing first (even when nothing is stored) bumps the generation before any await, so a sign-in or refresh
    /// already in flight stores nothing, and calls made during the requests below find no session.
    func signOut(cartId: String?) async -> Bool {
        let session = stored
        clear()
        if let cartId { await removeCustomer(fromCart: cartId) }
        if let idToken = session?.idToken {
            var components = URLComponents(string: "https://shopify.com/authentication/\(config.shopId)/logout")
            components?.queryItems = [URLQueryItem(name: "id_token_hint", value: idToken)]
            if let url = components?.url { _ = try? await send(URLRequest(url: url)) }
        }
        return session != nil
    }

    /// Ends this account for good; see "Retirement" in the type comment. Synchronous (callable from any thread
    /// without `await`) and effective at once: from the moment it returns, no save, clear, delete or `onExpired`
    /// happens on this account, and a sign-in or refresh in flight fails `NOT_SIGNED_IN` when its request returns.
    nonisolated func retire() {
        retiredFlag.set()
    }

    /// Best effort: detaches the customer from `cartId`, then removes the delivery addresses the detach left.
    /// Errors are ignored; the address removal is skipped when the detach failed or the cart has none.
    func removeCustomer(fromCart cartId: String) async {
        guard let cart = try? await updateBuyerIdentity(cartId: cartId, customerAccessToken: nil) else { return }
        let addresses = (cart["delivery"] as? [String: Any])?["addresses"] as? [[String: Any]] ?? []
        let ids = addresses.compactMap { $0["id"] as? String }
        if !ids.isEmpty { try? await removeDeliveryAddresses(cartId: cartId, addressIds: ids) }
    }

    // MARK: Helpers

    /// POSTs a GraphQL request and returns `data`. HTTP errors and GraphQL `errors` fail `REQUEST_FAILED`.
    func graphQL(url: URL, headers: [String: String], query: String,
                 variables: [String: Any]) async throws -> [String: Any] {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.setValue("application/json", forHTTPHeaderField: "Accept")
        for (name, value) in headers { request.setValue(value, forHTTPHeaderField: name) }
        request.httpBody = try JSONSerialization.data(withJSONObject: ["query": query, "variables": variables])
        let reply = try await sendDetailed(request)
        let (status, retryAfter) = (reply.status, reply.retryAfter)
        let json = (try? JSONSerialization.jsonObject(with: reply.body)) as? [String: Any] ?? [:]
        if let errors = json["errors"] as? [[String: Any]], !errors.isEmpty {
            let messages = errors.compactMap { $0["message"] as? String }.joined(separator: "; ")
            let throttled = status == 429 || errors.contains { ($0["extensions"] as? [String: Any])?["code"] as? String == "THROTTLED" }
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "GraphQL error: \(messages)",
                                       throttled: throttled, retryAfter: retryAfter, status: status)
        }
        guard (200..<300).contains(status), let data = json["data"] as? [String: Any] else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "GraphQL request failed: HTTP \(status)",
                                       throttled: status == 429, retryAfter: retryAfter, status: status)
        }
        return data
    }

    /// Sends through `http`, mapping transport errors to `REQUEST_FAILED`.
    private func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        let reply = try await sendDetailed(request)
        return (reply.status, reply.body)
    }

    /// `send` that also returns the `Retry-After` seconds, for the GraphQL calls.
    private func sendDetailed(_ request: URLRequest) async throws -> CustomerHTTPReply {
        do {
            return try await http.sendDetailed(request)
        } catch {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: error.localizedDescription)
        }
    }

    /// Runs `request`, then fails `NOT_SIGNED_IN` when the generation is no longer `started`, whether `request`
    /// returned or threw. Otherwise returns or rethrows what `request` did.
    private func unlessSuperseded<T>(since started: UInt64, _ request: () async throws -> T) async throws -> T {
        let result: Result<T, Error>
        do { result = .success(try await request()) } catch { result = .failure(error) }
        guard generation == started, !retired else { throw Self.superseded }
        return try result.get()
    }

    /// Stores `session` in memory and in the store, and bumps the generation. When the store refuses the write the
    /// session stays in memory only and the failure is logged (no values).
    private func save(_ session: StoredCustomerSession) {
        guard !retired else { return }
        generation &+= 1
        stored = session
        let persisted = (try? JSONEncoder().encode(session)).map { store.save($0, for: config.storageKey) } ?? false
        if !persisted { log("Customer session not persisted; it is kept in memory until the app exits.") }
    }

    /// Deletes the session from memory and the store, and bumps the generation.
    private func clear() {
        guard !retired else { return }
        generation &+= 1
        stored = nil
        store.delete(config.storageKey)
    }

    /// Deletes the session after Shopify refused it and reports that through `onExpired`.
    private func expire() {
        guard !retired else { return }
        clear()
        onExpired()
    }
}
