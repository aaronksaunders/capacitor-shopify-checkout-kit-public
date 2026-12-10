---
title: "Glossary"
description: "Shopify and Capacitor terms used in these docs."
---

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
