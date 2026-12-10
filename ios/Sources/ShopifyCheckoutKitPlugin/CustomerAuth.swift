import AuthenticationServices
import CryptoKit
import Foundation
import UIKit
import WebKit

/// The interactive half of customer sign-in: PKCE, the authorize URL, and reading the callback.
///
/// OAuth 2.0 authorization code with PKCE against `https://shopify.com/authentication/{shopId}`, with the
/// redirect `shop.{shopId}.app://callback` that Shopify registers for Public (mobile app) clients. The page is
/// shown by `CustomerSignInSession`; the code goes to `CustomerAccount.completeSignIn`, which makes the token
/// request natively. Contract: `signInCustomer` in `src/definitions.ts`.
enum CustomerAuth {
    /// A failure with the reject code `definitions.ts` documents.
    struct Failure: Error {
        /// A `CustomerAccountRejectCode` from `definitions.ts`.
        let code: String
        /// Diagnostic message; never contains a token or code.
        let message: String
        /// `true` when Shopify throttled the request (HTTP 429 or a `THROTTLED` error), which is worth retrying.
        var throttled = false
        /// Seconds Shopify asked to wait (`Retry-After`), when it said.
        var retryAfter: TimeInterval?
        /// The HTTP status of the reply that caused this failure, or nil when there was none (transport error, or
        /// a failure not about a reply). Callers test it, never `message`: Shopify's error body decides the
        /// message but not the status (a 401 can carry GraphQL `errors`).
        var status: Int?
    }

    /// Parses a URL built from settings. Fails `INVALID_OPTIONS` when the settings still produce an invalid URL
    /// (for example an `apiVersion` containing spaces), instead of crashing.
    static func url(_ string: String) throws -> URL {
        guard let url = URL(string: string) else {
            throw Failure(code: "INVALID_OPTIONS", message: "The settings do not form a valid URL: \(string)")
        }
        return url
    }

    /// The fixed callback scheme of a Public (mobile app) client.
    static func callbackScheme(shopId: String) -> String { "shop.\(shopId).app" }

    /// The redirect URI sent in both the authorize and token requests.
    static func redirectURI(shopId: String) -> String { "\(callbackScheme(shopId: shopId))://callback" }

    /// Base64url without padding.
    static func base64URL(_ data: Data) -> String {
        data.base64EncodedString()
            .replacingOccurrences(of: "+", with: "-")
            .replacingOccurrences(of: "/", with: "_")
            .replacingOccurrences(of: "=", with: "")
    }

    /// `count` cryptographically random bytes as base64url.
    static func randomString(_ count: Int) -> String {
        var bytes = [UInt8](repeating: 0, count: count)
        _ = SecRandomCopyBytes(kSecRandomDefault, count, &bytes)
        return base64URL(Data(bytes))
    }

    /// PKCE pair, state and the authorize URL for one attempt.
    struct Attempt {
        /// Sent with the code to prove this app started the sign-in.
        let verifier: String
        /// Must come back unchanged in the callback.
        let state: String
        /// The page to show.
        let url: URL
    }

    /// The sign-in page hints from `signInCustomer` options, trimmed: a blank value counts as absent. `loginHint`
    /// must be an email address (contain `@`, no whitespace, at most 254 characters) and `locale` a BCP 47 tag such as `fr` or
    /// `fr-CA` (letters and digits in hyphen-separated parts, the first 2 or 3 letters); anything else, including a
    /// value that is not a string (null counts as absent), is
    /// `INVALID_OPTIONS`, so a typo fails here instead of reaching Shopify's page.
    static func signInHints(loginHint: Any?, locale: Any?) throws -> (loginHint: String?, locale: String?) {
        func text(_ value: Any?, _ name: String) throws -> String? {
            if value == nil || value is NSNull { return nil }
            guard let string = value as? String else {
                throw Failure(code: "INVALID_OPTIONS", message: "\(name) must be a string.")
            }
            return string.trimmingCharacters(in: .whitespacesAndNewlines).nilIfEmpty
        }
        let hint = try text(loginHint, "loginHint")
        let tag = try text(locale, "locale")
        if let hint, !hint.contains("@") || hint.count > 254 || hint.rangeOfCharacter(from: .whitespacesAndNewlines) != nil {
            throw Failure(code: "INVALID_OPTIONS", message: "loginHint must be an email address.")
        }
        if let tag, tag.range(of: "^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$", options: .regularExpression) == nil {
            throw Failure(code: "INVALID_OPTIONS", message: "locale must be a language tag such as fr or fr-CA.")
        }
        return (hint, tag)
    }

