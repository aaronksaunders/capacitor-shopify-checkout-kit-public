Everything since 0.2.0, on the `latest` tag: `npm install capacitor-shopify-checkout-kit`, then `npx cap sync` (this release changes native code).

### Breaking changes

- **`storeDomain` must be `<store>.myshopify.com`**, in `configureStorefront` and `configureCustomerAccounts`, on iOS, Android and the web. Custom domains and any other host now reject `INVALID_OPTIONS`; change the setting to your store's `.myshopify.com` domain (Shopify admin, Settings → Domains). Signed-in customers stay signed in through the upgrade and that change.
- `apiVersion`, in both calls, must be `YYYY-MM` or `unstable` (absent or blank still means `2026-10`); anything else now rejects `INVALID_OPTIONS`.
- Web: `configureStorefront` used to resolve and do nothing. It now rejects `INVALID_OPTIONS` for a missing token or a domain that is not accepted, and keeps the settings in memory for `presentCart`. A start-up call that is not awaited or caught now becomes an unhandled rejection, and a web development build with placeholder settings starts failing.
- The `ShopifyCheckoutKitPlugin` interface has two new required methods, `presentCart` and `registerDevice`. Hand-written mocks or wrappers typed as that interface stop type-checking until they add them.
- Run `npx cap sync` after upgrading, so the native projects get the new methods.

### Security

- The plugin sends the Storefront token and the signed-in customer's access token only to a `<store>.myshopify.com` host. Before, any host that JavaScript (including an injected script) configured was accepted.
- `apiVersion` is checked before it becomes part of a request URL.
- A saved customer session is now tied to the store domain it was signed in under, and is not used with another. A session saved by an earlier version is bound to the domain first configured after the upgrade.

### Added

- `presentCart({ lines, attachCustomer, linkAction })`: creates a Storefront API cart and presents its checkout in one call, on iOS, Android and the web. A signed-in customer is attached when customer accounts are configured for the same store; if attaching fails, a new cart is created and checkout opens anonymously. If the customer signs out before checkout appears, nothing is presented and the call rejects `NOT_SIGNED_IN`. `quantity` is limited to 2147483647. The presented cart is recorded for `checkPendingCheckout`. Every call creates a new cart. If nothing asked for is in stock, the call rejects `CART_UPDATE_FAILED` and no checkout opens; if only some of it is, checkout opens with what is available. New types: `CartLineInput`, `PresentCartOptions`, `PresentCartResult`, `PresentCartRejectCode`.
- `registerDevice({ serverUrl, pushToken, liveActivityToken, pushToStartToken, platform, appVersion })`: POSTs the device's push tokens to `<serverUrl>/devices` from native code (iOS and Android) with the signed-in customer's Customer Account access token as `Authorization: Bearer`. The token stays native: it is refreshed like other customer calls, never logged, and never passes through JavaScript. Resolves `{ ok: true }` on HTTP 200; rejects `INVALID_ARGUMENT`, `NOT_CONFIGURED`, `FORBIDDEN_SERVER`, `NOT_SIGNED_IN`, `SESSION_EXPIRED`, `UNAUTHORIZED` (HTTP 401), `SERVER_ERROR`, `NETWORK_ERROR` or `REQUEST_FAILED` (token refresh failed, or an unexpected native error). `serverUrl` must be `https://` (no user info, query or fragment), except `http://` for `localhost`, `127.0.0.1` and `10.0.2.2`, and must match an origin listed natively in `plugins.ShopifyCheckoutKit.deviceServerOrigins` in `capacitor.config`; without that list the call rejects `NOT_CONFIGURED`, and another origin rejects `FORBIDDEN_SERVER`. Web rejects `UNIMPLEMENTED`. New types: `RegisterDeviceOptions`, `RegisterDeviceResult`, `RegisterDeviceRejectCode`.

### Fixed

- Android: a malformed percent-escape in the sign-in callback URL (which any app can send) crashed the app. `signInCustomer` now rejects `SIGN_IN_FAILED`.
- Android: a request still running on an account that `configureCustomerAccounts` had replaced could get its access token. It now rejects `NOT_SIGNED_IN`, as on iOS.

### Documented

- `registerDevice` sends your server the customer's full Customer Account access token; signing out does not unregister the device; do not ship `http://` development origins in `deviceServerOrigins`.
- A guide section, [Registering a device with your own server](/guides/register-device/). `registerDevice` is unit tested on iOS and Android, and has not yet been run on a device against a real server.
- `getOrderTracking` has been tested against a live store on physical iOS and Android devices.
- What has been tested, and what is still open, is now one [Test coverage](/guides/testing/#test-coverage) table in the guide.
- A docs site under `site/`, deployed to GitHub Pages from the public repository.
