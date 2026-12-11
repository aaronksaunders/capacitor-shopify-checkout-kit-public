# Maestro flows for the sample app

| Flow | What it checks | Needs |
| --- | --- | --- |
| `launch.yaml` | The app starts and shows its controls | nothing |
| `configure.yaml` | Choosing app / dark and tapping Configure logs the applied configuration | nothing |
| `invalid-url.yaml` | Presenting `not-a-url` logs `present rejected` with `INVALID_URL` | nothing |
| `preload.yaml` | Preload logs `preloadStateChange` | nothing |
| `checkout-fail.yaml` (tag `network`) | An unusable cart URL logs `checkoutFail` or `checkoutDismiss` | network |
| `paste-url-checkout.yaml` (tag `needs-checkout-url`) | A real URL opens the sheet; closing it logs `checkoutDismiss` | `-e CHECKOUT_URL=...` |
| `dismiss-while-open.yaml` (tag `needs-checkout-url`) | `dismiss()` called while the sheet is open closes it and logs `checkoutDismiss` | `-e CHECKOUT_URL=...` |
| `present-twice.yaml` (tag `needs-checkout-url`) | A second `present()` resolves `presented: false` and only one sheet opens | `-e CHECKOUT_URL=...` |
| `store-checkout.yaml` (tag `needs-store`) | Load products, add to cart, present, close | app built with `.env` |

Completing a purchase (`checkoutComplete`) is not automated: it needs a test payment gateway.

Install the app on a booted simulator or emulator first (see `example-app/README.md`). Keep the
device language set to English, because the flows match visible text. Everything runs headless; with
more than one device booted, add `--udid`.

With a store (`.env` filled in before building), run everything from `example-app/`:

```bash
npm run maestro:ios -- -e CHECKOUT_URL='https://your-dev-store.myshopify.com/cart/c/...'
```

```bash
npm run maestro:android -- -e CHECKOUT_URL='https://your-dev-store.myshopify.com/cart/c/...'
```

To check the sheet and its close button without a store, point the paste-URL flow at any page that
loads over https (`paste-url-checkout.yaml -e CHECKOUT_URL='https://example.com/'`). That exercises
the native sheet, not a checkout. The same works for `dismiss-while-open.yaml` and
`present-twice.yaml`.

Without a store, skip the flows that need one:

```bash
npm run maestro:ios -- --exclude-tags=needs-checkout-url,needs-store
```

Use a fresh checkout URL: a completed or expired cart fails with `checkoutFail`. Dev stores usually
have a storefront password, which Checkout Kit does not support (`storefront_password_required`).

## Selectors

The app is a web view, and iOS does not expose HTML `id`s to Maestro, so the flows match each
control's `aria-label` as text. The URL field is matched as `Checkout URL field.*` because Android
appends the placeholder to the label. The native close button is matched by the accessibility id
`shopify_checkout_kit_close_button` on iOS and the label `Close Checkout` on Android. Both come from
the Checkout Kit v4 source.
