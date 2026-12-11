// Unit tests for the embedded customer sign-in sheet (`CustomerSignInSession.makeEmbeddedSheet` and
// `CustomerSignInWebViewController`): a swipe down reports SIGN_IN_CANCELLED exactly once and nothing reports
// after it, the web view is inspectable only when the plugin says so, and it keeps its cookies in a
// non-persistent website data store. The sheet is built through the same function `startEmbedded` uses but is
// not put on screen: the swipe is simulated by calling the delegate UIKit calls after an interactive dismissal,
// and the callback by calling the navigation delegate with a fake navigation action. The real swipe on a
// simulator is a manual check (gate leaf-1.1:G6).
//
// Run: `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<sim>'
// -only-testing:ShopifyCheckoutKitPluginTests/CustomerSignInUITests`.

// swiftlint:disable force_cast force_unwrapping

import AuthenticationServices
import UIKit
import WebKit
import XCTest
@testable import ShopifyCheckoutKitPlugin

/// A navigation action whose request the test chooses. `WKNavigationAction` has no public initializer that
/// takes a request, so the test overrides the getter.
private final class FakeNavigationAction: WKNavigationAction {
    /// The request reported to the navigation delegate.
    private let fakeRequest: URLRequest

    /// Creates an action that navigates to `url`.
    init(url: URL) {
        fakeRequest = URLRequest(url: url)
        super.init()
    }

    /// See `WKNavigationAction.request`.
    override var request: URLRequest { fakeRequest }
}

/// Builds the embedded sign-in sheet off screen and drives its exits directly. Main actor, like UIKit.
@MainActor
final class CustomerSignInUITests: XCTestCase {
    /// The authorize page; never actually reached, the test only builds the web view.
    private let authorizeURL = URL(string: "https://example.invalid/authorize")!
    /// The callback scheme the controller intercepts.
    private let scheme = "shop.123.app"

    /// Results the sheet reported, in order.
    private var reports: [Result<URL, CustomerAuth.Failure>] = []

    /// Builds the sheet exactly as `startEmbedded` does and returns it with its sign-in controller.
    private func makeSheet(inspectable: Bool = false) -> (UINavigationController, CustomerSignInWebViewController) {
        let sheet = CustomerSignInSession.makeEmbeddedSheet(
            url: authorizeURL, scheme: scheme, inspectable: inspectable) { [weak self] in self?.reports.append($0) }
        return (sheet, sheet.viewControllers.first as! CustomerSignInWebViewController)
    }

    /// Does what UIKit does after the person swipes the sheet down: calls the presentation controller's delegate.
    private func simulateSwipeDismiss(_ sheet: UINavigationController) throws {
        let presentationController = try XCTUnwrap(sheet.presentationController)
        let delegate = try XCTUnwrap(
            presentationController.delegate, "the sheet's presentation controller has no delegate")
        delegate.presentationControllerDidDismiss?(presentationController)
    }

    /// The `WKWebView` the controller added to its view.
    private func webView(of controller: CustomerSignInWebViewController) throws -> WKWebView {
        controller.loadViewIfNeeded()
        return try XCTUnwrap(controller.view.subviews.compactMap { $0 as? WKWebView }.first)
    }

    func testSwipeDismissReportsCancelledOnce() throws {
        let (sheet, _) = makeSheet()

        try simulateSwipeDismiss(sheet)
        try simulateSwipeDismiss(sheet)

        XCTAssertEqual(reports.count, 1)
        guard case .failure(let failure)? = reports.first else { return XCTFail("expected a failure, got \(reports)") }
        XCTAssertEqual(failure.code, "SIGN_IN_CANCELLED")
    }

    func testCallbackAfterSwipeDismissReportsNothing() throws {
        let (sheet, controller) = makeSheet()
        let webView = try webView(of: controller)
        try simulateSwipeDismiss(sheet)

        var policy: WKNavigationActionPolicy?
        let callback = URL(string: "\(scheme)://callback?code=abc&state=xyz")!
        controller.webView(webView, decidePolicyFor: FakeNavigationAction(url: callback)) { policy = $0 }
        let cancel = try XCTUnwrap(controller.navigationItem.leftBarButtonItem)
        _ = controller.perform(cancel.action!)

        XCTAssertEqual(policy, .cancel, "the callback navigation is still stopped")
        XCTAssertEqual(reports.count, 1, "only the swipe reported")
    }

    func testWebViewInspectableFollowsFlag() throws {
        guard #available(iOS 16.4, *) else { throw XCTSkip("isInspectable needs iOS 16.4") }
        XCTAssertFalse(try webView(of: makeSheet(inspectable: false).1).isInspectable)
        XCTAssertTrue(try webView(of: makeSheet(inspectable: true).1).isInspectable)
    }

    func testWebViewUsesNonPersistentDataStore() throws {
        let store = try webView(of: makeSheet().1).configuration.websiteDataStore

        XCTAssertFalse(store.isPersistent)
        XCTAssertFalse(store === WKWebsiteDataStore.default())
    }

    func testSystemSessionIsPrivateSoSafariSignInIsNeitherReadNorLeft() {
        let session = CustomerSignInSession.makeWebAuthSession(
            url: authorizeURL, scheme: "shop.123.app") { _, _ in }

        XCTAssertTrue(session.prefersEphemeralWebBrowserSession)
    }

    func testTopPresenterIsTheRootWhenNothingIsPresented() {
        let root = UIViewController()
        XCTAssertTrue(CustomerSignInSession.topPresenter(from: root) === root)
    }

    func testTopPresenterFollowsWhatIsAlreadyPresentedButNotWhatIsBeingDismissed() {
        let window = UIWindow(frame: UIScreen.main.bounds)
        let root = UIViewController()
        window.rootViewController = root
        window.makeKeyAndVisible()
        let checkout = UIViewController()
        root.present(checkout, animated: false)
        XCTAssertTrue(CustomerSignInSession.topPresenter(from: root) === checkout,
                      "presenting from the root would be refused while checkout is up")
        let beingDismissed = BeingDismissedController()
        checkout.present(beingDismissed, animated: false)
        XCTAssertTrue(CustomerSignInSession.topPresenter(from: root) === checkout,
                      "a controller that is being dismissed is skipped")
    }
}

/// A controller that reports it is being dismissed, as one does for the length of its dismissal animation.
private final class BeingDismissedController: UIViewController {
    /// See `UIViewController.isBeingDismissed`.
    override var isBeingDismissed: Bool { true }
}

// swiftlint:enable force_cast force_unwrapping
