---
title: "Error Codes"
description: "Every code the plugin rejects or fails with, the platforms that send it, and what to do."
---

The plugin reports errors in three ways. Branch on `code`, never on `message`. For worked examples, see [Error handling](../../guides/error-handling/).

| Where it shows up | Type | Sent by |
| --- | --- | --- |
| A rejected `present` or `preload` | `CheckoutRejectCode` | the call's promise |
| A rejected `presentCart` | `PresentCartRejectCode` or `CheckoutRejectCode` | the call's promise |
| A `checkoutFail` event | `CheckoutErrorCode` | `error.code` in the event |
| A rejected customer account or order method | `CustomerAccountRejectCode` | the call's promise |

```ts
import type { CheckoutRejectCode, CustomerAccountRejectCode } from 'capacitor-shopify-checkout-kit';

const code = (error as { code?: CheckoutRejectCode | CustomerAccountRejectCode }).code;
```

## Rejected `present` and `preload` Calls

| Code | Platform | Meaning | What to do |
| --- | --- | --- | --- |
| `INVALID_URL` | All | The URL is not an absolute `https://` URL with a host. | Pass `cart.checkoutUrl` unchanged. |
| `PRESENTATION_FAILED` | iOS | iOS couldn't show the sheet, for example while another screen was closing. No events follow. | Try `present` again a moment later. |
| `NO_VIEW_CONTROLLER` | iOS | There is no screen to present from. | Present once your app's UI is on screen. |
| `NO_ACTIVITY` | Android | There is no usable activity. Also sent by `preload`. | Present once your app's UI is on screen. |

## Rejected `presentCart` Calls

Once the cart exists, `presentCart` can also reject with the codes of `present` above.

| Code | Platform | Meaning | What to do |
| --- | --- | --- | --- |
| `INVALID_OPTIONS` | All | `lines` is empty, or a line has a bad `merchandiseId` or `quantity`. | Fix the call. |
| `NOT_CONFIGURED` | All | Neither configure method has run. On the web only `configureStorefront` counts. | Configure at startup. |
| `REQUEST_FAILED` | All | Creating the cart failed (network, HTTP or GraphQL error). | Retry later. |
| `CART_UPDATE_FAILED` | All | Shopify refused the lines, or nothing asked for is in stock. | Tell the buyer the item can't be bought; check the variant. |
| `NOT_SIGNED_IN` | iOS, Android | The customer signed out before checkout appeared. | Call again for an anonymous checkout. |

## `checkoutFail` Events

| `error.code` | Meaning | What to do |
| --- | --- | --- |
| `storefront_password_required` | The storefront has a password, which Checkout Kit doesn't support. | Remove the password, or see [Troubleshooting](../../help/troubleshooting/). |
| `customer_account_required` | Checkout needs a customer account that this session doesn't have. | Sign the buyer in and use `attachCustomerToCart`. See [Customer sign-in](../../guides/customer-sign-in/). |
| `cart_expired` | The cart or checkout session no longer exists. | Create a new cart. |
| `cart_completed` | The cart has already been checked out. | Create a new cart. |
| `invalid_cart` | The cart can't be used for checkout. | Check its lines, then create a new cart. |
| `http_error` | Checkout returned an HTTP error. The status is in `error.statusCode`. | Retry later and log the status. |
| `network_error` | Checkout couldn't load, for example because the device is offline. | Ask the buyer to check the connection and retry. |
| `web_view_not_supported` | Android only: the device's WebView can't run checkout. | Ask the buyer to update Android System WebView. |
| `web_content_process_terminated` | The web content process stopped, often under memory pressure. | Present again. |
| `sdk_error` | An internal Checkout Kit error. | Log it and retry. |
| `unknown` | Anything else. | Log it. |

## Customer Account and Order Methods

| Code | Meaning | What to do |
| --- | --- | --- |
| `INVALID_OPTIONS` | A required option is missing or malformed. | Fix the call. |
| `NOT_CONFIGURED` | `configureCustomerAccounts` hasn't been called since the app started. `checkPendingCheckout` also sends this when neither configure method has run. | Configure at startup. |
| `NOT_SIGNED_IN` | There is no session. On iOS it is also sent when a sign-out ran during the request. | Sign the customer in. |
| `SIGN_IN_CANCELLED` | The customer closed the sign-in page. | Do nothing, or offer to try again. |
| `SIGN_IN_FAILED` | Shopify returned an error, the callback didn't match, or another sign-in is already on screen. | Check your Customer Account API client and callback, then retry. |
| `SESSION_EXPIRED` | Shopify refused to refresh the session, so it was deleted and `customerSessionChange` fired. | Sign in again. |
| `REQUEST_FAILED` | A request to Shopify failed (network, HTTP or GraphQL error), after up to two retries when throttled. | Retry later. For address changes, check the Modify customer details permission. |
| `CART_UPDATE_FAILED` | The Storefront API returned user errors for the cart. | Check the cart ID and lines. |
| `NO_VIEW_CONTROLLER` / `NO_ACTIVITY` | iOS / Android: there is nothing to show sign-in from. | Sign in once your UI is on screen. |
| `ORDER_NOT_FOUND` | No order of the signed-in customer has that ID or number. | Check the ID, or refresh the list. |
| `ADDRESS_NOT_FOUND` | No saved address of the customer has that ID. | Refresh the profile. |
| `DEFAULT_ADDRESS_DELETE` | Shopify doesn't allow deleting the default address. | Make another address the default first. |
| `UNIMPLEMENTED` | Web: every customer method rejects. | Run on iOS or Android. |

## `registerDevice`

`registerDevice` rejects with a `RegisterDeviceRejectCode`, listed with the order of its checks in [Register a device](../../guides/register-device/).