    /// The S256 PKCE challenge for `verifier`.
    static func challenge(for verifier: String) -> String {
        base64URL(Data(SHA256.hash(data: Data(verifier.utf8))))
    }

    /// Builds a fresh attempt with a random 64-character verifier, state and nonce.
    static func attempt(shopId: String, clientId: String, scope: String,
                        loginHint: String? = nil, locale: String? = nil) -> Attempt {
        let verifier = randomString(48)
        let challenge = challenge(for: verifier)
        let state = randomString(16)
        // `shopId` is validated as digits (`CustomerAccountConfig.parse`), so this URL always parses.
        guard var components = URLComponents(string: "https://shopify.com/authentication/\(shopId)/oauth/authorize") else {
            preconditionFailure("shopId must be digits")
        }
        var items = [
            URLQueryItem(name: "client_id", value: clientId),
            URLQueryItem(name: "response_type", value: "code"),
            URLQueryItem(name: "redirect_uri", value: redirectURI(shopId: shopId)),
            URLQueryItem(name: "scope", value: scope),
            URLQueryItem(name: "state", value: state),
            URLQueryItem(name: "nonce", value: randomString(16)),
            URLQueryItem(name: "code_challenge", value: challenge),
            URLQueryItem(name: "code_challenge_method", value: "S256")
        ]
        if let loginHint { items.append(URLQueryItem(name: "login_hint", value: loginHint)) }
        if let locale { items.append(URLQueryItem(name: "locale", value: locale)) }
        components.queryItems = items
        // `URLComponents` leaves a literal `+` as it is, but a server reads `+` in a query as a space, so a plus
        // address (`ada+shop@example.com`) would reach Shopify as `ada shop@example.com`. Every other character
        // that needs encoding is already `%XX`, so a `+` left in the query can only be a literal one.
        components.percentEncodedQuery = components.percentEncodedQuery?.replacingOccurrences(of: "+", with: "%2B")
        guard let url = components.url else { preconditionFailure("query items always form a valid URL") }
        return Attempt(verifier: verifier, state: state, url: url)
    }

    /// Reads the callback: the `code`, or a `SIGN_IN_FAILED` carrying a state mismatch (checked first, so a forged
    /// callback cannot inject an `error` message), Shopify's `error` and `error_description`, or a missing code.
    static func code(from callback: URL, state: String) -> Result<String, Failure> {
        let items = URLComponents(url: callback, resolvingAgainstBaseURL: false)?.queryItems ?? []
        let value = { (name: String) in items.first { $0.name == name }?.value }
        guard value("state") == state else {
            return .failure(Failure(code: "SIGN_IN_FAILED", message: "state mismatch"))
        }
        if let error = value("error") {
            return .failure(Failure(code: "SIGN_IN_FAILED", message: "\(error): \(value("error_description") ?? "")"))
        }
        guard let code = value("code") else {
            return .failure(Failure(code: "SIGN_IN_FAILED", message: "callback had no code"))
        }
        return .success(code)
    }
}

