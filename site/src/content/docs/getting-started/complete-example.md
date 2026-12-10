---
title: "Complete Example"
description: "One file you can copy."
---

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
