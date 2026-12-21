---
title: "FAQ"
description: "Frequently asked questions."
---

## FAQ

## Can I Use This with Ionic, React, Vue or Angular?

Yes. The plugin is framework-agnostic: it is a Capacitor plugin that you call from any web code running in the app. Add listeners once, after the window `load` event, and not in components. See [In a framework app (React, Angular, Vue)](/getting-started/present-checkout/#in-a-framework-app-react-angular-vue) in the guide. The [demo app](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/demo-app/README.md) is built with Ionic React.

## Is This an Official Shopify Plugin?

No. This is an unofficial community plugin. It is not affiliated with, endorsed by or supported by Shopify. It wraps Shopify's [Checkout Kit](https://github.com/Shopify/checkout-kit).

## Why Do I Get No Checkout Events on Android?

Capacitor's Android bridge can drop listeners that were added before the page finished loading. Add them after the window `load` event, or right before `present()`. See the first item under [Known limitations](/reference/known-limitations/).

## Can I Use My Development Store's Checkout?

Development stores always have a storefront password, and Checkout Kit does not support password-protected storefronts: checkout fails with `storefront_password_required`. For a testing-only workaround, see [Password-protected development stores](/guides/testing/#password-protected-development-stores).

## Does It Work in a Browser or PWA?

Only as a fallback. `present` navigates the page to the checkout URL and no events fire. See [The web fallback](/guides/web-fallback/).

## FAQ

## Do I Need a Backend?

Not to show checkout. The app can call the Storefront API with the public token. You do want a backend, or Shopify webhooks, to confirm orders before you fulfil them.

## Can I Use an Admin API Token to Create Carts?

No. See the warning in [Before you start](/getting-started/before-you-start/).

## How Do I Know the Buyer Cancelled?

There is no cancel event. See [The event lifecycle](/guides/event-lifecycle/).

## Can I Present the Same Cart Twice?

Yes, until it completes. After `checkoutComplete`, the cart fails with `cart_completed`. Create a new one.

## Does It Work with Shop Pay and Discount Codes?

Yes. It is the store's real checkout, so Shop Pay, discount codes and checkout extensions work as they do on the web. For Apple Pay and Google Pay, see [Wallets in checkout](/guides/wallets/). Accelerated checkout buttons outside checkout are not part of this plugin.

## Does It Work in a Browser?

Only as a fallback. See [The web fallback](/guides/web-fallback/).

## Can Customers Sign in with Face ID or a Fingerprint?

Yes, after their first sign-in on the device, which is always Shopify's email code. The app keeps the plugin's Shopify session when they sign out and asks for Face ID before showing their account again. That check is made in JavaScript: it does not lock the session itself (see [Biometric sign-in](/guides/biometric-sign-in/)). The plugin has no option for it; the [`capacitor-shopify-biometric-sign-in`](/guides/biometric-sign-in/) package does this.

## Can I Read the Order Number?

Yes. `checkoutComplete` carries `checkout.order`: `label` is the human-readable order label (such as an order number) when the store provides one, `id` is the order GID and `permalink_url` is the order page. See [Reading checkout data](/guides/reading-checkout-data/).