/// Runs one sign-in on screen. Retained by the plugin until it finishes.
///
/// Completions run on the main actor:
/// - `startSystem` reports when ASWebAuthenticationSession calls back (callback URL, closed, or failed), or with
///   `SIGN_IN_FAILED` when it does not start.
/// - `startEmbedded` reports once, on the first of: the callback navigation, Cancel, or a swipe down on the sheet.
///   See `CustomerSignInWebViewController`.
@MainActor
final class CustomerSignInSession: NSObject, ASWebAuthenticationPresentationContextProviding {
    /// The system session, kept alive while it is on screen.
    private var webAuthSession: ASWebAuthenticationSession?
    /// Window the system sheet attaches to.
    private let anchor: ASPresentationAnchor

    /// Creates a session presenting over `anchor`.
    init(anchor: ASPresentationAnchor) {
        self.anchor = anchor
    }

    /// See `ASWebAuthenticationPresentationContextProviding`.
    nonisolated func presentationAnchor(for session: ASWebAuthenticationSession) -> ASPresentationAnchor {
        MainActor.assumeIsolated { anchor }
    }

    /// Builds the system sign-in session for `url`, private (`prefersEphemeralWebBrowserSession`): it neither reads
    /// nor leaves Safari's cookies. Without that, Shopify's login cookie from an earlier customer stays in Safari
    /// after sign-out (sign-out is an app request, not a browser visit), so on a shared device the next person
    /// would be signed in as that customer without being asked who they are.
    static func makeWebAuthSession(url: URL, scheme: String,
                                   handler: @escaping ASWebAuthenticationSession.CompletionHandler) -> ASWebAuthenticationSession {
        let session = ASWebAuthenticationSession(url: url, callbackURLScheme: scheme, completionHandler: handler)
        session.prefersEphemeralWebBrowserSession = true
        return session
    }

    /// Shows `url` in a private ASWebAuthenticationSession (see `makeWebAuthSession`; Safari's sign-in is not
    /// shared, so the customer always enters their email) and calls back with the callback URL,
    /// `SIGN_IN_CANCELLED` when the person closes it, or `SIGN_IN_FAILED`.
    func startSystem(url: URL, scheme: String,
                     completion: @escaping (Result<URL, CustomerAuth.Failure>) -> Void) {
        let session = Self.makeWebAuthSession(url: url, scheme: scheme) { [weak self] callback, error in
            MainActor.assumeIsolated {
                self?.webAuthSession = nil
                if let callback { return completion(.success(callback)) }
                let nsError = error as NSError?
                let cancelled = nsError?.domain == ASWebAuthenticationSessionErrorDomain
                    && nsError?.code == ASWebAuthenticationSessionError.canceledLogin.rawValue
                completion(.failure(CustomerAuth.Failure(
                    code: cancelled ? "SIGN_IN_CANCELLED" : "SIGN_IN_FAILED",
                    message: nsError?.localizedDescription ?? "no callback")))
            }
        }
        session.presentationContextProvider = self
        webAuthSession = session
        if !session.start() {
            webAuthSession = nil
            completion(.failure(CustomerAuth.Failure(code: "SIGN_IN_FAILED", message: "ASWebAuthenticationSession did not start")))
        }
    }

    /// Shows `url` in an embedded WKWebView presented from `presenter` as a sheet and calls back once: with
    /// the first navigation to `scheme`, or `SIGN_IN_CANCELLED` when the person taps Cancel or swipes the sheet
    /// down. `inspectable` sets the web view's `isInspectable` (iOS 16.4 and later); the plugin passes the app's
    /// own `isWebDebuggable` setting. Each sheet gets a fresh non-persistent website data store, so a sign-in never
    /// reuses the Shopify session of an earlier one.
    ///
    /// `presenter` is the app's root controller; the sheet is presented from the top controller above it (see
    /// `topPresenter`), because UIKit refuses to present from a controller that is already presenting something
    /// (checkout, another plugin's modal) and says nothing. When the sheet still did not appear the completion
    /// runs with `SIGN_IN_FAILED`, so the call rejects and the next `signInCustomer` is not refused as "already in
    /// progress".
    func startEmbedded(url: URL, scheme: String, inspectable: Bool, presenter: UIViewController,
                       completion: @escaping (Result<URL, CustomerAuth.Failure>) -> Void) {
        let sheet = Self.makeEmbeddedSheet(url: url, scheme: scheme, inspectable: inspectable, completion: completion)
        Self.topPresenter(from: presenter).present(sheet, animated: true)
        if sheet.presentingViewController == nil {
            completion(.failure(CustomerAuth.Failure(
                code: "SIGN_IN_FAILED", message: "The sign-in page could not be presented over the current screen.")))
        }
    }

