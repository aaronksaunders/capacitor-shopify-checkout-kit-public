# Capacitor Shopify Checkout Kit

> The [AI shopping assistant](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/packages/assistant/README.md) built on this plugin is a separate package, still in preview.

`capacitor-shopify-checkout-kit` · [Docs site](https://aaronksaunders.github.io/capacitor-shopify-checkout-kit-public/) · Built and maintained by [Clearly Innovative](https://www.clearlyinnovative.com)

Capacitor plugin for [Shopify Checkout Kit](https://github.com/Shopify/checkout-kit) v4. It shows a store's real Shopify checkout in a native sheet on iOS and Android, and reports what happens in it as typed events (start, update, complete, fail, dismiss, link click). Checkout can be preloaded so it opens faster, and the native sheet can be themed. You create the cart with the Storefront API and the plugin presents its `checkoutUrl`; for a "Buy now" button, [`presentCart`](docs/GUIDE.md#buy-now-with-presentcart) does both in one call.

**Customer sign-in.** Customers can sign in with their Shopify customer account, so checkout opens with their email, saved address and shipping method filled in. The plugin runs the whole sign-in natively (Shopify's sign-in page, tokens, session storage and refresh, attaching the customer to the cart, sign-out); your JavaScript never sees a token. See [Customer sign-in](docs/GUIDE.md#customer-sign-in). Returning customers can use Face ID, Touch ID or a fingerprint instead of the emailed code: see [`capacitor-shopify-biometric-sign-in`](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/packages/biometric-sign-in/README.md).

**Order history.** A signed-in customer's orders can be listed (paged, searched and sorted), opened in full, and looked up by order number for a one-call "where is my order" with carrier and tracking links. Orders carry what a receipt screen needs (refunds, discounts, shipping method, payment status, a shipment timeline), and `getCustomerProfile` returns the customer's name, email, phone and saved addresses. See [Order history](docs/GUIDE.md#order-history).

**iOS and Android only.** Checkout is not supported in a web app or PWA. The plugin has a web implementation only so that shared code runs in a browser (for example `ionic serve`): there, `present` navigates the whole page to the checkout URL, no events fire and nothing brings the buyer back to your app. A web app should send buyers to `checkoutUrl` itself. See [The web fallback](docs/GUIDE.md#the-web-fallback).

This is an unofficial community plugin. It is not affiliated with, endorsed by or supported by Shopify.

## Start here

1. [Install the plugin](#installation) (this page).
2. [Set up your store, token and test payments](docs/GUIDE.md#before-you-start) (guide).
3. [Create a cart](docs/GUIDE.md#create-a-cart) (guide).
4. [Present checkout](docs/GUIDE.md#present-checkout) (guide), or copy the [complete example](docs/GUIDE.md#a-complete-example).
5. [Run it on a device](docs/GUIDE.md#run-it-on-a-device) (guide).
6. Optional: [let customers sign in](docs/GUIDE.md#customer-sign-in) so checkout opens with their details filled in (guide). It needs a Customer Account API client in your store and, on Android, your shop ID in `variables.gradle`.
7. If something goes wrong, see [Troubleshooting](docs/GUIDE.md#troubleshooting) (guide).

The [user guide](docs/GUIDE.md) covers each step in detail. For a full storefront built on the plugin (Ionic React, product grid to native checkout), see the [Ridgeline demo app](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/demo-app/README.md). This page is the reference: installation, configuration, platform differences, limitations and the API.

## Compatibility

| Plugin version | Capacitor | Checkout Kit (iOS) | Checkout Kit (Android) | Minimum iOS | Minimum Android | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 0.3.x | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Active |
| 0.2.0 | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Superseded |
| 0.1.0 to 0.1.2 | 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Superseded |

From 0.2.0, one plugin version works with both Capacitor 8 and Capacitor 9; there is nothing to choose when you install it. Capacitor 8 apps need two settings raised first, see [Capacitor 8](#capacitor-8). Capacitor 7 and older are not supported.

Shopify versions the iOS and Android SDKs separately. 4.1.1 was the latest Android release when this plugin was built, and it is the version tested. Web: not supported for checkout (see above).

Tools: **Node 24 or later** for Capacitor 9 (its CLI refuses older versions with `The Capacitor CLI requires NodeJS >=24.0.0`; the Capacitor 8 CLI needs Node 22 or later), Xcode 16 or later (Checkout Kit uses Swift 6 tools), and Android Studio with JDK 21 and Android SDK Platform 37 (Capacitor 9) or 36 (Capacitor 8).

## AI shopping assistant (preview)

[`capacitor-shopify-assistant`](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/packages/assistant/README.md) adds a chat assistant to a Capacitor app: chat, a real Shopify cart and this plugin's native checkout. It includes a reference chat UI that you can restyle or [replace entirely](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/packages/assistant/REPLACING-THE-UI.md). It needs a chat server that you host; here is [the server source](https://github.com/aaronksaunders/shopify-ai-assistant-demo/tree/main/app).

```bash
npm install capacitor-shopify-checkout-kit capacitor-shopify-assistant@beta
```

## Demo

[`demo-app/`](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/demo-app/README.md) is "Ridgeline", a branded snowboard storefront built with Ionic React and Capacitor 9: product grid, product detail, cart, native checkout, order confirmation, optional customer sign-in and the AI assistant. It needs a store domain and a **public** Storefront API token; follow the steps in its README.

## Installation

You need an existing Capacitor 8 or 9 app. To create one (this gives you Capacitor 9):

```bash
npm create vite@latest my-app -- --template vanilla-ts --no-interactive
cd my-app
npm install
npm install @capacitor/core @capacitor/ios @capacitor/android
npm install --save-dev @capacitor/cli
npx cap init "My App" com.example.myapp --web-dir dist
npm run build
npx cap add ios
npx cap add android
```

In `npx cap init`, replace `My App` with your app's name and `com.example.myapp` with its app ID. Keep `--web-dir dist`: it is the folder Vite builds into. Capacitor copies that folder into the native apps, so run `npm run build` before `npx cap add` and before every `npx cap sync`; without it, Capacitor reports `Could not find the web assets directory: ./dist`.

See Capacitor's [Getting Started](https://capacitorjs.com/docs/getting-started) for the details. Capacitor 9 needs Node 24 or later; with [nvm](https://github.com/nvm-sh/nvm), run `nvm install 24 && nvm use 24`. For a Capacitor 8 app instead, install `@capacitor/core@^8 @capacitor/ios@^8 @capacitor/android@^8` and `@capacitor/cli@^8`, then follow [Capacitor 8](#capacitor-8) below. The first iOS build downloads Swift packages (or CocoaPods) and the first Android build downloads Gradle and its dependencies, so each can take several minutes.

### Capacitor 8

New Capacitor 8 apps target iOS 15.0 and Android API 24. The plugin needs iOS 16.0 and API 26, so raise both before `npx cap sync`. Capacitor 9 apps already have these values. The Capacitor 8 CLI needs Node 22 or later.

- **iOS:** in Xcode, select the App target and set **Minimum Deployments** (iOS Deployment Target) to 16.0. In `ios/App/App.xcodeproj/project.pbxproj` that is every `IPHONEOS_DEPLOYMENT_TARGET = 15.0;` changed to `16.0`. With CocoaPods, also set `platform :ios, '16.0'` in `ios/App/Podfile`.
- **Android:** set `minSdkVersion = 26` in `android/variables.gradle`.

Without them, `npx cap sync` or the build stops with one of these errors: `requires minimum platform version 16.0 for the iOS platform, but this target supports 15.0` (Swift Package Manager), `required a higher minimum deployment target` (CocoaPods), or `uses-sdk:minSdkVersion 24 cannot be smaller than version 26 declared in library [:capacitor-shopify-checkout-kit]` (Android).

Nothing else differs: the plugin, its API and the steps below are the same for Capacitor 8 and 9.

### Install from npm

In your app:

```bash
npm install capacitor-shopify-checkout-kit
npm run build   # your app's web build
npx cap sync
```

### Install from a local copy

To use unreleased changes, install from a local copy of [this repository](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public), cloned next to your app:

```bash
# 1. Get the plugin and build dist/, which the package ships.
git clone https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public.git capacitor-shopify-checkout-kit
cd capacitor-shopify-checkout-kit
npm install
npm run build

# 2. In your app: install a copy of the plugin, then sync the native projects.
cd ../your-app
npm install --install-links ../capacitor-shopify-checkout-kit
npm run build
npx cap sync
```

`--install-links` installs a copy instead of a symlink. With a symlink, `npx cap sync` on Capacitor 9 rewrites the plugin's own `Package.swift` in your copy of this repository. Alternatively, run `npm pack` in the plugin folder and `npm install` the `.tgz` file it creates.

The installed copy does not follow the repository. To update the plugin, run `git pull`, `npm install` and `npm run build` in the plugin folder, then repeat step 2 in your app.

### iOS

Set your app's iOS deployment target to 16.0 or higher (new Capacitor 9 apps already do; for Capacitor 8 see [above](#capacitor-8)). Both package managers are supported:

- **Swift Package Manager (SPM):** `npx cap sync` adds the plugin. SPM resolves Checkout Kit from `https://github.com/Shopify/checkout-kit` (from 4.2.0). Nothing else to add.
- **CocoaPods:** the podspec depends on `ShopifyCheckoutKit ~> 4.2`. Set `platform :ios, '16.0'` (or higher) in `ios/App/Podfile`, then run `npx cap sync ios`.

If your checkout asks for the buyer's location (for example for pickup points), iOS shows the system prompt itself. Add `NSLocationWhenInUseUsageDescription` to `Info.plist` in that case.

### Android

Requirements:

- `minSdkVersion` 26 or higher, in `android/variables.gradle` (new Capacitor 9 apps already have it; Capacitor 8 apps must raise it from 24, see [above](#capacitor-8)).
- `compileSdkVersion` from your `variables.gradle`, which the plugin reads: 37 in new Capacitor 9 apps, 36 in new Capacitor 8 apps. Both are tested.
- JDK 21 to build. Android Gradle Plugin 9 (Capacitor 9 apps use 9.4.1) or 8 (Capacitor 8 apps use 8.13.0); the plugin adapts its Kotlin setup to whichever your app uses.
- The matching Android SDK Platform (37 or 36), installed in Android Studio under Settings → Languages & Frameworks → Android SDK (SDK Platforms).

If Gradle cannot find JDK 21, point it at the JDK bundled with Android Studio (on macOS):

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
```

Checkout Kit (`com.shopify:checkout-kit:4.1.1`) comes from Maven Central. To pin another version, set `shopifyCheckoutKitVersion` in the `ext { }` block of `android/variables.gradle`. Only 4.1.1 is tested.

Customer sign-in, if you use it, needs your numeric shop ID as `shopifyCustomerAccountShopId` in the same `ext { }` block. The plugin's manifest uses it to receive the sign-in callback `shop.<shop ID>.app://callback`. iOS needs no extra setup. See [Set up the app](docs/GUIDE.md#set-up-the-app).

Location is optional, and the plugin adds no permissions. If your checkout needs the buyer's location, add these to `android/app/src/main/AndroidManifest.xml`:

```xml
<uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
<uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
```

Then answer the `geolocationRequest` event once your app holds the runtime permission. With no listener, the request is denied. One way to get the permission is [`@capacitor/geolocation`](https://capacitorjs.com/docs/apis/geolocation) (`npm install @capacitor/geolocation && npx cap sync`):

```ts
import { Geolocation } from '@capacitor/geolocation';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once at startup, after the page has loaded (see Known limitations). */
export async function answerLocationRequests(): Promise<void> {
  await ShopifyCheckoutKit.addListener('geolocationRequest', async () => {
    const status = await Geolocation.requestPermissions();
    const allow = status.location === 'granted' || status.coarseLocation === 'granted';
    await ShopifyCheckoutKit.respondToGeolocationRequest({ allow });
  });
}
```

## Configuration

The only `capacitor.config` option is `plugins.ShopifyCheckoutKit.deviceServerOrigins`, needed only for [`registerDevice`](#registerdevice): a list of the origins of your own server, for example `['https://app.example.com']` (see the [guide](docs/GUIDE.md#registering-a-device-with-your-own-server)). Everything else is configured at runtime with `configure()`; every option is listed under [`ConfigureOptions`](#configureoptions) in the API section. Omitted keys keep their current value. Changing the configuration clears any preloaded checkout.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

/** Call once when the app starts. */
export async function configureCheckout(): Promise<void> {
  const config = await ShopifyCheckoutKit.configure({
    appearance: { type: 'app', colorScheme: 'automatic' },
    title: 'Checkout',
    preloading: true,
    logLevel: 'warn',
  });
  console.log(config.sdkVersion); // for example "4.2.0", or "web"
}
```

See [`ConfigureOptions`](#configureoptions) for every option and [Appearance and theming](docs/GUIDE.md#appearance-and-theming) in the guide.

Checkout Kit sends anonymous diagnostic metrics by default (`telemetry: true`). Declare this in your App Store privacy details and Google Play data safety form, or turn it off with `configure({ telemetry: false })`.

## Quick start

You need a store domain, a **public** Storefront API token and a product variant ID, and a way to pay without a real card. The guide's [Before you start](docs/GUIDE.md#before-you-start) explains where each comes from.

1. Create a cart with the Storefront API (`cartCreate`) and read its `checkoutUrl`.
2. After the page has loaded, call `configure` and add listeners once.
3. Optionally `preload` the URL on the cart screen.
4. `present` the URL when the buyer taps "Checkout".
5. Handle `checkoutComplete`, `checkoutFail` and `checkoutDismiss`.

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

const storeDomain = '{your-store}.myshopify.com';
const storefrontAccessToken = 'your-public-storefront-token'; // never an Admin token

/**
 * TESTING ONLY. Set to `true` while you test against a development store, which has a storefront
 * password: the checkout URL then gets `channel=headless-storefronts`. Never ship it as `true`.
 */
const isDevStore = false;

/** Applies the testing-only development store workaround when `isDevStore` is set. */
function presentableUrl(checkoutUrl: string): string {
  if (!isDevStore) return checkoutUrl;
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}

/** 1. Creates a cart with one line and returns the URL to present. */
export async function createCheckoutUrl(variantId: string): Promise<string> {
  const response = await fetch(`https://${storeDomain}/api/2026-10/graphql.json`, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
    },
    body: JSON.stringify({
      query: `mutation CartCreate($input: CartInput) {
        cartCreate(input: $input) {
          cart { id checkoutUrl }
          userErrors { field message }
        }
      }`,
      variables: { input: { lines: [{ merchandiseId: variantId, quantity: 1 }] } },
    }),
  });
  if (!response.ok) throw new Error(`Storefront API returned HTTP ${response.status}`);
  const { data, errors } = await response.json();
  const failure = errors?.[0] ?? data.cartCreate.userErrors[0];
  if (failure) throw new Error(failure.message);
  return presentableUrl(data.cartCreate.cart.checkoutUrl);
}

let completed = false;

/** 2. Configure and listen. Call once, after the window `load` event. */
export async function initCheckout(): Promise<void> {
  await ShopifyCheckoutKit.configure({ title: 'Checkout' });
  await ShopifyCheckoutKit.addListener('checkoutComplete', ({ checkout }) => {
    completed = true;
    console.log('Order created', checkout.order); // clear your cart here
  });
  await ShopifyCheckoutKit.addListener('checkoutFail', ({ error }) => {
    console.warn('Checkout failed', error.code); // branch on error.code, never on error.message
  });
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => {
    if (!completed) console.log('Closed without an order');
  });
}

/** 3. Optional: call when the cart screen appears. */
export async function onCartScreen(checkoutUrl: string): Promise<void> {
  await ShopifyCheckoutKit.preload({ url: checkoutUrl });
}

/** 4. Call from your "Checkout" button. */
export async function onCheckoutTapped(checkoutUrl: string): Promise<void> {
  completed = false; // reset per-checkout state where you call present
  const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  console.log('presented', presented);
}

// Start after the page has loaded (see Known limitations).
if (document.readyState === 'complete') void initCheckout();
else window.addEventListener('load', () => void initCheckout(), { once: true });
```

`present` resolves once the sheet starts to open, not when checkout ends. `presented` is `false` when a checkout is already open or still closing. Checkout opens natively only on iOS and Android; in a browser the page navigates away and no events fire. See [Run it on a device](docs/GUIDE.md#run-it-on-a-device).

In a React, Angular or Vue app, use `capacitor-shopify-checkout-kit/events` instead of writing step 2 yourself. It configures the plugin and adds the listeners once, after `load`, however often components mount, and undoes a setup that failed halfway so a retry adds no duplicates:

```ts
import { initCheckout, onCheckoutOutcome, openCheckout } from 'capacitor-shopify-checkout-kit/events';

void initCheckout({ title: 'Checkout' }); // at startup; every call returns the same promise

// In a component: the return value unsubscribes, so it can be a React effect cleanup.
const unsubscribe = onCheckoutOutcome((outcome) => console.log('Checkout', outcome.type));
unsubscribe(); // when the component goes away

/** From your "Checkout" button: waits for setup, then presents. */
export const onTapped = (checkoutUrl: string) => openCheckout(checkoutUrl);
```

See [In a framework app](docs/GUIDE.md#in-a-framework-app-react-angular-vue) for React, Angular and Vue samples.

For analytics, `capacitor-shopify-checkout-kit/analytics` provides `toAnalyticsEvent('checkoutStart' | 'checkoutComplete', event)`. It returns vendor-neutral, GA4-style `begin_checkout` and `purchase` data (`currency`, `value`, `items`) with amounts converted from minor units, and de-duplicates purchases by order id. No analytics SDK is bundled. See [Analytics](docs/GUIDE.md#analytics).

## Registering a device with your own server

`registerDevice({ serverUrl, pushToken, platform, ... })` POSTs the device's push tokens to `<serverUrl>/devices` from native code, with the signed-in customer's access token as `Authorization: Bearer ...`. The token is read from the plugin's own session and never passes through JavaScript, so your server can identify the customer without the app handling the token. Your server receives the customer's full access token, and signing out does not unregister the device: remove it from your server before `signOutCustomer`. The request, the server's side of it, the reject codes and the `http://` exception for development are in the guide: [Registering a device with your own server](docs/GUIDE.md#registering-a-device-with-your-own-server).

## Platform differences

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

## Known limitations

- **Android: listeners added too early can be lost.** Capacitor's Android bridge calls `Bridge.reset()` from `BridgeWebViewClient.onPageStarted`, and since [ionic-team/capacitor#7962](https://github.com/ionic-team/capacitor/pull/7962) that removes every plugin's listeners. `onPageStarted` can arrive after early page scripts have already called `addListener`, so all listeners are dropped silently; Logcat shows `No listeners found for event checkoutDismiss`. We saw it in about 1 in 5 runs on an API 33 emulator with Android System WebView 109. It affects every Capacitor plugin and is not fixed here. Add listeners after the window `load` event, or right before `present()`. See [Add listeners after the page has loaded](docs/GUIDE.md#add-listeners-after-the-page-has-loaded).
- `checkoutStart` is not guaranteed, especially with preloading. See [The event lifecycle](docs/GUIDE.md#the-event-lifecycle).
- Draft order invoice URLs emit only `checkoutDismiss`, so a completed order is not reported ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).
- Only absolute `https://` URLs are accepted (surrounding whitespace is ignored). Anything else, including `http://`, rejects with `INVALID_URL`.
- Password-protected storefronts are not supported: checkout fails with `storefront_password_required`. Development stores always have a password; for a testing-only workaround with `channel=headless-storefronts`, see [Password-protected development stores](docs/GUIDE.md#password-protected-development-stores).
- iOS: if an `attachCustomerToCart` that was still in flight during `signOutCustomer({ cartId })` rejects `REQUEST_FAILED`, call `signOutCustomer({ cartId })` again: Shopify may have attached the customer anyway. An attach that succeeds late removes the customer itself.
- `checkPendingCheckout` reporting `ordered` means "probably placed": an expired cart also disappears. See [Orders whose `checkoutComplete` was lost](docs/GUIDE.md#orders-whose-checkoutcomplete-was-lost).
- What has been tested against a live store, and what is still open, is listed in [Test coverage](docs/GUIDE.md#test-coverage).
- Payment methods that hand off to another app (bank apps, buy now pay later) need a way back into your app: Universal Links on iOS and App Links on Android, on your own domain. The plugin does not set these up and the guide does not cover them yet; see Shopify's [offsite payments](https://shopify.dev/docs/storefronts/mobile/checkout-kit/offsite-payments) page.
- **Android: no file uploads, camera or microphone in checkout.** The plugin cancels file pickers and denies camera and microphone requests from the checkout page, so a payment method that asks for a document or ID photo (some buy now pay later providers do) cannot be completed on Android. iOS handles these natively. Ordinary checkouts do not ask for them. See [Platform differences](#platform-differences).
- Accelerated checkout buttons (Apple Pay and Shop Pay buttons outside checkout) are not wrapped.
- `registerDevice` is unit tested on iOS and Android, but has not yet been run on a device against a real server. See [Test coverage](docs/GUIDE.md#test-coverage).
- `storeDomain` must be the store's `<store>.myshopify.com` domain; custom domains are rejected.
- Web apps and PWAs are not supported; see the note at the top of this page.

## FAQ

### Can I use this with Ionic, React, Vue or Angular?

Yes. The plugin is framework-agnostic: it is a Capacitor plugin that you call from any web code running in the app. Add listeners once, after the window `load` event, and not in components. See [In a framework app (React, Angular, Vue)](docs/GUIDE.md#in-a-framework-app-react-angular-vue) in the guide. The [demo app](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/demo-app/README.md) is built with Ionic React.

### Is this an official Shopify plugin?

No. This is an unofficial community plugin. It is not affiliated with, endorsed by or supported by Shopify. It wraps Shopify's [Checkout Kit](https://github.com/Shopify/checkout-kit).

### Why do I get no checkout events on Android?

Capacitor's Android bridge can drop listeners that were added before the page finished loading. Add them after the window `load` event, or right before `present()`. See the first item under [Known limitations](#known-limitations).

### Can I use my development store's checkout?

Development stores always have a storefront password, and Checkout Kit does not support password-protected storefronts: checkout fails with `storefront_password_required`. For a testing-only workaround, see [Password-protected development stores](docs/GUIDE.md#password-protected-development-stores).

### Does it work in a browser or PWA?

Only as a fallback. `present` navigates the page to the checkout URL and no events fire. See [The web fallback](docs/GUIDE.md#the-web-fallback).

## API

<docgen-index>

* [`configure(...)`](#configure)
* [`getConfiguration()`](#getconfiguration)
* [`preload(...)`](#preload)
* [`clearPreload()`](#clearpreload)
* [`present(...)`](#present)
* [`dismiss()`](#dismiss)
* [`respondToGeolocationRequest(...)`](#respondtogeolocationrequest)
* [`configureStorefront(...)`](#configurestorefront)
* [`presentCart(...)`](#presentcart)
* [`checkPendingCheckout()`](#checkpendingcheckout)
* [`configureCustomerAccounts(...)`](#configurecustomeraccounts)
* [`signInCustomer(...)`](#signincustomer)
* [`getCustomerSession()`](#getcustomersession)
* [`attachCustomerToCart(...)`](#attachcustomertocart)
* [`signOutCustomer(...)`](#signoutcustomer)
* [`addListener('checkoutStart', ...)`](#addlistenercheckoutstart-)
* [`addListener('checkoutUpdate', ...)`](#addlistenercheckoutupdate-)
* [`addListener('checkoutComplete', ...)`](#addlistenercheckoutcomplete-)
* [`addListener('checkoutFail', ...)`](#addlistenercheckoutfail-)
* [`addListener('checkoutDismiss', ...)`](#addlistenercheckoutdismiss-)
* [`addListener('checkoutLinkClick', ...)`](#addlistenercheckoutlinkclick-)
* [`addListener('preloadStateChange', ...)`](#addlistenerpreloadstatechange-)
* [`addListener('geolocationRequest', ...)`](#addlistenergeolocationrequest-)
* [`addListener('customerSessionChange', ...)`](#addlistenercustomersessionchange-)
* [`removeAllListeners()`](#removealllisteners)
* [`getCustomerOrders(...)`](#getcustomerorders)
* [`getCustomerOrder(...)`](#getcustomerorder)
* [`getOrderTracking(...)`](#getordertracking)
* [`getCustomerProfile()`](#getcustomerprofile)
* [`deleteCustomerAddress(...)`](#deletecustomeraddress)
* [`setDefaultCustomerAddress(...)`](#setdefaultcustomeraddress)
* [`registerDevice(...)`](#registerdevice)
* [Interfaces](#interfaces)
* [Type Aliases](#type-aliases)

</docgen-index>

<docgen-api>
<!--Update the source file JSDoc comments and rerun docgen to update the docs below-->

Capacitor plugin for Shopify Checkout Kit v4.

Event order for one presentation: `checkoutStart`, any number of `checkoutUpdate`, then
`checkoutComplete` (the confirmation stays visible) or `checkoutFail`, and finally
`checkoutDismiss` when the sheet closes, whatever the outcome. v4 has no separate "cancelled"
event: a `checkoutDismiss` without a `checkoutComplete` or `checkoutFail` means checkout was
closed before it finished.

`checkoutStart` is not guaranteed: it may not fire for every presentation, in particular when a
preloaded checkout is reused, and events received during preload are not replayed. If you keep
per-checkout flags (such as "completed" or "failed"), reset them where you call `present`, not
in a `checkoutStart` listener.

Draft order invoice URLs emit no checkout events at all apart from `checkoutDismiss`
([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).

Platform difference: on Android, web permission requests made by checkout (such as camera or
microphone) are denied and file inputs are not supported. iOS handles these natively.
Geolocation is separate; see `geolocationRequest`.

Web: checkout is not supported. The web implementation exists so shared code runs in a
browser: it validates URLs, keeps the configuration in memory, and `present` navigates the
whole page to the checkout URL with no events and no way back to the app.

### configure(...)

```typescript
configure(options: ConfigureOptions) => Promise<CheckoutConfiguration>
```

Updates the shared <a href="#checkout">Checkout</a> Kit configuration and resolves with the applied result.
Changing configuration clears any preloaded checkout.

| Param         | Type                                                          |
| ------------- | ------------------------------------------------------------- |
| **`options`** | <code><a href="#configureoptions">ConfigureOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#checkoutconfiguration">CheckoutConfiguration</a>&gt;</code>

**Since:** 0.1.0

--------------------


### getConfiguration()

```typescript
getConfiguration() => Promise<CheckoutConfiguration>
```

Reads the current shared configuration.

**Returns:** <code>Promise&lt;<a href="#checkoutconfiguration">CheckoutConfiguration</a>&gt;</code>

**Since:** 0.1.0

--------------------


### preload(...)

```typescript
preload(options: PreloadOptions) => Promise<void>
```

Loads checkout in the background so `present` opens faster. Each call refreshes the cache,
even for the same URL. State changes arrive as `preloadStateChange` events. Does nothing when
preloading is disabled. Rejects with code `INVALID_URL` unless the URL is `https://`, and on
Android with `NO_ACTIVITY` when there is no screen to preload from.

Only preload when the buyer is likely to check out (for example on the cart screen).

| Param         | Type                                                      |
| ------------- | --------------------------------------------------------- |
| **`options`** | <code><a href="#preloadoptions">PreloadOptions</a></code> |

**Since:** 0.1.0

--------------------


### clearPreload()

```typescript
clearPreload() => Promise<void>
```

Discards any preloaded checkout.

**Since:** 0.1.0

--------------------


### present(...)

```typescript
present(options: PresentOptions) => Promise<PresentResult>
```

Presents Shopify checkout in a native sheet. Resolves once presentation has started; follow
progress through the `checkout*` events. On the web there is no checkout support: the page
navigates to the checkout URL and no events fire.

Rejects with code:

- `INVALID_URL` (all platforms): the URL is not an absolute `https://` URL.
- `NO_VIEW_CONTROLLER` (iOS): there is no screen to present from.
- `NO_ACTIVITY` (Android): there is no activity, or it is finishing or destroyed.
- `PRESENTATION_FAILED` (iOS): the sheet could not be shown, for example because another
  screen was being dismissed at that moment. No checkout events are emitted; call `present`
  again later.

Android never rejects when checkout itself cannot start. It resolves `{ presented: true }` and
then emits `checkoutDismiss`, preceded by `checkoutFail` (`web_view_not_supported` for an
unsupported WebView) when <a href="#checkout">Checkout</a> Kit reports the failure.

If an earlier checkout disappeared without being reported closed: on iOS its `checkoutDismiss`
is emitted first, before the new checkout is presented. On Android `present` resolves
`{ presented: false }` until you call `dismiss()`.

Reset any per-checkout flags just before this call; `checkoutStart` is not guaranteed.

| Param         | Type                                                      |
| ------------- | --------------------------------------------------------- |
| **`options`** | <code><a href="#presentoptions">PresentOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#presentresult">PresentResult</a>&gt;</code>

**Since:** 0.1.0

--------------------


### dismiss()

```typescript
dismiss() => Promise<void>
```

Closes the presented checkout, if any. Resolves immediately, before the sheet has finished
closing. On iOS `checkoutDismiss` fires once the sheet is gone; on Android it fires right
away, while the sheet is still animating closed.

Also the recovery for a checkout that disappeared without being reported closed, on both
platforms: it emits that checkout's pending `checkoutDismiss`, so `present` works again.

**Since:** 0.1.0

--------------------


### respondToGeolocationRequest(...)

```typescript
respondToGeolocationRequest(options: GeolocationResponseOptions) => Promise<void>
```

Answers the latest `geolocationRequest`. Android only; does nothing on iOS and the web.

| Param         | Type                                                                              |
| ------------- | --------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#geolocationresponseoptions">GeolocationResponseOptions</a></code> |

**Since:** 0.1.0

--------------------


### configureStorefront(...)

```typescript
configureStorefront(options: StorefrontOptions) => Promise<void>
```

Sets the Storefront API settings `checkPendingCheckout` and `presentCart` use. Not needed when
you call `configureCustomerAccounts`, whose settings are used otherwise. Resolves without a
network request. Rejects `INVALID_OPTIONS` when the domain or token is missing or the domain is not a
`&lt;store&gt;.myshopify.com` host, on every platform. On the web the settings are kept in memory for `presentCart`
only (lost when the page reloads); `checkPendingCheckout` still reports `none` there.

| Param         | Type                                                            |
| ------------- | --------------------------------------------------------------- |
| **`options`** | <code><a href="#storefrontoptions">StorefrontOptions</a></code> |

**Since:** 0.1.0

--------------------


### presentCart(...)

```typescript
presentCart(options: PresentCartOptions) => Promise<PresentCartResult>
```

One-shot "buy now": creates a Storefront API cart with `lines` (`cartCreate`), attaches the
signed-in customer when there is one, then presents its checkout as `present` does, passing the
new `cartId` so `checkPendingCheckout` can follow it up.

In order:

1. Validates `options` (`INVALID_OPTIONS`) and the configuration (`NOT_CONFIGURED`), with no request.
2. Creates the cart with the settings of `configureStorefront`, else of `configureCustomerAccounts`.
   If none of the units asked for is in stock, rejects `CART_UPDATE_FAILED` and presents nothing. If
   only some are, checkout opens with those, and the result does not say which are missing.
3. Unless `attachCustomer` is `false`, when customer accounts are configured, attaches the customer as
   `attachCustomerToCart` does. This happens only when the `storeDomain` of `configureCustomerAccounts`
   equals the one the cart was created on (ignoring case); otherwise nothing is attached, so the
   customer's token is never sent to a different store.
4. If attaching fails for any reason (signed out, expired session, network, user errors), that cart is
   not presented, because it may carry the customer anyway (Shopify can apply the change and the reply get
   lost). A second cart is created with the same lines and presented anonymously, with
   `customerAttached: false` and its own `cartId`; if creating it fails, the call rejects with that error.
   An expired session still emits `customerSessionChange` `expired`.
5. Just before presenting an attached cart, checks that the same customer is still signed in. If not (a
   sign-out ran meanwhile), nothing is presented or recorded, the plugin tries to remove the customer from
   the cart, and the call rejects `NOT_SIGNED_IN`.
6. Presents the URL attaching returned, or else the anonymous cart's, with `linkAction`.

Android runs `presentCart`'s requests one at a time with the other customer account calls, so it waits
for those made before it (a slow `getCustomerOrders` delays checkout). iOS does not queue it.

Resolves `{ presented, cartId, checkoutUrl, customerAttached }` when presentation starts; follow the
outcome through the `checkout*` events. `presented: false` (a checkout is already open) still
created a cart, which is then not recorded for `checkPendingCheckout`. Every call creates a new cart
(two when attaching fails, also for a signed-out buyer when customer accounts are configured),
so a double tap creates two (the second call normally resolves `presented: false`); disable your
button while the call is pending.

Rejects with a `PresentCartRejectCode`, or with `present`'s codes (`CheckoutRejectCode`) once the
cart exists; neither rejection carries the `cartId`. On the web it never attaches a customer and, like `present`, navigates the page to
checkout.

| Param         | Type                                                              |
| ------------- | ----------------------------------------------------------------- |
| **`options`** | <code><a href="#presentcartoptions">PresentCartOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#presentcartresult">PresentCartResult</a>&gt;</code>

**Since:** 0.3.0

--------------------


### checkPendingCheckout()

```typescript
checkPendingCheckout() => Promise<PendingCheckoutResult>
```

Finds out whether the last checkout presented with a `cartId` placed an order that the app
never heard about. `checkoutComplete` can be lost when the system ends the app while the buyer
approves the payment in another app, or when the buyer closes the sheet before checkout reports
the order. Closing while it says "Processing" is not enough on its own: in a test on iOS the
event still arrived. A real lost order has been tested on iOS and Android.

The plugin records the `cartId` when the checkout is presented and deletes the record when it
delivers `checkoutComplete` to a listener. This method asks the Storefront API whether the
recorded cart still exists; see <a href="#pendingcheckoutstatus">`PendingCheckoutStatus`</a> for the results. It makes no request
when nothing is recorded, or when the cart was recorded for a different store than the one now
configured (`unknown`).

Call it after a `checkoutDismiss` that had no `checkoutComplete`, and when the app starts or
returns to the foreground. Rejects `NOT_CONFIGURED` when a cart is recorded and neither
`configureStorefront` nor `configureCustomerAccounts` was called since the app started. Never
rejects for network errors (`unknown`). Resolves `{ status: 'none' }` on the web.

**Returns:** <code>Promise&lt;<a href="#pendingcheckoutresult">PendingCheckoutResult</a>&gt;</code>

**Since:** 0.1.0

--------------------


### configureCustomerAccounts(...)

```typescript
configureCustomerAccounts(options: CustomerAccountOptions) => Promise<CustomerSession>
```

Sets the shop, client and storefront used by every customer account method, and loads a saved
session for that shop and client. Call it once at start-up, before any other customer method.
Calling it again with the same settings changes nothing and resolves with the current session (so a
reload or a second call on resume cannot start a second account over the same stored session); with
different settings it replaces them. Resolves with the loaded session (no network request).
Rejects `INVALID_OPTIONS` (including a `storeDomain` that is not `&lt;store&gt;.myshopify.com`); web rejects
`UNIMPLEMENTED`.

| Param         | Type                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| **`options`** | <code><a href="#customeraccountoptions">CustomerAccountOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#customersession">CustomerSession</a>&gt;</code>

**Since:** 0.1.0

--------------------


### signInCustomer(...)

```typescript
signInCustomer(options?: SignInCustomerOptions | undefined) => Promise<CustomerSession>
```

Shows Shopify's sign-in page and, once the customer signs in (by emailed code, Shop or another
option the store offers), stores the session natively and reads the customer. Resolves with
the new session and fires `customerSessionChange` with reason `signedIn`. Signing in again
replaces the stored session. If the device cannot save the session (Keychain or Keystore
failure), sign-in still resolves and the session lasts until the app restarts.

Uses OAuth 2.0 authorization code with PKCE. Every token request is made natively, because
Shopify's token endpoint does not accept requests from the app's web view.

Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `SIGN_IN_CANCELLED`, `SIGN_IN_FAILED` (also while
another sign-in is on screen), `REQUEST_FAILED`, `NOT_SIGNED_IN` (iOS, when `signOutCustomer`
ran meanwhile), `NO_VIEW_CONTROLLER` (iOS) or `NO_ACTIVITY` (Android). Web rejects
`UNIMPLEMENTED`.

| Param         | Type                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| **`options`** | <code><a href="#signincustomeroptions">SignInCustomerOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#customersession">CustomerSession</a>&gt;</code>

**Since:** 0.1.0

--------------------


### getCustomerSession()

```typescript
getCustomerSession() => Promise<CustomerSession>
```

Resolves with the stored session without a network request. Rejects `NOT_CONFIGURED`; web
rejects `UNIMPLEMENTED`.

**Returns:** <code>Promise&lt;<a href="#customersession">CustomerSession</a>&gt;</code>

**Since:** 0.1.0

--------------------


### attachCustomerToCart(...)

```typescript
attachCustomerToCart(options: AttachCustomerToCartOptions) => Promise<AttachCustomerToCartResult>
```

Makes the signed-in customer the cart's buyer (Storefront API `cartBuyerIdentityUpdate`, made
natively) and resolves with the cart's checkout URL. Refreshes the session first when its
access token expires within five minutes. Call it right before `present`, with the URL it
returns, so checkout opens with the customer's email, address and shipping filled in.

Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (the refresh was
refused with HTTP 400 or 401), `REQUEST_FAILED` (also a refresh that failed any other way; the
session is kept) or `CART_UPDATE_FAILED`. Web rejects `UNIMPLEMENTED`.

| Param         | Type                                                                                |
| ------------- | ----------------------------------------------------------------------------------- |
| **`options`** | <code><a href="#attachcustomertocartoptions">AttachCustomerToCartOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#attachcustomertocartresult">AttachCustomerToCartResult</a>&gt;</code>

**Since:** 0.1.0

--------------------


### signOutCustomer(...)

```typescript
signOutCustomer(options?: SignOutCustomerOptions | undefined) => Promise<void>
```

Signs the customer out, in this order: deletes the stored session (first, on both platforms, so
a slow network, or the app being ended meanwhile, cannot bring the customer back on the next
launch), removes them, the email and phone Shopify copied onto the cart, and the cart's delivery addresses from `cartId` when given (also when
nobody is signed in), ends the session at Shopify, clears the preloaded checkout (as
`clearPreload`, since it may have been loaded with the customer's details) and the pending
checkout record (so `checkPendingCheckout` reports `none` and the next person is not offered
this customer's unfinished checkout), then resolves and
fires `customerSessionChange` with reason `signedOut` if a session existed. Requests to Shopify
are best effort: the local session is deleted even when they fail. A sign-in or refresh still in flight cannot bring the session back. Data
reads (`getCustomerOrders`, `getCustomerOrder`, `getOrderTracking`, `getCustomerProfile` and the two address
calls) still in flight are not cancelled and can resolve with the previous customer's data after this call:
drop them in the app before showing or logging them, for example by counting sign-outs and ignoring an answer when
the count changed during the call.

It also removes the sign-in page's cookies, so the next in-app sign-in asks for an email even
when the logout request failed (for example offline). On Android it expires the shop's
shopify.com sign-in cookies in the app's WebView cookie store; on iOS the in-app sign-in keeps
its cookies in a private store that is never saved, and sign-out also removes shopify.com data
that older builds of the plugin left in the app's web data. With `presentation: 'system'` on
iOS the sign-in runs in a private browser session that keeps nothing, so there is nothing to
clear. On Android the system browser's own cookies are out of the plugin's reach (Chrome offers
no private Custom Tab): there, ending the session at Shopify is what signs the customer out,
and a shared device should use `embedded`.

An `attachCustomerToCart` still in flight when `signOutCustomer({ cartId })` runs is handled:
Android runs the two one after the other, and on iOS an attach whose cart request succeeds after
the sign-out removes the customer again (best effort) and rejects `NOT_SIGNED_IN`, so the
customer is on the cart for a moment in between. iOS does not remove them again when that
request fails (`REQUEST_FAILED`, although Shopify may have applied it), or when
`configureCustomerAccounts` with different settings ran while it was in flight: in those cases
call `signOutCustomer({ cartId })` again after the attach has settled.

A `presentCart` still in flight needs nothing from you: it does not present a cart for a customer who
has signed out (it rejects `NOT_SIGNED_IN`, or presents a new anonymous cart if attaching failed).

It does not unregister a device registered with `registerDevice`: your server is not told. Remove the device
from your server before you call this.

Preload again afterwards if you want a cached checkout. Rejects `NOT_CONFIGURED`, or on Android
`REQUEST_FAILED` for an unexpected native error; web rejects `UNIMPLEMENTED`.

| Param         | Type                                                                      |
| ------------- | ------------------------------------------------------------------------- |
| **`options`** | <code><a href="#signoutcustomeroptions">SignOutCustomerOptions</a></code> |

**Since:** 0.1.0

--------------------


### addListener('checkoutStart', ...)

```typescript
addListener(eventName: 'checkoutStart', listenerFunc: (event: CheckoutEvent) => void) => Promise<PluginListenerHandle>
```

The buyer started checkout. Not guaranteed to fire for every presentation, so do not rely on
it to reset state.

| Param              | Type                                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| **`eventName`**    | <code>'checkoutStart'</code>                                                |
| **`listenerFunc`** | <code>(event: <a href="#checkoutevent">CheckoutEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('checkoutUpdate', ...)

```typescript
addListener(eventName: 'checkoutUpdate', listenerFunc: (event: CheckoutEvent) => void) => Promise<PluginListenerHandle>
```

The buyer-visible checkout state changed (line items, totals, address, ...).

| Param              | Type                                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| **`eventName`**    | <code>'checkoutUpdate'</code>                                               |
| **`listenerFunc`** | <code>(event: <a href="#checkoutevent">CheckoutEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('checkoutComplete', ...)

```typescript
addListener(eventName: 'checkoutComplete', listenerFunc: (event: CheckoutEvent) => void) => Promise<PluginListenerHandle>
```

<a href="#checkout">Checkout</a> completed and an order was created. The confirmation stays visible until the buyer
closes the sheet. Can be missed when the app is ended during payment, or when the sheet is
closed before checkout reports the order; see `checkPendingCheckout`.

| Param              | Type                                                                        |
| ------------------ | --------------------------------------------------------------------------- |
| **`eventName`**    | <code>'checkoutComplete'</code>                                             |
| **`listenerFunc`** | <code>(event: <a href="#checkoutevent">CheckoutEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('checkoutFail', ...)

```typescript
addListener(eventName: 'checkoutFail', listenerFunc: (event: CheckoutFailEvent) => void) => Promise<PluginListenerHandle>
```

<a href="#checkout">Checkout</a> cannot continue. When the failure closes checkout, `checkoutDismiss` follows.

| Param              | Type                                                                                |
| ------------------ | ----------------------------------------------------------------------------------- |
| **`eventName`**    | <code>'checkoutFail'</code>                                                         |
| **`listenerFunc`** | <code>(event: <a href="#checkoutfailevent">CheckoutFailEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('checkoutDismiss', ...)

```typescript
addListener(eventName: 'checkoutDismiss', listenerFunc: () => void) => Promise<PluginListenerHandle>
```

The checkout sheet closed, whatever the outcome (buyer closed it, it completed or failed, or
`dismiss()` was called).

After `dismiss()` on Android it fires while the sheet is still animating closed.

| Param              | Type                           |
| ------------------ | ------------------------------ |
| **`eventName`**    | <code>'checkoutDismiss'</code> |
| **`listenerFunc`** | <code>() =&gt; void</code>     |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('checkoutLinkClick', ...)

```typescript
addListener(eventName: 'checkoutLinkClick', listenerFunc: (event: CheckoutLinkClickEvent) => void) => Promise<PluginListenerHandle>
```

The buyer tapped a link inside checkout. What happens next depends on `linkAction`.

| Param              | Type                                                                                          |
| ------------------ | --------------------------------------------------------------------------------------------- |
| **`eventName`**    | <code>'checkoutLinkClick'</code>                                                              |
| **`listenerFunc`** | <code>(event: <a href="#checkoutlinkclickevent">CheckoutLinkClickEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('preloadStateChange', ...)

```typescript
addListener(eventName: 'preloadStateChange', listenerFunc: (event: PreloadStateChangeEvent) => void) => Promise<PluginListenerHandle>
```

The state of the preloaded checkout changed.

| Param              | Type                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| **`eventName`**    | <code>'preloadStateChange'</code>                                                               |
| **`listenerFunc`** | <code>(event: <a href="#preloadstatechangeevent">PreloadStateChangeEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('geolocationRequest', ...)

```typescript
addListener(eventName: 'geolocationRequest', listenerFunc: (event: GeolocationRequestEvent) => void) => Promise<PluginListenerHandle>
```

<a href="#checkout">Checkout</a> asked for the device location (Android only). Answer with
`respondToGeolocationRequest`. If no listener is registered, the request is denied.

| Param              | Type                                                                                            |
| ------------------ | ----------------------------------------------------------------------------------------------- |
| **`eventName`**    | <code>'geolocationRequest'</code>                                                               |
| **`listenerFunc`** | <code>(event: <a href="#geolocationrequestevent">GeolocationRequestEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### addListener('customerSessionChange', ...)

```typescript
addListener(eventName: 'customerSessionChange', listenerFunc: (event: CustomerSessionChangeEvent) => void) => Promise<PluginListenerHandle>
```

A customer signed in, signed out, or their session expired. See <a href="#customersessionchangeevent">`CustomerSessionChangeEvent`</a>.

| Param              | Type                                                                                                  |
| ------------------ | ----------------------------------------------------------------------------------------------------- |
| **`eventName`**    | <code>'customerSessionChange'</code>                                                                  |
| **`listenerFunc`** | <code>(event: <a href="#customersessionchangeevent">CustomerSessionChangeEvent</a>) =&gt; void</code> |

**Returns:** <code>Promise&lt;<a href="#pluginlistenerhandle">PluginListenerHandle</a>&gt;</code>

**Since:** 0.1.0

--------------------


### removeAllListeners()

```typescript
removeAllListeners() => Promise<void>
```

Removes all listeners for this plugin.

**Since:** 0.1.0

--------------------


### getCustomerOrders(...)

```typescript
getCustomerOrders(options?: CustomerOrdersOptions | undefined) => Promise<CustomerOrderPage>
```

Reads one page of the signed-in customer's orders from the <a href="#customer">Customer</a> Account API. Resolves
with `{ orders, hasNextPage, endCursor }`, newest first unless `sortBy` or `reverse` say
otherwise. For endless paging use `iterateCustomerOrders`. Needs `configureCustomerAccounts`
and a signed-in customer; refreshes the access token when needed.

Rejects with `INVALID_OPTIONS` (`first` outside 1 to 50, unknown `sortBy`, an unparsable
date), `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after `customerSessionChange`
`expired`) or `REQUEST_FAILED`. Rejects `UNIMPLEMENTED` on the web.

| Param         | Type                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| **`options`** | <code><a href="#customerordersoptions">CustomerOrdersOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#customerorderpage">CustomerOrderPage</a>&gt;</code>

**Since:** 0.1.0

--------------------


### getCustomerOrder(...)

```typescript
getCustomerOrder(options: CustomerOrderLookup) => Promise<CustomerOrderDetail>
```

Reads one of the signed-in customer's orders in full, by `orderId` or by the `orderNumber` the
customer sees. Rejects like `getCustomerOrders`, plus `ORDER_NOT_FOUND` when the customer has
no such order. `INVALID_OPTIONS` also covers giving both or neither of `orderId` and
`orderNumber`.

| Param         | Type                                                                |
| ------------- | ------------------------------------------------------------------- |
| **`options`** | <code><a href="#customerorderlookup">CustomerOrderLookup</a></code> |

**Returns:** <code>Promise&lt;<a href="#customerorderdetail">CustomerOrderDetail</a>&gt;</code>

**Since:** 0.1.0

--------------------


### getOrderTracking(...)

```typescript
getOrderTracking(options: CustomerOrderLookup) => Promise<OrderTracking>
```

One-call "where is my order": status, shipments with carrier and tracking links, and the
estimated delivery. Takes the same lookup and rejects the same way as `getCustomerOrder`, but
fetches no line items.

| Param         | Type                                                                |
| ------------- | ------------------------------------------------------------------- |
| **`options`** | <code><a href="#customerorderlookup">CustomerOrderLookup</a></code> |

**Returns:** <code>Promise&lt;<a href="#ordertracking">OrderTracking</a>&gt;</code>

**Since:** 0.1.0

--------------------


### getCustomerProfile()

```typescript
getCustomerProfile() => Promise<CustomerProfile>
```

Reads the signed-in customer's profile: name, email, phone and saved addresses. Needs the
`customer_read_customers` permission on the <a href="#customer">Customer</a> Account API client (granted with the
default scopes on a client that has it). Rejects like `getCustomerOrders` apart from the
order-specific codes. Refreshes the access token when needed.

**Returns:** <code>Promise&lt;<a href="#customerprofile">CustomerProfile</a>&gt;</code>

**Since:** 0.1.0

--------------------


### deleteCustomerAddress(...)

```typescript
deleteCustomerAddress(options: CustomerAddressLookup) => Promise<CustomerProfile>
```

Deletes one of the signed-in customer's saved addresses and resolves with the refreshed profile (same
shape as {@link getCustomerProfile}). Shopify refuses to delete the default address: that rejects
`DEFAULT_ADDRESS_DELETE`, so make another address the default first
({@link setDefaultCustomerAddress}). Needs the `customer_write_customers` permission on the Customer
Account API client. The address ID is one from `getCustomerProfile`; a blank or non-address ID rejects
`INVALID_OPTIONS`, an address the customer does not have rejects `ADDRESS_NOT_FOUND`. Other rejects: as
`getCustomerProfile`. Deleting cannot be undone.

The delete can succeed and the call still reject, when the profile read that follows it fails (network,
throttling, an expired session). Call `getCustomerProfile` again before deciding: repeating the delete
then rejects `ADDRESS_NOT_FOUND`, because the address is already gone.

| Param         | Type                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| **`options`** | <code><a href="#customeraddresslookup">CustomerAddressLookup</a></code> |

**Returns:** <code>Promise&lt;<a href="#customerprofile">CustomerProfile</a>&gt;</code>

**Since:** 0.1.0

--------------------


### setDefaultCustomerAddress(...)

```typescript
setDefaultCustomerAddress(options: CustomerAddressLookup) => Promise<CustomerProfile>
```

Makes one of the signed-in customer's saved addresses the default (the one checkout offers first) and
resolves with the refreshed profile, whose `defaultAddress` is the chosen one and whose `addresses` list it
first. Making the current default the default again succeeds. Needs the `customer_write_customers`
permission. Rejects `INVALID_OPTIONS`, `ADDRESS_NOT_FOUND` and the others like {@link deleteCustomerAddress}. Like
the delete, it can change the default and still reject when the profile read that follows fails: read the
profile again before assuming nothing changed (repeating this call is harmless).

| Param         | Type                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| **`options`** | <code><a href="#customeraddresslookup">CustomerAddressLookup</a></code> |

**Returns:** <code>Promise&lt;<a href="#customerprofile">CustomerProfile</a>&gt;</code>

**Since:** 0.1.0

--------------------


### registerDevice(...)

```typescript
registerDevice(options: RegisterDeviceOptions) => Promise<RegisterDeviceResult>
```

Registers this device with your own server so it can send push notifications to the signed-in customer. The
plugin POSTs JSON `{ platform, pushToken, liveActivityToken?, pushToStartToken?, appVersion?, unregisterKey? }` to
`&lt;serverUrl&gt;/devices` from native code, with the headers `Authorization: Bearer &lt;access token&gt;` and
`Content-Type: application/json`, where the access token is the signed-in customer's <a href="#customer">Customer</a> Account API
access token. Your server can check it against the <a href="#customer">Customer</a> Account API and learn the customer's ID from
the answer.

The access token is read from the plugin's own session and never passes through JavaScript: that is the reason
this is a plugin method and not a `fetch` in your app. The servers it may be sent to are listed natively in
`plugins.ShopifyCheckoutKit.deviceServerOrigins` (see `serverUrl` of the options), so a script
injected into the web view can neither read the token nor redirect it to a server of its own. It is refreshed first when it is about to expire, and
once more when the server answers 401 (as the order and profile reads do). It is never logged and never
put in a rejection message. Call it again after the push token changes or the customer signs in; the server
should treat it as an upsert keyed on the push token, so a device belongs to one customer at a time.

**Your server receives the customer's full <a href="#customer">Customer</a> Account API access token** (with the default scopes it can
read and change the customer's account). Use it to identify the customer, and do not log or store it.

**Signing out does not unregister the device.** The plugin has no unregister call and `signOutCustomer` tells
your server nothing: remove the device from your server (by push token) before signing out, or it keeps
receiving that customer's notifications. A session that expires leaves it registered too.

Resolves `{ ok: true }` when the server answers HTTP 200. Rejects with a {@link RegisterDeviceRejectCode}.
Order of checks on iOS and Android: `NOT_CONFIGURED` first (`configureCustomerAccounts` not called, or no
usable `deviceServerOrigins`), then `serverUrl` (`INVALID_ARGUMENT`, then `FORBIDDEN_SERVER` when its origin is
not listed), then the other arguments (`INVALID_ARGUMENT`), then the session, then the request. So a bad
argument rejects `INVALID_ARGUMENT` even when nobody is signed in, but not before `configureCustomerAccounts`
has been called. Web rejects `UNIMPLEMENTED`.

| Param         | Type                                                                    |
| ------------- | ----------------------------------------------------------------------- |
| **`options`** | <code><a href="#registerdeviceoptions">RegisterDeviceOptions</a></code> |

**Returns:** <code>Promise&lt;<a href="#registerdeviceresult">RegisterDeviceResult</a>&gt;</code>

**Since:** 0.3.0

--------------------


### Interfaces


#### CheckoutConfiguration

The shared configuration as reported by the native SDK.

| Prop                        | Type                                                                  | Description                                                                                    |
| --------------------------- | --------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| **`appearance`**            | <code><a href="#configuredappearance">ConfiguredAppearance</a></code> | Appearance in effect, without colors.                                                          |
| **`title`**                 | <code>string</code>                                                   | Header title. Missing on Android while the localized default is used.                          |
| **`preloading`**            | <code>boolean</code>                                                  | Whether `preload` does anything.                                                               |
| **`telemetry`**             | <code>boolean</code>                                                  | Whether anonymous diagnostic metrics are sent.                                                 |
| **`logLevel`**              | <code><a href="#loglevel">LogLevel</a></code>                         | Native SDK log level.                                                                          |
| **`allowedMessageOrigins`** | <code>string[]</code>                                                 | Sorted ascending.                                                                              |
| **`sdkVersion`**            | <code>string</code>                                                   | Version of the native <a href="#checkout">Checkout</a> Kit SDK, for example `4.2.0`, or `web`. |


#### ConfiguredAppearance

Appearance as reported by the native SDK. Colors are not reported.

| Prop              | Type                                                | Description                   |
| ----------------- | --------------------------------------------------- | ----------------------------- |
| **`type`**        | <code>'storefront' \| 'app'</code>                  | The appearance in effect.     |
| **`colorScheme`** | <code><a href="#colorscheme">ColorScheme</a></code> | Present when `type` is `app`. |


#### ConfigureOptions

Options for {@link ShopifyCheckoutKitPlugin.configure}. Omitted keys keep their current value.

| Prop                        | Type                                                              | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       | Default             |
| --------------------------- | ----------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------- |
| **`appearance`**            | <code><a href="#checkoutappearance">CheckoutAppearance</a></code> | Appearance of the checkout sheet.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |                     |
| **`title`**                 | <code>string</code>                                               | Title shown in the native header. Default: a localized "<a href="#checkout">Checkout</a>".                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |                     |
| **`preloading`**            | <code>boolean</code>                                              | Whether `preload` loads checkout in the background.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | <code>true</code>   |
| **`telemetry`**             | <code>boolean</code>                                              | Whether <a href="#checkout">Checkout</a> Kit records and sends anonymous diagnostic metrics. Declare this in your App Store privacy details and Play data safety form, or turn it off.                                                                                                                                                                                                                                                                                                                                                                            | <code>true</code>   |
| **`logLevel`**              | <code><a href="#loglevel">LogLevel</a></code>                     | Native SDK log level.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             | <code>'warn'</code> |
| **`allowedMessageOrigins`** | <code>string[]</code>                                             | Restricts which origins may send messages to the native checkout bridge. - Empty (the default): messages from any origin are accepted. - One or more patterns: only matching origins are accepted. <a href="#checkout">Checkout</a> Kit always adds the loaded checkout's origin and Shopify's shop.app and shop.com domains. - `*`: explicitly accept any origin. Patterns: `https://example.com` or `https://*.example.com`. Cart checkout URLs need nothing here; set it only to lock the bridge down. The configuration result lists them in ascending order. |                     |


#### StorefrontAppearance

Storefront appearance (the native default): the merchant's own web checkout branding, always
light. `colors` only changes the native sheet around it.

| Prop         | Type                                                      | Description                                                         |
| ------------ | --------------------------------------------------------- | ------------------------------------------------------------------- |
| **`type`**   | <code>'storefront'</code>                                 | Selects the merchant's web checkout branding.                       |
| **`colors`** | <code><a href="#checkoutcolors">CheckoutColors</a></code> | Colors of the native sheet. Omitted colors use the native defaults. |


#### CheckoutColors

Colors of the native elements around the checkout web content.

Every value is a hex string: `RRGGBB` or `AARRGGBB`, with or without a leading `#`.
Values that cannot be parsed are ignored and the native default is kept.

| Prop                         | Type                | Description                                                    |
| ---------------------------- | ------------------- | -------------------------------------------------------------- |
| **`webViewBackgroundColor`** | <code>string</code> | Background shown behind the checkout web content.              |
| **`headerBackgroundColor`**  | <code>string</code> | Background of the native header.                               |
| **`headerTitleColor`**       | <code>string</code> | Color of the checkout title in the native header.              |
| **`progressIndicatorColor`** | <code>string</code> | Color of the progress indicator shown while checkout loads.    |
| **`closeIconTintColor`**     | <code>string</code> | Tint of the close button.                                      |
| **`headerBorderColor`**      | <code>string</code> | Border shown under the header when content scrolls beneath it. |
| **`dragHandleColor`**        | <code>string</code> | Color of the bottom sheet drag handle. Android only.           |


#### AppAppearance

App appearance: <a href="#checkout">Checkout</a> Kit's own styling with the given `colorScheme` (default `automatic`).

| Prop              | Type                                                                        | Description                                                     | Default                  |
| ----------------- | --------------------------------------------------------------------------- | --------------------------------------------------------------- | ------------------------ |
| **`type`**        | <code>'app'</code>                                                          | Selects <a href="#checkout">Checkout</a> Kit's own styling.     |                          |
| **`colorScheme`** | <code><a href="#colorscheme">ColorScheme</a></code>                         |                                                                 | <code>'automatic'</code> |
| **`colors`**      | <code><a href="#automaticcheckoutcolors">AutomaticCheckoutColors</a></code> | Colors of the native sheet, optionally per light and dark mode. |                          |


#### AutomaticCheckoutColors

Colors for the `app` appearance. Accepts every {@link <a href="#checkoutcolors">CheckoutColors</a>} key at the top level, plus
optional `light` and `dark` objects.

Top-level values apply in both modes. `light` and `dark` override them for one mode and are used
only with `colorScheme: 'automatic'`; with `light` or `dark` they are ignored.

| Prop        | Type                                                      | Description                                      |
| ----------- | --------------------------------------------------------- | ------------------------------------------------ |
| **`light`** | <code><a href="#checkoutcolors">CheckoutColors</a></code> | Overrides used when the device is in light mode. |
| **`dark`**  | <code><a href="#checkoutcolors">CheckoutColors</a></code> | Overrides used when the device is in dark mode.  |


#### PreloadOptions

Options for `preload`.

| Prop      | Type                | Description                                                                                                                                                                                        |
| --------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`url`** | <code>string</code> | <a href="#checkout">Checkout</a> URL from the Storefront API (`cart.checkoutUrl`). It must be an absolute `https://` URL; anything else, including `http://`, is rejected with code `INVALID_URL`. |


#### PresentResult

Result of `present`.

| Prop            | Type                 | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| --------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`presented`** | <code>boolean</code> | `true` when a new checkout was presented. `false` when a checkout is already open or still closing; the existing checkout keeps running and no new event sequence starts. Android first waits up to about a second for a closing sheet to finish. To open a new checkout right after `dismiss()`, call `present` from your `checkoutDismiss` listener. If `present` keeps resolving `false` although no sheet is visible, a checkout disappeared without being reported closed (Android). Call `dismiss()`: it emits the pending `checkoutDismiss` and frees `present`. |


#### PresentOptions

Options for `present`.

| Prop             | Type                                                              | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               | Default                | Since |
| ---------------- | ----------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------- | ----- |
| **`url`**        | <code>string</code>                                               | <a href="#checkout">Checkout</a> URL from the Storefront API (`cart.checkoutUrl`). It must be an absolute `https://` URL; anything else, including `http://`, is rejected with code `INVALID_URL`. Draft order invoice URLs (`invoiceUrl`, paths under `/checkouts/do/`) emit no checkout events in <a href="#checkout">Checkout</a> Kit v4, so only `checkoutDismiss` fires and a completed order is not reported. See [Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031). |                        |       |
| **`linkAction`** | <code><a href="#checkoutlinkaction">CheckoutLinkAction</a></code> | How links clicked inside checkout are handled. `checkoutLinkClick` fires either way.                                                                                                                                                                                                                                                                                                                                                                                                                      | <code>'default'</code> |       |
| **`cartId`**     | <code>string</code>                                               | The cart this checkout is for (`gid://shopify/Cart/...`). When given, the plugin remembers it on the device until it receives the outcome, so `checkPendingCheckout` can tell you about an order whose `checkoutComplete` was lost. Each presented checkout with a `cartId` replaces the earlier one. The record also notes the store domain configured at that moment (`configureStorefront`, else `configureCustomerAccounts`). Ignored on the web.                                                     |                        | 0.1.0 |


#### GeolocationResponseOptions

Options for `respondToGeolocationRequest`.

| Prop        | Type                 | Description                                    |
| ----------- | -------------------- | ---------------------------------------------- |
| **`allow`** | <code>boolean</code> | Whether checkout may read the device location. |


#### StorefrontOptions

Storefront API settings, passed to `configureStorefront`. Both values are public: the token is the
public Storefront API token the app already uses for its cart.

| Prop                        | Type                | Description                                                                                                                                                                                                                                                                                                                            |
| --------------------------- | ------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`storeDomain`**           | <code>string</code> | The store's `&lt;store&gt;.myshopify.com` domain, host only: letters, digits and hyphens before `.myshopify.com`, no scheme, path or port. A custom domain (such as `shop.example.com`) rejects `INVALID_OPTIONS`, because the plugin sends tokens to this host. Surrounding whitespace is ignored and the domain is used lower-cased. |
| **`storefrontAccessToken`** | <code>string</code> | Public Storefront API access token.                                                                                                                                                                                                                                                                                                    |
| **`apiVersion`**            | <code>string</code> | Storefront API version: `YYYY-MM` (such as `2026-10`) or `unstable`. Absent or blank means `2026-10`; surrounding whitespace is ignored. Anything else rejects `INVALID_OPTIONS`, because the value is part of the request URL.                                                                                                        |


#### PresentCartResult

Result of `presentCart`.

| Prop                   | Type                 | Description                                                                                                                                                                                                                                                                                                       |
| ---------------------- | -------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`cartId`**           | <code>string</code>  | The cart that was created (`gid://shopify/Cart/...`). Also reported when `presented` is `false`: the cart exists either way, but it is only recorded for `checkPendingCheckout` when it was presented. When attaching failed, this is the second cart, created for anonymous checkout.                            |
| **`checkoutUrl`**      | <code>string</code>  | The checkout URL to present: the one attaching returned when `customerAttached`, else that of the cart `cartId`. It was not shown when `presented` is `false`.                                                                                                                                                    |
| **`customerAttached`** | <code>boolean</code> | `true` when the signed-in customer was attached. `false` when `attachCustomer` is `false`, customer accounts are not configured or are configured for another store than the cart's, nobody is signed in, attaching failed (any reason; checkout then opens anonymously, with a new cart), and always on the web. |


#### PresentCartOptions

Options for `presentCart`.

| Prop                 | Type                                                              | Description                                                                                                                                                                                    | Default           |
| -------------------- | ----------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------- |
| **`lines`**          | <code>CartLineInput[]</code>                                      | The cart's lines, at least one. An empty or missing array rejects `INVALID_OPTIONS`.                                                                                                           |                   |
| **`attachCustomer`** | <code>boolean</code>                                              | Attach the signed-in customer to the cart before presenting it, so checkout opens with their details filled in. Only `false` turns it off. Ignored on the web, which has no customer accounts. | <code>true</code> |
| **`linkAction`**     | <code><a href="#checkoutlinkaction">CheckoutLinkAction</a></code> | Passed to `present`; see <a href="#presentoptions">`PresentOptions.linkAction`</a>.                                                                                                            |                   |


#### CartLineInput

One line of the cart `presentCart` creates.

| Prop                | Type                | Description                                                                                                                                                                                |
| ------------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`merchandiseId`** | <code>string</code> | The product variant to buy: `gid://shopify/ProductVariant/` followed by the variant's numeric ID. Anything else (a bare number, a product GID, an empty string) rejects `INVALID_OPTIONS`. |
| **`quantity`**      | <code>number</code> | How many to buy: a whole number from 1 to 2147483647 (the largest GraphQL `Int`). `0`, negatives, fractions, strings and larger numbers reject `INVALID_OPTIONS`.                          |


#### PendingCheckoutResult

Result of `checkPendingCheckout`.

| Prop         | Type                                                                    | Description                                                       |
| ------------ | ----------------------------------------------------------------------- | ----------------------------------------------------------------- |
| **`status`** | <code><a href="#pendingcheckoutstatus">PendingCheckoutStatus</a></code> | See <a href="#pendingcheckoutstatus">`PendingCheckoutStatus`</a>. |
| **`cartId`** | <code>string</code>                                                     | The cart that was checked; absent when `status` is `none`.        |


#### CustomerSession

Whether a customer is signed in. The plugin keeps the session (tokens included) in the Keychain
on iOS and in Keystore-encrypted storage on Android, so it survives app restarts. Tokens are
never passed to JavaScript.

| Prop            | Type                                          | Description                                                                                                                           |
| --------------- | --------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------- |
| **`signedIn`**  | <code>boolean</code>                          | `true` while the plugin holds a session for the configured shop and client.                                                           |
| **`customer`**  | <code><a href="#customer">Customer</a></code> | The customer, when signed in.                                                                                                         |
| **`expiresAt`** | <code>number</code>                           | When the current access token expires, in milliseconds since the epoch. The plugin refreshes it before use, so this is informational. |


#### Customer

The signed-in customer, as read from the <a href="#customer">Customer</a> Account API when they signed in. Fields the
customer has not filled in are absent.

| Prop            | Type                | Description                                                                 |
| --------------- | ------------------- | --------------------------------------------------------------------------- |
| **`id`**        | <code>string</code> | <a href="#customer">Customer</a> GID, such as `gid://shopify/Customer/123`. |
| **`email`**     | <code>string</code> | Email address.                                                              |
| **`firstName`** | <code>string</code> | First name.                                                                 |
| **`lastName`**  | <code>string</code> | Last name.                                                                  |


#### CustomerAccountOptions

Settings for customer accounts, passed to `configureCustomerAccounts`. All values are public
identifiers, not secrets: the Storefront API token is the public one the app already uses.

The store needs new customer accounts and a Headless storefront whose <a href="#customer">Customer</a> Account API
client is of type **Public (mobile app)**; see "<a href="#customer">Customer</a> sign-in" in docs/GUIDE.md.

| Prop                        | Type                | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| --------------------------- | ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`shopId`**                | <code>string</code> | The numeric shop ID, as in `https://shopify.com/{shopId}/account`. Digits only.                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| **`clientId`**              | <code>string</code> | Client ID of the storefront's <a href="#customer">Customer</a> Account API client (type Public (mobile app)).                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| **`storeDomain`**           | <code>string</code> | The store's `&lt;store&gt;.myshopify.com` domain, used for Storefront API cart calls, which carry the customer's access token. The same rule as <a href="#storefrontoptions">`StorefrontOptions.storeDomain`</a>: any other host rejects `INVALID_OPTIONS`. A saved session is used only with the domain it was signed in under; with another one the customer is signed out (the session stays stored). A session saved by a plugin version before 0.3.0 is bound to the domain first configured after the upgrade, so upgrading signs nobody out. |
| **`storefrontAccessToken`** | <code>string</code> | Public Storefront API access token, used for `attachCustomerToCart` and `signOutCustomer`, and by `checkPendingCheckout` and `presentCart` when `configureStorefront` was not called.                                                                                                                                                                                                                                                                                                                                                               |
| **`apiVersion`**            | <code>string</code> | API version for the Storefront and <a href="#customer">Customer</a> Account APIs. Default `2026-10`. The same rule as <a href="#storefrontoptions">`StorefrontOptions.apiVersion`</a>: `YYYY-MM` or `unstable`, else `INVALID_OPTIONS`.                                                                                                                                                                                                                                                                                                             |
| **`scopes`**                | <code>string</code> | OAuth scopes. Default `openid email customer-account-api:full`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |


#### SignInCustomerOptions

Options for `signInCustomer`.

| Prop               | Type                                                                              | Description                                                                                                                                                                                                                                |
| ------------------ | --------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`presentation`** | <code><a href="#customersigninpresentation">CustomerSignInPresentation</a></code> | Where the sign-in page is shown. Default `embedded` (inside the app).                                                                                                                                                                      |
| **`loginHint`**    | <code>string</code>                                                               | An email address to prefill on Shopify's sign-in page, so a returning customer only has to enter the code. It is a hint, not a login: the customer can change it. Must contain `@` (otherwise `INVALID_OPTIONS`).                          |
| **`locale`**       | <code>string</code>                                                               | Language of Shopify's sign-in page and of the code email, a BCP 47 tag such as `fr` or `fr-CA`. Default: Shopify picks from the device or the shop's language. Anything that is not letters, digits and hyphens rejects `INVALID_OPTIONS`. |


#### AttachCustomerToCartResult

Result of `attachCustomerToCart`.

| Prop              | Type                | Description                                                                                                                                                                   |
| ----------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`checkoutUrl`** | <code>string</code> | The cart's checkout URL, read in the same request. Present this one: Shopify returns a different URL on every read, and checkout opens with the customer's details filled in. |
| **`customerId`**  | <code>string</code> | The customer the cart now belongs to, as Shopify reports it.                                                                                                                  |


#### AttachCustomerToCartOptions

Options for `attachCustomerToCart`.

| Prop         | Type                | Description                                                          |
| ------------ | ------------------- | -------------------------------------------------------------------- |
| **`cartId`** | <code>string</code> | Cart GID, such as `gid://shopify/Cart/...`, from the Storefront API. |


#### SignOutCustomerOptions

Options for `signOutCustomer`.

| Prop         | Type                | Description                                                                                                                                                                                                                                                                                                                                                |
| ------------ | ------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`cartId`** | <code>string</code> | A cart to remove the customer from. The plugin detaches the customer and then removes every delivery address on the cart, because attaching copies the customer's saved address onto the cart and detaching alone leaves it there. Without `cartId`, carts attached earlier keep the customer, and their checkout still opens with the customer's details. |


#### PluginListenerHandle

| Prop         | Type                                      |
| ------------ | ----------------------------------------- |
| **`remove`** | <code>() =&gt; Promise&lt;void&gt;</code> |


#### CheckoutEvent

Payload of `checkoutStart`, `checkoutUpdate` and `checkoutComplete`.

If the native SDK cannot serialize a snapshot, the event still fires with a minimal snapshot:
`id`, `status`, `currency` and `order` (when present), and empty `line_items`, `totals` and
`links`.

| Prop           | Type                                          | Description                                  |
| -------------- | --------------------------------------------- | -------------------------------------------- |
| **`checkout`** | <code><a href="#checkout">Checkout</a></code> | The checkout as it was when the event fired. |


#### Checkout

A checkout snapshot in the Universal Commerce Protocol wire format (snake_case keys), exactly
as the native SDK serializes it. Only the most useful fields are typed; every other protocol or
extension field is passed through unchanged.

| Prop               | Type                                                               | Description                                                                                                                                                                                                                                                        |
| ------------------ | ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`id`**           | <code>string</code>                                                | <a href="#checkout">Checkout</a> identifier.                                                                                                                                                                                                                       |
| **`status`**       | <code>string</code>                                                | <a href="#checkout">Checkout</a> status, for example `incomplete` or `completed`.                                                                                                                                                                                  |
| **`currency`**     | <code>string</code>                                                | ISO 4217 currency code.                                                                                                                                                                                                                                            |
| **`line_items`**   | <code>LineItem[]</code>                                            | Line items in the checkout. Empty when the native SDK could not serialize the snapshot. The exact shape comes from the UCP spec, so fields other than the documented ones may be absent: code reading them should tolerate missing arrays and non-numeric amounts. |
| **`totals`**       | <code>Total[]</code>                                               | <a href="#checkout">Checkout</a>-level totals (`subtotal`, `tax`, `shipping`, `total`, ...), amounts in ISO 4217 minor units. Empty when the native SDK could not serialize the snapshot, and an entry such as `total` may be missing, so read it defensively.     |
| **`links`**        | <code><a href="#record">Record</a>&lt;string, unknown&gt;[]</code> | Links such as policies shown in checkout.                                                                                                                                                                                                                          |
| **`buyer`**        | <code><a href="#record">Record</a>&lt;string, unknown&gt;</code>   | Buyer details, when known.                                                                                                                                                                                                                                         |
| **`order`**        | <code><a href="#orderconfirmation">OrderConfirmation</a></code>    | Order confirmation, present once checkout completes.                                                                                                                                                                                                               |
| **`continue_url`** | <code>string</code>                                                | URL to continue this checkout elsewhere.                                                                                                                                                                                                                           |


#### LineItem

One line of a checkout (UCP `line_item`). The exact shape is defined by the UCP spec; fields
other than the documented ones may be absent, so read them defensively.

| Prop           | Type                                                                                                                                                                             | Description                                                                    |
| -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ |
| **`id`**       | <code>string</code>                                                                                                                                                              | Line item identifier, unique within the checkout.                              |
| **`item`**     | <code>{ [key: string]: unknown; id: string; title: string; price: number; image_url?: string; quantity_unit?: { unit: string; scale?: number; display_text?: string; }; }</code> | The product variant being bought.                                              |
| **`quantity`** | <code>number</code>                                                                                                                                                              | Number of units bought.                                                        |
| **`totals`**   | <code>Total[]</code>                                                                                                                                                             | Totals for this line; contains `subtotal` and `total` entries, in minor units. |


#### Total

A labelled amount (UCP `total`), used for checkout and line totals. Amounts are integers in ISO
4217 minor units of the checkout currency. The exact shape is defined by the UCP spec, so
`amount` may be missing or not a number in practice; read it defensively.

| Prop               | Type                                                                                                      | Description                                                                |
| ------------------ | --------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| **`type`**         | <code>'shipping' \| 'subtotal' \| 'total' \| 'tax' \| 'discount' \| 'fulfillment' \| (string & {})</code> | What the amount is. The known values are listed; other strings may appear. |
| **`amount`**       | <code>number</code>                                                                                       | Amount in ISO 4217 minor units.                                            |
| **`display_text`** | <code>string</code>                                                                                       | Label to show the buyer.                                                   |


#### OrderConfirmation

The order created by a completed checkout (UCP `order_confirmation`). Use `id` to reconcile with
your server or Shopify order webhooks.

| Prop                | Type                | Description                                                                       |
| ------------------- | ------------------- | --------------------------------------------------------------------------------- |
| **`id`**            | <code>string</code> | Unique order identifier, for example `gid://shopify/Order/1234567890`.            |
| **`permalink_url`** | <code>string</code> | Order page on the merchant's site, where the buyer can see the order.             |
| **`label`**         | <code>string</code> | Human-readable order label, such as an order number, when the store provides one. |


#### CheckoutFailEvent

Payload of `checkoutFail`.

| Prop        | Type                                                    | Description                   |
| ----------- | ------------------------------------------------------- | ----------------------------- |
| **`error`** | <code><a href="#checkouterror">CheckoutError</a></code> | Why checkout cannot continue. |


#### CheckoutError

A terminal checkout failure.

| Prop             | Type                                                            | Description                                                         |
| ---------------- | --------------------------------------------------------------- | ------------------------------------------------------------------- |
| **`code`**       | <code><a href="#checkouterrorcode">CheckoutErrorCode</a></code> | Stable failure code.                                                |
| **`message`**    | <code>string</code>                                             | Diagnostic description. Do not branch on it.                        |
| **`statusCode`** | <code>number</code>                                             | HTTP status, present only when an HTTP response caused the failure. |


#### CheckoutLinkClickEvent

Payload of `checkoutLinkClick`.

| Prop      | Type                | Description               |
| --------- | ------------------- | ------------------------- |
| **`url`** | <code>string</code> | The URL the buyer tapped. |


#### PreloadStateChangeEvent

Payload of `preloadStateChange`.

- `idle`: nothing cached. `reason` is `invalidated` or `expired` when a cached checkout went away.
- `loading` / `ready`: the cached checkout is loading or ready to present.
- `failed`: the preload could not be kept; `reason` is `httpError` (with `statusCode`),
  `navigationFailed`, `webContentUnavailable` or `protocolError`. A failed preload never fires
  `checkoutFail`; `present` still loads checkout normally.

`loading` has no time limit. On iOS, a URL that leads to a web page other than checkout, with a
successful HTTP status, stays `loading`, and presenting it shows that page without a
`checkoutFail`.

| Prop             | Type                                                    | Description                                                       |
| ---------------- | ------------------------------------------------------- | ----------------------------------------------------------------- |
| **`state`**      | <code>'failed' \| 'idle' \| 'loading' \| 'ready'</code> | State of the preload cache.                                       |
| **`reason`**     | <code>string</code>                                     | Why the state changed, for `idle` and `failed`; absent otherwise. |
| **`statusCode`** | <code>number</code>                                     | HTTP status, only with reason `httpError`.                        |


#### GeolocationRequestEvent

Payload of `geolocationRequest` (Android only).

| Prop         | Type                | Description                                 |
| ------------ | ------------------- | ------------------------------------------- |
| **`origin`** | <code>string</code> | Origin of the page asking for the location. |


#### CustomerSessionChangeEvent

Payload of `customerSessionChange`.

| Prop         | Type                                                | Description                                                                                                                                                                                                                                                                                                                                                                                                 |
| ------------ | --------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`reason`** | <code>'expired' \| 'signedIn' \| 'signedOut'</code> | Why it changed: `signedIn` after `signInCustomer`, `signedOut` after `signOutCustomer`, or `expired` when Shopify refused to refresh the session (HTTP 400 or 401) and the plugin deleted it. On `expired` the plugin also clears the preloaded checkout and, on Android, the in-app sign-in's Shopify cookies, as `signOutCustomer` does, so the next person to sign in is not signed in as this customer. |


#### CustomerOrderPage

One page of orders.

| Prop              | Type                                | Description                                                        |
| ----------------- | ----------------------------------- | ------------------------------------------------------------------ |
| **`orders`**      | <code>CustomerOrderSummary[]</code> | The orders on this page, in the requested sort order.              |
| **`hasNextPage`** | <code>boolean</code>                | Whether another page follows (call again with `after: endCursor`). |
| **`endCursor`**   | <code>string</code>                 | Pass as `after` to get the next page. Absent when there is none.   |


#### CustomerOrderSummary

One order in a list.

| Prop                     | Type                                                            | Description                                                                                                                                                                                                                                               |
| ------------------------ | --------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`id`**                 | <code>string</code>                                             | Order GID, such as `gid://shopify/Order/123`.                                                                                                                                                                                                             |
| **`name`**               | <code>string</code>                                             | The order number the customer sees, such as `#1042`.                                                                                                                                                                                                      |
| **`processedAt`**        | <code><a href="#isodate">IsoDate</a></code>                     | When the order was processed.                                                                                                                                                                                                                             |
| **`total`**              | <code><a href="#ordermoney">OrderMoney</a></code>               | Order total.                                                                                                                                                                                                                                              |
| **`status`**             | <code><a href="#orderstatus">OrderStatus</a></code>             | Simplified status.                                                                                                                                                                                                                                        |
| **`cancelled`**          | <code>boolean</code>                                            | `true` when the order was cancelled. Then `status` is `cancelled`.                                                                                                                                                                                        |
| **`statusPageUrl`**      | <code>string</code>                                             | The order's hosted status page. Always present on iOS and Android.                                                                                                                                                                                        |
| **`thumbnailUrl`**       | <code>string</code>                                             | Image of the first line item, when it has one.                                                                                                                                                                                                            |
| **`confirmationNumber`** | <code>string</code>                                             | The short code Shopify shows the customer in the confirmation email and that they quote to support, such as `XK7D2P9QA`. Not guaranteed to be unique, and the order number (`name`) is the identifier to look orders up by. Absent when Shopify has none. |
| **`cancelReason`**       | <code><a href="#ordercancelreason">OrderCancelReason</a></code> | Why the order was cancelled; present only when `cancelled` is `true` and Shopify gave a reason.                                                                                                                                                           |


#### OrderMoney

An amount of money. `amount` is a decimal string such as `"24.50"`, never a number, so it is not
rounded by JavaScript floats.

| Prop               | Type                | Description                                |
| ------------------ | ------------------- | ------------------------------------------ |
| **`amount`**       | <code>string</code> | Decimal amount as Shopify reports it.      |
| **`currencyCode`** | <code>string</code> | ISO 4217 currency code, for example `USD`. |


#### CustomerOrdersOptions

Options for `getCustomerOrders`.

| Prop          | Type                                                                  | Description                                                                                                                                                                                                       | Default                    |
| ------------- | --------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------- |
| **`first`**   | <code>number</code>                                                   | Orders per page, 1 to 50. Other values reject `INVALID_OPTIONS`.                                                                                                                                                  | <code>10</code>            |
| **`after`**   | <code>string</code>                                                   | `endCursor` of the previous page. Only valid with the same `sortBy`, `reverse`, `search` and `filter` dates as the call that returned it; to change any of them, start again without `after`.                     |                            |
| **`sortBy`**  | <code><a href="#customerordersortkey">CustomerOrderSortKey</a></code> | What to sort by.                                                                                                                                                                                                  | <code>'processedAt'</code> |
| **`reverse`** | <code>boolean</code>                                                  | Newest or largest first.                                                                                                                                                                                          | <code>true</code>          |
| **`search`**  | <code>string</code>                                                   | Free-text search, matched by Shopify across the order's fields (order number, product titles and similar). The plugin quotes it, so search operators typed by the customer are matched as text. Blank is ignored. |                            |
| **`filter`**  | <code><a href="#customerordersfilter">CustomerOrdersFilter</a></code> | Date filters.                                                                                                                                                                                                     |                            |


#### CustomerOrdersFilter

Narrows `getCustomerOrders` by date. Both keys are optional and combine (AND). Shopify cannot
filter orders by status, so there is no status filter; read `status` on each order.

| Prop                  | Type                                        | Description                                                                                  |
| --------------------- | ------------------------------------------- | -------------------------------------------------------------------------------------------- |
| **`processedAfter`**  | <code><a href="#isodate">IsoDate</a></code> | Only orders processed on or after this date.                                                 |
| **`processedBefore`** | <code><a href="#isodate">IsoDate</a></code> | Only orders processed on or before this date; a date without a time includes that whole day. |


#### CustomerOrderDetail

An order with its lines, totals, address and shipments.

| Prop                      | Type                                                                  | Description                                                                                                                                                                |
| ------------------------- | --------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`lineItems`**           | <code>CustomerOrderLineItem[]</code>                                  | Product lines, at most 50; `hasMoreLineItems` says whether the order has more than that.                                                                                   |
| **`hasMoreLineItems`**    | <code>boolean</code>                                                  | `true` when the order has more than 50 lines and `lineItems` holds only the first 50. Show a "more items" hint and send the customer to `statusPageUrl` for the full list. |
| **`subtotal`**            | <code><a href="#ordermoney">OrderMoney</a></code>                     | <a href="#total">Total</a> before shipping and tax.                                                                                                                        |
| **`shipping`**            | <code><a href="#ordermoney">OrderMoney</a></code>                     | Shipping cost.                                                                                                                                                             |
| **`tax`**                 | <code><a href="#ordermoney">OrderMoney</a></code>                     | Tax.                                                                                                                                                                       |
| **`shippingAddress`**     | <code><a href="#customerorderaddress">CustomerOrderAddress</a></code> | Where the order ships to.                                                                                                                                                  |
| **`fulfillments`**        | <code>OrderFulfillment[]</code>                                       | Shipments, at most 20, oldest first; `hasMoreFulfillments` says whether there are more.                                                                                    |
| **`hasMoreFulfillments`** | <code>boolean</code>                                                  | `true` when the order has more than 20 shipments and `fulfillments` holds only the first 20.                                                                               |
| **`refunds`**             | <code>OrderRefund[]</code>                                            | Refunds, oldest first. Empty when nothing was refunded.                                                                                                                    |
| **`totalRefunded`**       | <code><a href="#ordermoney">OrderMoney</a></code>                     | <a href="#total">Total</a> refunded across `refunds`. Absent when nothing was refunded.                                                                                    |
| **`discounts`**           | <code>OrderDiscount[]</code>                                          | Discounts applied to the order; empty when none.                                                                                                                           |
| **`shippingMethod`**      | <code><a href="#ordershippingmethod">OrderShippingMethod</a></code>   | The chosen shipping method, for orders that ship.                                                                                                                          |
| **`billingAddress`**      | <code><a href="#customerorderaddress">CustomerOrderAddress</a></code> | Billing address, when Shopify has one.                                                                                                                                     |
| **`payment`**             | <code><a href="#orderpayment">OrderPayment</a></code>                 | Payment progress.                                                                                                                                                          |
| **`edited`**              | <code>boolean</code>                                                  | `true` when the merchant edited the order after it was placed.                                                                                                             |
| **`requiresShipping`**    | <code>boolean</code>                                                  | `false` for orders with nothing to ship (gift cards, digital goods).                                                                                                       |
| **`returnable`**          | <code>boolean</code>                                                  | `true` when at least one line can still be returned. It says nothing about the merchant's return window beyond what Shopify reports; start a return on `statusPageUrl`.    |


#### CustomerOrderLineItem

A product line of an order.

| Prop                | Type                                              | Description                                                                                                                                                                                                                                                                                            |
| ------------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **`title`**         | <code>string</code>                               | Shopify's line `name` (falls back to the product title when there is none). Checked against a live store: it includes the variant, for example `The Complete Snowboard - Dawn` with `variantTitle` `Dawn`, so show `variantTitle` only when it is not already part of this text.                       |
| **`variantTitle`**  | <code>string</code>                               | Variant title such as `Large / Blue`, when the product has variants.                                                                                                                                                                                                                                   |
| **`quantity`**      | <code>number</code>                               | Quantity ordered.                                                                                                                                                                                                                                                                                      |
| **`price`**         | <code><a href="#ordermoney">OrderMoney</a></code> | Price of one unit.                                                                                                                                                                                                                                                                                     |
| **`totalPrice`**    | <code><a href="#ordermoney">OrderMoney</a></code> | Price of the line (quantity times price, discounts included).                                                                                                                                                                                                                                          |
| **`imageUrl`**      | <code>string</code>                               | Product image.                                                                                                                                                                                                                                                                                         |
| **`productId`**     | <code>string</code>                               | Global ID of the product (`gid://shopify/Product/…`), the same ID the Storefront API uses, so `product(id:)` there gives the handle, current price and availability. Absent for a custom line (no product behind it) and after the product was deleted from the store; treat absence as "cannot link". |
| **`variantId`**     | <code>string</code>                               | Global ID of the purchased variant (`gid://shopify/ProductVariant/…`), for "Buy again": pass it to a Storefront `cartLinesAdd`. Absent in the same cases as `productId`, and when only the variant was deleted.                                                                                        |
| **`sku`**           | <code>string</code>                               | Stock-keeping unit of the purchased variant, when the merchant set one.                                                                                                                                                                                                                                |
| **`totalDiscount`** | <code><a href="#ordermoney">OrderMoney</a></code> | Discount taken off this line in total (all discounts, whole quantity). Absent when none.                                                                                                                                                                                                               |


#### CustomerOrderAddress

A postal address on an order. Fields Shopify has no value for are absent.

| Prop           | Type                | Description          |
| -------------- | ------------------- | -------------------- |
| **`name`**     | <code>string</code> | Recipient name.      |
| **`address1`** | <code>string</code> | First address line.  |
| **`address2`** | <code>string</code> | Second address line. |
| **`city`**     | <code>string</code> | City.                |
| **`province`** | <code>string</code> | Province or state.   |
| **`zip`**      | <code>string</code> | Postal code.         |
| **`country`**  | <code>string</code> | Country name.        |
| **`phone`**    | <code>string</code> | Phone number.        |


#### OrderFulfillment

One shipment of an order, with its tracking.

| Prop                      | Type                                                            | Description                                                                                                                                                                                                                                  |
| ------------------------- | --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`id`**                  | <code>string</code>                                             | Fulfilment GID.                                                                                                                                                                                                                              |
| **`status`**              | <code><a href="#fulfillmentstatus">FulfillmentStatus</a></code> | Shipment progress.                                                                                                                                                                                                                           |
| **`estimatedDeliveryAt`** | <code><a href="#isodate">IsoDate</a></code>                     | Carrier's estimated delivery, when Shopify has one.                                                                                                                                                                                          |
| **`carrier`**             | <code>string</code>                                             | Carrier name, from the first tracking entry.                                                                                                                                                                                                 |
| **`trackingNumber`**      | <code>string</code>                                             | Tracking number, from the first tracking entry.                                                                                                                                                                                              |
| **`trackingUrl`**         | <code>string</code>                                             | Tracking page, from the first tracking entry.                                                                                                                                                                                                |
| **`isPickedUp`**          | <code>boolean</code>                                            | `true` when the customer collected this shipment in a shop (pick-up) instead of receiving it.                                                                                                                                                |
| **`events`**              | <code>FulfillmentEvent[]</code>                                 | The shipment's history, oldest first, at most 20 events (Shopify's first 20; a shipment with more is rare). Empty when the carrier reported nothing. `getOrderTracking` returns it too, so a "where is my order" screen can show a timeline. |


#### FulfillmentEvent

One step in a shipment's history.

| Prop             | Type                                                                      | Description                                 |
| ---------------- | ------------------------------------------------------------------------- | ------------------------------------------- |
| **`status`**     | <code><a href="#fulfillmenteventstatus">FulfillmentEventStatus</a></code> | What the carrier reported.                  |
| **`happenedAt`** | <code><a href="#isodate">IsoDate</a></code>                               | When it happened, according to the carrier. |


#### OrderRefund

A refund on an order. An order can have several (partial refunds).

| Prop             | Type                                              | Description                                                                                 |
| ---------------- | ------------------------------------------------- | ------------------------------------------------------------------------------------------- |
| **`id`**         | <code>string</code>                               | Refund GID.                                                                                 |
| **`amount`**     | <code><a href="#ordermoney">OrderMoney</a></code> | Amount refunded.                                                                            |
| **`createdAt`**  | <code><a href="#isodate">IsoDate</a></code>       | When the refund was made, when Shopify says.                                                |
| **`returnName`** | <code>string</code>                               | Name of the return this refund belongs to (such as `#1042-R1`), when it came from a return. |


#### OrderDiscount

A discount that applies to an order. `kind` says what `title` is: the code the customer typed
(`code`), the name of an automatic discount (`automatic`), a discount the merchant added by hand
(`manual`) or a script discount (`script`). Amounts are on the lines (`totalDiscount`).

| Prop        | Type                                                       | Description                               |
| ----------- | ---------------------------------------------------------- | ----------------------------------------- |
| **`kind`**  | <code>'manual' \| 'code' \| 'script' \| 'automatic'</code> | How the discount was applied.             |
| **`title`** | <code>string</code>                                        | The discount code or the discount's name. |


#### OrderShippingMethod

How the customer chose to have the order shipped, with the price before any shipping discount.

| Prop        | Type                                              | Description                                       |
| ----------- | ------------------------------------------------- | ------------------------------------------------- |
| **`title`** | <code>string</code>                               | The method's name, such as `Standard (3-5 days)`. |
| **`price`** | <code><a href="#ordermoney">OrderMoney</a></code> | What the method cost before discounts.            |


#### OrderPayment

Payment progress of an order. There is deliberately no card number or brand: the <a href="#customer">Customer</a> Account
API does not expose them.

| Prop              | Type                                              | Description                                                                                                                                                                                                                                     |
| ----------------- | ------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **`status`**      | <code>string</code>                               | Shopify's `OrderPaymentStatus` in lower camel case (`pending`, `authorized`, `paid`, `partiallyPaid`, `partiallyRefunded`, `refunded`, `voided`, `expired`); unrecognised values are passed through the same way. Absent when Shopify has none. |
| **`paid`**        | <code><a href="#ordermoney">OrderMoney</a></code> | Amount received so far.                                                                                                                                                                                                                         |
| **`outstanding`** | <code><a href="#ordermoney">OrderMoney</a></code> | Amount still to be paid. Zero when the order is paid in full.                                                                                                                                                                                   |


#### CustomerOrderLookup

Identifies one of the signed-in customer's orders: give exactly one of `orderId` and
`orderNumber`; both or neither rejects `INVALID_OPTIONS`.

| Prop              | Type                | Description                                                                                                   |
| ----------------- | ------------------- | ------------------------------------------------------------------------------------------------------------- |
| **`orderId`**     | <code>string</code> | Order GID, such as `gid://shopify/Order/123` (<a href="#customerordersummary">`CustomerOrderSummary.id`</a>). |
| **`orderNumber`** | <code>string</code> | The number the customer sees, with or without `#` (`1042` or `#1042`).                                        |


#### OrderTracking

Where is my order: the answer for one order in a single call.

| Prop                      | Type                                                | Description                                                                                                                          |
| ------------------------- | --------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| **`orderId`**             | <code>string</code>                                 | Order GID.                                                                                                                           |
| **`name`**                | <code>string</code>                                 | The order number the customer sees.                                                                                                  |
| **`status`**              | <code><a href="#orderstatus">OrderStatus</a></code> | Simplified order status.                                                                                                             |
| **`statusPageUrl`**       | <code>string</code>                                 | The order's hosted status page.                                                                                                      |
| **`fulfillments`**        | <code>OrderFulfillment[]</code>                     | Shipments with tracking, oldest first. Empty before anything shipped.                                                                |
| **`estimatedDeliveryAt`** | <code><a href="#isodate">IsoDate</a></code>         | The latest estimated delivery of the shipments that are not yet `delivered`, when Shopify has one. Absent when delivered or unknown. |


#### CustomerProfile

The signed-in customer's profile: more than the `customer` on a <a href="#customersession">`CustomerSession`</a>, which has only
name and email.

| Prop                   | Type                                                                  | Description                                                                     |
| ---------------------- | --------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| **`id`**               | <code>string</code>                                                   | <a href="#customer">Customer</a> GID.                                           |
| **`firstName`**        | <code>string</code>                                                   | First name, when the customer gave one.                                         |
| **`lastName`**         | <code>string</code>                                                   | Last name, when the customer gave one.                                          |
| **`displayName`**      | <code>string</code>                                                   | Full name, falling back to the email and then the phone number. Always present. |
| **`email`**            | <code>string</code>                                                   | Email address.                                                                  |
| **`phone`**            | <code>string</code>                                                   | Phone number in E.164 format.                                                   |
| **`defaultAddress`**   | <code><a href="#customersavedaddress">CustomerSavedAddress</a></code> | The address the customer marked as default.                                     |
| **`addresses`**        | <code>CustomerSavedAddress[]</code>                                   | Saved addresses, at most 20, default address first.                             |
| **`hasMoreAddresses`** | <code>boolean</code>                                                  | `true` when the customer has more than 20 saved addresses.                      |


#### CustomerSavedAddress

A saved address of the signed-in customer. Fields Shopify has no value for are absent.

| Prop              | Type                | Description                                    |
| ----------------- | ------------------- | ---------------------------------------------- |
| **`id`**          | <code>string</code> | Address GID.                                   |
| **`firstName`**   | <code>string</code> | Recipient's first name.                        |
| **`lastName`**    | <code>string</code> | Recipient's last name.                         |
| **`company`**     | <code>string</code> | Company.                                       |
| **`address1`**    | <code>string</code> | First address line.                            |
| **`address2`**    | <code>string</code> | Second address line.                           |
| **`city`**        | <code>string</code> | City.                                          |
| **`province`**    | <code>string</code> | Province or state name.                        |
| **`zoneCode`**    | <code>string</code> | Province or state code, such as `IA`.          |
| **`zip`**         | <code>string</code> | Postal code.                                   |
| **`country`**     | <code>string</code> | Country name.                                  |
| **`countryCode`** | <code>string</code> | ISO 3166-1 alpha-2 country code, such as `US`. |
| **`phone`**       | <code>string</code> | Phone number in E.164 format.                  |


#### CustomerAddressLookup

Which saved address `deleteCustomerAddress` and `setDefaultCustomerAddress` act on.

| Prop            | Type                | Description                                                                                                                    |
| --------------- | ------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| **`addressId`** | <code>string</code> | The address's global ID, `gid://shopify/CustomerAddress/...`, from <a href="#customerprofile">`CustomerProfile.addresses`</a>. |


#### RegisterDeviceResult

What `registerDevice` resolves with: the server answered HTTP 200.

| Prop     | Type              | Description                               |
| -------- | ----------------- | ----------------------------------------- |
| **`ok`** | <code>true</code> | Always `true`; any other outcome rejects. |


#### RegisterDeviceOptions

Options of `registerDevice`.

| Prop                    | Type                            | Description                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            | Since |
| ----------------------- | ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ----- |
| **`serverUrl`**         | <code>string</code>             | Base URL of your own server; the plugin POSTs to `&lt;serverUrl&gt;/devices` (a trailing slash is ignored). Must be `https://` with a host, except in development: `http://` is accepted only for the hosts `localhost`, `127.0.0.1` and `10.0.2.2` (the Android emulator's name for the development machine). Anything else, a URL with user info (credentials such as `https://user:pw@host`), a query or a fragment rejects `INVALID_ARGUMENT`. It must also have exactly the origin (scheme, host ignoring case, port; `https://host` and `https://host:443` are the same) of one entry of `plugins.ShopifyCheckoutKit.deviceServerOrigins` in the app's `capacitor.config`, a list of origins such as `['https://app.example.com']` that only native code reads; no other URL ever receives the customer's token, whatever JavaScript asks for. An `http://` development origin is accepted only when it is listed there. Another origin rejects `FORBIDDEN_SERVER`; no usable entry in the list rejects `NOT_CONFIGURED`. Do not ship `http://` development origins in a release build: the token is then sent unencrypted to whatever answers there (on a phone, `localhost` is the phone itself, so any app listening on that port), and a script injected into the web view can ask for that. |       |
| **`pushToken`**         | <code>string</code>             | The device's push token: the APNs token (hex) on iOS, the FCM registration token on Android. Not empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |       |
| **`liveActivityToken`** | <code>string</code>             | iOS only: the push token of a running Live Activity. Optional; when given it must not be empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |       |
| **`pushToStartToken`**  | <code>string</code>             | iOS only: the Live Activity push-to-start token. Optional; when given it must not be empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |       |
| **`platform`**          | <code>'ios' \| 'android'</code> | The platform the tokens are for, sent as `platform`; anything else rejects `INVALID_ARGUMENT`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |       |
| **`appVersion`**        | <code>string</code>             | Your app's version, sent as `appVersion`. Optional; when given it must not be empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |       |
| **`unregisterKey`**     | <code>string</code>             | A secret your app generates for this installation, sent as `unregisterKey`, so that your server can require it before it removes the device (for example on sign-out, when there is no customer token any more). Make it with a cryptographic random generator, keep it on the device and never log it. The plugin does not store or check it beyond that. Optional; when given it must not be empty.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  | 0.3.1 |


### Type Aliases


#### ColorScheme

Color scheme for the `app` appearance.

- `light` / `dark`: always use that scheme.
- `automatic`: follow the device's light or dark setting, switching live while checkout is open.

<code>'light' | 'dark' | 'automatic'</code>


#### LogLevel

Log level used by the native <a href="#checkout">Checkout</a> Kit SDK, ordered from most to least verbose.

<code>'debug' | 'warn' | 'error' | 'none'</code>


#### CheckoutAppearance

Appearance of the presented checkout.

<code><a href="#storefrontappearance">StorefrontAppearance</a> | <a href="#appappearance">AppAppearance</a></code>


#### CheckoutLinkAction

What the native SDK does when the buyer taps a link inside checkout.

- `default`: <a href="#checkout">Checkout</a> Kit opens it with the system's default behaviour.
- `cancel`: the link is not opened.
- `handled`: the app handles it (listen for `checkoutLinkClick`).

<code>'default' | 'cancel' | 'handled'</code>


#### PendingCheckoutStatus

What `checkPendingCheckout` found out about the last checkout presented with a `cartId`.

- `none`: nothing to report. No checkout with a `cartId` was presented, its `checkoutComplete`
  was delivered, an earlier check already reported it `ordered`, or it was presented more than
  24 hours ago (carts also disappear when they expire, so an old record proves nothing).
- `ordered`: the cart no longer exists. Shopify deletes a cart when its order is created, so an
  order was probably placed and its `checkoutComplete` never reached the app. "Probably": a cart
  also disappears when it expires, so treat it as a prompt to confirm (for example, look up the
  customer's orders) rather than proof. Reported once.
- `open`: the cart still exists, so no order yet. An order that is still being processed can
  still delete it, so the plugin keeps checking on later calls.
- `unknown`: the request failed, or the cart was recorded for a different store than the one
  now configured (the plugin then makes no request, because another store would report the cart
  as missing). The plugin keeps the record; check again later, with that store configured.

<code>'none' | 'ordered' | 'open' | 'unknown'</code>


#### CustomerSignInPresentation

Where the customer sign-in page is shown.

- `embedded` (default): a web view inside the app. The customer never leaves the app and sees no
  system alert, but it does not share the browser's sign-in, so a customer signed in elsewhere
  must sign in again. Third-party sign-in providers may refuse to run in an embedded web view.
- `system`: the platform's sign-in browser. iOS uses `ASWebAuthenticationSession` in its private
  mode: it does not share Safari's sign-in (so a customer who signed in before still enters their
  email, and nobody is signed in as the previous customer on a shared device) and shows the system
  alert "'&lt;App&gt;' Wants to Use 'shopify.com' to Sign In" (the app name is your app's display name). Android uses an Auth Tab where the
  installed browser supports it (for example Chrome 137 or later) and a Custom Tab otherwise; the plugin's
  manifest declares the Custom Tabs `&lt;queries&gt;` entry this needs, so the app adds nothing.
  `system` on Android has not been tried end to end yet.
  Android shares the browser's sign-in, which an earlier customer's session can leave behind on a
  shared device. It suits apps that want the system browser's look and passkey or password-manager
  support, at the cost of leaving the app.

<code>'system' | 'embedded'</code>


#### Record

Construct a type with a set of properties K of type T

<code>{ [P in K]: T; }</code>


#### CheckoutErrorCode

Stable reason for a terminal checkout failure. Use it for recovery logic; `message` is
diagnostic only. `web_view_not_supported` is sent only on Android.

<code>'storefront_password_required' | 'customer_account_required' | 'cart_expired' | 'cart_completed' | 'invalid_cart' | 'http_error' | 'network_error' | 'web_view_not_supported' | 'web_content_process_terminated' | 'sdk_error' | 'unknown'</code>


#### IsoDate

A date or timestamp as an ISO 8601 string: a date such as `2026-06-30`, or a timestamp with
seconds and an offset such as `2026-06-30T12:00:00Z`. Documented alias of `string`; any other
value (for example `2026-06-30T12:00Z`) rejects `INVALID_OPTIONS`. Dates the plugin returns are
UTC timestamps as Shopify sends them.

<code>string</code>


#### OrderStatus

Where an order is, in a form that does not depend on Shopify's raw enums. Cancelled and refunded
orders win over fulfilment: a cancelled order is `cancelled` whatever its fulfilment was.
`unfulfilled` also covers orders Shopify reports as open, in progress, on hold or scheduled.
Anything the plugin does not recognise is `unknown`, so handle it (Shopify may add statuses).

<code>'unfulfilled' | 'partiallyFulfilled' | 'fulfilled' | 'cancelled' | 'refunded' | 'unknown'</code>


#### OrderCancelReason

Why an order was cancelled, from Shopify's <a href="#ordercancelreason">`OrderCancelReason`</a>: `customer` (the customer
changed or cancelled it), `declined` (payment was declined), `fraud`, `inventory` (items were
not available), `staff` (the merchant cancelled it) or `other`. Anything newer Shopify adds is
`other`.

<code>'customer' | 'declined' | 'fraud' | 'inventory' | 'staff' | 'other'</code>


#### CustomerOrderSortKey

What `getCustomerOrders` sorts by.

<code>'processedAt' | 'total' | 'orderNumber'</code>


#### FulfillmentStatus

Shipment progress of one fulfilment, from Shopify's latest shipment event, or from the
fulfilment's own status when it has no event. `pending`: created, not on its way yet (label
created, ready for pickup). `inTransit`: carrier has it, including out for delivery, and a
fulfilment that succeeded but has no shipment event yet. `delivered`: delivered or picked up.
`failed`: delivery failed, was cancelled or errored. `unknown`: anything else.

<code>'pending' | 'inTransit' | 'delivered' | 'failed' | 'unknown'</code>


#### FulfillmentEventStatus

What a carrier reported at one point of a shipment, from Shopify's <a href="#fulfillmenteventstatus">`FulfillmentEventStatus`</a>:
`labelPurchased`, `labelPrinted`, `readyForPickup`, `pickedUp`, `carrierPickedUp`, `inTransit`,
`outForDelivery`, `attemptedDelivery`, `delivered`, `delayed`, `failure` and `confirmed`.
Anything newer Shopify adds is `unknown`, so handle it.

<code>'labelPurchased' | 'labelPrinted' | 'readyForPickup' | 'pickedUp' | 'carrierPickedUp' | 'inTransit' | 'outForDelivery' | 'attemptedDelivery' | 'delivered' | 'delayed' | 'failure' | 'confirmed' | 'unknown'</code>

</docgen-api>

## Changelog

See [CHANGELOG.md](CHANGELOG.md).

## License

[MIT](LICENSE)
