---
title: "Platform Support"
description: "Every method and event on iOS, Android and web, in one table."
---

✅ supported · ⚠️ supported with a difference (see the note) · ➖ accepted but does nothing · ❌ rejects

The web column exists so shared code runs in a browser during development. Checkout itself is native only. For behaviour differences in detail, see [Platform differences](../platform-differences/).

## Checkout

<div class="support">

| Method | iOS | Android | Web | Notes |
| --- | :-: | :-: | :-: | --- |
| `configure` | ✅ | ✅ | ✅ | `dragHandleColor` is applied on Android only. |
| `getConfiguration` | ✅ | ✅ | ✅ | Android leaves out `title` while the localized default is in use. Web reports `sdkVersion: 'web'`. |
| `preload` | ✅ | ⚠️ | ➖ | Android can reject `NO_ACTIVITY`. Web only emits `preloadStateChange` `idle`. |
| `clearPreload` | ✅ | ✅ | ➖ | |
| `present` | ⚠️ | ⚠️ | ⚠️ | iOS rejects `PRESENTATION_FAILED` when it can't show the sheet. Android resolves and then fires `checkoutDismiss`. Web navigates the page to checkout, with no events. |
| `dismiss` | ✅ | ✅ | ➖ | Android fires `checkoutDismiss` at once. iOS fires it once the sheet is gone. |
| `respondToGeolocationRequest` | ➖ | ✅ | ➖ | iOS shows the system location prompt itself. |
| `configureStorefront` | ✅ | ✅ | ⚠️ | Web keeps the settings in memory, for `presentCart` only. |
| `presentCart` | ✅ | ✅ | ⚠️ | Web creates the cart and navigates the page to checkout, with no customer and no events. |
| `checkPendingCheckout` | ✅ | ✅ | ➖ | Web always resolves `{ status: 'none' }`. |

</div>

## Customer Accounts and Orders

Every method in this section rejects `UNIMPLEMENTED` on the web.

<div class="support">

| Method | iOS | Android | Web | Notes |
| --- | :-: | :-: | :-: | --- |
| `configureCustomerAccounts` | ✅ | ✅ | ❌ | Android also needs `shopifyCustomerAccountShopId`. See [Native project setup](../../getting-started/native-setup/). |
| `signInCustomer` | ✅ | ⚠️ | ❌ | On Android, `presentation: 'system'` uses an Auth Tab or Custom Tab. See [Test coverage](../../guides/testing/#test-coverage). |
| `getCustomerSession` | ✅ | ✅ | ❌ | |
| `attachCustomerToCart` | ✅ | ✅ | ❌ | |
| `signOutCustomer` | ✅ | ✅ | ❌ | |
| `getCustomerOrders` | ✅ | ✅ | ❌ | |
| `getCustomerOrder` | ✅ | ✅ | ❌ | |
| `getOrderTracking` | ✅ | ✅ | ❌ | |
| `getCustomerProfile` | ✅ | ✅ | ❌ | |
| `deleteCustomerAddress` | ✅ | ✅ | ❌ | |
| `setDefaultCustomerAddress` | ✅ | ✅ | ❌ | |
| `registerDevice` | ✅ | ✅ | ❌ | Unit tested on both platforms; not yet run on a device against a real server. See [Register a device](../../guides/register-device/). |

</div>

## Events

<div class="support">

| Event | iOS | Android | Web | Notes |
| --- | :-: | :-: | :-: | --- |
| `checkoutStart` | ✅ | ✅ | ➖ | Not guaranteed, especially with preloading. |
| `checkoutUpdate` | ✅ | ✅ | ➖ | |
| `checkoutComplete` | ✅ | ✅ | ➖ | |
| `checkoutFail` | ✅ | ✅ | ➖ | `web_view_not_supported` is sent on Android only. |
| `checkoutDismiss` | ✅ | ✅ | ➖ | |
| `checkoutLinkClick` | ✅ | ✅ | ➖ | |
| `preloadStateChange` | ✅ | ✅ | ⚠️ | Web only ever reports `idle`. |
| `geolocationRequest` | ➖ | ✅ | ➖ | Android only. You answer it with `respondToGeolocationRequest`. |
| `customerSessionChange` | ✅ | ✅ | ➖ | |

</div>

## Inside the Checkout Page

| Feature | iOS | Android |
| --- | :-: | :-: |
| Camera and microphone requests | ✅ | ❌ denied |
| File inputs (for example ID upload) | ✅ | ❌ cancelled |
| Location | ✅ system prompt | ✅ via `geolocationRequest` |
| Apple Pay and Google Pay | Coming soon | Coming soon |
| Accelerated checkout buttons outside checkout | ❌ not wrapped | ❌ not wrapped |

## Requirements

| | iOS | Android |
| --- | --- | --- |
| Minimum OS | iOS 16 | API 26 |
| Native SDK | Checkout Kit 4.2 (SPM or CocoaPods) | `com.shopify:checkout-kit:4.1.1` |
| Capacitor | 8 or 9 | 8 or 9 |
| Build | Xcode with Swift Package Manager or CocoaPods | JDK 21; AGP 8 or 9; compileSdk 36 or 37 |
