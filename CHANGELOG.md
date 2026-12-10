# Changelog

All notable changes to this project are documented here. The project follows
[Semantic Versioning](https://semver.org/).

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

### Behaviour to know about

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

### Known limitations

- `checkoutStart` is not guaranteed for every presentation.
- Draft order invoice URLs emit no checkout events apart from `checkoutDismiss`
  ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).
- Password-protected storefronts are not supported by Checkout Kit.
- Android: file uploads, camera and microphone are not available inside checkout, so payment
  methods that ask for an ID photo or document cannot be completed there. iOS supports them.
- Customer sign-in has been tried end to end on the iOS simulator and an Android emulator, with
  sign-in inside the app and the emailed one-time code. Not yet verified: `presentation: 'system'`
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
