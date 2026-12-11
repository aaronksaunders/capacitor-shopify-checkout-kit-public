// swift-tools-version: 5.9
// SPM manifest of the iOS plugin; apps get it through `npx cap sync`. Keep the Capacitor dependency a URL.
// One manifest serves Capacitor 8 and 9. It depends on `capacitor-swift-pm`, the package a Capacitor 8 app
// itself uses (any other identity vending `Capacitor` makes SPM fail with conflicting targets). On
// Capacitor 9, `npx cap sync` rewrites this dependency in the installed copy to the app's `capacitor-ios`
// package (which vends `Capacitor` and `Cordova` too). A range rather than `from:` keeps Capacitor 9's
// "built for Capacitor 8" sync warning away.
import PackageDescription

let package = Package(
    name: "CapacitorShopifyCheckoutKit",
    platforms: [.iOS(.v16)],
    products: [
        .library(
            name: "CapacitorShopifyCheckoutKit",
            targets: ["ShopifyCheckoutKitPlugin"])
    ],
    dependencies: [
        .package(url: "https://github.com/ionic-team/capacitor-swift-pm.git", "8.0.0"..<"10.0.0"),
        // Shopify Checkout Kit v4 (Swift package lives in the checkout-kit monorepo).
        .package(url: "https://github.com/Shopify/checkout-kit.git", from: "4.2.0")
    ],
    targets: [
        .target(
            name: "ShopifyCheckoutKitPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor-swift-pm"),
                // The prebuilt Capacitor 8 framework imports `Cordova`; without it the plugin compiles only
                // inside an app that links Cordova itself. Capacitor's plugin template lists both too.
                .product(name: "Cordova", package: "capacitor-swift-pm"),
                .product(name: "ShopifyCheckoutKit", package: "checkout-kit")
            ],
            path: "ios/Sources/ShopifyCheckoutKitPlugin"),
        .testTarget(
            name: "ShopifyCheckoutKitPluginTests",
            dependencies: [
                "ShopifyCheckoutKitPlugin",
                .product(name: "ShopifyCheckoutKit", package: "checkout-kit")
            ],
            path: "ios/Tests/ShopifyCheckoutKitPluginTests")
    ]
)
