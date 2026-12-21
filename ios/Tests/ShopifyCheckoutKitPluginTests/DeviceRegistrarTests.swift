// Unit tests for `registerDevice` (DeviceRegistrar.swift): argument validation, the request sent (URL, headers, JSON
// body), the 401 refresh-and-retry and the mapping of every outcome to its reject code. The transport is a scripted
// fake, so nothing touches the network. Mirrors android/src/test/.../DeviceRegistrarTest.kt: keep the two in step.
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'`.
// `testRedirectIsNotFollowedByTheLiveTransport` stubs the network with a URLProtocol; nothing here has been run on a
// device against a real server.

import XCTest
@testable import ShopifyCheckoutKitPlugin

/// Records requests and answers with scripted statuses; the last status repeats.
private final class ScriptedHTTP: CustomerHTTP, @unchecked Sendable {
    /// Statuses to answer with, in order.
    var statuses: [Int]
    /// When true every send throws a transport error.
    var failing = false
    /// Requests received, in order.
    private(set) var requests: [URLRequest] = []

    /// Starts with the statuses to answer.
    init(_ statuses: [Int]) { self.statuses = statuses }

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        requests.append(request)
        if failing { throw URLError(.notConnectedToInternet) }
        let status = statuses.count > 1 ? statuses.removeFirst() : statuses[0]
        return (status, Data())
    }
}

/// Records the `forceRefresh` argument of every token request.
private final class TokenCalls: @unchecked Sendable {
    /// The arguments, in order.
    private(set) var forced: [Bool] = []
    /// Appends `force`.
    func record(_ force: Bool) { forced.append(force) }
}

/// Counts the requests the redirect stub sees (a class so the `URLProtocol` can reach it).
private final class RedirectHits: @unchecked Sendable {
    /// The one instance.
    static let shared = RedirectHits()
    /// Guards `urls`.
    private let lock = NSLock()
    /// URLs requested, in order.
    private var urls: [String] = []
    /// Appends `url`.
    func record(_ url: String) { lock.lock(); urls.append(url); lock.unlock() }
    /// Forgets everything.
    func reset() { lock.lock(); urls = []; lock.unlock() }
    /// The URLs requested so far.
    var all: [String] { lock.lock(); defer { lock.unlock() }; return urls }
}

/// Answers `https://origin.test` with a 302 whose Location is `https://target.test/stolen`, and anything else with 200.
private final class RedirectStub: URLProtocol {
    /// Handles every request.
    override static func canInit(with request: URLRequest) -> Bool { true }
    /// Unchanged.
    override static func canonicalRequest(for request: URLRequest) -> URLRequest { request }
    /// Records the request and answers as described on the class.
    override func startLoading() {
        guard let url = request.url else { return }
        RedirectHits.shared.record(url.absoluteString)
        /// Where the stub redirects `origin.test`, else nil.
        let target = url.host == "origin.test" ? URL(string: "https://target.test/stolen") : nil
        /// A 302 pointing at `target`, or a plain 200.
        let response = HTTPURLResponse(url: url, statusCode: target == nil ? 200 : 302, httpVersion: nil,
                                       headerFields: target.map { ["Location": $0.absoluteString] })
        guard let response else {
            client?.urlProtocol(self, didFailWithError: URLError(.badServerResponse))
            return
        }
        if let target { client?.urlProtocol(self, wasRedirectedTo: URLRequest(url: target), redirectResponse: response) }
        // When the session refuses the redirect, this is the answer the caller must see.
        client?.urlProtocol(self, didReceive: response, cacheStoragePolicy: .notAllowed)
        client?.urlProtocolDidFinishLoading(self)
    }
    /// Nothing to cancel.
    override func stopLoading() {}
}

/// Tests of `DeviceRegistrar`.
final class DeviceRegistrarTests: XCTestCase {
    /// Valid options; `extra` overrides or adds keys (`NSNull` removes one).
    private func options(_ extra: [String: Any] = [:]) -> [String: Any] {
        var result: [String: Any] = ["serverUrl": "https://example.com", "pushToken": "apns-token", "platform": "ios"]
        for (key, value) in extra { result[key] = value is NSNull ? nil : value }
        return result
    }

