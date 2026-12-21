import Foundation

/// `registerDevice` of `src/definitions.ts`, which is the contract: POSTs the device's push tokens to
/// `<serverUrl>/devices` of the app's own server with the signed-in customer's access token as a Bearer token.
/// Android has the same logic in `DeviceRegistrar.kt`; both are checked against the same expectations (see
/// `DeviceRegistrarTests`).
///
/// `token` returns the customer's access token (`CustomerAccount.validAccessToken`; `true` forces a refresh), and
/// `http` is the transport, so the struct is unit tested without a network. The token stays in this struct and the
/// request, and is never logged or put in a failure message.
///
/// Where the token may go is decided natively, not by JavaScript: `serverUrl` must have exactly the origin (scheme,
/// host ignoring case, port) of one entry of `allowedOrigins`, the app's `plugins.ShopifyCheckoutKit.deviceServerOrigins`
/// in `capacitor.config`. Otherwise a script injected into the web view could ask for the token to be sent to its own
/// server. Order of work: `NOT_CONFIGURED` when no usable origin is configured, validate `serverUrl` (`INVALID_ARGUMENT`),
/// `FORBIDDEN_SERVER` when its origin is not listed, validate the other arguments (nothing is read or sent when they are
/// bad), get the token (`NOT_SIGNED_IN` and the like), send. HTTP 401 refreshes the token once and sends again, as
/// `CustomerAccount.customerApi` does; a second 401 fails `UNAUTHORIZED`. Redirects are not followed
/// (`NoRedirectHTTP`), so the token cannot be forwarded elsewhere; a 3xx fails `SERVER_ERROR`. Failures are
/// `CustomerAuth.Failure`s with `NOT_CONFIGURED`, `INVALID_ARGUMENT`, `FORBIDDEN_SERVER`, `UNAUTHORIZED`, `SERVER_ERROR` or `NETWORK_ERROR`; what `token`
/// throws (`NOT_SIGNED_IN`, `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through.
struct DeviceRegistrar {
    /// Returns a valid access token; `true` forces a refresh. Throws like `CustomerAccount.validAccessToken`.
    let token: @Sendable (_ forceRefresh: Bool) async throws -> String
    /// Configured `deviceServerOrigins`: `https://host[:port]` (or `http://` for a development host), no path, user
    /// info, query or fragment. Entries that are not like that are ignored, so a typo leaves fewer origins, never more.
    let allowedOrigins: [String]
    /// Network transport.
    let http: CustomerHTTP

    /// Hosts that may use plain `http://`: this machine, and the Android emulator's alias for the host machine.
    private static let developmentHosts: Set<String> = ["localhost", "127.0.0.1", "10.0.2.2"]

    /// Registers the device described by `options` (the `registerDevice` options) and returns `["ok": true]`.
    func register(_ options: [String: Any]) async throws -> [String: Any] {
        let origins = Set(allowedOrigins.compactMap { entry -> String? in
            guard let components = Self.parse(entry.trimmingCharacters(in: .whitespacesAndNewlines)),
                  ["", "/"].contains(components.path) else { return nil }
            return Self.origin(components)
        })
        if origins.isEmpty {
            throw CustomerAuth.Failure(
                code: "NOT_CONFIGURED",
                message: "Set plugins.ShopifyCheckoutKit.deviceServerOrigins in capacitor.config to the origin of your server.")
        }
        let url = try Self.endpoint(options["serverUrl"])
        // A URL that cannot be split into components is refused too: the check must never be skipped.
        guard let components = URLComponents(url: url, resolvingAgainstBaseURL: false),
              origins.contains(Self.origin(components)) else {
            throw CustomerAuth.Failure(code: "FORBIDDEN_SERVER", message: "serverUrl is not one of the configured deviceServerOrigins.")
        }
        var body: [String: Any] = [
            "platform": try Self.platform(options["platform"]),
            "pushToken": try Self.requiredText(options["pushToken"], "pushToken")
        ]
        for key in ["liveActivityToken", "pushToStartToken", "appVersion", "unregisterKey"] {
            if let value = try Self.optionalText(options[key], key) { body[key] = value }
        }
        let data = try JSONSerialization.data(withJSONObject: body)
        var reply = try await send(url, accessToken: try await token(false), body: data)
        if reply == 401 { reply = try await send(url, accessToken: try await token(true), body: data) }
        switch reply {
        case 200:
            return ["ok": true]
        case 401:
            throw CustomerAuth.Failure(code: "UNAUTHORIZED", message: "The server rejected the customer's token (HTTP 401).",
                                       status: 401)
        default:
            throw CustomerAuth.Failure(code: "SERVER_ERROR", message: "The server answered HTTP \(reply).", status: reply)
        }
    }

    /// Sends one POST and returns the status; a transport error becomes `NETWORK_ERROR` naming only its type.
    private func send(_ url: URL, accessToken: String, body: Data) async throws -> Int {
        var request = URLRequest(url: url)
        request.httpMethod = "POST"
        request.setValue("Bearer \(accessToken)", forHTTPHeaderField: "Authorization")
        request.setValue("application/json", forHTTPHeaderField: "Content-Type")
        request.httpBody = body
        request.timeoutInterval = 15 // like Android's 15 s connect and read timeouts; the default is 60 s
        do {
            return try await http.send(request).status
        } catch {
            throw CustomerAuth.Failure(code: "NETWORK_ERROR",
                                       message: "The request to the server failed: \(type(of: error)).")
        }
    }

