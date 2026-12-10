---
title: "Migrating from Checkout Sheet Kit"
description: "Coming from Checkout Sheet Kit v3 or React Native."
---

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
