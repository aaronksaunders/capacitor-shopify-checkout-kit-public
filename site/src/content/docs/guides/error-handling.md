---
title: "Error Handling"
description: "Rejected calls and checkoutFail."
---

There are two kinds of errors: rejected calls, and `checkoutFail` events.

## Rejected Calls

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

## `checkoutFail`

`checkoutFail` means checkout cannot continue. Branch on `error.code`, never on `error.message`. When the failure closes checkout, `checkoutDismiss` follows.

| `error.code`                     | Meaning                                                               | What to do                                                                                                                                                                                                                                                                                                                                      |
| -------------------------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `storefront_password_required`   | The storefront has a password. Checkout Kit does not support it.      | See [Troubleshooting](/help/troubleshooting/#storefront_password_required).                                                                                                                                                                                                                                                                                           |
| `customer_account_required`      | Checkout needs a customer account the session does not have.          | Sign the buyer in and present the URL from `attachCustomerToCart`; see [Customer sign-in](/guides/customer-sign-in/). Or pass a customer token you obtained yourself as `buyerIdentity.customerAccessToken` in `cartCreate` (or `cartBuyerIdentityUpdate`) before you present. Or let guests check out: Settings → Customer accounts in Shopify admin. |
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
