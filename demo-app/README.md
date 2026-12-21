# Ridgeline: a demo storefront for capacitor-shopify-checkout-kit

Ridgeline is a small, branded snowboard shop built with Ionic React and Capacitor 9. It shows what
the plugin gives a store: a native app that browses products with the Storefront API, lets shoppers
sign in with their Shopify customer account, and hands the buyer to Shopify's own checkout sheet,
prefilled with their email and address when they are signed in, then brings them back to an order
confirmation.

It is also the React reference for the patterns in [docs/GUIDE.md](../docs/GUIDE.md). For a minimal
test harness, see [example-app](../example-app) instead.
| Home                                       | Product                                          | Cart                                       | Native checkout                                          |
| ------------------------------------------ | ------------------------------------------------ | ------------------------------------------ | -------------------------------------------------------- |
| ![Home](screenshots/ios-light-01-home.png) | ![Product](screenshots/ios-light-02-product.png) | ![Cart](screenshots/ios-light-04-cart.png) | ![Checkout](screenshots/ios-light-07-checkout-sheet.png) |

**Customer sign-in: checkout opens with the customer's details already filled in.** The shopper
signs in with Shopify's own customer account page inside the app, and the plugin attaches them to the
cart, so checkout shows their email, name, address and shipping method with nothing to type.

| Signed in                                            | Checkout, prefilled                                                    |
| ---------------------------------------------------- | ---------------------------------------------------------------------- |
| ![Signed in](screenshots/ios-light-12-signed-in.png) | ![Prefilled checkout](screenshots/ios-light-13-checkout-signed-in.png) |

Every other screen on both platforms, in light and dark mode, is in [screenshots/](screenshots). The
signed-in screens are from iOS, with a test account and a placeholder email.

## What it shows

- **Product grid** from the Storefront API, with skeletons, pull to refresh and friendly error states.
  It shows a short hand-picked list with Ridgeline's own copy ([src/catalog.ts](src/catalog.ts)),
  because a development store's generated catalog is full of test products. Edit `FEATURED` for your
  store; without any of its products, the grid shows every product that has an image.
- **Product detail** with a swipeable gallery, a variant picker that knows which combinations are sold
  out, and an Add to cart bar.
- **Cart** with a badge, quantity steppers and a subtotal. The cart id is saved with
  `@capacitor/preferences`, so the cart survives a restart.
- **Native checkout** through `ShopifyCheckoutKit.present`, preloaded when the cart screen appears
  (and after changes made on it), so the sheet usually opens with the page already loaded.
- **Order confirmation** driven by `checkoutComplete`; a **"Checkout closed. Your cart is saved."**
  toast on `checkoutDismiss`; and an alert for `checkoutFail`. When checkout fails because the cart
  itself is dead (`cart_completed`, `cart_expired`, `invalid_cart`), the cart is cleared too.