    /// A registrar whose first token is `tok-1` and refreshed one `tok-2`, or which fails like a signed-out account.
    private func registrar(_ http: ScriptedHTTP, calls: TokenCalls = TokenCalls(), signedIn: Bool = true,
                           origins: [String] = ["https://example.com"]) -> DeviceRegistrar {
        DeviceRegistrar(token: { force in
            calls.record(force)
            if !signedIn { throw CustomerAuth.Failure(code: "NOT_SIGNED_IN", message: "No customer is signed in.") }
            return force ? "tok-2" : "tok-1"
        }, allowedOrigins: origins, http: http)
    }

    /// The code of the failure `block` throws, or nil.
    private func code(_ block: () async throws -> Void) async -> String? {
        do { try await block(); return nil } catch { return (error as? CustomerAuth.Failure)?.code }
    }

    func testPostsJsonToDevicesWithBearerToken() async throws {
        let http = ScriptedHTTP([200])
        let calls = TokenCalls()
        let result = try await registrar(http, calls: calls).register(
            options(["liveActivityToken": "la", "pushToStartToken": "ps", "appVersion": "1.2.3",
                     "unregisterKey": "key-1"]))
        XCTAssertEqual(result["ok"] as? Bool, true)
        let request = try XCTUnwrap(http.requests.first)
        XCTAssertEqual(request.url?.absoluteString, "https://example.com/devices")
        XCTAssertEqual(request.httpMethod, "POST")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Authorization"), "Bearer tok-1")
        XCTAssertEqual(request.value(forHTTPHeaderField: "Content-Type"), "application/json")
        let body = try XCTUnwrap(JSONSerialization.jsonObject(with: try XCTUnwrap(request.httpBody)) as? [String: String])
        XCTAssertEqual(body, ["platform": "ios", "pushToken": "apns-token", "liveActivityToken": "la",
                              "pushToStartToken": "ps", "appVersion": "1.2.3", "unregisterKey": "key-1"])
        XCTAssertEqual(calls.forced, [false])
    }

