---
title: "Order History and Tracking"
description: "Orders, profile, addresses and where-is-my-order."
---

A signed-in customer can see their orders: a list you can page, search and sort, one order in full, and a one-call "where is my order". It needs [Customer sign-in](/guides/customer-sign-in/) first (same `configureCustomerAccounts` settings and the same `customer-account-api:full` scope, so nothing new to set up in the store). The plugin reads the orders natively from the Customer Account API with the stored session, refreshing it when needed; your JavaScript never sees a token. Web rejects every order method with `UNIMPLEMENTED`.

## List, Page, Search and Sort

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

## The Customer's Profile

`getCustomerProfile()` returns who is signed in: `displayName` (Shopify's, else the email, else the phone number, else `''`), `firstName`, `lastName`, `email`, `phone`, the `defaultAddress` and up to 20 saved `addresses` (the default first). `hasMoreAddresses` is `true` when the customer has more than 20. Absent fields are left out, never `null`. It rejects like the order methods (`NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED`, `REQUEST_FAILED`). `getCustomerSession().customer` already has the name and email from sign-in; use the profile when you need the phone or addresses. An address's `countryCode` needs Customer Account API `2026-10` or later (the plugin's default `apiVersion`); on an older `apiVersion` the profile call rejects `REQUEST_FAILED`.

### Delete an Address, Choose the Default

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
- **Write permission.** Both calls need **Modify customer details** (`customer_write_customers`) turned on for the Customer Account API client: Shopify admin, **Sales channels**, **Headless**, your storefront, **Customer Account API**, **Manage**, **Permissions**, pencil icon, tick it, **Save** (see [Set up the store](/guides/customer-sign-in/#set-up-the-store)). The permission applies at sign-in, so a customer who signed in before you enabled it must sign in again. If it is missing, the call rejects `REQUEST_FAILED` with Shopify's message.
- **More than 20 addresses.** The profile lists the first 20; after a delete, an address beyond the 20th can move into the list, so use the returned profile rather than editing your copy.

:::note[Protected customer data]
Names, emails, phone numbers and addresses are protected customer data in Shopify. Check the data-protection requirements for your app's type before you ship (a store's own custom app is treated differently from a public app). Not verified beyond the development test store.
:::

## One Order, and "Where Is My Order"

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
