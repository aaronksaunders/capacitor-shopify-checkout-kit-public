# Capacitor Shopify Checkout Kit: User Guide

This guide takes you from a Shopify store and a Capacitor 8 or 9 app to a working checkout on a device, and then, optionally, to customers who sign in and get a checkout with their details filled in. It assumes you have installed the plugin ([step 1 of Start here](../README.md#start-here)). For every method and type, see the [API reference](../README.md#api).

Follow these sections in order the first time:

1. [Before you start](#before-you-start): store, token, product, test payments.
2. [Create a cart](#create-a-cart).
3. [Present checkout](#present-checkout). Or do both in one call with [`presentCart`](#buy-now-with-presentcart).
4. [Run it on a device](#run-it-on-a-device).
5. [A complete example](#a-complete-example): one file you can copy.
6. Optional: [customer sign-in](#customer-sign-in): store and app setup, then sign in, attach the customer to the cart, check out and sign out. Then, if you like, [order history](#order-history) and [biometric sign-in](../packages/biometric-sign-in/README.md).

The rest is reference: [the event lifecycle](#the-event-lifecycle), [preloading](#preloading), [appearance and theming](#appearance-and-theming), [links](#links-inside-checkout), [wallets](#wallets-in-checkout), [location requests](#location-requests), [closing checkout from code](#close-checkout-from-code), [error handling](#error-handling), [reading checkout data](#reading-checkout-data), [the web fallback](#the-web-fallback), [testing your integration](#testing-your-integration), [troubleshooting](#troubleshooting), the [FAQ](#faq) and a [glossary](#glossary). Material for plugin contributors and for migrating from v3 is [at the end](#for-plugin-contributors).
## Before you start

You need a Shopify store, a public Storefront API token, a product variant ID and a way to pay without a real card. Terms are explained in the [Glossary](#glossary).

### 1. Get a store domain and a public Storefront API token

1. Use a Shopify store you can test with. A [development store](https://shopify.dev/docs/apps/build/stores/development-stores) is free, but has a storefront password; see step 3.
2. Add a product with a price, and make sure it is in stock. Checkout also needs a way to deliver it: a shipping zone with a rate that covers your test address (Settings → Shipping and delivery), or a product that does not require shipping. Without one, checkout opens but the buyer cannot continue past delivery.
3. Install the [Headless channel](https://apps.shopify.com/headless) from the Shopify App Store and create a storefront in it.
4. Publish your product to that Headless storefront.
5. In the storefront's **Storefront API** settings, give the token these permissions (Shopify's [access scope](https://shopify.dev/docs/api/usage/access-scopes) names in brackets):
   - read product listings (`unauthenticated_read_product_listings`): needed to find a variant ID;
   - read and write checkouts (`unauthenticated_read_checkouts`, `unauthenticated_write_checkouts`): Shopify maps these to `Cart`, so `cartCreate` needs the write scope.
6. Copy the **public** access token from the same Storefront API settings page.

The scope names come from Shopify's access-scope reference. The Headless channel's settings may use different wording; pick the permissions that match the descriptions above.

Without these permissions, the Storefront API answers with an error in the GraphQL `errors` array, or the product query returns an empty list. We have not confirmed Shopify's exact error text.

Your store domain is the `*.myshopify.com` domain, written below as `{your-store}.myshopify.com`. You find it in Shopify admin under Settings → Domains. The plugin accepts only this form in `storeDomain`, not a custom domain, because it sends tokens to that host.

> **Warning: keep secrets out of the app.**
>
> - Only the public Storefront API token belongs in an app. Anyone can extract it from the binary; Shopify intends it to be public.
> - Never put an Admin API token (it starts with `shpat_`), an API secret or a private Storefront token in an app. Anyone who extracts it controls your store's data.
> - With Vite, every variable whose name starts with `VITE_` is compiled into the web bundle and ships inside the app binary. Treat it as public.

### 2. Find a product variant ID

A cart line needs a product variant ID, a GID such as `gid://shopify/ProductVariant/1234567890`. This query returns the first variant that is for sale:

```ts
/** Returns the ID of the first variant of the first product that is for sale. */
export async function firstVariantId(storeDomain: string, storefrontAccessToken: string): Promise<string> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
    },
    body: JSON.stringify({
      query: `{ products(first: 5) { nodes { title variants(first: 1) { nodes { id availableForSale } } } } }`,
    }),
  });
  const { data, errors } = await response.json();
  if (errors?.length) throw new Error(errors[0].message); // for example a missing permission
  for (const product of data.products.nodes) {
    const variant = product.variants.nodes[0];
    if (variant?.availableForSale) return variant.id;
  }
  throw new Error('No product for sale is published to this storefront.');
}
```

**Symptoms:** an empty `products` list means the product is not published to the Headless storefront, or the token lacks the product listings permission. An error from `cartCreate` (next section) usually means the token lacks the checkouts permissions.

`2026-10` is the Storefront API version this plugin was tested with. `apiVersion` takes `YYYY-MM` or `unstable`; anything else rejects `INVALID_OPTIONS`. Shopify retires old versions, so use a [currently supported version](https://shopify.dev/docs/api/usage/versioning).

### 3. Development stores have a storefront password

Checkout Kit does not support it, so checkout fails with `storefront_password_required`. There is a testing-only workaround; see [Password-protected development stores](#password-protected-development-stores). The README Quick start and the [complete example](#a-complete-example) apply it behind an `isDevStore` flag.

### 4. Set up test payments

To finish a checkout without a real card, turn on Shopify's test payment gateway before your first run. See [Test payments](#test-payments).

## Create a cart

Checkout Kit does not create carts. Create one with the Storefront API `cartCreate` mutation and pass its `checkoutUrl` to the plugin. If you only need a "Buy now" button, [`presentCart`](#buy-now-with-presentcart) creates the cart for you.

```ts
/** A Storefront API cart: its ID and the URL to present. */
interface Cart {
  id: string;
  checkoutUrl: string;
}

/** Creates a cart with one line of `variantId`. */
export async function createCart(storeDomain: string, storefrontAccessToken: string, variantId: string): Promise<Cart> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken, // the public token
    },
    body: JSON.stringify({
      query: `mutation CartCreate($input: CartInput) {
        cartCreate(input: $input) {
          cart { id checkoutUrl }
          userErrors { field message }
        }
      }`,
      variables: { input: { lines: [{ merchandiseId: variantId, quantity: 1 }] } },
    }),
  });
  if (!response.ok) throw new Error(`Storefront API returned HTTP ${response.status}`);
  const { data, errors } = await response.json();
  const failure = errors?.[0] ?? data.cartCreate.userErrors[0];
  if (failure) throw new Error(failure.message);
  return data.cartCreate.cart;
}
```

Notes:

- `checkoutUrl` is an `https://` URL. The plugin rejects any other URL with `INVALID_URL`.
- Keep the cart `id` if you want to add lines later with `cartLinesAdd`, then use the `checkoutUrl` that mutation returns.
- A cart can be checked out once. After `checkoutComplete`, create a new cart.
- The sample app's Storefront client is in [`example-app/src/storefront.ts`](../example-app/src/storefront.ts).

## Present checkout

Do the setup once when your app starts: configure the plugin and add your listeners. Then call `present` from your checkout button. Do not add listeners inside a component that renders more than once, or every event reaches your code several times.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Configures the plugin and adds the listeners. Runs once, after the window `load` event. */
export async function initCheckout(): Promise<void> {
  await ShopifyCheckoutKit.configure({ title: 'Checkout' });
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    console.log('Order created', checkout.order?.id);
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    console.log('Checkout closed');
  });
}

/** Call from your checkout button. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  if (!presented) {
    // A checkout is already open or still closing. Nothing new was shown.
  }
}

// Wait for `load` before adding listeners (see the next section for why).
if (document.readyState === 'complete') void initCheckout();
else window.addEventListener('load', () => void initCheckout(), { once: true });
```

`present` resolves as soon as the sheet starts to open. It does not wait for the buyer. Follow the rest through events.

`addListener` returns a handle. Call `handle.remove()` when you no longer need a listener, or `ShopifyCheckoutKit.removeAllListeners()` to remove them all.

### Buy now with `presentCart`

If you do not keep a cart of your own, for example for a "Buy now" button, `presentCart` creates one and presents its checkout in one call. Call `configureStorefront` once at start-up (or `configureCustomerAccounts`, which carries the same settings), and add your listeners as above.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { PresentCartRejectCode } from 'capacitor-shopify-checkout-kit';

/** Once at start-up. */
export async function setUpBuyNow(): Promise<void> {
  await ShopifyCheckoutKit.configureStorefront({
    storeDomain: '{your-store}.myshopify.com',
    storefrontAccessToken: 'your-public-storefront-token',
  });
}

/** From a "Buy now" button. Disable the button until this settles. */
export async function buyNow(variantId: string): Promise<void> {
  try {
    const { presented, cartId, customerAttached } = await ShopifyCheckoutKit.presentCart({
      lines: [{ merchandiseId: variantId, quantity: 1 }],
    });
    console.log({ presented, cartId, customerAttached });
  } catch (error) {
    const code = (error as { code?: PresentCartRejectCode }).code;
    if (code === 'REQUEST_FAILED') alert('Check your connection and try again.');
    else if (code === 'CART_UPDATE_FAILED') alert('This item cannot be bought right now.');
    else throw error;
  }
}
```

What to know:

- `merchandiseId` is a [variant GID](#2-find-a-product-variant-id) and `quantity` a whole number from 1 to 2147483647. Anything else rejects `INVALID_OPTIONS` before any request.
- A signed-in customer is attached to the cart, so checkout opens prefilled. Pass `attachCustomer: false` to turn that off. It also needs `configureCustomerAccounts` to name the same store domain as the cart (ignoring case); the customer's token is never sent to another store. If attaching fails for any reason, checkout still opens, anonymously, with `customerAttached: false`. It uses a second, new cart (and its `cartId`), because the first one may carry the customer even though attaching failed. If creating that cart fails, the call rejects. A signed-out buyer in an app that configures customer accounts takes this path too.
- If the customer signs out after being attached but before checkout appears, nothing is presented and the call rejects `NOT_SIGNED_IN`; see [Customer sign-in](#sign-in-attach-check-out-sign-out).
- On Android `presentCart` waits for customer account calls made before it, such as `getCustomerOrders`, because they run one at a time. On iOS it does not.
- If nothing you asked for is in stock, the call rejects `CART_UPDATE_FAILED` with Shopify's reason and no checkout opens. If only some of it is, checkout opens with what is available and the result does not say what is missing, so check availability first if that matters.
- The cart is recorded for [`checkPendingCheckout`](#orders-whose-checkoutcomplete-was-lost) when it is presented, so you do not pass a `cartId` yourself.
- `presented: false` means a checkout was already open. The new cart exists but was not shown or recorded.
- **Every call creates a new cart**, so a double tap creates two. Disable the button while the call is pending.
- A rejection carries no `cartId`, even when the cart was created and presenting it failed (`INVALID_URL`, `NO_VIEW_CONTROLLER`, `NO_ACTIVITY` or `PRESENTATION_FAILED`).
- In a browser it creates the cart and navigates the page to checkout, without a customer or events; see [The web fallback](#the-web-fallback).

All reject codes are in the [API reference](../README.md#presentcart).

### Add listeners after the page has loaded

On Android, Capacitor's bridge removes every plugin's listeners when the page starts loading: `BridgeWebViewClient.onPageStarted` calls `Bridge.reset()`, which calls `removeAllListeners()` on every plugin since [ionic-team/capacitor#7962](https://github.com/ionic-team/capacitor/pull/7962). `onPageStarted` can arrive after your early scripts have already called `addListener`. Then all listeners are gone, no checkout event reaches your code, and Logcat shows `No listeners found for event checkoutDismiss`.

We saw this in about 1 in 5 Android runs, on an API 33 emulator with Android System WebView 109. It affects every Capacitor plugin and is not fixed in this one. Use one of these two patterns.

Add listeners after the window `load` event, as the sample app does in `example-app/src/main.ts`:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Adds the app's listeners. */
async function start(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => console.log('Checkout closed'));
}

// Wait for `load`, so Android's bridge reset cannot drop the listeners.
if (document.readyState === 'complete') {
  void start();
} else {
  window.addEventListener('load', () => void start(), { once: true });
}
```

Or add listeners right before `present()` and remove them after `checkoutDismiss`:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { PluginListenerHandle } from '@capacitor/core';

/** Presents checkout with listeners that live only as long as this checkout. */
export async function presentWithListeners(checkoutUrl: string): Promise<void> {
  const handles: PluginListenerHandle[] = [];
  const removeAll = async (): Promise<void> => {
    await Promise.all(handles.splice(0).map((handle) => handle.remove()));
  };
  handles.push(
    await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
      console.log('Order created', checkout.order);
    }),
    await ShopifyCheckoutKit.addListener('checkoutDismiss', () => void removeAll()),
  );
  try {
    const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
    if (!presented) await removeAll(); // no new checkout, so no dismiss will come for these
  } catch (error) {
    await removeAll();
    throw error;
  }
}
```

Prefer the first pattern. The second one has two traps:

- Any `checkoutDismiss` removes these listeners, including one from an earlier checkout that is still closing. Use it only when no other code presents checkout.
- On iOS, if an earlier checkout disappeared without being reported closed, `present` first emits that checkout's `checkoutDismiss`. That runs `removeAll()` before the new checkout opens, so the new checkout has no listeners.

### In a framework app (React, Angular, Vue)

In a framework app, components mount, unmount and (in React's StrictMode) run their effects twice, and code in an Angular initializer or root constructor usually runs before the window `load` event. So do not add plugin listeners in components. Set the plugin up once, after `load`, and let components subscribe.

The plugin ships this setup as `capacitor-shopify-checkout-kit/events`, so you do not have to write it:

```ts
import { initCheckout, onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

// At startup. Safe to call any number of times; do not await it here.
void initCheckout({ title: 'Checkout' });

// In a component. The return value unsubscribes.
const unsubscribe = onCheckoutOutcome((outcome) => {
  if (outcome.type === 'complete') console.log('Order created', outcome.event.checkout.order);
  if (outcome.type === 'fail') console.warn('Checkout failed', outcome.event.error.code);
  if (outcome.type === 'dismiss') console.log('Checkout closed');
});

// From your checkout button.
export async function onCheckoutTapped(checkoutUrl: string): Promise<boolean> {
  return openCheckout(checkoutUrl);
}

// When the component goes away.
unsubscribe();
```

What it does for you:

- **`initCheckout(options)`** waits for the window `load` event, calls `configure(options)`, then adds the `checkoutComplete`, `checkoutFail`, `checkoutDismiss` and `preloadStateChange` listeners, exactly once per app run. Every call returns the same promise, which resolves with the configuration (including `sdkVersion`); options passed to later calls are ignored. If `configure` or an `addListener` call rejects, the listeners already added are removed and the next call sets up again, so a retry never adds a listener twice.
- **`onCheckoutOutcome(fn)`** calls `fn` with `{ type: 'complete', event }`, `{ type: 'fail', event }` or `{ type: 'dismiss' }`, and returns the function that unsubscribes. Every subscriber hears every outcome; one that throws is logged and does not stop the others. A `dismiss` follows every checkout that opened, including one that completed or failed.
- **`onPreloadStateChange(fn)`** does the same for `preloadStateChange` events.
- **`openCheckout(checkoutUrl)`** awaits `initCheckout`, then calls `present` and resolves with `presented`. A tap that comes before `load` still waits for the listeners. If setup has not started, it starts it with the options of your last `initCheckout` call.

Use either this helper or your own `addListener` calls for these four events, not both: the helper does not know about listeners you add, and `removeAllListeners()` also removes the helper's, after which it hears nothing until the app restarts. Other events (`checkoutStart`, `checkoutLinkClick`, `geolocationRequest` and so on) you add yourself, after `load`, as described above.

Where to call it:

- **React:** call `void initCheckout(options)` in `main.tsx`, before `createRoot(...).render(...)`. In a component, subscribe with `useEffect(() => onCheckoutOutcome(handleOutcome), [])`. The returned function is the effect's cleanup, so StrictMode's double run leaves exactly one subscription.
- **Angular:** call `void initCheckout(options)` from `main.ts` or in `provideAppInitializer(() => { void initCheckout(options); })`. Do not `await` it there, because that would hold the first render until `load`. In a component, keep the function `onCheckoutOutcome` returns and call it in `ngOnDestroy`. Outcomes arrive outside Angular's zone in zone-based apps, so update state with signals or wrap the update in `NgZone.run`.
- **Vue:** call `void initCheckout(options)` in `main.ts` before `app.mount()`. In a component, call `onCheckoutOutcome` in `onMounted` and its returned function in `onUnmounted`.

Each component below is a checkout button that takes your cart's `checkoutUrl`. They assume you already call `initCheckout(options)` at startup, as above.

Every subscriber hears every outcome, so each button remembers whether it opened the checkout and ignores the rest. `openCheckout` resolves `false` while a checkout is open or closing; on Android it also does so after a checkout disappeared without being reported closed, until you call `ShopifyCheckoutKit.dismiss()`. The messages are placeholders: show your own wording, not the plugin's diagnostic `error.message`.

They were compiled with React 19, Vue 3.5 and Angular 21, not run on a device.

#### React

`CheckoutButton.tsx`:

```tsx
import { useEffect, useRef, useState } from 'react';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** A button that opens checkout and shows how it ended. */
export function CheckoutButton({ checkoutUrl }: { checkoutUrl: string }) {
  const [message, setMessage] = useState('');
  // Whether the open checkout is the one this button opened.
  const opened = useRef(false);

  // `onCheckoutOutcome` returns its unsubscribe function, which React runs as the cleanup.
  useEffect(
    () =>
      onCheckoutOutcome((outcome) => {
        if (!opened.current) return;
        // `dismiss` also follows `complete`, so it must not overwrite the message.
        if (outcome.type === 'complete') setMessage('Thanks for your order.');
        if (outcome.type === 'fail') setMessage('Checkout failed. Please try again.');
        if (outcome.type === 'dismiss') opened.current = false;
      }),
    [],
  );

  /** Opens checkout and says so if it cannot. */
  async function handleClick() {
    setMessage('');
    try {
      if (await openCheckout(checkoutUrl)) opened.current = true;
      else setMessage('Checkout is already open.');
    } catch (error) {
      console.error(error);
      setMessage('Checkout could not be opened.');
    }
  }

  return (
    <>
      <button type="button" onClick={handleClick}>
        Checkout
      </button>
      <p>{message}</p>
    </>
  );
}
```

#### Vue

`CheckoutButton.vue`:

```vue
<script setup lang="ts">
import { onMounted, onUnmounted, ref } from 'vue';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** `checkoutUrl` is the `checkoutUrl` of a Storefront API cart. */
const props = defineProps<{ checkoutUrl: string }>();
const message = ref('');
let unsubscribe: (() => void) | undefined;
/** Whether the open checkout is the one this button opened. */
let opened = false;

onMounted(() => {
  unsubscribe = onCheckoutOutcome((outcome) => {
    if (!opened) return;
    // `dismiss` also follows `complete`, so it must not overwrite the message.
    if (outcome.type === 'complete') message.value = 'Thanks for your order.';
    if (outcome.type === 'fail') message.value = 'Checkout failed. Please try again.';
    if (outcome.type === 'dismiss') opened = false;
  });
});
onUnmounted(() => unsubscribe?.());

/** Opens checkout and says so if it cannot. */
async function handleClick() {
  message.value = '';
  try {
    if (await openCheckout(props.checkoutUrl)) opened = true;
    else message.value = 'Checkout is already open.';
  } catch (error) {
    console.error(error);
    message.value = 'Checkout could not be opened.';
  }
}
</script>

<template>
  <div>
    <button type="button" @click="handleClick">Checkout</button>
    <p>{{ message }}</p>
  </div>
</template>
```

#### Angular

`checkout-button.component.ts`, for Angular 19 or later. Use it as `<app-checkout-button [checkoutUrl]="cartCheckoutUrl" />`, with `CheckoutButtonComponent` in the parent's `imports`:

```typescript
import { Component, OnDestroy, input, signal } from '@angular/core';
import { onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

/** A button that opens checkout and shows how it ended. */
@Component({
  selector: 'app-checkout-button',
  template: `
    <button type="button" (click)="handleClick()">Checkout</button>
    <p>{{ message() }}</p>
  `,
})
export class CheckoutButtonComponent implements OnDestroy {
  /** The `checkoutUrl` of a Storefront API cart. */
  readonly checkoutUrl = input.required<string>();
  /** A signal, so the view updates although outcomes arrive outside Angular's zone. */
  readonly message = signal('');

  /** Whether the open checkout is the one this button opened. */
  private opened = false;

  /** Removes this component's subscription. */
  private readonly unsubscribe = onCheckoutOutcome((outcome) => {
    if (!this.opened) return;
    // `dismiss` also follows `complete`, so it must not overwrite the message.
    if (outcome.type === 'complete') this.message.set('Thanks for your order.');
    if (outcome.type === 'fail') this.message.set('Checkout failed. Please try again.');
    if (outcome.type === 'dismiss') this.opened = false;
  });

  /** Opens checkout and says so if it cannot. */
  async handleClick(): Promise<void> {
    this.message.set('');
    try {
      if (await openCheckout(this.checkoutUrl())) this.opened = true;
      else this.message.set('Checkout is already open.');
    } catch (error) {
      console.error(error);
      this.message.set('Checkout could not be opened.');
    }
  }

  /** Stops listening when the component goes away. */
  ngOnDestroy(): void {
    this.unsubscribe();
  }
}
```

## Run it on a device

Checkout opens natively only on iOS and Android. In a browser (`npm run dev`, `ionic serve`), `present` navigates the page to Shopify and no events fire; see [The web fallback](#the-web-fallback).

After every change to your web code:

```bash
npm run build    # your app's web build
npx cap sync
npx cap run ios  # or: npx cap run android
```

First check that the native plugin is linked. Call this once, for example from your start-up code:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Logs the native Checkout Kit version: 4.x (4.2.0 or later) on iOS, 4.1.1 on Android, `web` in a browser. */
export async function logCheckoutKitVersion(): Promise<void> {
  const { sdkVersion } = await ShopifyCheckoutKit.getConfiguration();
  console.log('Checkout Kit', sdkVersion);
}
```

If the call fails with "plugin is not implemented", see [Troubleshooting](#plugin-is-not-implemented). If it logs `web`, the app is running in a browser (for example `ionic serve`), not in the native app.

Then tap your checkout button. The checkout sheet should open. Pay with the [test gateway](#test-payments), and you should see `checkoutComplete` and then `checkoutDismiss` in your logs.

To read `console.log` output from your app:

- **iOS:** Safari → Develop → your simulator or device → your app (Web Inspector).
- **Android:** Chrome at `chrome://inspect` → your app's WebView → inspect.

Native Checkout Kit logs appear in Xcode's console and in Logcat.

## A complete example

This is a complete `src/main.ts` for a plain Vite + Capacitor app. It loads the first product, creates a cart and presents it when you tap a button. If that fails, it shows the error on the page. Copy it, set the constants at the top, and add these two lines inside `<body>` in your `index.html`:

```html
<button id="checkout">Checkout</button>
<p id="status"></p>
```

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

// Your store and its PUBLIC Storefront API token (see "Before you start").
const storeDomain = '{your-store}.myshopify.com';
const storefrontAccessToken = 'your-public-storefront-token';
const apiUrl = `https://${storeDomain}/api/2026-10/graphql.json`;

/**
 * TESTING ONLY. Set to `true` while you test against a development store, which has a storefront
 * password: the checkout URL then gets `channel=headless-storefronts`. Never ship it as `true`.
 */
const isDevStore = false;

/** Applies the testing-only development store workaround when `isDevStore` is set. */
function presentableUrl(checkoutUrl: string): string {
  if (!isDevStore) return checkoutUrl;
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}

/** Runs a Storefront API query and returns its `data`. */
async function storefront(query: string, variables: Record<string, unknown> = {}): Promise<any> {
  const response = await fetch(apiUrl, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
    },
    body: JSON.stringify({ query, variables }),
  });
  if (!response.ok) throw new Error(`Storefront API returned HTTP ${response.status}`);
  const body = await response.json();
  if (body.errors?.length) throw new Error(body.errors[0].message); // for example a missing permission
  return body.data;
}

/** Creates a cart for the first product that is for sale and returns the URL to present. */
async function createCheckoutUrl(): Promise<string> {
  const products = await storefront(
    `{ products(first: 5) { nodes { variants(first: 1) { nodes { id availableForSale } } } } }`,
  );
  const variant = products.products.nodes
    .map((product: any) => product.variants.nodes[0])
    .find((candidate: any) => candidate?.availableForSale);
  if (!variant) throw new Error('No product for sale is published to this storefront.');
  const variantId: string = variant.id;
  const created = await storefront(
    `mutation ($input: CartInput) {
      cartCreate(input: $input) { cart { checkoutUrl } userErrors { message } }
    }`,
    { input: { lines: [{ merchandiseId: variantId, quantity: 1 }] } },
  );
  const failure = created.cartCreate.userErrors[0];
  if (failure) throw new Error(failure.message);
  return presentableUrl(created.cartCreate.cart.checkoutUrl);
}

/**
 * Shows `message` in the page's `#status` element. Raw error text helps while you set up; in a real
 * app, show your own wording.
 */
function showStatus(message: string): void {
  const status = document.getElementById('status');
  if (status) status.textContent = message;
}

let completed = false;

/** Configures the plugin and adds the listeners. Runs once, after the page has loaded. */
async function init(): Promise<void> {
  const { sdkVersion } = await ShopifyCheckoutKit.configure({ appearance: { type: 'app' } });
  console.log('Checkout Kit', sdkVersion); // "web" means you are not on a device
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    completed = true;
    console.log('Order created', checkout.order?.id);
    showStatus('Order created.');
  });
  await ShopifyCheckoutKit.addListener('checkoutFail', ({ error }) => {
    console.warn('Checkout failed', error.code, error.message);
    showStatus(`Checkout failed (${error.code}): ${error.message}`);
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    // Logged only, so it does not replace a message on the page.
    console.log(completed ? 'Closed after the order' : 'Closed without an order');
  });

  document.getElementById('checkout')?.addEventListener('click', async () => {
    showStatus('');
    try {
      const checkoutUrl = await createCheckoutUrl(); // a new cart for every checkout
      completed = false; // reset per-checkout state where you call present
      await ShopifyCheckoutKit.present({ url: checkoutUrl });
    } catch (error) {
      // Log the message itself: the iOS log prints an Error object as `{}`.
      const message = error instanceof Error ? error.message : String(error);
      console.error('Could not open checkout:', message);
      showStatus(`Could not open checkout: ${message}`);
    }
  });
}

// Start after `load`: on Android, listeners added earlier can be dropped (see "Present checkout").
if (document.readyState === 'complete') {
  void init();
} else {
  window.addEventListener('load', () => void init(), { once: true });
}
```

In a real app, create the cart when the buyer adds to it, not on the checkout button.

## The event lifecycle

For one call to `present`:

```text
present()  ──▶  resolves { presented: true }
                 │
                 ▼
          checkoutStart            (not guaranteed, see below)
                 │
                 ▼
          checkoutUpdate           (zero or more times)
                 │
       ┌─────────┴──────────┐
       ▼                    ▼
checkoutComplete       checkoutFail       (or neither: the buyer closed checkout,
 (confirmation stays    (checkout cannot    or your code called dismiss())
  on screen)             continue)
       │                    │
       └─────────┬──────────┘
                 ▼
          checkoutDismiss          (exactly once, when the sheet closes;
                                    Android: at once after dismiss())
```

Rules you can rely on:

- `checkoutDismiss` fires exactly once per presented checkout, whatever the outcome. If a checkout disappears without being reported closed (see below), its `checkoutDismiss` comes when you next call `present` (iOS) or `dismiss()` (both platforms).
- `checkoutComplete` means an order exists. The confirmation screen stays visible until the buyer closes the sheet.
- There is no "cancelled" event. A `checkoutDismiss` with no `checkoutComplete` or `checkoutFail` before it means checkout was closed before it finished.
- `checkoutLinkClick` can fire at any time while the sheet is open.
- If an earlier checkout disappeared without being reported closed (for example another screen removed it):
  - **iOS** emits its `checkoutDismiss` at the next `present` or `dismiss()`, before the new checkout opens.
  - **Android** keeps resolving `present` with `{ presented: false }` until you call `dismiss()`. `dismiss()` emits the pending `checkoutDismiss` and frees `present`. See [`present` always resolves `{ presented: false }`](#present-always-resolves--presented-false-).
- Draft order invoice URLs (`/checkouts/do/`) fire only `checkoutDismiss`, even when the order completes ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)). Use a cart `checkoutUrl`.

`checkoutStart` is **not guaranteed**. It may not fire, especially when a preloaded checkout is reused, and events from the preload are not replayed. So do not reset state in a `checkoutStart` listener. Reset per-checkout flags where you call `present`:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

let completed = false;
let failed = false;

/** Adds the listeners. Call once, after the page has loaded. */
export async function addCheckoutListeners(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutComplete', () => {
    completed = true;
  });
  await ShopifyCheckoutKit.addListener('checkoutFail', () => {
    failed = true;
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    if (completed) {
      console.log('Order placed: clear the cart');
    } else if (!failed) {
      console.log('Closed without finishing: show the cart again');
    }
  });
}

/** Opens checkout. Resets the per-checkout flags first. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  completed = false;
  failed = false;
  await ShopifyCheckoutKit.present({ url: checkoutUrl });
}
```

### Orders whose `checkoutComplete` was lost

`checkoutComplete` can be lost even though an order was placed:

- The system ends your app while the buyer approves the payment in another app (a bank app, PayPal or Shop), so nothing is listening when checkout finishes.
- The buyer closes the sheet before checkout reports the order. The plugin emits nothing after `checkoutDismiss`. Closing while it says "Processing" is usually not early enough: in a test on iOS, `checkoutComplete` still arrived.

Your app then shows no confirmation and keeps a cart that has already been ordered. To find out about these orders, pass the cart ID to `present` and call `checkPendingCheckout`:

1. `present({ url, cartId })` makes the plugin remember the cart on the device. A `checkoutComplete` delivered to a listener deletes the record.
2. `checkPendingCheckout()` asks the Storefront API whether the recorded cart still exists. Shopify deletes a cart when its order is created, so `status: 'ordered'` means an order was placed. It reports each order once.
3. Call it after a `checkoutDismiss` with no `checkoutComplete`, and when the app starts or returns to the foreground. If it says `open` right after the sheet closed, the payment may still be processing: check again a few seconds later.

[`presentCart`](#buy-now-with-presentcart) records its cart this way by itself. The plugin needs the Storefront API settings for the lookup. Call `configureStorefront` once, unless you already call `configureCustomerAccounts`, which carries the same settings. Records older than 24 hours are dropped unchecked, because a cart also disappears when it expires. The record also notes the store configured when the checkout was presented. If your app then switches to another store, the check reports `unknown` without a request, because the other store would report the cart as missing. Records saved by older builds of the plugin have no store and are checked as before. On the web `checkPendingCheckout` always resolves `{ status: 'none' }`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once at start-up. */
export async function setUpOrderFollowUp(): Promise<void> {
  await ShopifyCheckoutKit.configureStorefront({
    storeDomain: '{your-store}.myshopify.com',
    storefrontAccessToken: 'your-public-storefront-token',
  });
}

/** Opens checkout for a cart, so a lost `checkoutComplete` can be found later. */
export async function openCheckoutFor(cartId: string, checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.present({ url: checkoutUrl, cartId });
}

/** Call after a `checkoutDismiss` without `checkoutComplete`, at start-up and when the app resumes. */
export async function findLostOrder(): Promise<void> {
  const { status, cartId } = await ShopifyCheckoutKit.checkPendingCheckout();
  if (status === 'ordered') {
    console.log(`An order was placed for ${cartId}: forget that cart and tell the buyer`);
  }
}
```

The sample app does this in `demo-app/src/checkout/pendingOrder.ts`.
## Preloading

`preload` loads checkout in the background, so `present` opens faster. Call it when the buyer is likely to check out, for example when the cart screen appears. Preloading costs network and server work, so do not preload on every screen.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call when the cart screen appears. */
export async function preloadCheckout(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.preload({ url: checkoutUrl });
}

/** Call once after the page has loaded, if you want to watch the preload. */
export async function watchPreload(): Promise<void> {
  await ShopifyCheckoutKit.addListener('preloadStateChange', ({ state, reason, statusCode }) => {
    console.log('preload', state, reason ?? '', statusCode ?? '');
  });
}
```

- `preloadStateChange` reports `idle`, `loading`, `ready` or `failed`. See [`PreloadStateChangeEvent`](../README.md#preloadstatechangeevent) for the reasons.
- A failed preload never fires `checkoutFail`. `present` still loads checkout normally.
- Call `preload` again after the cart changes. Each call refreshes the cache, even for the same URL.
- `configure` clears the preloaded checkout (Checkout Kit does this on both platforms). Call `preload` again after it.
- `clearPreload()` discards it, for example when the buyer leaves the cart screen.
- `signOutCustomer()` clears it too, since it may hold a signed-in customer's details.
- `configure({ preloading: false })` turns preloading off. `preload` then loads nothing and emits `preloadStateChange` with `idle`.
- Events from the preload are not replayed when you present, so `checkoutStart` may not fire.

## Customer sign-in

A customer who signs in gets a checkout that opens with their email, saved address and shipping method filled in. The plugin does the whole job natively: Shopify's sign-in page, the token exchange, storing and refreshing the session, attaching the customer to the cart, and sign-out. Your JavaScript never sees a token, only who is signed in.

Why native: Shopify's token and logout endpoints refuse requests from the app's web view (`capacitor://localhost` on iOS, `https://localhost` on Android), so a JavaScript OAuth library cannot finish the sign-in.

### Set up the store

1. In the Shopify admin, open **Settings → Customer accounts** and use **new customer accounts**. The account URL shown there, `https://shopify.com/<shop ID>/account`, contains your numeric **shop ID**.
2. In **Settings → Apps → Sales channels**, install **Headless** and add a storefront. You can use the same storefront for the public Storefront API token from [step 1](#1-get-a-store-domain-and-a-public-storefront-api-token).
3. In that storefront, open **Customer Account API → Manage**, set **Client type** to **Public (mobile app)** and save. Shopify adds the callback `shop.<shop ID>.app://callback` itself. Copy the **Client ID**; it is public, not a secret. A _Public (web app)_ client does not work: it refuses the app's callback ("Redirect url is not secured").
4. Turn on the permissions your features need. In the same **Customer Account API** settings, open **Permissions** and click the pencil icon:
   - **Read customer orders** is all the order history calls need (`getCustomerOrders`, `getCustomerOrder`, `getOrderTracking`).
   - **Read customer details** is needed for `getCustomerProfile` (name, email, phone, addresses).
   - **Modify customer details** (`customer_write_customers`) is needed for `deleteCustomerAddress` and `setDefaultCustomerAddress`. Without it those calls reject `REQUEST_FAILED` with Shopify's access-denied message.

   Save. Two things to know: these permissions are shared by every Headless storefront in the store, and the permission is applied when the customer signs in, so customers who were already signed in must sign in again before a newly enabled permission takes effect.
5. For testing, add a customer under **Customers** with an email inbox you can read. New customer accounts sign in with a one-time code sent by email.

### Set up the app

- **iOS** needs nothing extra. With `presentation: 'system'`, the system sign-in sheet shows "“<your app name>” Wants to Use “shopify.com” to Sign In", so give the app a display name (`CFBundleDisplayName`); without one it reads "App".
- **Android**: set your shop ID in `android/variables.gradle`. The plugin's manifest registers a redirect activity for `shop.<shop ID>.app://callback`, so you do not edit your own activity.

  ```groovy
  ext {
      // ... the existing values ...
      shopifyCustomerAccountShopId = '12345678901'
  }
  ```

- **Android Auto Backup**: the session is encrypted with a key that never leaves the device, so a backup restored elsewhere cannot be read and the customer simply signs in again. To avoid restoring it at all, exclude the shared preferences file `io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml` in your backup rules.

### Sign in, attach, check out, sign out

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerSession } from 'capacitor-shopify-checkout-kit';

/** Once at start-up, after the page has loaded. Resolves with the stored session, if any. */
export async function setUpAccounts(): Promise<CustomerSession> {
  await ShopifyCheckoutKit.addListener('customerSessionChange', ({ signedIn, reason }) => {
    console.log('customer', signedIn ? 'signed in' : 'signed out', reason);
  });
  return ShopifyCheckoutKit.configureCustomerAccounts({
    shopId: '12345678901',
    clientId: 'your-customer-account-api-client-id',
    storeDomain: '{your-store}.myshopify.com',
    storefrontAccessToken: 'your-public-storefront-token',
  });
}

/** From a "Sign in" button. Rejects `SIGN_IN_CANCELLED` when the customer closes the page (Cancel, swipe down on iOS, Back on Android). */
export async function signIn(): Promise<void> {
  const session = await ShopifyCheckoutKit.signInCustomer();
  console.log('hello', session.customer?.firstName ?? session.customer?.email);
}

/** Right before presenting: a signed-in customer gets a prefilled checkout. */
export async function checkOut(cartId: string, guestCheckoutUrl: string): Promise<void> {
  const { signedIn } = await ShopifyCheckoutKit.getCustomerSession();
  const url = signedIn ? (await ShopifyCheckoutKit.attachCustomerToCart({ cartId })).checkoutUrl : guestCheckoutUrl;
  await ShopifyCheckoutKit.present({ url });
}

/** From a "Sign out" button. Pass the current cart so it stops carrying the customer. */
export async function signOut(cartId: string): Promise<void> {
  await ShopifyCheckoutKit.signOutCustomer({ cartId });
}
```

What to know:

- **Attach right before `present`** and present the URL it returns. `attachCustomerToCart` sends the session's access token to the Storefront API as the cart's `buyerIdentity.customerAccessToken` (`cartBuyerIdentityUpdate`) and resolves with the cart's fresh `checkoutUrl`. The customer belongs to the cart, not to the URL, and every cart read returns a different URL, so do not cache it. Attaching refreshes the session first when it expires within five minutes (access tokens last an hour; refresh tokens rotate on every refresh).
- **Prefill the sign-in page.** `signInCustomer({ loginHint, locale })` takes the customer's email, which Shopify puts in the email field, and a language tag such as `fr` or `fr-CA` for the page's language. Both are optional and only hints: Shopify can ignore them, and the customer can still change the email. A `loginHint` without an `@`, with whitespace anywhere in it, not a string, or longer than 254 characters, or a `locale` that is not a language tag, rejects `INVALID_OPTIONS` before any page opens; blank counts as absent. Use `loginHint` for "sign in again as ..." after `SESSION_EXPIRED` and when you already know the email from your own account system.
- **Where the page appears.** By default (`presentation: 'embedded'`) the sign-in page opens in a web view inside the app, so the customer never leaves it; it shares no cookies with the browser, so a customer signed in to Shopify there signs in again, and some third-party sign-in providers refuse embedded web views. **`presentation: 'system'`** uses the system browser session instead: `ASWebAuthenticationSession` on iOS; on Android an Auth Tab when the browser supports one, otherwise a Custom Tab. A customer already signed in to Shopify in that browser goes straight through, but the app hands over to the browser while they do. On Android, Auth Tab needs a browser that supports it, such as Chrome 137 or later; the plugin's manifest already declares the Custom Tabs `<queries>` entry needed to find it.
- **Sign-out with `cartId`** removes the customer from that cart and also removes the cart's delivery addresses, because attaching copies the customer's saved address onto the cart and removing the customer leaves it there. It then ends the session at Shopify (so the next system sign-in asks for an email again), deletes the stored session, removes the in-app sign-in page's cookies (so the next in-app sign-in asks for an email even if the logout request failed offline) and clears the preloaded checkout, which may have been loaded with the customer's details. Carts you do not pass keep the customer. A sign-in or refresh still in flight cannot bring the session back. An `attachCustomerToCart` still in flight is handled too: Android runs it before the sign-out, and on iOS an attach that succeeds late removes the customer again and rejects `NOT_SIGNED_IN`. If it rejects `REQUEST_FAILED` instead, call `signOutCustomer({ cartId })` again, because Shopify may have attached the customer anyway.
- **Sign-out during `presentCart`** needs nothing from you. Just before presenting an attached cart it checks that the same customer is still signed in. If not, it presents and records nothing, tries to remove the customer from that cart and rejects `NOT_SIGNED_IN`. When attaching itself failed, it presents a new anonymous cart instead.
- **`customerSessionChange`** fires with `signedIn`, `signedOut` or `expired`. `expired` means Shopify refused the refresh token with HTTP 400 or 401 (for example after the customer signed out on another device); the session is deleted and `attachCustomerToCart` rejects `SESSION_EXPIRED`. Any other refresh failure (offline, 408, 429, 5xx) rejects `REQUEST_FAILED` and keeps the session, so try again later.
- **If the device cannot store the session** (a Keychain or Keystore failure), sign-in still succeeds and the customer stays signed in until the app restarts; the plugin never crashes on a storage error. On Android an unexpected native error in any customer method rejects `REQUEST_FAILED` instead of crashing the app.
- **Errors** reject with a `code`: `INVALID_OPTIONS`, `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SIGN_IN_CANCELLED`, `SIGN_IN_FAILED`, `SESSION_EXPIRED`, `REQUEST_FAILED`, `CART_UPDATE_FAILED`, `NO_VIEW_CONTROLLER` (iOS), `NO_ACTIVITY` (Android) or `UNIMPLEMENTED` (web); each method's entry in the [API reference](../README.md#configurecustomeraccounts) says which. If attaching fails, presenting the cart's own URL does not guarantee a guest checkout: if the reply was lost, Shopify may already have attached the customer to that cart. For a guaranteed guest checkout, create a fresh cart and present its URL.
- **Web** rejects every customer method with `UNIMPLEMENTED`.
- **`customer_account_required`.** If a store requires customer accounts, a guest checkout fails with this [`checkoutFail` code](#checkoutfail). Sign the buyer in and present the URL from `attachCustomerToCart`. Not verified against a store that requires accounts.

What was measured on the test store (December 2026, Customer Account API `2026-10`):

- Sign-in returns a refresh token on both platforms, with both presentations. Each refresh returns a new refresh token and no new ID token, so the plugin keeps the ID token from sign-in for sign-out.
- Access tokens last one hour (`expires_in: 3600`), for sign-in and for refresh.
- Every read of the same cart returns a different `checkoutUrl`. Older URLs keep working: one presented a few minutes later still opened prefilled. Nothing was measured past the one-hour token expiry.
- A checkout preloaded while the customer was attached was reused for the same URL after sign-out, showing their details. `signOutCustomer` therefore calls `clearPreload` itself. After sign-out, checkout opened empty without restarting the app (iOS and Android).
- Token, refresh and logout requests sent from the web view fail with CORS errors on both platforms, which is why the plugin makes them natively.

## Order history

A signed-in customer can see their orders: a list you can page, search and sort, one order in full, and a one-call "where is my order". It needs [Customer sign-in](#customer-sign-in) first (same `configureCustomerAccounts` settings and the same `customer-account-api:full` scope, so nothing new to set up in the store). The plugin reads the orders natively from the Customer Account API with the stored session, refreshing it when needed; your JavaScript never sees a token. Web rejects every order method with `UNIMPLEMENTED`.

### List, page, search and sort

```ts
import { ShopifyCheckoutKit, iterateCustomerOrders } from 'capacitor-shopify-checkout-kit';
import type { CustomerOrderSummary } from 'capacitor-shopify-checkout-kit';

/** The first page of orders whose details match `text`, cheapest first. */
export async function searchOrders(text: string): Promise<CustomerOrderSummary[]> {
  const page = await ShopifyCheckoutKit.getCustomerOrders({ first: 10, search: text, sortBy: 'total', reverse: false });
  return page.orders;
}

/** Every order, a page at a time, for a list that loads as the customer scrolls. */
export async function allOrders(): Promise<CustomerOrderSummary[]> {
  const all: CustomerOrderSummary[] = [];
  for await (const page of iterateCustomerOrders(ShopifyCheckoutKit, { first: 20 })) {
    all.push(...page.orders);
  }
  return all;
}
```

- **Paging.** Each page has `orders`, `hasNextPage` and `endCursor`; pass the cursor as `after` for the next page. A cursor only works with the same `sortBy`, `reverse`, `search` and `filter` as the call that returned it, so start again without `after` when any of them changes. `iterateCustomerOrders(ShopifyCheckoutKit, options)` does that for you: it reuses the options and the cursor, yields every page, and stops after the last one. It is plain JavaScript (native results are plain data, so a page cannot carry a `next()` method).
- **Sorting.** `sortBy` is `processedAt` (the default), `total` or `orderNumber`; `reverse` defaults to `true`, so newest and largest first.
- **Searching.** `search` is free text that Shopify matches across the order's fields. The plugin quotes it, so a customer typing `OR` or `name:x` searches for that text instead of using Shopify's search operators. Blank is ignored. `filter.processedAfter` and `filter.processedBefore` take a date such as `2026-06-30` or a timestamp with seconds and an offset such as `2026-06-30T12:00:00Z`; anything else rejects `INVALID_OPTIONS`. A date-only `processedBefore` includes that whole day.
- **No status filter.** Shopify cannot filter orders by status, so the plugin has none. Every order carries `status` (`unfulfilled`, `partiallyFulfilled`, `fulfilled`, `cancelled`, `refunded` or `unknown`); filter the pages you loaded in your own code. Handle `unknown`: Shopify can add statuses.

### The customer's profile

`getCustomerProfile()` returns who is signed in: `displayName` (Shopify's, else the email, else the phone number, else `''`), `firstName`, `lastName`, `email`, `phone`, the `defaultAddress` and up to 20 saved `addresses` (the default first). `hasMoreAddresses` is `true` when the customer has more than 20. Absent fields are left out, never `null`. It rejects like the order methods (`NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED`, `REQUEST_FAILED`). `getCustomerSession().customer` already has the name and email from sign-in; use the profile when you need the phone or addresses. An address's `countryCode` needs Customer Account API `2026-10` or later (the plugin's default `apiVersion`); on an older `apiVersion` the profile call rejects `REQUEST_FAILED`.

#### Delete an address, choose the default

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerProfile } from 'capacitor-shopify-checkout-kit';

/** Makes `addressId` the default, then removes `oldId`; resolves with the profile after both. */
export async function replaceDefault(addressId: string, oldId: string): Promise<CustomerProfile> {
  await ShopifyCheckoutKit.setDefaultCustomerAddress({ addressId });
  return ShopifyCheckoutKit.deleteCustomerAddress({ addressId: oldId });
}
```

`setDefaultCustomerAddress({ addressId })` and `deleteCustomerAddress({ addressId })` take an address `id` from `getCustomerProfile` and resolve with the refreshed profile, so a screen can render the result without another call. Rules to design around:

- **The default cannot be deleted.** Shopify refuses it, so the plugin rejects `DEFAULT_ADDRESS_DELETE`. Disable Delete on the default row and offer "Make default" on another address first, as the sample above does.
- **Making the current default the default again** succeeds and changes nothing.
- **Unknown address** (already deleted, or another customer's) rejects `ADDRESS_NOT_FOUND`; a blank or non-address ID rejects `INVALID_OPTIONS`.
- **A write can succeed and still reject.** Both calls read the profile after Shopify accepts the change; if that read fails (network, throttling, expired session) the call rejects although the address is already deleted or the default already changed. Call `getCustomerProfile` again before deciding. A repeated delete then rejects `ADDRESS_NOT_FOUND`; a repeated set-default is harmless.
- **Deleting cannot be undone.** Ask the customer to confirm first.
- **Write permission.** Both calls need **Modify customer details** (`customer_write_customers`) turned on for the Customer Account API client: Shopify admin, **Sales channels**, **Headless**, your storefront, **Customer Account API**, **Manage**, **Permissions**, pencil icon, tick it, **Save** (see [Set up the store](#set-up-the-store)). The permission applies at sign-in, so a customer who signed in before you enabled it must sign in again. If it is missing, the call rejects `REQUEST_FAILED` with Shopify's message.
- **More than 20 addresses.** The profile lists the first 20; after a delete, an address beyond the 20th can move into the list, so use the returned profile rather than editing your copy.

> **Protected customer data.** Names, emails, phone numbers and addresses are protected customer data in Shopify. Check the data-protection requirements for your app's type before you ship (a store's own custom app is treated differently from a public app). Not verified beyond the development test store.

### One order, and "where is my order"

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { OrderTracking } from 'capacitor-shopify-checkout-kit';

/** What to tell a customer who typed the number from their confirmation email, or `null` if it is not theirs. */
export async function whereIsMyOrder(orderNumber: string): Promise<OrderTracking | null> {
  try {
    return await ShopifyCheckoutKit.getOrderTracking({ orderNumber });
  } catch (error) {
    if ((error as { code?: string }).code === 'ORDER_NOT_FOUND') return null;
    throw error;
  }
}

/** An order with its lines, totals, address and shipments, from an ID in an earlier list. */
export async function openOrder(orderId: string) {
  return ShopifyCheckoutKit.getCustomerOrder({ orderId });
}
```

- **Lookup.** `getCustomerOrder` and `getOrderTracking` take exactly one of `orderId` (a `gid://shopify/Order/...` from a list) or `orderNumber` (what the customer sees, with or without `#`). Both or neither rejects `INVALID_OPTIONS`. A number is searched among the customer's own orders and only an exact match counts, so `1042` never returns `#10420`. No match rejects `ORDER_NOT_FOUND`. Only the signed-in customer's orders can be found.
- **Linking a line back to the product.** Each line carries `productId`, `variantId` and `sku` when the order has them. They are absent for a custom line and after the product or variant was deleted, so a missing `productId` means "cannot link". The IDs are the Storefront API's global IDs: look the handle up with `product(id: $productId) { handle }` (it is `null` when the store no longer sells the product, so show "no longer available" rather than an empty page), and use `variantId` for "Buy again" in `cartLinesAdd`. The demo app does this from the order detail screen.
- **What an order carries.** Beyond lines, totals and addresses, `getCustomerOrder` returns what a receipt screen needs: `confirmationNumber` (the code on the confirmation email, also on the list's summaries), `cancelReason` (`customer`, `declined`, `fraud`, `inventory`, `staff` or `other`) on a cancelled order, `refunds` (oldest first, each with `amount`, `createdAt` and the return's name when there is one) with `totalRefunded` (absent when nothing was refunded), `discounts` (`code`, `automatic`, `manual` or `script`, each with its title) and a line's `totalDiscount`, the `shippingMethod` (title and price), the `billingAddress`, `payment` (`status`, `paid`, `outstanding`), `edited` (the order changed after it was placed), `requiresShipping` (`false` for digital goods, so do not show a shipping step) and `returnable` (at least one line can still be returned). Handle `payment.status` values you do not know. The API gives no card brand or last four digits, so a receipt cannot show them.
- **Shipment timeline.** Each shipment has `isPickedUp` (a pickup order the customer already collected) and `events`: Shopify's tracking events oldest first, each `{ status, happenedAt }`, at most 20. `status` is one of `labelPurchased`, `labelPrinted`, `readyForPickup`, `pickedUp`, `carrierPickedUp`, `inTransit`, `outForDelivery`, `attemptedDelivery`, `delivered`, `delayed`, `failure`, `confirmed` or `unknown`; show `unknown` as a generic step.
- **Tracking.** `getOrderTracking` returns the order's `status`, its `statusPageUrl`, its shipments (carrier, tracking number and tracking link from the first tracking entry, and the shipment's `status`) and `estimatedDeliveryAt`, the latest estimate among shipments that are not delivered or failed. It does not fetch line items, so it is the cheaper call.
- **Shipment status** comes from Shopify's latest shipment event (`delivered`, `inTransit`, `pending`, `failed`); a fulfilment that succeeded but has no event yet counts as `inTransit`. `pending` means a label exists but the carrier has not scanned the parcel; the order can already be `fulfilled` (the merchant marked it shipped), so word it as "waiting for the carrier", not "getting ready to ship" (the demo does). Shipments are oldest first. `estimatedDeliveryAt` is only there when Shopify has one.
- **Money** is `{ amount, currencyCode }` with `amount` a decimal string, so floats never round it. Dates are ISO 8601 strings; parse them with `new Date(...)`.
- **Rate limits.** The Customer Account API throttles per customer (HTTP 429, or a `THROTTLED` error in an HTTP 200 answer). The plugin waits and retries a read twice (the `Retry-After` header up to 10 seconds, else 1 then 2 seconds) before rejecting `REQUEST_FAILED`, so a quick scroll through pages does not fail on a blip. Cart changes are never retried automatically. Keep requests proportional: ask for the page size you show, not 50.
- **Errors** reject with a `code`: `INVALID_OPTIONS`, `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after `customerSessionChange` `expired`), `REQUEST_FAILED`, `ORDER_NOT_FOUND` (the two single-order methods) or `UNIMPLEMENTED` (web). A customer whose session expired must sign in again.
- **Limits.** A page has at most 50 orders; an order returns at most 50 lines and 20 shipments, and `hasMoreLineItems` / `hasMoreFulfillments` are `true` when there were more, so show "and more" instead of a silently short order (the full order is on `statusPageUrl`). The plugin does not push shipping updates: ask again when the screen opens or the app returns to the foreground.

The demo app has an Orders screen built on these calls (list, search, sort, load more, and an order detail with the receipt fields, shipment timeline and product links) and a profile card, reached from Settings once someone is signed in.
## Registering a device with your own server

> Added in 0.3.0. It is unit tested on iOS and Android, and has not yet been run on a device against a real server (see [Test coverage](#test-coverage)).
>
> The `unregisterKey` option was added in 0.3.1.

`registerDevice` sends this device's push tokens to a server you run, so the server can push to the signed-in customer (order updates, Live Activities). The plugin makes the request itself, from native code:

```http
POST <serverUrl>/devices
Authorization: Bearer <the signed-in customer's Customer Account access token>
Content-Type: application/json

{ "platform": "ios" | "android", "pushToken": "...", "liveActivityToken": "...", "pushToStartToken": "...", "appVersion": "...", "unregisterKey": "..." }
```

`liveActivityToken`, `pushToStartToken`, `appVersion` and `unregisterKey` are left out when you do not pass them. `unregisterKey` is a secret your app makes up and keeps, for a server that requires it to remove a device without the customer's token. The server answers HTTP 200 to accept; anything else rejects.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { RegisterDeviceRejectCode } from 'capacitor-shopify-checkout-kit';

/** Registers this device after sign-in, and again whenever the push token changes. */
export async function registerThisDevice(pushToken: string): Promise<boolean> {
  try {
    await ShopifyCheckoutKit.registerDevice({
      serverUrl: 'https://app.example.com',
      pushToken,
      platform: 'ios',
      appVersion: '1.0.0',
    });
    return true;
  } catch (error) {
    const code = (error as { code?: RegisterDeviceRejectCode }).code;
    if (code === 'NOT_SIGNED_IN' || code === 'UNAUTHORIZED') return false; // sign in again, then retry
    throw error;
  }
}
```

First list your server in the app's `capacitor.config.ts`; this is read only by native code:

```ts
const config = {
  plugins: { ShopifyCheckoutKit: { deviceServerOrigins: ['https://app.example.com'] } },
};
export default config;
```

Why the plugin sends it and not your JavaScript: the plugin keeps the Customer Account tokens out of JavaScript on purpose. `registerDevice` reads the access token from the plugin's own session, refreshes it when needed (once more if your server answers 401), and puts it in the header natively. Your app passes only the push tokens. The token is never logged, never put in a rejection message and not sent on a redirect (a 3xx is a `SERVER_ERROR`). The `serverUrl` must match an origin (scheme, host, port) from `deviceServerOrigins` exactly: a script injected into your web view can call `registerDevice`, but with any other `serverUrl` it only gets `FORBIDDEN_SERVER`, and the token is not read or sent. What this does not stop: such a script can still make your own server register a device for the signed-in customer (calling with your real `serverUrl`), so your server must not trust the request body (see below). It also does not protect a `deviceServerOrigins` entry you list for a server you do not control.

**Your server receives the customer's full Customer Account API access token.** With the default scopes it can read and change that customer's account, so use it only to identify the customer, and do not log or store it.

**Signing out does not unregister the device.** The plugin has no unregister call, and `signOutCustomer` tells your server nothing. Remove the device from your server before you sign out, or it keeps receiving that customer's notifications. Your app has no access token to send with that request, only the push token. On the server, key registrations on the push token, so that a device belongs to one customer at a time and a later `registerDevice` moves it. A session that expires leaves the device registered too.

On your server, treat the token as proof of who is calling: check it against the Customer Account API (a request with `Authorization: <token>` to `https://shopify.com/<shop id>/account/customer/api/<version>/graphql` asking for `{ customer { id } }`), take the customer ID from the answer, and store the device against that ID. Answer 401 for a missing or invalid token. Never accept a customer ID from the request body.

Rules for `serverUrl`: `https://` with a host, and an origin from `deviceServerOrigins` (a list entry is an origin only: `https://host` or `https://host:port`; entries with a path, user info, query or fragment, or `http://` for any host but the three below, are ignored). Plain `http://` is accepted only for `localhost`, `127.0.0.1` and `10.0.2.2` (the Android emulator's name for your computer), for development, and only when listed in `deviceServerOrigins` too. No user info (credentials in the URL), query or fragment. Do not ship those `http://` origins in a release build: the token is then sent unencrypted to whatever answers there (on a phone, `localhost` is the phone itself, so any app listening on that port), and a script injected into your web view can ask for that. For example, add them to `deviceServerOrigins` only when an environment variable you set for development is present in `capacitor.config.ts`, and run `npx cap sync` again without it before you build a release.

Local server testing needs the OS to allow cleartext too:

- Android: allow cleartext traffic for that host (a `network-security-config` with `<domain-config cleartextTrafficPermitted="true">`, or `android:usesCleartextTraffic="true"` while developing).
- iOS: App Transport Security blocks `http://`. Add to the app's `Info.plist` `NSAppTransportSecurity` with `NSAllowsLocalNetworking` set to `true`; Apple documents it as allowing unqualified host names (such as `localhost`), `.local` names and IP addresses (such as `127.0.0.1`) without turning ATS off for the rest of the app. Not verified on a device here. `10.0.2.2` is an Android emulator alias and does not exist on iOS; a physical phone cannot reach `localhost` on your computer and its LAN address is not accepted over `http://`, so use an `https://` tunnel for a device.

Reject codes: `INVALID_ARGUMENT` (bad or empty URL, token or platform; nothing sent), `NOT_CONFIGURED` (also: no usable `deviceServerOrigins`), `FORBIDDEN_SERVER` (`serverUrl` not listed; nothing sent, token not read), `NOT_SIGNED_IN` (no session), `SESSION_EXPIRED`, `UNAUTHORIZED` (HTTP 401 after a token refresh), `SERVER_ERROR` (any other status but 200), `NETWORK_ERROR` (your server did not answer) and `REQUEST_FAILED` (the token refresh failed on the network or at Shopify, or an unexpected native error). Checks run in this order: `NOT_CONFIGURED` (`configureCustomerAccounts` not called, or no usable `deviceServerOrigins`), then `serverUrl` (`INVALID_ARGUMENT`, then `FORBIDDEN_SERVER`), then the other arguments (`INVALID_ARGUMENT`, even when nobody is signed in), then the session, then the request. Web rejects `UNIMPLEMENTED`. See [`registerDevice`](../README.md#registerdevice) in the API reference.

## Biometric sign-in

Returning customers can sign in with Face ID, Touch ID or a fingerprint instead of waiting for an emailed code. The plugin has no option for it: the separate package [`capacitor-shopify-biometric-sign-in`](../packages/biometric-sign-in/README.md) (`npm install capacitor-shopify-biometric-sign-in`) adds it on top of [Customer sign-in](#customer-sign-in). Its guide covers what the customer experiences, its limits, the setup and a complete screen.

The biometric check is a JavaScript gate: it decides what your app shows, and the Shopify session is not bound to it in the Keychain or Keystore. While the app shows "signed out", any script in its WebView can still call `getCustomerOrders` and the plugin's other customer methods. Read [what it cannot do](../packages/biometric-sign-in/README.md#what-it-cannot-do) before you offer it.

## Appearance and theming

There are two appearances:

- `storefront` (the native default): the checkout uses the merchant's own branding and is always light. `colors` changes only the native sheet around it.
- `app`: Checkout Kit's own styling with `colorScheme` `light`, `dark` or `automatic` (the default). `automatic` follows the device and switches live.

Colors are hex strings, `RRGGBB` or `AARRGGBB`, with or without `#`. A value that cannot be parsed is ignored.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Checkout Kit's own styling, with per-mode header colors. */
export async function useAppTheme(): Promise<void> {
  await ShopifyCheckoutKit.configure({
    title: 'Pay',
    appearance: {
      type: 'app',
      colorScheme: 'automatic',
      colors: {
        progressIndicatorColor: '#5C6AC4', // both modes
        light: { headerBackgroundColor: '#FFFFFF', headerTitleColor: '#111111' },
        dark: { headerBackgroundColor: '#111111', headerTitleColor: '#FFFFFF' },
      },
    },
  });
}

/** The merchant's branding, with only the sheet tinted. */
export async function useStorefrontTheme(): Promise<void> {
  await ShopifyCheckoutKit.configure({
    appearance: { type: 'storefront', colors: { closeIconTintColor: '#333333' } },
  });
}
```

`dragHandleColor` applies on Android only. `getConfiguration()` reports the appearance type and color scheme, not the colors. See [`CheckoutColors`](../README.md#checkoutcolors) for every color.

## Links inside checkout

`checkoutLinkClick` fires when the buyer taps a link in checkout, such as a policy. `linkAction` on `present` decides what happens next:

- `default`: Checkout Kit opens the link with the system's default behaviour.
- `cancel`: nothing opens.
- `handled`: nothing opens; your listener opens it.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function handleCheckoutLinks(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutLinkClick', ({ url }) => {
    window.open(url, '_blank'); // or @capacitor/browser
  });
}

/** Presents checkout and leaves links to the listener above. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.present({ url: checkoutUrl, linkAction: 'handled' });
}
```

## Wallets in checkout

The checkout sheet is Shopify's web checkout, so Apple Pay and Google Pay are the store's own wallet buttons. The plugin has no option to turn on or configure them.

> **Coming soon.** Apple Pay and Google Pay through this plugin are on the roadmap and have not been checked on devices yet. This section describes how Checkout Kit itself handles wallets (Checkout Kit 4.2.0 on iOS and 4.1.1 on Android).

|         | Apple Pay        | Google Pay                             |
| ------- | ---------------- | -------------------------------------- |
| iOS     | Expected to work | Not expected to appear                 |
| Android | Not available    | Expected to work after the setup below |

### Turn the wallet on in your store

You need a payment provider that supports the wallet, such as Shopify Payments. In Shopify admin, go to Settings → Payments and turn the wallet on. The exact steps depend on your provider; see Shopify's help for [Apple Pay](https://help.shopify.com/en/manual/payments/accelerated-checkouts/apple-pay) and [Google Pay](https://help.shopify.com/en/manual/payments/accelerated-checkouts/google-pay).

Do not expect either button while the store uses the [Test payment gateway](#test-payments).

### Apple Pay on iOS

You should not need an Apple Pay merchant ID, certificate or entitlement in your app: WebKit [allows Apple Pay in every `WKWebView`](https://webkit.org/blog/13152/webkit-features-in-safari-16-0/) from iOS 16, the plugin's minimum, and the page that asks for payment is Shopify's checkout. We found no Shopify statement that says so for this sheet, and Shopify's Apple Pay help page still says buyers must use Safari.

The merchant ID and certificates in Shopify's [accelerated checkouts](https://shopify.dev/docs/storefronts/mobile/checkout-kit/accelerated-checkouts) documentation are for native Apple Pay and Shop Pay buttons outside checkout, which this plugin does not include.

### Google Pay on Android

Checkout Kit already enables what Google Pay needs in its web view, including the manifest entries, so your project needs no code or manifest change. You do need to:

1. Turn Google Pay on in your store, as above.
2. Register your app in your own Google Pay & Wallet Console with the integration type **Gateway**, and publish the integration. Google asks this of apps that show another company's checkout in a web view; see [Google Pay in Android WebView](https://developers.google.com/pay/api/android/guides/recipes/using-android-webview). Shopify's documentation does not mention this step.

The buyer's device needs Android System WebView 137 or later and Google Play services 25.18.30 or later. On older devices there is no Google Pay button, and the plugin sends no event or error about it.

### Google Pay on iOS

Do not offer it. Google [requires](https://developers.google.com/pay/api/web/guides/recipes/using-ios-wkwebview) changes to the web view that Checkout Kit 4.2.0 does not appear to make.

### Check that it works

Use a real phone with a card in its wallet, on a store with the wallet turned on. Open checkout, see that the button appears and that tapping it opens the wallet's payment sheet, then cancel. That does not prove a payment completes.

To complete a test order, read Shopify's [Shopify Payments test mode](https://help.shopify.com/en/manual/payments/shopify-payments/testing-shopify-payments) page first. Apple Pay and Google Pay use real cards even in test mode, and Shopify advises against test mode on a store that takes real orders.

Do not rely on a simulator or emulator. An emulator whose WebView or Play services is older than the versions above cannot show Google Pay.

## Location requests

Checkout can ask for the device location, for example to find pickup points.

- **iOS** shows the system prompt itself. Add `NSLocationWhenInUseUsageDescription` to your `Info.plist` if your checkout uses location.
- **Android** sends a `geolocationRequest` event. Your app must declare the location permissions and hold the runtime permission, then answer with `respondToGeolocationRequest({ allow })`. With no listener, the request is denied. Setup and an example are in the README under [Android](../README.md#android).

## Close checkout from code

`dismiss()` closes the open checkout and resolves at once, before the sheet has finished closing. If nothing is open, it does nothing. When `checkoutDismiss` fires differs:

- **iOS:** once the sheet is gone.
- **Android:** right away, while the sheet is still animating closed (Checkout Kit does not report a dismissal made from code, so the plugin emits it itself).

To open a new checkout right after closing one, call `present` from your `checkoutDismiss` listener, not straight after `dismiss()`. This works on both platforms: on Android, `present` waits up to about 1 second for the closing sheet.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

let nextUrl: string | undefined;

/** Call once after the page has loaded. */
export async function enableSwitching(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutDismiss', async () => {
    if (nextUrl) {
      const url = nextUrl;
      nextUrl = undefined;
      await ShopifyCheckoutKit.present({ url });
    }
  });
}

/** Replaces the open checkout with another one. */
export async function switchCheckout(checkoutUrl: string): Promise<void> {
  nextUrl = checkoutUrl;
  await ShopifyCheckoutKit.dismiss();
}
```

If you call `present` while a sheet is still closing:

- iOS resolves `{ presented: false }` at once.
- Android waits up to about 1 second for the sheet to close, then presents. If it is still closing after that, it resolves `{ presented: false }`.

## Error handling

There are two kinds of errors: rejected calls, and `checkoutFail` events.

### Rejected calls

`present` and `preload` reject with an error that has a `code`, typed as `CheckoutRejectCode`:

| Code                  | Platform | Meaning                                                                                                              | What to do                               |
| --------------------- | -------- | -------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `INVALID_URL`         | All      | The URL is not an absolute `https://` URL with a host. `http://` is rejected too. Surrounding whitespace is ignored. | Pass `cart.checkoutUrl` unchanged.       |
| `PRESENTATION_FAILED` | iOS      | iOS could not show the sheet, for example because another screen was being dismissed. No events follow.              | Try `present` again a moment later.      |
| `NO_VIEW_CONTROLLER`  | iOS      | There is no screen to present from.                                                                                  | Present once your app's UI is on screen. |
| `NO_ACTIVITY`         | Android  | There is no usable activity: none, or it is finishing or destroyed. Also from `preload`.                             | Present once your app's UI is on screen. |

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CheckoutRejectCode } from 'capacitor-shopify-checkout-kit';

/** Presents checkout and turns reject codes into messages. */
export async function openCheckout(checkoutUrl: string): Promise<void> {
  try {
    await ShopifyCheckoutKit.present({ url: checkoutUrl });
  } catch (error) {
    const code = (error as { code?: CheckoutRejectCode }).code;
    if (code === 'INVALID_URL') {
      alert('This checkout link is not valid.');
    } else if (code === 'PRESENTATION_FAILED') {
      alert('Checkout could not open. Please try again.');
    } else {
      throw error;
    }
  }
}
```

On Android, a checkout that cannot start does not reject. `present` resolves `{ presented: true }`, then `checkoutDismiss` fires. When Checkout Kit reports why, `checkoutFail` comes first, for example `web_view_not_supported` when the device's WebView cannot run checkout. So a `checkoutDismiss` with no event before it means either that checkout could not open or that the buyer closed it straight away; in both cases nothing was bought.

### `checkoutFail`

`checkoutFail` means checkout cannot continue. Branch on `error.code`, never on `error.message`. When the failure closes checkout, `checkoutDismiss` follows.

| `error.code`                     | Meaning                                                               | What to do                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storefront_password_required`   | The storefront has a password. Checkout Kit does not support it.      | See [Troubleshooting](#storefront_password_required).                                                                                                                                                                                                                                                                                           |
| `customer_account_required`      | Checkout needs a customer account the session does not have.          | Sign the buyer in and present the URL from `attachCustomerToCart`; see [Customer sign-in](#customer-sign-in). Or pass a customer token you obtained yourself as `buyerIdentity.customerAccessToken` in `cartCreate` (or `cartBuyerIdentityUpdate`) before you present. Or let guests check out: Settings → Customer accounts in Shopify admin. |
| `cart_expired`                   | The cart or checkout session no longer exists.                        | Create a new cart.                                                                                                                                                                                                                                                                                                                              |
| `cart_completed`                 | The cart has already been checked out.                                | Create a new cart.                                                                                                                                                                                                                                                                                                                              |
| `invalid_cart`                   | The cart cannot be used for checkout.                                 | Check the cart's lines, then create a new cart.                                                                                                                                                                                                                                                                                                 |
| `http_error`                     | Checkout returned an HTTP error. `error.statusCode` holds the status. | Retry later; log the status.                                                                                                                                                                                                                                                                                                                    |
| `network_error`                  | Checkout could not load before any response, for example offline.     | Ask the buyer to check the connection and retry.                                                                                                                                                                                                                                                                                                |
| `web_view_not_supported`         | Android only: the device's WebView cannot run checkout.               | Ask the buyer to update Android System WebView.                                                                                                                                                                                                                                                                                                 |
| `web_content_process_terminated` | The web content process stopped, often under memory pressure.         | Present again.                                                                                                                                                                                                                                                                                                                                  |
| `sdk_error`                      | Internal Checkout Kit error.                                          | Log it and retry.                                                                                                                                                                                                                                                                                                                               |
| `unknown`                        | Anything else.                                                        | Log it.                                                                                                                                                                                                                                                                                                                                         |

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function handleCheckoutFailures(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutFail', ({ error }) => {
    switch (error.code) {
      case 'cart_expired':
      case 'cart_completed':
      case 'invalid_cart':
        console.log('Create a new cart before the next checkout');
        break;
      case 'network_error':
        alert('You appear to be offline.');
        break;
      default:
        console.warn('checkout failed', error.code, error.statusCode, error.message);
    }
  });
}
```

## Reading checkout data

`checkoutStart`, `checkoutUpdate` and `checkoutComplete` carry a `checkout` snapshot. Its keys are snake_case (`line_items`, `continue_url`), because it uses the Universal Commerce Protocol format (see [Glossary](#glossary)). The typed fields are `id`, `status`, `currency`, `line_items`, `totals`, `links`, `buyer`, `order` and `continue_url`. `line_items` and `totals` are typed, with amounts in minor units (see [Analytics](#analytics)). Other fields pass through unchanged.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function logCheckoutUpdates(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutUpdate', ({ checkout }) => {
    console.log(checkout.status, checkout.currency, checkout.line_items.length);
  });
}
```

Dates differ by platform. iOS normalises them, such as `checkout.expires_at`, to UTC with milliseconds (`2026-12-04T10:15:30.000Z`). Android passes the string from checkout through unchanged. Parse dates with `new Date(...)` rather than comparing strings.

`checkoutComplete` carries the order in `checkout.order` ([`OrderConfirmation`](../README.md#orderconfirmation)): `id` (an order GID), `permalink_url` (the order page on the store) and, when the store provides one, `label` (such as an order number):

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once after the page has loaded. */
export async function rememberOrders(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    const order = checkout.order;
    if (order) console.log('Order', order.label ?? order.id, order.permalink_url);
  });
}
```

If the native SDK ever cannot serialize a snapshot, the event still fires with a minimal one: `id`, `status`, `currency` and `order`, with empty `line_items`, `totals` and `links`.

Do not treat events as proof of payment for fulfilment. Confirm orders on your server with the order `id`, for example with Shopify [order webhooks](https://shopify.dev/docs/apps/build/webhooks).

## Analytics

`capacitor-shopify-checkout-kit/analytics` turns checkout events into vendor-neutral analytics data. It bundles no analytics SDK: you pass the result to Firebase, Segment or whatever you use. Event and parameter names follow GA4 / Firebase (`begin_checkout`, `purchase`).

`checkout.line_items` ([`LineItem`](../README.md#lineitem)) and `checkout.totals` ([`Total`](../README.md#total)) are typed. As in the Universal Commerce Protocol, every `amount` and `item.price` is an integer in the currency's **minor units** (cents for USD, whole yen for JPY, thousandths for KWD). `toAnalyticsEvent` converts them to the major-unit numbers analytics tools expect, so `1999` USD becomes `19.99`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import { toAnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';

/** Your analytics vendor call; replace the body. */
const track = (name: string, params: object) => console.log(name, params);

/** Call once after the page has loaded. */
export async function trackCheckouts(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutStart', (event) => {
    const analytics = toAnalyticsEvent('checkoutStart', event);
    if (analytics) track(analytics.name, analytics.params);
  });
  await ShopifyCheckoutKit.addListener('checkoutComplete', (event) => {
    const analytics = toAnalyticsEvent('checkoutComplete', event);
    if (analytics) track(analytics.name, analytics.params);
  });
}
```

- `begin_checkout` carries `currency`, `value` and `items` (`item_id`, `item_name`, `price` per unit, `quantity`, optional `image_url`).
- `purchase` adds `transaction_id` (the order id) and, when the checkout has them, `tax` and `shipping`.
- Shopify does not de-duplicate `checkoutComplete`, so `toAnalyticsEvent` does: it returns `undefined` for an order id it has already returned, and for a completed checkout with no order id. The last 500 order ids are remembered, in memory only, so a restart forgets them; call `resetAnalyticsDedupe()` on sign-out or in tests. `checkoutStart` is never de-duplicated.
- `value` is the checkout `total`; if there is none, the sum of the line item totals, else `0`.
- The helpers never throw. Missing fields give `0`, a quantity of `1` or a missing property, and a malformed event gives `undefined`. A checkout with no `currency` yields `currency: ''`.
- `checkoutValue`, `toAnalyticsItems`, `fromMinorUnits` and `minorUnitExponent` are exported if you want the pieces. An unknown currency uses 2 decimal places.

## The web fallback

**Checkout is not supported in a web app or PWA.** The web implementation exists only so that code shared with your native app runs in a browser, for example during `ionic serve`. In a browser:

- `present` validates the URL and navigates the current page to it. The buyer leaves your app and no checkout events fire.
- `presentCart` creates the cart from the browser, then navigates the same way. It never attaches a customer. It uses the settings of `configureStorefront`, which are kept in memory and validated as on iOS and Android.
- `preload` validates the URL and emits `preloadStateChange` with `{ state: 'idle' }`.
- `configure` and `getConfiguration` keep values in memory. `sdkVersion` is `web`.
- `dismiss`, `clearPreload` and `respondToGeolocationRequest` do nothing.

A web app should send the buyer to `checkoutUrl` itself (for example with `window.location.assign`) and find out about the order from Shopify webhooks, not from this plugin. Use `Capacitor.isNativePlatform()` from `@capacitor/core` to choose the flow:

```ts
import { Capacitor } from '@capacitor/core';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Native: the checkout sheet with events. Browser: a plain redirect with no events. */
export async function checkout(checkoutUrl: string): Promise<void> {
  if (Capacitor.isNativePlatform()) {
    await ShopifyCheckoutKit.present({ url: checkoutUrl });
  } else {
    window.location.assign(checkoutUrl);
  }
}
```

What was tested on the web: URL validation, configuration and navigation are covered by unit tests, and `npm run smoke:fresh-app` checks them in a real browser (Chrome, headless). Completing a checkout in a browser is not tested, because it is not supported.

## Testing your integration

### Test payments

Do not test with real cards. Use one of Shopify's test modes:

- **Test payment gateway** (also called the Bogus gateway). In Shopify admin, go to Settings → Payments. If a card provider is active, deactivate it first. Then search the providers for "Bogus" (the gateway only appears after you search), select **Test payment gateway** and activate it. Pay with card number `1`, the name "Test payment gateway", any future expiry date, any CVV and an order total over $1. Nothing is charged. Never do this on a store that takes real orders, because real payments stop until you switch back.
- **Shopify Payments test mode**, if your store uses Shopify Payments. Use Shopify's test card numbers. Apple Pay and Google Pay behave differently; see [Wallets in checkout](#check-that-it-works).

Shopify's help says the test gateway needs a paid plan and does not mention development stores. On the development store used to build this plugin, the Test payment gateway was already active. See Shopify's help on the [Test payment gateway](https://help.shopify.com/en/manual/checkout-settings/test-orders/payments-test-mode).

### Unit-testing your app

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

### Password-protected development stores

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

With the Checkout Kit versions in the [compatibility table](../README.md#compatibility), this opened checkout on iOS and Android, and a test order completed on both iOS and Android. Shopify does not document it and may change it. Never ship it; remove it for a store without a password. The plugin does not add it for you. The README Quick start and the [complete example](#a-complete-example) put it behind an `isDevStore` flag.

### The sample app

[`example-app/`](../example-app/README.md) is a small app for trying checkout, customer sign-in (with Face ID or a fingerprint, through the [biometric sign-in package](../packages/biometric-sign-in/README.md)), orders and addresses, with events and call results logged on screen. To run it:

1. In the repository root, run `npm install`.
2. In `example-app/`, copy `.env.example` to `.env` and set `VITE_SHOPIFY_STORE_DOMAIN` and `VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN` (the public token only). Without `.env`, you can still paste a checkout URL.
3. In `example-app/`, run `npm run plugin:refresh`, then `npm install`, then `npm run sync`. `plugin:refresh` comes first: it builds the sign-in package into `vendor/`, and `npm install` fails on a fresh clone while that file is missing.
4. Run `npx cap run ios` or `npx cap run android`.

On a development store, tick "Dev store password workaround (testing only)" before "Add to cart"; the app then adds `channel=headless-storefronts` to the checkout URL it fills in.

Run `npm run sync` again after changing `.env`, the app, the plugin or the sign-in package. The full steps are in [`example-app/README.md`](../example-app/README.md).

### Test coverage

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

## Troubleshooting

### `storefront_password_required`

The store has a storefront password. See [Password-protected development stores](#password-protected-development-stores).

### `cart_completed`

The cart was already checked out. A cart can complete only once. Create a new cart after every `checkoutComplete`, and do not reuse its `checkoutUrl`. The sample app clears its URL field after `checkoutComplete` for this reason.
### Capacitor 8: minimum version errors at sync or build

`requires minimum platform version 16.0 for the iOS platform, but this target supports 15.0`, `required a higher minimum deployment target` (CocoaPods) or `uses-sdk:minSdkVersion 24 cannot be smaller than version 26 declared in library [:capacitor-shopify-checkout-kit]` mean the app still has Capacitor 8's defaults. Raise the iOS deployment target to 16.0 (and the Podfile platform with CocoaPods) and `minSdkVersion` to 26, then run `npx cap sync` again. See [Capacitor 8](../README.md#capacitor-8).

### Plugin is not implemented

An error such as `"ShopifyCheckoutKit" plugin is not implemented on ios` (or `android`) means the native code is not in the app build. (`sdkVersion` `web` means something else: the code is running in a browser, not in the native app.) Run `npm run build` and `npx cap sync`, then rebuild the native app (`npx cap run ios` / `npx cap run android`, or build again in Xcode or Android Studio). With CocoaPods, check that `pod install` ran during `npx cap sync ios`.

### Events stop arriving on Android

Logcat shows `No listeners found for event checkoutDismiss` (or another event). Capacitor dropped your listeners while the page was starting. See [Add listeners after the page has loaded](#add-listeners-after-the-page-has-loaded).

### Nothing happens on `present`

Work through these in order:

1. **Are you in a browser?** The page navigates to the checkout URL instead. No sheet, no events. [Run on a device](#run-it-on-a-device).
2. **Is the plugin linked?** See [Plugin is not implemented](#plugin-is-not-implemented).
3. **Did `present` reject?** Wrap it in `try`/`catch` and log `error.code`. See [Rejected calls](#rejected-calls).
4. **Did it resolve `{ presented: false }`?** A checkout is already open or still closing. Wait for `checkoutDismiss`. If no sheet is visible, see the next entry.
5. **Did the sheet open and close at once?** Add a `checkoutFail` listener and log `error.code`. A failure closes checkout. On Android, check that your listeners were [added after the page loaded](#add-listeners-after-the-page-has-loaded).
6. **Is it a draft order invoice URL** (`/checkouts/do/`)? See [The event lifecycle](#the-event-lifecycle).
7. Set `configure({ logLevel: 'debug' })` and read the native logs in Xcode or Logcat.

### `present` always resolves `{ presented: false }`

No sheet is visible, but every `present` resolves `{ presented: false }`. A checkout disappeared without being reported closed, which happens on Android. Call `ShopifyCheckoutKit.dismiss()`: it emits the pending `checkoutDismiss` and frees `present`. On iOS this recovers by itself at the next `present`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Presents checkout; if a vanished checkout blocks it, clears that one and tries once more. */
export async function presentOrRecover(checkoutUrl: string): Promise<boolean> {
  const first = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  if (first.presented) return true;
  await ShopifyCheckoutKit.dismiss();
  const second = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  return second.presented;
}
```

Use this only from a button the buyer tapped while no checkout is on screen. Otherwise it closes a checkout that is still open.

### The sheet shows a web page that is not checkout, and no `checkoutFail` arrives

The URL led to an ordinary web page that loaded successfully, such as a password or "coming soon" page. On iOS, Checkout Kit does not report this as a failure: the page stays in the sheet, `preloadStateChange` stays at `loading`, and the only event is `checkoutDismiss` when the buyer closes it. Present the `checkoutUrl` that `cartCreate` returned for your own store.

To test error handling, use a store address that does not exist: that fails on both platforms with `http_error` and status 404. An address that redirects to a password page behaves differently: iOS reports nothing, as above, and Android can fail with `checkoutFail` (`sdk_error`, `Checkout requires an HTTPS URL`) when one of the redirects points to `http://`.

### No `checkoutStart`

Expected. See [The event lifecycle](#the-event-lifecycle).

## FAQ

### Do I need a backend?

Not to show checkout. The app can call the Storefront API with the public token. You do want a backend, or Shopify webhooks, to confirm orders before you fulfil them.

### Can I use an Admin API token to create carts?

No. See the warning in [Before you start](#before-you-start).

### How do I know the buyer cancelled?

There is no cancel event. See [The event lifecycle](#the-event-lifecycle).

### Can I present the same cart twice?

Yes, until it completes. After `checkoutComplete`, the cart fails with `cart_completed`. Create a new one.

### Does it work with Shop Pay and discount codes?

Yes. It is the store's real checkout, so Shop Pay, discount codes and checkout extensions work as they do on the web. For Apple Pay and Google Pay, see [Wallets in checkout](#wallets-in-checkout). Accelerated checkout buttons outside checkout are not part of this plugin.

### Does it work in a browser?

Only as a fallback. See [The web fallback](#the-web-fallback).

### Can customers sign in with Face ID or a fingerprint?

Yes, after their first sign-in on the device, which is always Shopify's email code. The app keeps the plugin's Shopify session when they sign out and asks for Face ID before showing their account again. That check is made in JavaScript: it does not lock the session itself (see [Biometric sign-in](#biometric-sign-in)). The plugin has no option for it; the [`capacitor-shopify-biometric-sign-in`](../packages/biometric-sign-in/README.md) package does this.

### Can I read the order number?

Yes. `checkoutComplete` carries `checkout.order`: `label` is the human-readable order label (such as an order number) when the store provides one, `id` is the order GID and `permalink_url` is the order page. See [Reading checkout data](#reading-checkout-data).

## Glossary

- **Storefront API**: Shopify's public GraphQL API for custom shop front-ends ([docs](https://shopify.dev/docs/api/storefront)). It creates carts and returns `checkoutUrl`.
- **Public vs private Storefront token**: the public token is meant for apps and browsers. A private token is for servers only and must not ship in an app.
- **Admin API token**: a server-only token with full store access, starting with `shpat_`. Never use it in an app.
- **Access scopes**: the permissions a token has, such as `unauthenticated_write_checkouts` ([list](https://shopify.dev/docs/api/usage/access-scopes)).
- **Sales channel / Headless channel**: Shopify publishes products per channel. The Headless channel is Shopify's app for custom storefronts; it issues Storefront API tokens.
- **GID**: Shopify's global ID format, such as `gid://shopify/ProductVariant/1234567890`.
- **Checkout Kit**: Shopify's native SDK that shows checkout in a sheet. This plugin wraps version 4.
- **Universal Commerce Protocol (UCP)**: the JSON format Checkout Kit uses for checkout data. You only need to know its keys are snake_case.
- **SPM**: Swift Package Manager, one of the two ways iOS apps get native dependencies. CocoaPods is the other.
- **Webhooks**: HTTP calls Shopify sends to your server when something happens, such as an order being created.

## For plugin contributors

You do not need this section to use the plugin.

### Maestro flows

[Maestro](https://maestro.dev) is a UI test tool; install it separately. End-to-end flows for the sample app are in [`.maestro/`](../.maestro/README.md). Install the sample app on a simulator or emulator first, and keep the device language English. From `example-app/`:

```bash
# Without a store
npm run maestro:ios -- --exclude-tags=needs-checkout-url,needs-store

# With a fresh checkout URL
npm run maestro:android -- -e CHECKOUT_URL='https://your-dev-store.myshopify.com/cart/c/...'
```

Completing a purchase is not automated, because it needs a test payment. The table of flows is in [`.maestro/README.md`](../.maestro/README.md).

### Unit tests

| Layer               | Command                                                                                                           |
| ------------------- | ----------------------------------------------------------------------------------------------------------------- |
| TypeScript (Vitest) | `npm test`                                                                                                        |
| iOS (XCTest)        | `xcodebuild test -scheme CapacitorShopifyCheckoutKit -destination 'platform=iOS Simulator,name=<simulator name>'` |
| Android (JUnit)     | `cd android && ./gradlew test`                                                                                    |

## Coming from Checkout Sheet Kit v3 or React Native

| v3 / React Native                                    | This plugin                                            |
| ---------------------------------------------------- | ------------------------------------------------------ |
| `present(url)`                                       | `present({ url })`                                     |
| `preload(url)`                                       | `preload({ url })`                                     |
| `invalidate()`                                       | `clearPreload()`                                       |
| `setConfig()` / `getConfig()`                        | `configure()` / `getConfiguration()`                   |
| `colorScheme` and top-level `colors`                 | `appearance: { type, colorScheme, colors }`            |
| `colorScheme: 'web_default'`                         | `appearance: { type: 'storefront' }`                   |
| `backgroundColor`                                    | `webViewBackgroundColor`                               |
| `tintColor` (iOS), `progressIndicator` (Android)     | `progressIndicatorColor`                               |
| `headerTextColor`                                    | `headerTitleColor`                                     |
| `closeButtonColor`                                   | `closeIconTintColor`                                   |
| `close` event, `onClose`, cancel                     | `checkoutDismiss`                                      |
| `completed` event                                    | `checkoutComplete`                                     |
| `error` event                                        | `checkoutFail`                                         |
| React Native v4 `onStart`, `onUpdate`, `onComplete`  | `checkoutStart`, `checkoutUpdate`, `checkoutComplete`  |
| React Native v4 `onFail`, `onDismiss`, `onLinkClick` | `checkoutFail`, `checkoutDismiss`, `checkoutLinkClick` |
| link action `open`                                   | `default`                                              |
| preload state `expired`                              | `{ state: 'idle', reason: 'expired' }`                 |
| `pixel` events                                       | No equivalent in this plugin                           |