- **Customer sign-in** (optional, iOS and Android): Sign in and Sign out in Settings. A signed-in
  customer is attached to the cart right before checkout, so it opens with their email and saved
  address filled in. Hidden until you [set it up](#optional-customer-sign-in).
- **Order history** (with sign-in): Settings has a "Your orders" row once someone is signed in. The Orders
  screen has a "Where is my order?" box (type the number from the confirmation email), search, a sort picker
  and "Load more"; each order opens a detail screen with its shipments and a "Track package" link.
- **Settings**: a readout of the native SDK version and the plugin configuration, sign-in, and in test
  builds two testing switches: the dev-store password workaround and "Show full catalog".
- Brand icon and splash, light and dark mode that follow the device, safe areas, and Ionic's iOS and
  Material styling on each platform.

## Run it

You need Node 24, Xcode (iOS) or Android Studio (Android), and a Shopify store with a **public**
Storefront API token. Every `VITE_` value is compiled into the app, so never use an Admin token.

### 1. Get a store domain and a public Storefront API token

Follow [Before you start](../docs/GUIDE.md#before-you-start) in the guide. In short:

1. Use a store you can test with, such as a free development store. Add a product with a price, in
   stock, and a shipping rate that covers your test address (or a product that needs no shipping).
2. Install the [Headless channel](https://apps.shopify.com/headless), create a storefront and publish
   your products to it.
3. In the storefront's **Storefront API** settings, allow reading product listings and reading and
   writing checkouts, then copy the **public** access token.
4. Your store domain is the `*.myshopify.com` domain under Settings → Domains in Shopify admin.

### 2. Fill in `.env`

`.env` is git-ignored; only `.env.example` is committed. Copy it, or link the example app's `.env` if
you already filled that one in:

```bash
cd demo-app
cp .env.example .env
```

| Variable                               | Required | What it is                                                                                                                           |
| -------------------------------------- | -------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `VITE_SHOPIFY_STORE_DOMAIN`            | Yes      | The store's `*.myshopify.com` domain, without `https://`.                                                                            |
| `VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN` | Yes      | The **public** Storefront API token. Never an Admin token (`shpat_…`) or a private Storefront token.                                 |
| `VITE_ENABLE_TEST_KNOBS`               | No       | `true` shows the Settings testing switches in a production build. Default `false`. Put it in `.env.local`, never in a store release. |
| `VITE_ASSISTANT_ENDPOINT`              | No       | Chat endpoint of the [AI assistant](#ai-assistant-preview).                                                                          |
| `VITE_ASSISTANT_SESSION_URL`           | No       | Session token endpoint of the [AI assistant](#ai-assistant-preview).                                                                 |

A filled-in `.env` looks like this, with your own domain and token:

```bash
VITE_SHOPIFY_STORE_DOMAIN=your-store.myshopify.com
VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN=<the public token you copied>
VITE_ENABLE_TEST_KNOBS=false
```

Vite reads `.env` at build time, so run `npm run sync` again after changing it. If the domain or token
is missing, or still the placeholder from `.env.example`, the app shows "Store not connected" instead
of products.

#### Optional: customer sign-in

Set up the store as in [Customer sign-in → Set up the store](../docs/GUIDE.md#set-up-the-store): new
customer accounts, and a Customer Account API client of type **Public (mobile app)** on the Headless
storefront. Then put both values in `.env.local` (git-ignored):

```bash
VITE_SHOPIFY_CA_SHOP_ID=<the number in https://shopify.com/<shop ID>/account>
VITE_SHOPIFY_CA_CLIENT_ID=<the Customer Account API client ID>
```

Use `.env.local`, not `.env`: the Android build reads the shop ID from `.env.local`
([android/variables.gradle](android/variables.gradle)) to register the sign-in callback
`shop.<shop ID>.app://callback`. Run `npm run sync` again afterwards. Without both values, or in a
browser, the Sign in rows in Settings stay hidden and checkout is always a guest checkout.

### 3. Build and run

From the repository root:

```bash
npm install             # in the repository root first: the plugin's own dependencies
cd demo-app
npm run sync            # builds the plugin and the assistant and biometric sign-in packages, installs everything, builds the web app, runs cap sync
npx cap run ios         # or: npx cap run android
```

To choose where it runs, use `npx cap run ios --list` and then `npx cap run ios --target <id>`. Without
`--target`, `cap run` can pick a connected phone instead of a simulator. The first iOS build downloads
Swift packages and the first Android build downloads Gradle dependencies, so allow several minutes.

`.npmrc` sets `install-links=true`, so the plugin (`file:..`) is installed as a copy rather than a
symlink. A symlink would make `cap sync` rewrite the repository's root `Package.swift`. The assistant
package (`file:../packages/assistant`) is copied the same way. After changing the source of either, run
`npm run sync` again.

`npm start` runs the web app in a browser. Browsing and the cart work there; checkout does not,
because the plugin is iOS and Android only.

### Test builds and development stores

The Settings testing switches exist only in test builds: `npm start`, or a build with
`VITE_ENABLE_TEST_KNOBS=true` (put it in `demo-app/.env.local`, which git ignores). In any other build
they are hidden and forced off, whatever was saved on the device, so a switch left on while testing
never reaches real buyers.

A password-protected development store makes checkout fail with `storefront_password_required`. In a
test build the app then offers to open Settings, where **Dev store password workaround (testing
only)** adds `channel=headless-storefronts` to the checkout URL. It is off by default and is never
needed on a live store. See "Troubleshooting" in the guide. The Maestro flow turns it on.
To pay in a test, enable Shopify's Bogus (Test) gateway and use card number `1`.

## AI assistant (preview)

A chat screen at `/assistant`, built on [packages/assistant](../packages/assistant)
(`capacitor-shopify-assistant`) the way another app would use it: ask about products, add them from
the cards, or ask the assistant to add them and check out. The chat is the package's reference UI,
`<AssistantChat>` from `capacitor-shopify-assistant/react`; the app adds the Ionic page, navigation and
its own quantity control ([AssistantPage.tsx](src/pages/AssistantPage.tsx)). You can restyle it or
[replace it entirely](../packages/assistant/REPLACING-THE-UI.md). It has: a header with the store's branding, a shelf of products before the first message, product,
option, comparison and bundle cards, and a cart drawer. It has been tested on iOS and
Android against a development store, with Claude (`claude-sonnet-5-5`) and with a local model
(`qwen3:14b` on Ollama):

- **iOS simulator (iOS 26.5):** the chat features, up to the checkout sheet, in light and dark.
- **Android emulator (API 33):** the welcome shelf, search, product cards, the options picker, adding to
  the cart, the cart drawer, the comparison and bundle cards, opening and closing the native checkout
  sheet with the cart kept, the back button, the keyboard, dark mode and product links that open in the
  app.
- **Physical iPhone 15 Pro Max:** chat with Claude, product links that open in the app, native checkout,
  placing an order and clearing the cart afterwards.
- **Physical Samsung Galaxy Z Fold5:** search, opening a product link and going back, changing the cart
  quantity, checkout, and folding and unfolding the phone.

Placing an order on Android, signed-in customer checkout in the chat and recovering an order after the
app is killed have been tested on iOS and Android. Apple Pay and Google Pay are not implemented.

It needs a chat server, which is not in this repository: the `app/` of the
[`shopify-ai-assistant-demo`](https://github.com/aaronksaunders/shopify-ai-assistant-demo/tree/main/app) project. It has the `checkout` tool and, next to
`/api/chat`, the screen's `/api/store`, `/api/starter` and `/api/options-card` endpoints. They give
the header its store name, logo and color, fill the product shelf and feed the option picker, and
none of them calls the model. Without them the chat works, but under the app's own name and color,
with no product shelf and no option picker. A store with no color of its own gets the app's color too.
That is how the app looks with the smaller server in the same project,
[`examples/express`](https://github.com/aaronksaunders/shopify-ai-assistant-demo/tree/main/examples/express) (Express and the Vercel AI SDK), which has only the chat and
session endpoints.
Add both URLs to `demo-app/.env.local`, with your server's host:

```bash
VITE_ASSISTANT_ENDPOINT=https://your-assistant-host/api/chat
VITE_ASSISTANT_SESSION_URL=https://your-assistant-host/api/session
```

Then run `npm run sync` and build the app. A button appears next to the cart on the home screen. It
stays hidden while either URL is missing, not absolute or still the placeholder above, or the store
domain or token is not set. The app sends its store domain to the server, so both talk about the same
store, and the server's variants are the ones added to the cart.

To run the server, set its model key as its README says, then:

```bash
npm run build
SESSION_SECRET="$(openssl rand -base64 32)" PUBLIC_ORIGIN=https://your-assistant-host npm start
```

The server always allows the Capacitor app origins (`capacitor://localhost` on iOS,
`https://localhost` on Android); `ALLOWED_ORIGINS` adds others. A phone needs an `https` address, for
example a tunnel to the server's port 3000: iOS and Android block plain `http`, and on a phone
`localhost` is the phone itself.

The iOS simulator is different: it reaches a server on your Mac at `http://localhost`, with no tunnel.
Run the server with `npx vite dev --port 5173` (Claude, with `ANTHROPIC_API_KEY` in its `.env`), or put
`PROVIDER=ollama` in front for a local model, and use `http://localhost:5173/api/chat` and
`http://localhost:5173/api/session`.

Maestro flows cover the screen, on iOS and Android, with a store that has Shopify's sample snowboards.
Each file's header says what it needs. From `demo-app/`:

```bash
maestro --udid <device-id> test ../.maestro/assistant-ui.yaml        # shelf, picker, cart drawer, a starter chip
maestro --udid <device-id> test ../.maestro/assistant-checkout.yaml  # search, add and check out by chat; needs a test build
maestro --udid <device-id> test ../.maestro/assistant-cards.yaml     # comparison and bundle: screenshots to look at
maestro --udid <emulator-id> test ../.maestro/assistant-product-link.yaml  # Android only: product links open in the app
maestro --udid <emulator-id> test ../.maestro/android-back.yaml            # Android only: the back button
```

The replies come from a language model, so `assistant-cards.yaml` is not a pass or fail check: the
model decides whether a comparison table or a bundle card appears.

The assistant is started after customer accounts are configured (`src/main.tsx`). Keep that order:
started earlier, it discards the cart of a signed-in customer.

**There are two carts.** The assistant has its own, shown by the Cart button in its header (where
quantities can be changed and items removed) and saved under `ridgeline.assistant`. It is not the cart behind the home screen's bag icon, and items do not
move between them. The checkout button in its drawer, and the assistant's `checkout` tool, check out
only the
assistant's cart. Leaving the screen discards the conversation but keeps that cart.

**Product links open in the app.** A link in the chat to one of the store's products (the ↗ on a
product card, the comparison table, the picker's title, a link in the assistant's text) opens the
app's product screen, with the linked variant selected, and Back returns to the conversation. Opened
that way, the screen's "Add to cart" fills the assistant's cart (the bag button is left out); opened
from the shop, it fills the bag's cart as usual. Other links open in the browser.

On a password-protected development store, turn on the dev store workaround in Settings (test builds
only); it applies to the assistant's checkout too. It only helps checkout: for the chat server to read
the catalog of such a store, give it a Storefront API token (see "Password-protected stores" in its
README). A failed checkout of the assistant's cart is explained above the message box. Links to
other pages of such a store open in the browser, which asks for the password.

## How the plugin is used

The app's own plugin calls live in [src/checkout/checkout.ts](src/checkout/checkout.ts) (the assistant's
go through [src/assistant/setup.ts](src/assistant/setup.ts), and customer sign-in is below):

- `initCheckout()` runs once per app run, after the window `load` event: it calls `configure` and
  adds the five listeners (`checkoutStart`, `checkoutComplete`, `checkoutFail`, `checkoutDismiss`, `preloadStateChange`). On Android, Capacitor drops listeners added before the page has loaded.
  Components never call `addListener`, so React StrictMode's double effects cannot add duplicates.
- [src/checkout/analytics.ts](src/checkout/analytics.ts) reports analytics. The `checkoutStart` and `checkoutComplete` listeners call `trackCheckout`, which uses `toAnalyticsEvent` from `capacitor-shopify-checkout-kit/analytics` to produce vendor-neutral `begin_checkout` and `purchase` data (amounts in major units, a purchase reported once per order id) and passes it to `sink`. The demo's `sink` only logs; replace it with your analytics SDK's call.
- Each listener handle is stored as soon as it resolves. If a later `addListener` throws, the earlier
  handles are still removed and setup can be retried.
- Components subscribe with `onCheckoutOutcome(fn)`. It returns the unsubscribe function, which works
  directly as a `useEffect` cleanup (see `CheckoutOutcomes` in [src/App.tsx](src/App.tsx)).
- `openCheckout` and `preloadCheckout` wait for `initCheckout`. A tap before `load` still gets its
  events, and `configure` (which clears any preload) always runs before the first preload.
- [src/checkout/session.ts](src/checkout/session.ts) turns events into one outcome per checkout:
  `checkoutComplete` places the order once, and `checkoutDismiss` (which fires exactly once, when the
  sheet closes) only means "closed" when nothing else happened. Its flags start fresh when `present`
  is called, not on an event.
- Events can arrive while `present` is still in flight, and they do not always belong to the new
  checkout. iOS first ends a stale checkout (one UIKit removed without telling Checkout Kit) with its
  `checkoutDismiss`; Android emits `checkoutDismiss` for a new checkout that failed to start. The
  session sends such an event to the earlier checkout if one is still open, else to the new one, so a
  stale dismiss can never swallow the next order.
- [src/checkout/flow.ts](src/checkout/flow.ts) starts checkout: a second tap while `present` is in
  flight is refused at once, and `present` resolving `false` leaves the open checkout's session alone.
  It also preloads, following Shopify's advice to preload only when checkout is likely soon: when the
  cart screen appears and after changes made on it (debounced), never at launch or from the product
  screen. The preload is cleared when the cart empties.
- The plugin reports a lost order (`checkPendingCheckout`) only once, and both the app and the
  assistant ask. [src/checkout/pendingReport.ts](src/checkout/pendingReport.ts) gives the answer to
  both, and the app does not announce an order of the assistant's cart.
- [src/checkout/outcomes.ts](src/checkout/outcomes.ts) maps each outcome to what the app does;
  `CheckoutOutcomes` in App.tsx only supplies the toast, alert and navigation.
- [src/account/account.ts](src/account/account.ts) holds the customer sign-in calls. `initAccount`
  calls `configureCustomerAccounts` and adds the `customerSessionChange` listener once, after `load`,
  like `initCheckout`. `checkoutUrlFor` runs right before `present`: when someone is signed in it calls
  `attachCustomerToCart` and returns the URL it reads back; if attaching fails, checkout falls back to
  the cart's own guest URL. `signOut` passes the current cart to `signOutCustomer`, so that cart and
  the preloaded checkout stop carrying the customer's details.

## Performance and rendering notes

- **Product detail opens instantly.** The grid query asks for the detail fields (images, options and
  variants), and the detail page renders from that cache at once while it refreshes stock in the
  background. Before this change it fetched on mount and showed a skeleton during the page transition.
  Grid and gallery also use the same image size, so the image is already decoded.
- **Don't override `ion-content`'s background with `--ion-background-color`.** In Ionic's light
  palette that variable is not set, so the page became transparent and the previous page showed
  through during navigation.
- The splash screen is hidden after React's first paint (`launchAutoHide: false`), so the app never
  shows a blank frame.
- Toasts sit at the bottom, just above the page's footer bar, so they never cover the toolbar and the
  cart badge that changes at the same moment.

## Tests

```bash
npm test          # Vitest: money, variants, Storefront mapping, errors, settings, catalog, cart store,
                  # checkout, session, the checkout glue (flow and outcomes) with a fake plugin,
                  # and the assistant screen with a fake assistant
npm run build     # type-checks and builds
node scripts/verify-sync.mjs                 # the native projects contain the plugin as a copy
node scripts/check-secrets.mjs               # .env ignored, no token-shaped strings in files
node scripts/check-screenshots.mjs           # every screenshot is present (--skip-order without a payment)
node scripts/check-installed.mjs             # the apps on the simulator and emulator run the current dist/
```

The end-to-end flow [.maestro/demo-happy-path.yaml](../.maestro/demo-happy-path.yaml) browses, picks
a variant, adds to the cart, changes the quantity, opens the native checkout and closes it. It makes
no payment. It is tagged `demo-app` and excluded from folder runs of the plugin's own harness by
[.maestro/config.yaml](../.maestro/config.yaml). Run one Maestro session at a time:

```bash
maestro --udid <simulator-or-emulator-id> test ../.maestro/demo-happy-path.yaml
```

[maestro/screenshots.yaml](maestro/screenshots.yaml) captures the screenshots:

```bash
maestro --udid <device> test maestro/screenshots.yaml -e OUT=$PWD/screenshots -e PREFIX=ios-light
```

## Layout

| Path                            | What it is                                                   |
| ------------------------------- | ------------------------------------------------------------ |
| `src/brand.ts`, `src/theme/`    | Name, colors and styles; change these to rebrand             |
| `src/lib/storefront.ts`         | Storefront API client (products and cart)                    |
| `src/catalog.ts`                | The curated home grid and its copy                           |
| `src/cart/`, `src/checkout/`    | Cart store; plugin wrapper, checkout session, flow, outcomes |
| `src/services.ts`               | Wires the stores, the client and the plugin together         |
| `src/assistant/`                | The AI assistant's setup, and what its chat draws            |
| `src/pages/`, `src/components/` | Screens and shared UI                                        |
| `resources/`, `scripts/`        | Icon and splash sources (`make-brand-assets.mjs`), checks    |
