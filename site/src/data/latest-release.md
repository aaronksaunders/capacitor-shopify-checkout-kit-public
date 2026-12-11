A preview release, on the `beta` tag: `npm install capacitor-shopify-checkout-kit@beta`. It comes with a preview of `capacitor-shopify-assistant`, an AI shopping assistant built on this plugin.

### Added

- `presentCart({ lines, attachCustomer, linkAction })`: creates a Storefront API cart and presents its checkout in one call, on iOS, Android and the web. A signed-in customer is attached when customer accounts are configured for the same store; if attaching fails, a new cart is created and checkout opens anonymously. If the customer signs out before checkout appears, nothing is presented and the call rejects `NOT_SIGNED_IN`. `quantity` is limited to 2147483647. The presented cart is recorded for `checkPendingCheckout`. Every call creates a new cart. If nothing asked for is in stock, the call rejects `CART_UPDATE_FAILED` and no checkout opens; if only some of it is, checkout opens with what is available. New types: `CartLineInput`, `PresentCartOptions`, `PresentCartResult`, `PresentCartRejectCode`.

### Changed

- Web: `configureStorefront` used to resolve and do nothing. It now rejects `INVALID_OPTIONS` for a missing domain or token, or a domain with a scheme, path or port, as iOS and Android do, and keeps the settings in memory for `presentCart`. Because it can now reject, a web development build that passes placeholder or incomplete settings may start failing at start-up.

### Documented

- `getOrderTracking` has been tested against a live store on physical iOS and Android devices.
- What has been tested, and what is still open, is now one [Test coverage](/guides/testing/#test-coverage) table in the guide, in place of the verification notes spread across the guide and README.
- A docs site under `site/` (Astro Starlight), generated from this README, the guide and this changelog, and deployed to GitHub Pages from the public repository.
