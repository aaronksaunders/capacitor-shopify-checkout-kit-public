---
title: "Troubleshooting"
description: "Common errors and fixes."
---

## `storefront_password_required`

The store has a storefront password. See [Password-protected development stores](/guides/testing/#password-protected-development-stores).

## `cart_completed`

The cart was already checked out. A cart can complete only once. Create a new cart after every `checkoutComplete`, and do not reuse its `checkoutUrl`. The sample app clears its URL field after `checkoutComplete` for this reason.
## Capacitor 8: Minimum Version Errors at Sync or Build

`requires minimum platform version 16.0 for the iOS platform, but this target supports 15.0`, `required a higher minimum deployment target` (CocoaPods) or `uses-sdk:minSdkVersion 24 cannot be smaller than version 26 declared in library [:capacitor-shopify-checkout-kit]` mean the app still has Capacitor 8's defaults. Raise the iOS deployment target to 16.0 (and the Podfile platform with CocoaPods) and `minSdkVersion` to 26, then run `npx cap sync` again. See [Capacitor 8](/getting-started/installation/#capacitor-8).

## Plugin Is Not Implemented

An error such as `"ShopifyCheckoutKit" plugin is not implemented on ios` (or `android`) means the native code is not in the app build. (`sdkVersion` `web` means something else: the code is running in a browser, not in the native app.) Run `npm run build` and `npx cap sync`, then rebuild the native app (`npx cap run ios` / `npx cap run android`, or build again in Xcode or Android Studio). With CocoaPods, check that `pod install` ran during `npx cap sync ios`.

## Events Stop Arriving on Android

Logcat shows `No listeners found for event checkoutDismiss` (or another event). Capacitor dropped your listeners while the page was starting. See [Add listeners after the page has loaded](/getting-started/present-checkout/#add-listeners-after-the-page-has-loaded).

## Nothing Happens on `present`

Work through these in order:

1. **Are you in a browser?** The page navigates to the checkout URL instead. No sheet, no events. [Run on a device](/getting-started/run-on-a-device/).
2. **Is the plugin linked?** See [Plugin is not implemented](/help/troubleshooting/#plugin-is-not-implemented).
3. **Did `present` reject?** Wrap it in `try`/`catch` and log `error.code`. See [Rejected calls](/guides/error-handling/#rejected-calls).
4. **Did it resolve `{ presented: false }`?** A checkout is already open or still closing. Wait for `checkoutDismiss`. If no sheet is visible, see the next entry.
5. **Did the sheet open and close at once?** Add a `checkoutFail` listener and log `error.code`. A failure closes checkout. On Android, check that your listeners were [added after the page loaded](/getting-started/present-checkout/#add-listeners-after-the-page-has-loaded).
6. **Is it a draft order invoice URL** (`/checkouts/do/`)? See [The event lifecycle](/guides/event-lifecycle/).
7. Set `configure({ logLevel: 'debug' })` and read the native logs in Xcode or Logcat.

## `present` always resolves `{ presented: false }`

No sheet is visible, but every `present` resolves `{ presented: false }`. A checkout disappeared without being reported closed, which happens on Android. Call `ShopifyCheckoutKit.dismiss()`: it emits the pending `checkoutDismiss` and frees `present`. On iOS this recovers by itself at the next `present`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Presents checkout; if a vanished checkout blocks it, clears that one and tries once more. */
export async function presentOrRecover(checkoutUrl: string): Promise<boolean> {
  const first = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  if (first.presented) return true;
  await ShopifyCheckoutKit.dismiss();
  const second = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  return second.presented;
}
```

Use this only from a button the buyer tapped while no checkout is on screen. Otherwise it closes a checkout that is still open.

## The Sheet Shows a Web Page That Is Not Checkout, and No `checkoutFail` Arrives

The URL led to an ordinary web page that loaded successfully, such as a password or "coming soon" page. On iOS, Checkout Kit does not report this as a failure: the page stays in the sheet, `preloadStateChange` stays at `loading`, and the only event is `checkoutDismiss` when the buyer closes it. Present the `checkoutUrl` that `cartCreate` returned for your own store.

To test error handling, use a store address that does not exist: that fails on both platforms with `http_error` and status 404. An address that redirects to a password page behaves differently: iOS reports nothing, as above, and Android can fail with `checkoutFail` (`sdk_error`, `Checkout requires an HTTPS URL`) when one of the redirects points to `http://`.

## No `checkoutStart`

Expected. See [The event lifecycle](/guides/event-lifecycle/).
