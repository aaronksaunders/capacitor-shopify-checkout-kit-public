---
title: "Event Lifecycle"
description: "Which checkout events fire, and when."
---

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
  - **Android** keeps resolving `present` with `{ presented: false }` until you call `dismiss()`. `dismiss()` emits the pending `checkoutDismiss` and frees `present`. See [`present` always resolves `{ presented: false }`](/help/troubleshooting/#present-always-resolves--presented-false-).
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

## Orders Whose `checkoutComplete` Was Lost

`checkoutComplete` can be lost even though an order was placed:

- The system ends your app while the buyer approves the payment in another app (a bank app, PayPal or Shop), so nothing is listening when checkout finishes.
- The buyer closes the sheet before checkout reports the order. The plugin emits nothing after `checkoutDismiss`. Closing while it says "Processing" is usually not early enough: in a test on iOS, `checkoutComplete` still arrived.

Your app then shows no confirmation and keeps a cart that has already been ordered. To find out about these orders, pass the cart ID to `present` and call `checkPendingCheckout`:

1. `present({ url, cartId })` makes the plugin remember the cart on the device. A `checkoutComplete` delivered to a listener deletes the record.
2. `checkPendingCheckout()` asks the Storefront API whether the recorded cart still exists. Shopify deletes a cart when its order is created, so `status: 'ordered'` means an order was placed. It reports each order once.
3. Call it after a `checkoutDismiss` with no `checkoutComplete`, and when the app starts or returns to the foreground. If it says `open` right after the sheet closed, the payment may still be processing: check again a few seconds later.

[`presentCart`](/getting-started/present-checkout/#buy-now-with-presentcart) records its cart this way by itself. The plugin needs the Storefront API settings for the lookup. Call `configureStorefront` once, unless you already call `configureCustomerAccounts`, which carries the same settings. Records older than 24 hours are dropped unchecked, because a cart also disappears when it expires. The record also notes the store configured when the checkout was presented. If your app then switches to another store, the check reports `unknown` without a request, because the other store would report the cart as missing. Records saved by older builds of the plugin have no store and are checked as before. On the web `checkPendingCheckout` always resolves `{ status: 'none' }`.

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
