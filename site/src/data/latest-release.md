### Added

- Capacitor 8 support. The same package now installs and builds in Capacitor 8 and Capacitor 9 apps, with Swift Package Manager, CocoaPods and Android. Capacitor 8 apps must raise their iOS deployment target to 16.0 and `minSdkVersion` to 26 first; see [Capacitor 8](/getting-started/installation/#capacitor-8). Capacitor 7 and older remain unsupported.

### Changed

- The peer dependency is now `@capacitor/core >=8.0.0` (was `>=9.0.0`).
- iOS (SPM): `Package.swift` depends on `capacitor-swift-pm` (the Capacitor 8 package, its `Capacitor` and `Cordova` products, as in Capacitor's plugin template) instead of `ionic-team/capacitor`. Capacitor 9's `npx cap sync` rewrites it to the app's own Capacitor package, as it does for every plugin, so Capacitor 9 apps build as before.
- Android: under Android Gradle Plugin 8 (Capacitor 8) the plugin applies the Kotlin Gradle plugin itself; under AGP 9 it still uses AGP's built-in Kotlin. The plugin's `minSdkVersion` no longer drops below 26 when the app sets a lower one, so such an app gets a clear manifest-merge error instead of a plugin built for an untested API level.

### Documented

- Customer sign-in and order history have been tested on physical iOS and Android devices.
