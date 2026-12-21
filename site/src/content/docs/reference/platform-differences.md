---
title: "Platform Differences"
description: "iOS, Android and web compared."
---

| Topic | iOS | Android | Web |
| --- | --- | --- | --- |
| Checkout support | Yes | Yes | **No.** Fallback only, so shared code runs |
| Presentation | Native sheet | Native bottom sheet | Navigates the page to the checkout URL; no events |
| `present()` while a sheet is closing | Resolves `{ presented: false }` | Waits up to about 1 s, then presents | Not applicable |
| `present()` reject codes | `INVALID_URL`, `NO_VIEW_CONTROLLER`, `PRESENTATION_FAILED` | `INVALID_URL`, `NO_ACTIVITY` (also while the activity is finishing or destroyed) | `INVALID_URL` |
| Checkout cannot start | Rejects `PRESENTATION_FAILED`, no events | Resolves `{ presented: true }`, then `checkoutDismiss`, preceded by `checkoutFail` (for example `web_view_not_supported`) when Checkout Kit reports the failure | Not applicable |
| `checkoutDismiss` after `dismiss()` | Once the sheet is gone | At once, while the sheet animates closed | Never fires |
| Checkout removed without being reported closed | Its `checkoutDismiss` fires at the next `present` or `dismiss` | `present` resolves `{ presented: false }` until you call `dismiss()`, which emits the pending `checkoutDismiss` | Not applicable |
| `preload()` | Caches checkout | Caches checkout; can reject `NO_ACTIVITY` | Emits `preloadStateChange` `idle` only |
| `preload()` with preloading disabled | Emits `preloadStateChange` `idle` | Emits `preloadStateChange` `idle` | Emits `preloadStateChange` `idle` |
| Location requests | System prompt, handled natively | `geolocationRequest` event; you answer | Not applicable |
| Camera, microphone and other web permission requests | Handled natively | Denied | Not applicable |
| File inputs in checkout | Supported natively | Not supported | Not applicable |
| `dragHandleColor` | Ignored | Applied | Ignored |
| `checkout.expires_at` and other dates | Normalised to UTC with milliseconds, for example `2026-12-04T10:15:30.000Z` | Raw string from checkout, unchanged | Not applicable |
| `getConfiguration().title` | Always set | Missing while the localized default is used | As configured |
| `sdkVersion` | Native SDK version | Native SDK version | `web` |
| Customer sign-in setup | None | `shopifyCustomerAccountShopId` in `variables.gradle` | Not supported: every customer method rejects `UNIMPLEMENTED` |
| `registerDevice` | Native request with the customer's token, only to a `deviceServerOrigins` origin; `http://` for `localhost`, `127.0.0.1`, `10.0.2.2` only, and App Transport Security must allow it | Same hosts; the app must also allow cleartext traffic for that host | Rejects `UNIMPLEMENTED` |
| Sign-in with `presentation: 'system'` | `ASWebAuthenticationSession` | Auth Tab when the browser supports one, otherwise a Custom Tab | Not applicable |