    /// The controller to present from: `root`, or the last controller reached by following `presentedViewController`,
    /// stopping at one that is being dismissed (UIKit will not present from it).
    static func topPresenter(from root: UIViewController) -> UIViewController {
        var top = root
        while let next = top.presentedViewController, !next.isBeingDismissed { top = next }
        return top
    }

    /// Builds the sheet `startEmbedded` presents: a navigation controller around a `CustomerSignInWebViewController`,
    /// with that controller set as the delegate of the navigation controller's presentation controller so a swipe
    /// down reaches it. The delegate must be set before presenting, and on the navigation controller (the
    /// presented controller), not the root. Separate from `startEmbedded` so tests check the same wiring without
    /// putting the sheet on screen.
    static func makeEmbeddedSheet(url: URL, scheme: String, inspectable: Bool,
                                  completion: @escaping (Result<URL, CustomerAuth.Failure>) -> Void)
        -> UINavigationController {
        let controller = CustomerSignInWebViewController(
            url: url, scheme: scheme, inspectable: inspectable, completion: completion)
        let sheet = UINavigationController(rootViewController: controller)
        sheet.presentationController?.delegate = controller
        return sheet
    }

    /// Removes every website data record (cookies, storage, caches) whose display name is `shopify.com` or ends
    /// in `.shopify.com` from `WKWebsiteDataStore.default()`, the store the app's own web view uses. Until the
    /// embedded sign-in moved to a non-persistent store, it kept Shopify's sign-in cookies there, so after a
    /// sign-out that could not reach Shopify's logout endpoint the next sign-in might reuse that session. The
    /// plugin calls this on every sign-out. Records of the shop's own domain (for example `*.myshopify.com`,
    /// shown as `myshopify.com`) are kept. Runs on the main actor, as WebKit requires; never reads or logs
    /// cookie values.
    static func removeLegacyShopifyWebsiteData() async {
        let store = WKWebsiteDataStore.default()
        let types = WKWebsiteDataStore.allWebsiteDataTypes()
        let records = await store.dataRecords(ofTypes: types).filter { isShopifyRecord($0.displayName) }
        guard !records.isEmpty else { return }
        await store.removeData(ofTypes: types, for: records)
    }

    /// Whether a website data record's display name (its registrable domain) belongs to `shopify.com`;
    /// case-insensitive.
    nonisolated static func isShopifyRecord(_ displayName: String) -> Bool {
        let name = displayName.lowercased()
        return name == "shopify.com" || name.hasSuffix(".shopify.com")
    }
}

