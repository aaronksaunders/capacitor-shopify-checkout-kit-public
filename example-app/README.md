# Checkout Kit example app

A vanilla TypeScript + Vite Capacitor app that exercises `capacitor-shopify-checkout-kit`: configure,
preload, present and dismiss, with every plugin event and call result in an on-screen log. It also shows customer
sign-in with Face ID or a fingerprint, using
[`capacitor-shopify-biometric-sign-in`](../packages/biometric-sign-in/README.md) from this repository.

## Requirements

- Node 24 or later (the Capacitor 9 CLI refuses to run on older versions)
- Xcode (iOS) and/or Android Studio (Android)
- A Shopify store you can test with, such as a development store

## 1. Get a Storefront API token

1. Create a development store from the Shopify Dev Dashboard (or a Partner account) and add a
   product with a price.
2. Install the [Headless channel](https://apps.shopify.com/headless) and create a storefront.
3. Make sure the product is published to that Headless channel.
4. Under the storefront's Storefront API settings, allow reading product listings and reading and
   writing checkouts.
5. Copy the **public** access token.

> **Warning:** anything whose name starts with `VITE_` is compiled into the web bundle and ships
> inside the app binary, where anyone can read it. Only the public Storefront API token belongs
> there. Never put an Admin API token, a private Storefront token or any other secret in a `VITE_`
> variable.

Checkout Kit does not support password-protected storefronts, and development stores always have
the password on. If checkout fails with `storefront_password_required`, add
`channel=headless-storefronts` to the checkout URL (testing only; see
["Password-protected development stores"](../docs/GUIDE.md#password-protected-development-stores) in the user guide). In the app, tick "Dev store
password workaround (testing only)" before "Add to cart": the checkout URL it fills in then carries
the parameter. For a pasted URL, append `&channel=headless-storefronts` yourself. To pay without a charge, activate Shopify's Test payment gateway and use card number `1`.

## 2. Fill in `.env`

From `example-app/`:

```bash
cp .env.example .env
```

Set `VITE_SHOPIFY_STORE_DOMAIN` (for example `your-dev-store.myshopify.com`) and
`VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN`. `.env` is git-ignored. Without it the app still works with a
pasted checkout URL.

## Optional: customer sign-in and orders

The Orders section signs a customer in and reads their order history (`getCustomerOrders`,
`getOrderTracking`). It needs the store set up as in
[Customer sign-in](../docs/GUIDE.md#customer-sign-in) and two more `.env` values,
`VITE_SHOPIFY_CA_SHOP_ID` and `VITE_SHOPIFY_CA_CLIENT_ID` (both public). Android apps also set
`shopifyCustomerAccountShopId` in `android/variables.gradle`. Tap Sign in, then Load orders (the search box
is optional), Next page, or type an order number and tap Track order. Load profile reads the customer's name, email, phone and saved addresses (`getCustomerProfile`), and
Newest order in full reads one order with its confirmation number, refunds, discounts, payment status and
shipment timeline (`getCustomerOrder`). The optional email box prefills Shopify's sign-in page (`loginHint`); the
device language is sent as `locale`. List addresses reads the saved addresses, Make second default calls
`setDefaultCustomerAddress` on the second one and Delete last address calls `deleteCustomerAddress` on the last
non-default one (Shopify refuses to delete the default). Both need the `customer_write_customers` permission.
Results appear in the event log.

Sign-in is handled by the biometric sign-in package, set up in `src/accounts.ts`. Once signed in, tap **Use Face ID to
sign in**; **Sign out** then keeps the Shopify session, and **Sign in with Face ID** replaces the email code. Enrol a
biometric first (iOS Simulator: Features > Face ID > Enrolled). The first start of an installation ends a session
that is already stored. What the package guarantees, and what the biometric check does not protect against, is in its
[README](../packages/biometric-sign-in/README.md).

## 3. Build and run

The app uses the plugin in the parent folder and the package in `packages/biometric-sign-in/`. From the repository root:

```bash
npm install
```

Then, from `example-app/`:

```bash
npm run plugin:refresh
```

```bash
npm install
```

```bash
npm run sync
```

`plugin:refresh` comes first: it builds the sign-in package into `vendor/`, and `npm install` fails on a fresh clone
while that file is missing.

```bash
npx cap run ios --list          # list simulators and devices
npx cap run ios --target <id>   # run on the one you choose
```

> **Warning:** without `--target`, `cap run` may pick a connected phone instead of a simulator. Pass `--target` to be sure. The first iOS build downloads Swift packages and the first Android build downloads Gradle dependencies, so allow several minutes.

```bash
npx cap run ios
```

```bash
npx cap run android
```

Run `npm run sync` again after changing `.env`, the app, the plugin or the sign-in package. `.npmrc` makes npm
install a copy of the plugin rather than a symlink, so `cap sync` rewrites the copy's `Package.swift` and
leaves the repository's alone. `npm run sync` rebuilds the plugin and the package, refreshes those copies, builds the
app and syncs; a plain `npx cap sync` would keep the old copies.

## Using the app

1. **Load products**, then **Add to cart**: this creates a cart with the Storefront API
   (version 2026-10) and fills in its checkout URL. Or paste a checkout URL yourself.
2. Optionally pick an appearance and tap **Configure**, or tap **Preload**.
3. Tap **Present** to open checkout. The log shows the events, newest first. For `checkoutStart` and `checkoutComplete` it also logs an `analytics` entry: the `begin_checkout` or `purchase` data from `toAnalyticsEvent` (`capacitor-shopify-checkout-kit/analytics`), with amounts in major units. A completed order is logged once, however often `checkoutComplete` arrives. See [Analytics](../docs/GUIDE.md#analytics).

**Dismiss** calls `dismiss()`; the native sheet covers the button while checkout is open, so use
**Present, then dismiss after 3 s** to close an open sheet from code. **Present twice** calls
`present()` twice in a row; the second resolves `presented: false`. The URL field is cleared after
`checkoutComplete`, because a completed cart cannot be presented again. The app
declines Android geolocation requests because it declares no location permission.

`npm start` runs the UI in a browser. There, `present` navigates the page to the checkout URL.

## Unit tests

The Storefront client, the log, the sign-in settings and the sample controls are covered by Vitest:

```bash
npm run test:coverage
```

## End-to-end tests

Maestro flows live in [`../.maestro`](../.maestro/README.md). Install the app on a simulator or
emulator, then:

```bash
npm run maestro:ios -- --exclude-tags=needs-checkout-url,needs-store
```

```bash
npm run maestro:android -- -e CHECKOUT_URL='https://your-dev-store.myshopify.com/cart/c/...'
```
