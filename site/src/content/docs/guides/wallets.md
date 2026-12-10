---
title: "Apple Pay and Google Pay"
description: "Turn on wallets inside checkout."
---

The checkout sheet is Shopify's web checkout, so Apple Pay and Google Pay are the store's own wallet buttons. The plugin has no option to turn on or configure them.

:::note[Coming soon]
Apple Pay and Google Pay through this plugin are on the roadmap and have not been checked on devices yet. This section describes how Checkout Kit itself handles wallets (Checkout Kit 4.2.0 on iOS and 4.1.1 on Android).
:::

|         | Apple Pay        | Google Pay                             |
| ------- | ---------------- | -------------------------------------- |
| iOS     | Expected to work | Not expected to appear                 |
| Android | Not available    | Expected to work after the setup below |

## Turn the Wallet on in Your Store

You need a payment provider that supports the wallet, such as Shopify Payments. In Shopify admin, go to Settings → Payments and turn the wallet on. The exact steps depend on your provider; see Shopify's help for [Apple Pay](https://help.shopify.com/en/manual/payments/accelerated-checkouts/apple-pay) and [Google Pay](https://help.shopify.com/en/manual/payments/accelerated-checkouts/google-pay).

Do not expect either button while the store uses the [Test payment gateway](/guides/testing/#test-payments).

## Apple Pay on iOS

You should not need an Apple Pay merchant ID, certificate or entitlement in your app: WebKit [allows Apple Pay in every `WKWebView`](https://webkit.org/blog/13152/webkit-features-in-safari-16-0/) from iOS 16, the plugin's minimum, and the page that asks for payment is Shopify's checkout. We found no Shopify statement that says so for this sheet, and Shopify's Apple Pay help page still says buyers must use Safari.

The merchant ID and certificates in Shopify's [accelerated checkouts](https://shopify.dev/docs/storefronts/mobile/checkout-kit/accelerated-checkouts) documentation are for native Apple Pay and Shop Pay buttons outside checkout, which this plugin does not include.

## Google Pay on Android

Checkout Kit already enables what Google Pay needs in its web view, including the manifest entries, so your project needs no code or manifest change. You do need to:

1. Turn Google Pay on in your store, as above.
2. Register your app in your own Google Pay & Wallet Console with the integration type **Gateway**, and publish the integration. Google asks this of apps that show another company's checkout in a web view; see [Google Pay in Android WebView](https://developers.google.com/pay/api/android/guides/recipes/using-android-webview). Shopify's documentation does not mention this step.

The buyer's device needs Android System WebView 137 or later and Google Play services 25.18.30 or later. On older devices there is no Google Pay button, and the plugin sends no event or error about it.

## Google Pay on iOS

Do not offer it. Google [requires](https://developers.google.com/pay/api/web/guides/recipes/using-ios-wkwebview) changes to the web view that Checkout Kit 4.2.0 does not appear to make.

## Check That It Works

Use a real phone with a card in its wallet, on a store with the wallet turned on. Open checkout, see that the button appears and that tapping it opens the wallet's payment sheet, then cancel. That does not prove a payment completes.

To complete a test order, read Shopify's [Shopify Payments test mode](https://help.shopify.com/en/manual/payments/shopify-payments/testing-shopify-payments) page first. Apple Pay and Google Pay use real cards even in test mode, and Shopify advises against test mode on a store that takes real orders.

Do not rely on a simulator or emulator. An emulator whose WebView or Play services is older than the versions above cannot show Google Pay.