/// Embedded sign-in page that intercepts the custom-scheme callback, as Shopify's React Native sample does.
///
/// Reports through `completion` once, on whichever of these exits comes first:
/// - the callback: the first navigation to `scheme` is cancelled, the sheet is dismissed, then it reports the URL;
/// - Cancel: the sheet is dismissed, then it reports `SIGN_IN_CANCELLED`;
/// - a swipe down: UIKit has already dismissed the sheet, so it reports `SIGN_IN_CANCELLED` at once.
///
/// Any later exit reports nothing. The swipe only reaches this controller when it is the delegate of the
/// presentation controller of the navigation controller it sits in (`CustomerSignInSession.makeEmbeddedSheet`).
/// Main actor only, like every `UIViewController`.
final class CustomerSignInWebViewController: UIViewController, WKNavigationDelegate,
    UIAdaptivePresentationControllerDelegate {
    /// The authorize URL.
    private let url: URL
    /// The callback scheme to intercept.
    private let scheme: String
    /// Value for the web view's `isInspectable` (iOS 16.4 and later).
    private let inspectable: Bool
    /// The pending report; set to nil by the first exit, so later exits report nothing.
    private var completion: ((Result<URL, CustomerAuth.Failure>) -> Void)?

    /// Creates the controller. `completion` runs once, on the first exit (see the type's documentation);
    /// `inspectable` decides whether Safari Web Inspector can attach to the sign-in page.
    init(url: URL, scheme: String, inspectable: Bool,
         completion: @escaping (Result<URL, CustomerAuth.Failure>) -> Void) {
        self.url = url
        self.scheme = scheme
        self.inspectable = inspectable
        self.completion = completion
        super.init(nibName: nil, bundle: nil)
    }

    /// Not supported.
    required init?(coder: NSCoder) { fatalError("init(coder:) is not supported") }

    /// Builds the web view and loads the authorize URL. The web view gets its own non-persistent website data
    /// store, so the Shopify sign-in cookies are neither shared with the app's web view nor kept after the
    /// sheet closes.
    override func viewDidLoad() {
        super.viewDidLoad()
        let configuration = WKWebViewConfiguration()
        configuration.websiteDataStore = .nonPersistent()
        let webView = WKWebView(frame: view.bounds, configuration: configuration)
        webView.autoresizingMask = [.flexibleWidth, .flexibleHeight]
        webView.navigationDelegate = self
        if #available(iOS 16.4, *) { webView.isInspectable = inspectable }
        view.addSubview(webView)
        navigationItem.leftBarButtonItem = UIBarButtonItem(barButtonSystemItem: .cancel, target: self, action: #selector(cancel))
        webView.load(URLRequest(url: url))
    }

    /// Ends the sign-in as cancelled (the Cancel button).
    @objc private func cancel() {
        finish(.failure(CustomerAuth.Failure(code: "SIGN_IN_CANCELLED", message: "cancelled")))
    }

    /// Dismisses the sheet, then reports, unless something has already reported.
    private func finish(_ result: Result<URL, CustomerAuth.Failure>) {
        guard let completion = takeCompletion() else { return }
        dismiss(animated: true) { completion(result) }
    }

    /// Returns the pending completion and clears it, so only the first caller gets it.
    private func takeCompletion() -> ((Result<URL, CustomerAuth.Failure>) -> Void)? {
        let pending = completion
        completion = nil
        return pending
    }

    /// The person swiped the sheet down. UIKit calls this only after an interactive dismissal has finished (not
    /// after `finish`'s own `dismiss`), so it reports `SIGN_IN_CANCELLED` directly: calling `dismiss` again on a
    /// controller that is no longer presented may never run its completion.
    func presentationControllerDidDismiss(_ presentationController: UIPresentationController) {
        takeCompletion()?(.failure(CustomerAuth.Failure(code: "SIGN_IN_CANCELLED", message: "dismissed")))
    }

    /// Stops at the callback scheme and finishes with it; allows everything else.
    func webView(_ webView: WKWebView, decidePolicyFor navigationAction: WKNavigationAction,
                 decisionHandler: @escaping (WKNavigationActionPolicy) -> Void) {
        if let target = navigationAction.request.url, target.scheme == scheme {
            decisionHandler(.cancel)
            finish(.success(target))
            return
        }
        decisionHandler(.allow)
    }
}

/// Helper for the sign-in hint validation.
private extension String {
    /// `self`, or nil when empty.
    var nilIfEmpty: String? { isEmpty ? nil : self }
}