    func testOmitsOptionalFieldsAndIgnoresTrailingSlash() async throws {
        let http = ScriptedHTTP([200])
        _ = try await registrar(http).register(options(["serverUrl": "https://example.com/"]))
        XCTAssertEqual(http.requests.first?.url?.path, "/devices")
        let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(http.requests.first?.httpBody)) as? [String: String]
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), ["platform", "pushToken"])
    }

    func testInvalidArgumentsRejectBeforeAnythingIsSent() async {
        let bad: [[String: Any]] = [
            options(["serverUrl": ""]), options(["serverUrl": "not a url"]), options(["serverUrl": "ftp://localhost/"]),
            options(["serverUrl": "http://example.com"]), options(["serverUrl": "http://localhost.evil.com"]),
            options(["serverUrl": "https://"]), options(["serverUrl": "https://example.com?x=1"]),
            options(["serverUrl": "https://user:pw@example.com"]), options(["serverUrl": NSNull()]),
            options(["serverUrl": 5]), options(["pushToken": ""]), options(["pushToken": "  "]),
            options(["pushToken": NSNull()]), options(["pushToken": 7]), options(["liveActivityToken": ""]),
            options(["pushToStartToken": " "]), options(["unregisterKey": ""]), options(["appVersion": ""]), options(["platform": "web"]),
            options(["platform": NSNull()])
        ]
        let http = ScriptedHTTP([200])
        let calls = TokenCalls()
        for json in bad {
            let thrown = await code { _ = try await registrar(http, calls: calls).register(json) }
            XCTAssertEqual(thrown, "INVALID_ARGUMENT", "\(json)")
        }
        XCTAssertTrue(http.requests.isEmpty)
        XCTAssertTrue(calls.forced.isEmpty, "the token must not be read for bad arguments")
    }

    func testHttpIsAllowedOnlyForDevelopmentHosts() throws {
        for host in ["localhost", "127.0.0.1", "10.0.2.2"] {
            XCTAssertEqual(try DeviceRegistrar.endpoint("http://\(host):8080").absoluteString, "http://\(host):8080/devices")
        }
        XCTAssertThrowsError(try DeviceRegistrar.endpoint("http://example.com"))
        XCTAssertEqual(try DeviceRegistrar.endpoint(" https://example.com/ ").absoluteString, "https://example.com/devices")
        XCTAssertEqual(try DeviceRegistrar.endpoint("https://example.com/api").absoluteString, "https://example.com/api/devices")
    }

    func testServerUrlOutsideTheConfiguredOriginsIsForbiddenAndNothingIsSentOrRead() async {
        let http = ScriptedHTTP([200])
        let calls = TokenCalls()
        let forbidden = ["https://evil.example", "https://good.example.evil.com", "https://evilgood.example",
                         "https://sub.good.example", "https://good.example:8443", "http://localhost:8080",
                         "https://localhost"]
        for url in forbidden {
            let thrown = await code {
                _ = try await registrar(http, calls: calls, origins: ["https://good.example"]).register(options(["serverUrl": url]))
            }
            XCTAssertEqual(thrown, "FORBIDDEN_SERVER", url)
        }
        // Credentials in the URL make it invalid before the origin is compared: `good.example` is only user info here.
        let userInfo = await code {
            _ = try await registrar(http, calls: calls, origins: ["https://good.example"])
                .register(options(["serverUrl": "https://good.example@evil.com"]))
        }
        XCTAssertEqual(userInfo, "INVALID_ARGUMENT")
        XCTAssertTrue(http.requests.isEmpty)
        XCTAssertTrue(calls.forced.isEmpty, "the token must not be read")
    }

    func testConfiguredOriginsPassWhateverTheHostCaseOrDefaultPort() async throws {
        /// One configured origin, a `serverUrl` it allows and the URL the request must go to.
        struct Allowed {
            /// The entry in the configured origins.
            let config: String
            /// The `serverUrl` passed to `register`.
            let url: String
            /// The URL of the request sent.
            let sent: String
        }
        let cases = [
            Allowed(config: "https://good.example", url: "https://good.example", sent: "https://good.example/devices"),
            Allowed(config: "https://good.example", url: "https://GOOD.Example/api", sent: "https://GOOD.Example/api/devices"),
            Allowed(config: "https://good.example", url: "https://good.example:443/", sent: "https://good.example:443/devices"),
            Allowed(config: "https://good.example:8443/", url: "https://good.example:8443",
                    sent: "https://good.example:8443/devices"),
            Allowed(config: "http://localhost:3000", url: "http://localhost:3000/x", sent: "http://localhost:3000/x/devices")
        ]
        for item in cases {
            let http = ScriptedHTTP([200])
            _ = try await registrar(http, origins: ["https://other.example", item.config]).register(options(["serverUrl": item.url]))
            XCTAssertEqual(http.requests.first?.url?.absoluteString, item.sent)
        }
    }

    func testNoUsableConfiguredOriginRejectsNotConfiguredWithoutSendingOrReadingTheToken() async {
        let unusable: [[String]] = [[], [""], ["good.example"], ["http://example.com"], ["https://good.example/path"],
                                    ["https://u:p@good.example"], ["https://good.example?x=1"]]
        for origins in unusable {
            let http = ScriptedHTTP([200])
            let calls = TokenCalls()
            let thrown = await code {
                _ = try await registrar(http, calls: calls, origins: origins).register(options(["serverUrl": "https://good.example"]))
            }
            XCTAssertEqual(thrown, "NOT_CONFIGURED", "\(origins)")
            XCTAssertTrue(http.requests.isEmpty)
            XCTAssertTrue(calls.forced.isEmpty)
        }
    }

    func testRedirectIsNotFollowedByTheLiveTransport() async throws {
        RedirectHits.shared.reset()
        var request = URLRequest(url: try XCTUnwrap(URL(string: "https://origin.test/devices")))
        request.httpMethod = "POST"
        request.setValue("Bearer tok-1", forHTTPHeaderField: "Authorization")
        let reply = try await NoRedirectHTTP(protocolClasses: [RedirectStub.self]).send(request)
        XCTAssertEqual(reply.status, 302)
        XCTAssertEqual(RedirectHits.shared.all, ["https://origin.test/devices"], "the Location target must get no request")
    }

    func testRequestsTimeOutAfterFifteenSeconds() async throws {
        let http = ScriptedHTTP([200])
        _ = try await registrar(http).register(options())
        XCTAssertEqual(http.requests.first?.timeoutInterval, 15)
    }

    func testEncodedSlashInBasePathIsKept() throws {
        XCTAssertEqual(try DeviceRegistrar.endpoint("https://example.com/a%2Fb/").absoluteString, "https://example.com/a%2Fb/devices")
    }

    func testExplicitJsonNullOptionalFieldsAreLeftOutAndRequiredOnesAreInvalid() async throws {
        let http = ScriptedHTTP([200])
        var json = options()
        for key in ["liveActivityToken", "pushToStartToken", "appVersion", "unregisterKey"] { json[key] = NSNull() }
        _ = try await registrar(http).register(json)
        let body = try JSONSerialization.jsonObject(with: try XCTUnwrap(http.requests.first?.httpBody)) as? [String: String]
        XCTAssertEqual(Set(body?.keys.map { $0 } ?? []), ["platform", "pushToken"])
        for key in ["serverUrl", "pushToken", "platform"] {
            var bad = options()
            bad[key] = NSNull()
            let thrown = await code { _ = try await registrar(http).register(bad) }
            XCTAssertEqual(thrown, "INVALID_ARGUMENT", key)
        }
        XCTAssertEqual(http.requests.count, 1)
    }

    func testTokenRefreshFailurePassesItsRequestFailedCodeThrough() async {
        let http = ScriptedHTTP([200])
        let registrar = DeviceRegistrar(token: { _ in
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "The token refresh failed.")
        }, allowedOrigins: ["https://example.com"], http: http)
        let thrown = await code { _ = try await registrar.register(options()) }
        XCTAssertEqual(thrown, "REQUEST_FAILED")
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testNotSignedInRejectsWithoutSending() async {
        let http = ScriptedHTTP([200])
        let thrown = await code { _ = try await registrar(http, signedIn: false).register(options()) }
        XCTAssertEqual(thrown, "NOT_SIGNED_IN")
        XCTAssertTrue(http.requests.isEmpty)
    }

    func testUnauthorizedRefreshesOnceThenSucceeds() async throws {
        let http = ScriptedHTTP([401, 200])
        let calls = TokenCalls()
        _ = try await registrar(http, calls: calls).register(options())
        XCTAssertEqual(http.requests.map { $0.value(forHTTPHeaderField: "Authorization") }, ["Bearer tok-1", "Bearer tok-2"])
        XCTAssertEqual(calls.forced, [false, true])
    }

    func testUnauthorizedTwiceRejectsUnauthorized() async {
        let http = ScriptedHTTP([401])
        let thrown = await code { _ = try await registrar(http).register(options()) }
        XCTAssertEqual(thrown, "UNAUTHORIZED")
        XCTAssertEqual(http.requests.count, 2)
    }

    func testRefusedRefreshPassesItsCodeThrough() async {
        let http = ScriptedHTTP([401])
        let registrar = DeviceRegistrar(token: { force in
            if force { throw CustomerAuth.Failure(code: "SESSION_EXPIRED", message: "The session expired.") }
            return "tok-1"
        }, allowedOrigins: ["https://example.com"], http: http)
        let thrown = await code { _ = try await registrar.register(options()) }
        XCTAssertEqual(thrown, "SESSION_EXPIRED")
        XCTAssertEqual(http.requests.count, 1)
    }

    func testOtherStatusesAreServerErrors() async {
        for status in [400, 403, 404, 500, 503, 201, 204, 302] {
            let http = ScriptedHTTP([status])
            do {
                _ = try await registrar(http).register(options())
                XCTFail("status \(status) should reject")
            } catch let failure as CustomerAuth.Failure {
                XCTAssertEqual(failure.code, "SERVER_ERROR", "status \(status)")
                XCTAssertTrue(failure.message.contains("\(status)"))
            } catch {
                XCTFail("unexpected \(error)")
            }
            XCTAssertEqual(http.requests.count, 1, "a non-401 error is not retried")
        }
    }

    func testTransportFailureIsNetworkErrorWithoutTokens() async {
        let http = ScriptedHTTP([200])
        http.failing = true
        do {
            _ = try await registrar(http).register(options())
            XCTFail("should reject")
        } catch let failure as CustomerAuth.Failure {
            XCTAssertEqual(failure.code, "NETWORK_ERROR")
            for secret in ["tok-1", "apns-token"] { XCTAssertFalse(failure.message.contains(secret)) }
        } catch {
            XCTFail("unexpected \(error)")
        }
    }
}
