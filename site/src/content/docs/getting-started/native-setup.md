---
title: "Native Project Setup"
description: "Copy-ready Podfile, Info.plist, variables.gradle and AndroidManifest snippets."
---

Most apps need only the minimum versions. Everything else on this page is optional and depends on the features you use. Run `npx cap sync` after any change.

## iOS

### Deployment Target (Required)

New Capacitor 9 apps already target iOS 16. For Capacitor 8 or CocoaPods, set it in `ios/App/Podfile`:

```ruby
platform :ios, '16.0'
```

With Swift Package Manager, also set **iOS Deployment Target** to 16.0 in Xcode, under the App target's **General → Minimum Deployments**.

### Info.plist: Location (Optional)

Only if your checkout uses the buyer's location, for example for pickup points. iOS shows the system prompt itself.

```xml
<key>NSLocationWhenInUseUsageDescription</key>
<string>Your location is used to find nearby pickup points at checkout.</string>
```

### Info.plist: App Name (Optional)

Only for customer sign-in with `presentation: 'system'`. The system sign-in sheet reads "Wants to Use shopify.com to Sign In" with your app's name. Without a display name it says "App".

```xml
<key>CFBundleDisplayName</key>
<string>Your Store</string>
```

Customer sign-in needs nothing else on iOS. No URL scheme is required.

## Android

### variables.gradle (Required)

In `android/variables.gradle`. The shop ID is needed only for customer sign-in:

```groovy
ext {
    minSdkVersion = 26          // Capacitor 8 apps: raise from 24
    compileSdkVersion = 36      // 37 in new Capacitor 9 apps; both are tested
    targetSdkVersion = 36

    // Only if you use customer sign-in: your numeric shop ID, from
    // https://shopify.com/<shop ID>/account (Settings → Customer accounts).
    shopifyCustomerAccountShopId = '12345678901'

    // Optional: pin another Checkout Kit version. Only 4.1.1 is tested.
    // shopifyCheckoutKitVersion = '4.1.1'
}
```

The plugin's own manifest registers the sign-in callback `shop.<shop ID>.app://callback`, so you don't edit your activity.

### AndroidManifest.xml: Location (Optional)

Only if checkout asks for location. The plugin adds no permissions. If your checkout needs the buyer's location, add these to `android/app/src/main/AndroidManifest.xml`, then answer the `geolocationRequest` event. See [Location requests](../../guides/location-requests/).

```xml
<manifest xmlns:android="http://schemas.android.com/apk/res/android">
    <uses-permission android:name="android.permission.ACCESS_COARSE_LOCATION" />
    <uses-permission android:name="android.permission.ACCESS_FINE_LOCATION" />
    <!-- ... -->
</manifest>
```

### Backup Rules (Optional)

Only for customer sign-in. The customer session is encrypted with a key that never leaves the device, so a restored backup can't be read. To keep it out of backups entirely, add `android/app/src/main/res/xml/backup_rules.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
    <exclude domain="sharedpref" path="io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml" />
</full-backup-content>
```

Then reference it from the `<application>` tag:

```xml
<application android:fullBackupContent="@xml/backup_rules" ... >
```

On Android 12 and later, use `android:dataExtractionRules` with the same `exclude` inside `<cloud-backup>` and `<device-transfer>`.

### JDK

Builds need JDK 21. On macOS you can use the one bundled with Android Studio:

```bash
export JAVA_HOME="/Applications/Android Studio.app/Contents/jbr/Contents/Home"
```

## Not Covered Yet

Payment methods that hand off to another app, such as bank apps or buy now pay later, need Universal Links (iOS) or App Links (Android) on your own domain to come back. The plugin doesn't set these up. See Shopify's [offsite payments](https://shopify.dev/docs/storefronts/mobile/checkout-kit/offsite-payments) guide.
