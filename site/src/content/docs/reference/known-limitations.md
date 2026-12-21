---
title: "Known Limitations"
description: "What the plugin does not do yet."
---

- **Android: listeners added too early can be lost.** Capacitor's Android bridge calls `Bridge.reset()` from `BridgeWebViewClient.onPageStarted`, and since [ionic-team/capacitor#7962](https://github.com/ionic-team/capacitor/pull/7962) that removes every plugin's listeners. `onPageStarted` can arrive after early page scripts have already called `addListener`, so all listeners are dropped silently; Logcat shows `No listeners found for event checkoutDismiss`. We saw it in about 1 in 5 runs on an API 33 emulator with Android System WebView 109. It affects every Capacitor plugin and is not fixed here. Add listeners after the window `load` event, or right before `present()`. See [Add listeners after the page has loaded](/getting-started/present-checkout/#add-listeners-after-the-page-has-loaded).
- `checkoutStart` is not guaranteed, especially with preloading. See [The event lifecycle](/guides/event-lifecycle/).
- Draft order invoice URLs emit only `checkoutDismiss`, so a completed order is not reported ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).
- Only absolute `https://` URLs are accepted (surrounding whitespace is ignored). Anything else, including `http://`, rejects with `INVALID_URL`.
- Password-protected storefronts are not supported: checkout fails with `storefront_password_required`. Development stores always have a password; for a testing-only workaround with `channel=headless-storefronts`, see [Password-protected development stores](/guides/testing/#password-protected-development-stores).
- iOS: if an `attachCustomerToCart` that was still in flight during `signOutCustomer({ cartId })` rejects `REQUEST_FAILED`, call `signOutCustomer({ cartId })` again: Shopify may have attached the customer anyway. An attach that succeeds late removes the customer itself.
- `checkPendingCheckout` reporting `ordered` means "probably placed": an expired cart also disappears. See [Orders whose `checkoutComplete` was lost](/guides/event-lifecycle/#orders-whose-checkoutcomplete-was-lost).
- What has been tested against a live store, and what is still open, is listed in [Test coverage](/guides/testing/#test-coverage).
- Payment methods that hand off to another app (bank apps, buy now pay later) need a way back into your app: Universal Links on iOS and App Links on Android, on your own domain. The plugin does not set these up and the guide does not cover them yet; see Shopify's [offsite payments](https://shopify.dev/docs/storefronts/mobile/checkout-kit/offsite-payments) page.
- **Android: no file uploads, camera or microphone in checkout.** The plugin cancels file pickers and denies camera and microphone requests from the checkout page, so a payment method that asks for a document or ID photo (some buy now pay later providers do) cannot be completed on Android. iOS handles these natively. Ordinary checkouts do not ask for them. See [Platform differences](/reference/platform-differences/).
- Accelerated checkout buttons (Apple Pay and Shop Pay buttons outside checkout) are not wrapped.
- `registerDevice` is unit tested on iOS and Android, but has not yet been run on a device against a real server. See [Test coverage](/guides/testing/#test-coverage).
- `storeDomain` must be the store's `<store>.myshopify.com` domain; custom domains are rejected.
- Web apps and PWAs are not supported; see the note at the top of this page.
