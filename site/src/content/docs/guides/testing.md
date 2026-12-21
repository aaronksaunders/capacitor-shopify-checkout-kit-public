---
title: "Testing Your Integration"
description: "Test payments, unit tests and development stores."
---

## Test Payments

Do not test with real cards. Use one of Shopify's test modes:

- **Test payment gateway** (also called the Bogus gateway). In Shopify admin, go to Settings → Payments. If a card provider is active, deactivate it first. Then search the providers for "Bogus" (the gateway only appears after you search), select **Test payment gateway** and activate it. Pay with card number `1`, the name "Test payment gateway", any future expiry date, any CVV and an order total over $1. Nothing is charged. Never do this on a store that takes real orders, because real payments stop until you switch back.
- **Shopify Payments test mode**, if your store uses Shopify Payments. Use Shopify's test card numbers. Apple Pay and Google Pay behave differently; see [Wallets in checkout](/guides/wallets/#check-that-it-works).

Shopify's help says the test gateway needs a paid plan and does not mention development stores. On the development store used to build this plugin, the Test payment gateway was already active. See Shopify's help on the [Test payment gateway](https://help.shopify.com/en/manual/checkout-settings/test-orders/payments-test-mode).

## Unit-Testing Your App

In a unit test (Vitest or Jest with jsdom) the plugin runs its web implementation, so `present` navigates and no events fire. Mock the plugin instead, keep the listeners it receives, and fire the events your code handles:

```ts
import { vi } from 'vitest';

/** Listeners the code under test registered, by event name. */
const listeners = new Map<string, ((event?: unknown) => void)[]>();

vi.mock('capacitor-shopify-checkout-kit', () => ({
  ShopifyCheckoutKit: {
    configure: vi.fn(async () => ({})),
    present: vi.fn(async () => ({ presented: true })),
    dismiss: vi.fn(async () => undefined),
    addListener: vi.fn(async (name: string, listener: (event?: unknown) => void) => {
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      return { remove: async () => undefined };
    }),
  },
}));

/** Fires a plugin event at the listeners the code under test added. */
export function fire(name: string, event?: unknown): void {
  listeners.get(name)?.forEach((listener) => listener(event));
}

// In a test, after your code has added its listeners:
// fire('checkoutComplete', { checkout: { id: 'c1', status: 'completed', currency: 'USD',
//   line_items: [], totals: [], links: [], order: { id: 'gid://shopify/Order/1', permalink_url: 'https://...' } } });
// fire('checkoutDismiss');
```

## Password-Protected Development Stores

This is the one full explanation; other sections link here.

Development stores always have a storefront password, and Checkout Kit fails with `storefront_password_required` on them. A store on a paid plan can remove the password instead (see Shopify's help on the [password page](https://help.shopify.com/en/manual/online-store/themes/password-page)); development stores cannot.

For **testing only**, append `channel=headless-storefronts` to the checkout URL:

```ts
/** Testing only: lets checkout open on a password-protected development store. */
export function withDevStoreChannel(checkoutUrl: string): string {
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}
```

With the Checkout Kit versions in the [compatibility table](/getting-started/installation/), this opened checkout on iOS and Android, and a test order completed on both iOS and Android. Shopify does not document it and may change it. Never ship it; remove it for a store without a password. The plugin does not add it for you. The README Quick start and the [complete example](/getting-started/complete-example/) put it behind an `isDevStore` flag.

## The Sample App

[`example-app/`](/getting-started/overview/) is a small app for trying checkout, customer sign-in (with Face ID or a fingerprint, through the [biometric sign-in package](/guides/biometric-sign-in/)), orders and addresses, with events and call results logged on screen. To run it:

1. In the repository root, run `npm install`.
2. In `example-app/`, copy `.env.example` to `.env` and set `VITE_SHOPIFY_STORE_DOMAIN` and `VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN` (the public token only). Without `.env`, you can still paste a checkout URL.
3. In `example-app/`, run `npm run plugin:refresh`, then `npm install`, then `npm run sync`. `plugin:refresh` comes first: it builds the sign-in package into `vendor/`, and `npm install` fails on a fresh clone while that file is missing.
4. Run `npx cap run ios` or `npx cap run android`.

On a development store, tick "Dev store password workaround (testing only)" before "Add to cart"; the app then adds `channel=headless-storefronts` to the checkout URL it fills in.

Run `npm run sync` again after changing `.env`, the app, the plugin or the sign-in package. The full steps are in [`example-app/README.md`](/getting-started/overview/).

## Test Coverage

What has been run end to end against a live store, and what is still open. Items move to the first table as they are checked.

| Area | Checked on | How |
| --- | --- | --- |
| Checkout: present, preload, events, dismiss, test orders | iOS simulator and Android emulator | Shopify's test gateway |
| `presentCart`: checkout opens | Physical iPhone (order completed), iOS simulator, Android emulator (no order placed) | Live store |
| Customer sign-in | Physical iOS and Android devices, iOS simulator, Android emulator (API 33) | Emailed one-time code |
| Attach, prefilled checkout, session after relaunch, sign-out | iOS simulator and Android emulator (API 33) | Also: closing the sign-in page, sign-out offline (Android), "Don't keep activities" |
| Order list, order detail, `getOrderTracking` | Physical iOS and Android devices, iOS simulator, Android emulator | Live store; fields checked against Customer Account API `2026-10`; mapping unit-tested on both platforms |
| Sorting by total, search | Android emulator | Live store |
| `registerDevice` | Android: JVM unit tests (`DeviceRegistrarTest`) against a local HTTP server, covering the `deviceServerOrigins` allowlist, argument checks, the 401 refresh and retry, no redirect following and no token in failures. iOS: `DeviceRegistrarTests` (XCTest) to the same expectations, run on the iOS Simulator. Web: rejects `UNIMPLEMENTED` (Vitest) | Fake servers only: no device has registered against a real server through the plugin yet |
| `checkPendingCheckout` | iOS (cart that no longer exists); Android unit tests | Storefront API returns the cart before payment and `null` after |
| Lost order: a real payment whose `checkoutComplete` was lost | iOS simulator | Shopify's test gateway; the app was ended about a second after "Pay now", and on relaunch `checkPendingCheckout` reported `ordered` and the demo app showed "Your order was placed" |

Not yet run against a store:

| Area | Open items |
| --- | --- |
| `presentCart` | A physical Android phone; a sold-out or partly stocked variant (unit-tested on web, iOS and Android) |
| Customer sign-in | `presentation: 'system'` on Android (Auth Tab needs Chrome 137 or later, or Custom Tab); a cart attached more than an hour earlier; Shop and passkey sign-in; store credit, saved cards or B2B pricing for an attached customer |
| Order history | Lookup by `orderNumber` (including stores with an order-number prefix or suffix); date filters; a second page; orders with refunds, discounts, several tracking events or more lines than one call returns; how soon a new order appears; search on product names |
| Lost orders | A real payment whose `checkoutComplete` was lost, on Android |
| `registerDevice` | A real device against a real server; a server that redirects or answers 401 after a refresh, on a device |
| Wallets | Apple Pay and Google Pay through the plugin (coming soon) |
