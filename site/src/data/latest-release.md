Additive: nothing to change unless you want the new option. Run `npx cap sync` after upgrading (this release changes native code).

### Added

- `registerDevice` takes an optional `unregisterKey`, sent to your server as `unregisterKey` (iOS and Android): a secret your app makes up and keeps, so that the server can require it before it removes the device. Unit tested on Android and on an iOS simulator.
