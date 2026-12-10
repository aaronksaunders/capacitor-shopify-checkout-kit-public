// swift-tools-version: 5.9
// SPM manifest of the iOS plugin; apps get it through `npx cap sync`. Keep the Capacitor dependency a URL.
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
        .package(url: "https://github.com/ionic-team/capacitor.git", from: "9.0.0"),
        // Shopify Checkout Kit v4 (Swift package lives in the checkout-kit monorepo).
        .package(url: "https://github.com/Shopify/checkout-kit.git", from: "4.2.0")
    ],
    targets: [
        .target(
            name: "ShopifyCheckoutKitPlugin",
            dependencies: [
                .product(name: "Capacitor", package: "capacitor"),
                .product(name: "ShopifyCheckoutKit", package: "checkout-kit")
            ],
            path: "ios/Sources/ShopifyCheckoutKitPlugin"),
    ]
)
