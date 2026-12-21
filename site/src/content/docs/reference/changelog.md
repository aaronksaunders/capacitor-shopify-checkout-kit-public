---
title: "Changelog"
description: "Release history."
---

All notable changes to this project are documented here. The project follows
[Semantic Versioning](https://semver.org/).

## 0.3.1 (2026-12-21)

Additive: nothing to change unless you want the new option. Run `npx cap sync` after upgrading (this release changes native code).

### Added

- `registerDevice` takes an optional `unregisterKey`, sent to your server as `unregisterKey` (iOS and Android): a secret your app makes up and keeps, so that the server can require it before it removes the device. Unit tested on Android and on an iOS simulator.

## 0.3.0 (2026-12-21)

Everything since 0.2.0, on the `latest` tag: `npm install capacitor-shopify-checkout-kit`, then `npx cap sync` (this release changes native code).

### Breaking Changes

- **`storeDomain` must be `<store>.myshopify.com`**, in `configureStorefront` and `configureCustomerAccounts`, on iOS, Android and the web. Custom domains and any other host now reject `INVALID_OPTIONS`; change the setting to your store's `.myshopify.com` domain (Shopify admin, Settings → Domains). Signed-in customers stay signed in through the upgrade and that change.
- `apiVersion`, in both calls, must be `YYYY-MM` or `unstable` (absent or blank still means `2026-10`); anything else now rejects `INVALID_OPTIONS`.
- Web: `configureStorefront` used to resolve and do nothing. It now rejects `INVALID_OPTIONS` for a missing token or a domain that is not accepted, and keeps the settings in memory for `presentCart`. A start-up call that is not awaited or caught now becomes an unhandled rejection, and a web development build with placeholder settings starts failing.
- The `ShopifyCheckoutKitPlugin` interface has two new required methods, `presentCart` and `registerDevice`. Hand-written mocks or wrappers typed as that interface stop type-checking until they add them.
- Run `npx cap sync` after upgrading, so the native projects get the new methods.

### Security

- The plugin sends the Storefront token and the signed-in customer's access token only to a `<store>.myshopify.com` host. Before, any host that JavaScript (including an injected script) configured was accepted.
- `apiVersion` is checked before it becomes part of a request URL.
- A saved customer session is now tied to the store domain it was signed in under, and is not used with another. A session saved by an earlier version is bound to the domain first configured after the upgrade.

### Added

- `presentCart({ lines, attachCustomer, linkAction })`: creates a Storefront API cart and presents its checkout in one call, on iOS, Android and the web. A signed-in customer is attached when customer accounts are configured for the same store; if attaching fails, a new cart is created and checkout opens anonymously. If the customer signs out before checkout appears, nothing is presented and the call rejects `NOT_SIGNED_IN`. `quantity` is limited to 2147483647. The presented cart is recorded for `checkPendingCheckout`. Every call creates a new cart. If nothing asked for is in stock, the call rejects `CART_UPDATE_FAILED` and no checkout opens; if only some of it is, checkout opens with what is available. New types: `CartLineInput`, `PresentCartOptions`, `PresentCartResult`, `PresentCartRejectCode`.
- `registerDevice({ serverUrl, pushToken, liveActivityToken, pushToStartToken, platform, appVersion })`: POSTs the device's push tokens to `<serverUrl>/devices` from native code (iOS and Android) with the signed-in customer's Customer Account access token as `Authorization: Bearer`. The token stays native: it is refreshed like other customer calls, never logged, and never passes through JavaScript. Resolves `{ ok: true }` on HTTP 200; rejects `INVALID_ARGUMENT`, `NOT_CONFIGURED`, `FORBIDDEN_SERVER`, `NOT_SIGNED_IN`, `SESSION_EXPIRED`, `UNAUTHORIZED` (HTTP 401), `SERVER_ERROR`, `NETWORK_ERROR` or `REQUEST_FAILED` (token refresh failed, or an unexpected native error). `serverUrl` must be `https://` (no user info, query or fragment), except `http://` for `localhost`, `127.0.0.1` and `10.0.2.2`, and must match an origin listed natively in `plugins.ShopifyCheckoutKit.deviceServerOrigins` in `capacitor.config`; without that list the call rejects `NOT_CONFIGURED`, and another origin rejects `FORBIDDEN_SERVER`. Web rejects `UNIMPLEMENTED`. New types: `RegisterDeviceOptions`, `RegisterDeviceResult`, `RegisterDeviceRejectCode`.

### Fixed

- Android: a malformed percent-escape in the sign-in callback URL (which any app can send) crashed the app. `signInCustomer` now rejects `SIGN_IN_FAILED`.
- Android: a request still running on an account that `configureCustomerAccounts` had replaced could get its access token. It now rejects `NOT_SIGNED_IN`, as on iOS.

### Documented

- `registerDevice` sends your server the customer's full Customer Account access token; signing out does not unregister the device; do not ship `http://` development origins in `deviceServerOrigins`.
- A guide section, [Registering a device with your own server](/guides/register-device/). `registerDevice` is unit tested on iOS and Android, and has not yet been run on a device against a real server.
- `getOrderTracking` has been tested against a live store on physical iOS and Android devices.
- What has been tested, and what is still open, is now one [Test coverage](/guides/testing/#test-coverage) table in the guide.
- A docs site under `site/`, deployed to GitHub Pages from the public repository.

## Biometric Sign-In 0.1.0 (2026-12-21)

First release of `capacitor-shopify-biometric-sign-in` on npm: `npm install capacitor-shopify-biometric-sign-in`. It needs plugin 0.3.0 or later.

### Added

- Face ID, Touch ID or fingerprint sign-in for returning customers, on top of the plugin's customer sign-in. It is TypeScript with no native code of its own and no UI: your app draws the screens from the state it reports. The biometric check is a JavaScript gate and does not lock the Shopify session. See [its guide](/guides/biometric-sign-in/), which also lists what it cannot do and what has not been tried on a device.
- It needs `@capgo/capacitor-native-biometric` 8.3.6 or later, or 9. Versions before 8.3.6 are listed in advisory [GHSA-vx5f-vmr6-32wf](https://github.com/advisories/GHSA-vx5f-vmr6-32wf).

## Assistant 0.1.0-beta.1 (2026-12-10)

`capacitor-shopify-assistant` only: `npm install capacitor-shopify-assistant@beta`. The plugin is unchanged.

### Documented

- [Build your own server](packages/assistant/BUILD-YOUR-OWN-SERVER.md) has a section on writing the server with the Vercel AI SDK, and links to a second, smaller reference server built with Express.
- The package's docs now describe both reference servers.

## 0.3.0-beta.0 Preview (2026-12-10)

A preview release, on the `beta` tag: `npm install capacitor-shopify-checkout-kit@beta`. It comes with a preview of `capacitor-shopify-assistant`, an AI shopping assistant built on this plugin.

### Added

- `presentCart({ lines, attachCustomer, linkAction })`: creates a Storefront API cart and presents its checkout in one call, on iOS, Android and the web. A signed-in customer is attached when customer accounts are configured for the same store; if attaching fails, a new cart is created and checkout opens anonymously. If the customer signs out before checkout appears, nothing is presented and the call rejects `NOT_SIGNED_IN`. `quantity` is limited to 2147483647. The presented cart is recorded for `checkPendingCheckout`. Every call creates a new cart. If nothing asked for is in stock, the call rejects `CART_UPDATE_FAILED` and no checkout opens; if only some of it is, checkout opens with what is available. New types: `CartLineInput`, `PresentCartOptions`, `PresentCartResult`, `PresentCartRejectCode`.

### Changed

- Web: `configureStorefront` used to resolve and do nothing. It now rejects `INVALID_OPTIONS` for a missing domain or token, or a domain with a scheme, path or port, as iOS and Android do, and keeps the settings in memory for `presentCart`. Because it can now reject, a web development build that passes placeholder or incomplete settings may start failing at start-up.

### Documented

- `getOrderTracking` has been tested against a live store on physical iOS and Android devices.
- What has been tested, and what is still open, is now one [Test coverage](/guides/testing/#test-coverage) table in the guide, in place of the verification notes spread across the guide and README.
- A docs site under `site/` (Astro Starlight), generated from this README, the guide and this changelog, and deployed to GitHub Pages from the public repository.

## 0.2.0 (2026-12-10)

### Added

- Capacitor 8 support. The same package now installs and builds in Capacitor 8 and Capacitor 9 apps, with Swift Package Manager, CocoaPods and Android. Capacitor 8 apps must raise their iOS deployment target to 16.0 and `minSdkVersion` to 26 first; see [Capacitor 8](/getting-started/installation/#capacitor-8). Capacitor 7 and older remain unsupported.

### Changed

- The peer dependency is now `@capacitor/core >=8.0.0` (was `>=9.0.0`).
- iOS (SPM): `Package.swift` depends on `capacitor-swift-pm` (the Capacitor 8 package, its `Capacitor` and `Cordova` products, as in Capacitor's plugin template) instead of `ionic-team/capacitor`. Capacitor 9's `npx cap sync` rewrites it to the app's own Capacitor package, as it does for every plugin, so Capacitor 9 apps build as before.
- Android: under Android Gradle Plugin 8 (Capacitor 8) the plugin applies the Kotlin Gradle plugin itself; under AGP 9 it still uses AGP's built-in Kotlin. The plugin's `minSdkVersion` no longer drops below 26 when the app sets a lower one, so such an app gets a clear manifest-merge error instead of a plugin built for an untested API level.

### Documented

- Customer sign-in and order history have been tested on physical iOS and Android devices.

## 0.1.2 (2026-12-09)

### Fixed

- `import` of the package, `/events` or `/analytics` in plain Node (no bundler) failed with `Cannot find module '.../dist/esm/definitions'`. The compiled files now import each other with `.js` extensions.
- README: the steps that create an app now build it before Capacitor needs `dist/`, and show a non-interactive `npx cap init` command.
- Guide: the complete example shows errors on the page, and the `firstVariantId`, `createCart` and `withDevStoreChannel` snippets no longer fail type-checking as unused in a new Vite app.

### Documented

- On iOS, a URL that leads to a successfully loaded page other than checkout does not fire `checkoutFail`, and its preload stays `loading`. This is how Checkout Kit behaves; the plugin is unchanged.
- Order history has been run against a live store on a simulator and an emulator; the docs list what is still untested.
- The iOS warning about `attachCustomerToCart` during sign-out is narrowed to the cases that still need a second `signOutCustomer({ cartId })`.
- The sample store domain in the docs is now `{your-store}.myshopify.com`, because the old one is a real address.

## 0.1.1 (2026-12-09)

### Fixed

- The API section of the README showed every method as returning `any`. The documented types are correct again; the code is unchanged.

## 0.1.0 (2026-12-09)

First release: a Capacitor 9 plugin for Shopify Checkout Kit v4.

### Added

- `configure` and `getConfiguration`, `preload` and `clearPreload`, `present` and `dismiss`, and
  `respondToGeolocationRequest` (Android).
- Events: `checkoutStart`, `checkoutUpdate`, `checkoutComplete`, `checkoutFail`, `checkoutDismiss`,
  `checkoutLinkClick`, `preloadStateChange` and `geolocationRequest` (Android).
- iOS (Swift Package Manager and CocoaPods) and Android implementations. Web apps are not
  supported for checkout; a web fallback that navigates to the checkout URL lets shared code run in
  a browser.
- `OrderConfirmation` type for `checkout.order` (`id`, `permalink_url`, `label`).
- `CheckoutRejectCode` type for the codes `present` and `preload` reject with.
- `capacitor-shopify-checkout-kit/events`, a framework-agnostic helper: `initCheckout` configures
  the plugin and adds the `checkoutComplete`, `checkoutFail`, `checkoutDismiss` and
  `preloadStateChange` listeners once, after the window `load` event, and undoes a setup that
  failed halfway; `onCheckoutOutcome` and `onPreloadStateChange` return their unsubscribe
  function; `openCheckout` waits for setup before presenting. The package now has an `exports`
  map (`.`, `./events`, `./analytics` and `./package.json`).
- `capacitor-shopify-checkout-kit/analytics`: `toAnalyticsEvent` maps `checkoutStart` and `checkoutComplete` to vendor-neutral `begin_checkout` and `purchase` data (currency, value in major units, items), de-duplicating purchases by order id, plus `checkoutValue`, `toAnalyticsItems`, `fromMinorUnits`, `minorUnitExponent` and `resetAnalyticsDedupe`. `Checkout.line_items` and `Checkout.totals` are now typed (`LineItem`, `Total`; amounts in minor units). No analytics SDK is bundled.
- Customer sign-in (iOS and Android; web rejects `UNIMPLEMENTED`), done natively so
  no token reaches JavaScript: `configureCustomerAccounts`, `signInCustomer` (system browser
  session or a web view inside the app, the default; on Android an Auth Tab when the browser supports one, else a
  Custom Tab), `getCustomerSession`, `attachCustomerToCart` (Storefront API
  `cartBuyerIdentityUpdate`, so checkout opens prefilled) and `signOutCustomer`, plus the
  `customerSessionChange` event. Sessions are stored in the Keychain (iOS) or encrypted with an
  Android Keystore key, and refreshed before use. `signOutCustomer({ cartId })` also removes the
  cart's delivery addresses and clears the preloaded checkout, so the next person on the device
  does not see the customer's details. Android apps set `shopifyCustomerAccountShopId` in
  `variables.gradle`. Setup: "Customer sign-in" in `docs/GUIDE.md`.
- Lost-order detection: `present` takes an optional `cartId`, which the plugin remembers on the device
  until a listener receives `checkoutComplete`. `checkPendingCheckout` then asks the Storefront API
  whether that cart still exists; a deleted cart means an order was placed whose `checkoutComplete`
  never arrived (for example, the app was ended while the buyer paid in another app).
  `configureStorefront` gives it the Storefront settings when the app does not call
  `configureCustomerAccounts`. See "Orders whose `checkoutComplete` was lost" in `docs/GUIDE.md`.
- Order history for signed-in customers (iOS and Android; web rejects `UNIMPLEMENTED`):
  `getCustomerOrders` (one page, with `sortBy`, `reverse`, `search` and date `filter`),
  `getCustomerOrder` (lines with `productId`, `variantId`, `sku` and image, totals, shipping address and shipments, by `orderId` or `orderNumber`),
  `getOrderTracking` (a one-call "where is my order") and the `iterateCustomerOrders` helper that
  pages through every order. Orders are read natively from the Customer Account API with the
  stored session. `ORDER_NOT_FOUND` joins the customer account reject codes. See "Order history" in `docs/GUIDE.md`.
- Production-level order data: `confirmationNumber`, `cancelReason`, `refunds` and `totalRefunded`,
  `discounts` and a line's `totalDiscount`, `shippingMethod`, `billingAddress`, `payment`, `edited`,
  `requiresShipping` and `returnable` on an order; `isPickedUp` and a tracking `events` timeline on
  a shipment; `hasMoreLineItems` and `hasMoreFulfillments` so truncation is visible. A line is titled
  by Shopify's `name`, which includes the variant.
- `getCustomerProfile`: name, email, phone, default and saved addresses of the signed-in customer.
- `deleteCustomerAddress` and `setDefaultCustomerAddress`: manage the signed-in customer's saved
  addresses (iOS and Android; web rejects `UNIMPLEMENTED`). Both resolve with the refreshed profile.
  New reject codes `ADDRESS_NOT_FOUND` and `DEFAULT_ADDRESS_DELETE`. See "The customer's profile" in
  `docs/GUIDE.md`.
- `signInCustomer({ loginHint, locale })` prefills the sign-in page's email and language.
- Customer Account API requests (order and profile reads, address changes) retry twice on throttling (HTTP 429 or a `THROTTLED` error), honouring
  `Retry-After` up to 10 seconds, before rejecting `REQUEST_FAILED`.

### Behaviour to Know About

- `preload` and `present` accept only absolute `https://` URLs and reject anything else with
  `INVALID_URL`.
- `present` rejects with `PRESENTATION_FAILED` when iOS cannot show the sheet.
- A checkout that disappeared without being reported closed gets its `checkoutDismiss` at the next
  `present` (iOS) or `dismiss` (iOS and Android).
- `checkoutStart`, `checkoutUpdate` and `checkoutComplete` are never dropped: if a snapshot cannot be
  serialized, the event carries a minimal snapshot with `id`, `status`, `currency` and `order`.
- `dismiss` resolves before the sheet has finished closing; `checkoutDismiss` fires once it is gone.
  On Android, `present` waits up to about a second for a closing sheet.
- `allowedMessageOrigins` is reported sorted.
- On Android, web permission requests are denied and file inputs are not supported.
- `signOutCustomer` also forgets the remembered sign-in email and the pending checkout record; with
  `cartId` it clears the email, phone and delivery addresses on that cart.
- On iOS, `presentation: 'system'` uses a private browser session, so the customer enters their email
  each time. Android's system browser shares the browser's sign-in; use `embedded` on shared devices.
- Only HTTP 400 or 401 from a token refresh ends the customer session. Other failures reject
  `REQUEST_FAILED` and keep it.

### Known Limitations

- `checkoutStart` is not guaranteed for every presentation.
- Draft order invoice URLs emit no checkout events apart from `checkoutDismiss`
  ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).
- Password-protected storefronts are not supported by Checkout Kit.
- Android: file uploads, camera and microphone are not available inside checkout, so payment
  methods that ask for an ID photo or document cannot be completed there. iOS supports them.
- Customer sign-in has been tried end to end on the iOS simulator and an Android emulator, with
  sign-in inside the app and the emailed one-time code. Still open at this release: `presentation: 'system'`
  on Android (Auth Tab or Custom Tab), real devices, a cart attached more than an hour earlier, and
  other sign-in methods such as Shop or passkeys.
- Order history has been run against a live store on the iOS simulator and an Android emulator, but
  not on physical devices, and not every call or field: see "Order history" in `docs/GUIDE.md`.
- Attaching the customer prefills checkout. Whether checkout also offers what depends on being
  signed in, such as store credit, saved cards or B2B pricing, is not verified.
- Lost-order detection has not caught a real lost order yet, and `ordered` means "probably placed",
  since an expired cart also disappears. A test order confirmed that the Storefront API returns the
  cart before payment and `null` after. Closing a real checkout while it said "Processing" still
  delivered `checkoutComplete`, so that case never reached it.
- iOS: if an `attachCustomerToCart` that was still in flight during `signOutCustomer({ cartId })`
  rejects `REQUEST_FAILED`, call `signOutCustomer({ cartId })` again: Shopify may have attached the
  customer anyway. An attach that succeeds late removes the customer itself.
- `presentation: 'system'` on Android is untested: Auth Tab needs a browser such as Chrome 137 or
  later, and whether a result still arrives after Android recreates the activity is unknown.
