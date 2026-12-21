---
title: "Installation"
description: "Install the plugin in a Capacitor 8 or 9 app."
---

## Start Here

1. [Install the plugin](/getting-started/installation/) (this page).
2. [Set up your store, token and test payments](/getting-started/before-you-start/) (guide).
3. [Create a cart](/getting-started/create-a-cart/) (guide).
4. [Present checkout](/getting-started/present-checkout/) (guide), or copy the [complete example](/getting-started/complete-example/).
5. [Run it on a device](/getting-started/run-on-a-device/) (guide).
6. Optional: [let customers sign in](/guides/customer-sign-in/) so checkout opens with their details filled in (guide). It needs a Customer Account API client in your store and, on Android, your shop ID in `variables.gradle`.
7. If something goes wrong, see [Troubleshooting](/help/troubleshooting/) (guide).

The [user guide](/getting-started/overview/) covers each step in detail. For a full storefront built on the plugin (Ionic React, product grid to native checkout), see the [Ridgeline demo app](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/demo-app/README.md). This page is the reference: installation, configuration, platform differences, limitations and the API.

## Compatibility

| Plugin version | Capacitor | Checkout Kit (iOS) | Checkout Kit (Android) | Minimum iOS | Minimum Android | Status |
| --- | --- | --- | --- | --- | --- | --- |
| 0.3.x | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Active |
| 0.2.0 | 8 or 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Superseded |
| 0.1.0 to 0.1.2 | 9 | 4.2.0 or later 4.x | 4.1.1 | 16.0 | API 26 | Superseded |

From 0.2.0, one plugin version works with both Capacitor 8 and Capacitor 9; there is nothing to choose when you install it. Capacitor 8 apps need two settings raised first, see [Capacitor 8](/getting-started/installation/#capacitor-8). Capacitor 7 and older are not supported.

Shopify versions the iOS and Android SDKs separately. 4.1.1 was the latest Android release when this plugin was built, and it is the version tested. Web: not supported for checkout (see above).

Tools: **Node 24 or later** for Capacitor 9 (its CLI refuses older versions with `The Capacitor CLI requires NodeJS >=24.0.0`; the Capacitor 8 CLI needs Node 22 or later), Xcode 16 or later (Checkout Kit uses Swift 6 tools), and Android Studio with JDK 21 and Android SDK Platform 37 (Capacitor 9) or 36 (Capacitor 8).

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

See Capacitor's [Getting Started](https://capacitorjs.com/docs/getting-started) for the details. Capacitor 9 needs Node 24 or later; with [nvm](https://github.com/nvm-sh/nvm), run `nvm install 24 && nvm use 24`. For a Capacitor 8 app instead, install `@capacitor/core@^8 @capacitor/ios@^8 @capacitor/android@^8` and `@capacitor/cli@^8`, then follow [Capacitor 8](/getting-started/installation/#capacitor-8) below. The first iOS build downloads Swift packages (or CocoaPods) and the first Android build downloads Gradle and its dependencies, so each can take several minutes.

## Capacitor 8

New Capacitor 8 apps target iOS 15.0 and Android API 24. The plugin needs iOS 16.0 and API 26, so raise both before `npx cap sync`. Capacitor 9 apps already have these values. The Capacitor 8 CLI needs Node 22 or later.

- **iOS:** in Xcode, select the App target and set **Minimum Deployments** (iOS Deployment Target) to 16.0. In `ios/App/App.xcodeproj/project.pbxproj` that is every `IPHONEOS_DEPLOYMENT_TARGET = 15.0;` changed to `16.0`. With CocoaPods, also set `platform :ios, '16.0'` in `ios/App/Podfile`.
- **Android:** set `minSdkVersion = 26` in `android/variables.gradle`.

Without them, `npx cap sync` or the build stops with one of these errors: `requires minimum platform version 16.0 for the iOS platform, but this target supports 15.0` (Swift Package Manager), `required a higher minimum deployment target` (CocoaPods), or `uses-sdk:minSdkVersion 24 cannot be smaller than version 26 declared in library [:capacitor-shopify-checkout-kit]` (Android).

Nothing else differs: the plugin, its API and the steps below are the same for Capacitor 8 and 9.

## Install from npm

In your app:

```bash
npm install capacitor-shopify-checkout-kit
npm run build   # your app's web build
npx cap sync
```

## Install from a Local Copy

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

## iOS

Set your app's iOS deployment target to 16.0 or higher (new Capacitor 9 apps already do; for Capacitor 8 see [above](/getting-started/installation/#capacitor-8)). Both package managers are supported:

- **Swift Package Manager (SPM):** `npx cap sync` adds the plugin. SPM resolves Checkout Kit from `https://github.com/Shopify/checkout-kit` (from 4.2.0). Nothing else to add.
- **CocoaPods:** the podspec depends on `ShopifyCheckoutKit ~> 4.2`. Set `platform :ios, '16.0'` (or higher) in `ios/App/Podfile`, then run `npx cap sync ios`.

If your checkout asks for the buyer's location (for example for pickup points), iOS shows the system prompt itself. Add `NSLocationWhenInUseUsageDescription` to `Info.plist` in that case.

## Android

Requirements:

- `minSdkVersion` 26 or higher, in `android/variables.gradle` (new Capacitor 9 apps already have it; Capacitor 8 apps must raise it from 24, see [above](/getting-started/installation/#capacitor-8)).
- `compileSdkVersion` from your `variables.gradle`, which the plugin reads: 37 in new Capacitor 9 apps, 36 in new Capacitor 8 apps. Both are tested.
- JDK 21 to build. Android Gradle Plugin 9 (Capacitor 9 apps use 9.4.1) or 8 (Capacitor 8 apps use 8.13.0); the plugin adapts its Kotlin setup to whichever your app uses.
- The matching Android SDK Platform (37 or 36), installed in Android Studio under Settings → Languages & Frameworks → Android SDK (SDK Platforms).

If Gradle cannot find JDK 21, point it at the JDK bundled with Android Studio (on macOS):

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
```

Checkout Kit (`com.shopify:checkout-kit:4.1.1`) comes from Maven Central. To pin another version, set `shopifyCheckoutKitVersion` in the `ext { }` block of `android/variables.gradle`. Only 4.1.1 is tested.

Customer sign-in, if you use it, needs your numeric shop ID as `shopifyCustomerAccountShopId` in the same `ext { }` block. The plugin's manifest uses it to receive the sign-in callback `shop.<shop ID>.app://callback`. iOS needs no extra setup. See [Set up the app](/guides/customer-sign-in/#set-up-the-app).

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

The only `capacitor.config` option is `plugins.ShopifyCheckoutKit.deviceServerOrigins`, needed only for [`registerDevice`](/reference/api/#registerdevice): a list of the origins of your own server, for example `['https://app.example.com']` (see the [guide](/guides/register-device/)). Everything else is configured at runtime with `configure()`; every option is listed under [`ConfigureOptions`](/reference/api/#configureoptions) in the API section. Omitted keys keep their current value. Changing the configuration clears any preloaded checkout.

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

See [`ConfigureOptions`](/reference/api/#configureoptions) for every option and [Appearance and theming](/guides/appearance/) in the guide.

Checkout Kit sends anonymous diagnostic metrics by default (`telemetry: true`). Declare this in your App Store privacy details and Google Play data safety form, or turn it off with `configure({ telemetry: false })`.