    /// `<serverUrl>/devices` for `value`, the `serverUrl` option. It must be a string holding an `https://` URL with
    /// a host, or an `http://` one whose host is in `developmentHosts`; surrounding whitespace and trailing slashes
    /// are dropped; user info (credentials in the URL), a query or a fragment are refused. Throws `INVALID_ARGUMENT`;
    /// whether the origin is allowed is checked by `register`.
    static func endpoint(_ value: Any?) throws -> URL {
        let text = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) ?? ""
        let invalid = CustomerAuth.Failure(
            code: "INVALID_ARGUMENT",
            message: "serverUrl must be an https URL (http only for localhost, 127.0.0.1 or 10.0.2.2) without credentials, query or fragment.")
        guard var components = parse(text) else { throw invalid }
        // Percent-encoded, like Android which keeps the text as given: `%2F` in a base path must stay `%2F`.
        var path = components.percentEncodedPath
        while path.hasSuffix("/") { path.removeLast() }
        components.percentEncodedPath = path + "/devices"
        guard let url = components.url else { throw invalid }
        return url
    }

    /// `text` as URL components when it has the shape of a valid `serverUrl` (see `endpoint`), else nil.
    private static func parse(_ text: String) -> URLComponents? {
        guard let components = URLComponents(string: text), let scheme = components.scheme?.lowercased(),
              let host = components.host?.lowercased(), !host.isEmpty,
              scheme == "https" || (scheme == "http" && developmentHosts.contains(host)),
              components.user == nil, components.password == nil, components.query == nil, components.fragment == nil
        else { return nil }
        return components
    }

    /// `scheme://host:port` with scheme and host lower-cased and the default port filled in. `components` come from `parse`.
    private static func origin(_ components: URLComponents) -> String {
        let scheme = (components.scheme ?? "").lowercased()
        return "\(scheme)://\((components.host ?? "").lowercased()):\(components.port ?? (scheme == "https" ? 443 : 80))"
    }

    /// `value` when it is `ios` or `android`, else `INVALID_ARGUMENT`.
    private static func platform(_ value: Any?) throws -> String {
        guard let text = value as? String, text == "ios" || text == "android" else {
            throw CustomerAuth.Failure(code: "INVALID_ARGUMENT", message: "platform must be 'ios' or 'android'.")
        }
        return text
    }

    /// `value` as a non-blank string, else `INVALID_ARGUMENT` naming `name`.
    private static func requiredText(_ value: Any?, _ name: String) throws -> String {
        guard let text = value as? String, !text.trimmingCharacters(in: .whitespacesAndNewlines).isEmpty else {
            throw CustomerAuth.Failure(code: "INVALID_ARGUMENT", message: "\(name) is required and must not be empty.")
        }
        return text
    }

    /// nil when `value` is absent (or JSON null), else `requiredText`.
    private static func optionalText(_ value: Any?, _ name: String) throws -> String? {
        if value == nil || value is NSNull { return nil }
        return try requiredText(value, name)
    }
}

/// `URLSession` transport that never follows a redirect: a 3xx comes back as the reply. Used by `registerDevice`,
/// whose request carries the customer's access token; a redirect must not forward it to another URL. Ephemeral
/// session with no cache or cookies, like `URLSessionCustomerHTTP`.
struct NoRedirectHTTP: CustomerHTTP {
    /// Refuses every redirect, so `URLSession` returns the 3xx response itself.
    private final class Refuse: NSObject, URLSessionTaskDelegate, @unchecked Sendable {
        /// Answers `nil`: do not follow.
        func urlSession(_ session: URLSession, task: URLSessionTask, willPerformHTTPRedirection response: HTTPURLResponse,
                        newRequest request: URLRequest, completionHandler: @escaping (URLRequest?) -> Void) {
            completionHandler(nil)
        }
    }

    /// The one session the plugin's requests use.
    private static let shared = makeSession(protocolClasses: nil)

    /// The session this value sends with.
    private let session: URLSession

    /// The plugin's transport.
    init() { session = Self.shared }

    /// A transport whose session answers through `protocolClasses` (`URLProtocol` stubs), for tests.
    init(protocolClasses: [AnyClass]) { session = Self.makeSession(protocolClasses: protocolClasses) }

    /// An ephemeral session with no cache or cookies; `Refuse` is the delegate of each request.
    private static func makeSession(protocolClasses: [AnyClass]?) -> URLSession {
        let configuration = URLSessionConfiguration.ephemeral
        configuration.urlCache = nil
        configuration.httpCookieStorage = nil
        configuration.httpShouldSetCookies = false
        configuration.requestCachePolicy = .reloadIgnoringLocalCacheData
        if let protocolClasses { configuration.protocolClasses = protocolClasses }
        return URLSession(configuration: configuration)
    }

    /// See `CustomerHTTP`.
    func send(_ request: URLRequest) async throws -> (status: Int, body: Data) {
        let (data, response) = try await session.data(for: request, delegate: Refuse())
        return ((response as? HTTPURLResponse)?.statusCode ?? 0, data)
    }
}
