---
title: "Overview"
description: "What the plugin does and how the docs are organised."
---

> The [AI shopping assistant](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/packages/assistant/README.md) built on this plugin is a separate package, still in preview.

`capacitor-shopify-checkout-kit` · [Docs site](https://aaronksaunders.github.io/capacitor-shopify-checkout-kit-public/) · Built and maintained by [Clearly Innovative](https://www.clearlyinnovative.com)

Capacitor plugin for [Shopify Checkout Kit](https://github.com/Shopify/checkout-kit) v4. It shows a store's real Shopify checkout in a native sheet on iOS and Android, and reports what happens in it as typed events (start, update, complete, fail, dismiss, link click). Checkout can be preloaded so it opens faster, and the native sheet can be themed. You create the cart with the Storefront API and the plugin presents its `checkoutUrl`; for a "Buy now" button, [`presentCart`](/getting-started/present-checkout/#buy-now-with-presentcart) does both in one call.

**Customer sign-in.** Customers can sign in with their Shopify customer account, so checkout opens with their email, saved address and shipping method filled in. The plugin runs the whole sign-in natively (Shopify's sign-in page, tokens, session storage and refresh, attaching the customer to the cart, sign-out); your JavaScript never sees a token. See [Customer sign-in](/guides/customer-sign-in/). Returning customers can use Face ID, Touch ID or a fingerprint instead of the emailed code: see [`capacitor-shopify-biometric-sign-in`](/guides/biometric-sign-in/).

**Order history.** A signed-in customer's orders can be listed (paged, searched and sorted), opened in full, and looked up by order number for a one-call "where is my order" with carrier and tracking links. Orders carry what a receipt screen needs (refunds, discounts, shipping method, payment status, a shipment timeline), and `getCustomerProfile` returns the customer's name, email, phone and saved addresses. See [Order history](/guides/order-history/).

**iOS and Android only.** Checkout is not supported in a web app or PWA. The plugin has a web implementation only so that shared code runs in a browser (for example `ionic serve`): there, `present` navigates the whole page to the checkout URL, no events fire and nothing brings the buyer back to your app. A web app should send buyers to `checkoutUrl` itself. See [The web fallback](/guides/web-fallback/).

This is an unofficial community plugin. It is not affiliated with, endorsed by or supported by Shopify.

## How the Guide Is Organised

This guide takes you from a Shopify store and a Capacitor 8 or 9 app to a working checkout on a device, and then, optionally, to customers who sign in and get a checkout with their details filled in. It assumes you have installed the plugin ([step 1 of Start here](/getting-started/installation/)). For every method and type, see the [API reference](/reference/api/).

Follow these sections in order the first time:

1. [Before you start](/getting-started/before-you-start/): store, token, product, test payments.
2. [Create a cart](/getting-started/create-a-cart/).
3. [Present checkout](/getting-started/present-checkout/). Or do both in one call with [`presentCart`](/getting-started/present-checkout/#buy-now-with-presentcart).
4. [Run it on a device](/getting-started/run-on-a-device/).
5. [A complete example](/getting-started/complete-example/): one file you can copy.
6. Optional: [customer sign-in](/guides/customer-sign-in/): store and app setup, then sign in, attach the customer to the cart, check out and sign out. Then, if you like, [order history](/guides/order-history/) and [biometric sign-in](/guides/biometric-sign-in/).

The rest is reference: [the event lifecycle](/guides/event-lifecycle/), [preloading](/guides/preloading/), [appearance and theming](/guides/appearance/), [links](/guides/links/), [wallets](/guides/wallets/), [location requests](/guides/location-requests/), [closing checkout from code](/guides/close-checkout/), [error handling](/guides/error-handling/), [reading checkout data](/guides/reading-checkout-data/), [the web fallback](/guides/web-fallback/), [testing your integration](/guides/testing/), [troubleshooting](/help/troubleshooting/), the [FAQ](/help/faq/) and a [glossary](/reference/glossary/). Material for plugin contributors and for migrating from v3 is at the end.
