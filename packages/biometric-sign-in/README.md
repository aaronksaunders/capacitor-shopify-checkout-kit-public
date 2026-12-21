# capacitor-shopify-biometric-sign-in

> The biometric check is a **JavaScript gate**: it decides what your app shows. It does not lock the
> Shopify session, so code running in your app can use the session without a biometric. See
> [What it cannot do](#what-it-cannot-do). It needs `capacitor-shopify-checkout-kit` 0.3.0 or later.

Returning Shopify customers get back into their account with Face ID, Touch ID or a fingerprint
instead of waiting for an emailed code, then check out with their details filled in and see their
orders. For iOS and Android apps built with
[Capacitor Shopify Checkout Kit](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/README.md). No UI: your app draws the screens.

It starts with what the customer experiences, for anyone deciding whether to offer it. The developer
steps begin at [Install](#install).

**Testing:** unit tests with fakes (a fake checkout plugin, biometric, storage and Storefront
responses), and a type-check of the code on this page. A fresh Capacitor 9 app and a fresh Capacitor 8
app, each following this page with made-up store settings, passed the build and `npx cap sync` and
launched on the iOS Simulator and an Android emulator to the signed-out screen. **Not yet verified:** a
sign-in against a real store, the Face ID or fingerprint prompt, checkout, orders, the sign-out after
time away, backup and restore, and any physical device.

## How it works

Shopify customer accounts have no password: the customer types a code that Shopify emails to them.
With biometric sign-in they do that once. After that, Face ID (or Touch ID, or a fingerprint) gets
them back in. Shopify keeps them signed in on the phone the whole time; your app decides whether they
are signed in **to the app**, and asks for a biometric before it uses their account again.

What the customer sees (the table says "Face ID"; other phones show Touch ID or fingerprint):

| What the customer does                                          | What happens                                                              | Email code?              |
| --------------------------------------------------------------- | ------------------------------------------------------------------------- | ------------------------ |
| Signs in for the first time on this phone                       | Shopify's sign-in page                                                    | Yes                      |
| Turns on "Use Face ID to sign in"                               | One biometric prompt; the app remembers them                              | No                       |
| With it on, taps "Sign out", or returns after 5 minutes away    | The app signs them out; Shopify keeps them signed in on the phone         | No                       |
| Comes back and taps "Sign in with Face ID"                      | Biometric prompt, then signed in with prefilled checkout                  | No                       |
| Comes back after Shopify ended their session (signed out on another device, for example) | After the biometric, the app asks Shopify and shows "Sign in" again. Offline, this is found out later | Yes |
| Taps "Not you?"                                                 | Session ended, biometric sign-in turned off                               | Yes, for the next person |

The same journey step by step. "Your app" includes this package:

```mermaid
sequenceDiagram
    accTitle: How biometric sign-in works
    accDescr: The email code on the first visit, turning biometric sign-in on, signing out of the app, coming back with a biometric, and when the email code is needed again.
    autonumber
    actor Customer
    participant App as Your app
    participant Bio as Biometric plugin
    participant Kit as Checkout Kit plugin
    participant Shopify

    Note over Customer,Shopify: First visit: Shopify's email code (always needed once per device)
    Customer->>App: Tap "Sign in"
    App->>Kit: signInCustomer()
    Kit->>Shopify: Sign-in page, email code
    Shopify-->>Kit: Session (kept in Keychain / Keystore)
    Kit-->>App: Signed in
    App-->>Customer: Account screen

    Note over Customer,Shopify: Turn on biometric sign-in
    Customer->>App: Tap "Use Face ID to sign in"
    App->>Bio: verifyIdentity()
    Bio-->>App: OK
    App->>App: Remember this customer (Preferences)

    Note over Customer,Shopify: Sign out of the app (Shopify session kept)
    Customer->>App: Tap "Sign out" (or come back after 5 minutes away)
    App->>Kit: clearPreload()
    App-->>Customer: "Sign in with Face ID" screen, no name or email

    Note over Customer,Shopify: Come back: biometric instead of the email code
    Customer->>App: Tap "Sign in with Face ID"
    App->>Kit: getCustomerSession()
    Kit-->>App: Session still stored
    App->>Bio: verifyIdentity()
    Bio-->>App: OK
    App->>Kit: getCustomerProfile()
    Kit->>Shopify: Is the session still good?
    alt Yes, or no answer in 5 seconds
        App-->>Customer: Account screen
        Customer->>App: Tap "Buy now"
        App->>Kit: presentCart({ attachCustomer: true })
        Kit->>Shopify: Cart with the customer attached
        Kit-->>Customer: Checkout, prefilled
    else Shopify ended the session (signed out elsewhere)
        Kit-->>App: SESSION_EXPIRED
        App-->>Customer: "Sign in" (email code again, email prefilled)
    end

    Note over Customer,Shopify: If the biometric does not work, or it is someone else
    Customer->>App: "Use email instead" or "Not you?"
    App->>Kit: signInCustomer() or signOutCustomer()
```

## What it cannot do

- **It does not replace the first sign-in.** Every phone starts with Shopify's email code, because
  Shopify's customer accounts have no biometric sign-in. The code is needed again whenever Shopify
  ends the customer's session and after "Not you?". How long Shopify keeps a session that is not used
  has not been measured.
- **"Sign out" is not a full sign-out while biometric sign-in is on.** Shopify keeps the customer
  signed in on that phone, behind your app's biometric check. "Not you?" ends it.
- **It guards against someone picking up the unlocked phone, not against code running in your app.**
  The check is a JavaScript gate: your app asks for a biometric and then decides what to show. The
  Shopify session is not bound to it in the Keychain or Keystore. While the app shows "signed out",
  any script in its WebView (an XSS flaw, a third-party SDK), anyone debugging a debuggable build, and
  anyone with a jailbroken or rooted phone can still call `getCustomerOrders` and the plugin's other
  customer methods.
- **The saved email can be seen while signed out.** "Use email instead", and "Sign in" after Shopify
  ends the session, open Shopify's sign-in page with it filled in, so the next person holding the phone
  can read it. "Not you?" removes it.
- **On an iPhone, the phone's passcode can stand in.** When Face ID or Touch ID fails, the customer
  can enter the device passcode instead, so anyone who knows it can get in.
- **A face or fingerprint added later is accepted.** The check asks the phone whether its owner is
  present, and the phone counts every enrolled biometric. Someone who knows the passcode can add
  their own and then sign in.
- **On Android, whatever the phone accepts as a biometric is accepted,** including face unlock that
  uses only the camera, which some phones class as weak.
- **It does not stop someone who can tamper with the app's native code** (a rooted or jailbroken
  phone, or a modified build) from faking a successful biometric. Updating the biometric plugin does
  not change that: the prompt this package asks for is not tied to a key in the Keychain or Keystore.
- **It is for the iOS and Android apps.** There is no web version.

## Install

You need:

- **A Capacitor 8 or 9 app** with its iOS or Android project (the plugin's
  [Installation](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/README.md#installation)). `cap` commands need Node 22 or later for Capacitor 8,
  Node 24 or later for Capacitor 9.
- **[Customer sign-in](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#customer-sign-in) working in your app:** its
  [store setup](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#set-up-the-store) and native settings. This package replaces the
  code in that section; do not call `configureCustomerAccounts` yourself as well.
- **Two Customer Account API permissions** on the storefront's client
  ([where to turn them on](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#set-up-the-store)):
  - **Read customer details.** After a biometric, the package reads the customer's profile to check
    that Shopify still accepts the session. Without the permission that read rejects
    `REQUEST_FAILED`, which counts as no answer: the customer is signed in, and you cannot rely on an
    ended session being noticed there. The package warns in the console and names the permission.
  - **Read customer orders**, for "My orders". Without it `getCustomerOrders` rejects
    `REQUEST_FAILED`.

  A permission applies from the customer's next sign-in, so anyone already signed in must sign in
  again: "Use email instead" where the app offers it, otherwise "Sign out" and "Sign in".
- **A public Storefront API token**, and to try the example a product variant ID
  ([Before you start](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#before-you-start)).
- **A phone, or a simulator or emulator, with a biometric enrolled.**

**Capacitor 8 only, before you install:** raise the iOS deployment target to 16.0 and Android
`minSdkVersion` to 26. New Capacitor 8 apps have 15.0 and 24, and with those `npx cap sync` or the
build fails. The plugin's [Capacitor 8](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/README.md#capacitor-8) section says where to change them.

Then, in your app, install the plugin, this package and the plugins they need, and sync. The three
companion plugins follow your app's Capacitor major: `@^9` as below, or `@^8` for all three on
Capacitor 8 (the biometric plugin must be 8.3.6 or later: earlier versions are listed in advisory
[GHSA-vx5f-vmr6-32wf](https://github.com/advisories/GHSA-vx5f-vmr6-32wf)). This package has no native code of its own: it is TypeScript that calls those plugins.

```bash
npm install capacitor-shopify-checkout-kit capacitor-shopify-biometric-sign-in @capgo/capacitor-native-biometric@^9 @capacitor/preferences@^9 @capacitor/app@^9
```

```bash
npx cap sync
```

**iOS:** add a Face ID usage description to `ios/App/App/Info.plist`. Without it, the app crashes on a
device with Face ID when it asks for Face ID.

```xml
<key>NSFaceIDUsageDescription</key>
<string>Sign in to your account with Face ID.</string>
```

**Android:** set your shop ID in `android/variables.gradle`. Customer sign-in needs it to return to
your app:

```groovy
ext {
    // ... the existing values ...
    shopifyCustomerAccountShopId = '12345678901'
}
```

The biometric plugin needs nothing: it uses AndroidX Biometric, whose manifest declares
`USE_BIOMETRIC` (and `USE_FINGERPRINT`).

**Android backup:** keep the stored customer out of Auto Backup
([why](#what-to-know)). Android 12 and later read one rules file, older versions another; create
both. If your app already has backup rules, add the `exclude` lines to them.

`android/app/src/main/res/xml/data_extraction_rules.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<data-extraction-rules>
    <cloud-backup>
        <exclude domain="sharedpref" path="CapacitorStorage.xml" />
        <exclude domain="sharedpref" path="io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml" />
    </cloud-backup>
    <device-transfer>
        <exclude domain="sharedpref" path="CapacitorStorage.xml" />
        <exclude domain="sharedpref" path="io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml" />
    </device-transfer>
</data-extraction-rules>
```

`android/app/src/main/res/xml/backup_rules.xml`:

```xml
<?xml version="1.0" encoding="utf-8"?>
<full-backup-content>
    <exclude domain="sharedpref" path="CapacitorStorage.xml" />
    <exclude domain="sharedpref" path="io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml" />
</full-backup-content>
```

Then add the two attributes to the `<application>` element that is already in
`android/app/src/main/AndroidManifest.xml`:

```xml
<application
    android:dataExtractionRules="@xml/data_extraction_rules"
    android:fullBackupContent="@xml/backup_rules">
    <!-- keep the element's other attributes and its contents -->
</application>
```

## Use it

Make **one** instance, in its own module. Save this as `src/accounts.ts` and replace **all four**
values with your store's (all are public identifiers). `shopId` must be the number you put in
`shopifyCustomerAccountShopId`, and `storeDomain` the store's `<store>.myshopify.com` domain (a
custom domain is rejected).
`startAccounts` rejects `INVALID_OPTIONS`, naming each value that is missing or malformed, such as the
`{your-store}` placeholder. The other three placeholders pass that check, as any wrong ID or token
does, and fail only at the first sign-in or checkout.

```ts
import { createBiometricSignIn } from 'capacitor-shopify-biometric-sign-in';

/** The app's one instance. Start it once, after the page has loaded. */
export const accounts = createBiometricSignIn({
  customerAccounts: {
    shopId: '12345678901',
    clientId: 'your-customer-account-api-client-id',
    storeDomain: '{your-store}.myshopify.com',
    storefrontAccessToken: 'your-public-storefront-token',
  },
});
```

`accounts.startAccounts(render)` adds the listeners and configures customer accounts (no network
request). `render` then receives every change of state, including the sign-out after time away. Call
it once, after the page has loaded
([why](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#add-listeners-after-the-page-has-loaded)). The methods do not use `this`,
so you can pass them around as functions.

## The screens

`render` gets the state to show. `biometry` is the word for buttons: `Face ID` or `Touch ID` on iOS;
`fingerprint`, `face unlock` or `biometrics` on Android; `null` when no biometric is enrolled. The
table says "Face ID" for short.

| `state.kind`      | When                                                                | Show |
| ----------------- | ------------------------------------------------------------------- | ---- |
| `signedIn`        | Signed in to your app.                                              | The account, "My orders", "Sign out" and "Buy now". While `biometricSignInOn` is `false` and `biometry` is not `null`, "Use Face ID to sign in"; while it is `true`, "Turn off Face ID sign-in". |
| `biometricSignIn` | Signed out of your app, Shopify session kept, biometric sign-in on. | "Sign in with Face ID" (leave it out when `biometry` is `null`), "Use email instead", "Not you?" and "Buy now" (as a guest). No name or email. |
| `signedOut`       | No Shopify session that biometric sign-in covers.                   | "Sign in", which opens Shopify's sign-in, and "Buy now" (as a guest). |
| `unavailable`     | Not started, a setting is missing or malformed, or on the web.      | No account features, and no "Buy now": `presentCart` takes its store settings from customer accounts. |

A complete screen takes three files of a new Vite app (`npm create vite`, template `vanilla-ts`).

**1. `index.html`:** add `viewport-fit=cover` to the viewport tag, so that the safe-area values below
are not zero:

```html
<meta name="viewport" content="width=device-width, initial-scale=1.0, viewport-fit=cover" />
```

**2. `src/style.css`:** replace the template's file. It sets the system font and large touch targets.
Without the `env(safe-area-inset-*)` padding the buttons sit under the status bar and Dynamic Island
of a notched iPhone, where they cannot be tapped. (Seen in the iOS Simulator; Android has not been
looked at.)

```css
body {
  margin: 0;
  font-family: system-ui, sans-serif;
}

#app {
  display: flex;
  flex-direction: column;
  gap: 12px;
  max-width: 420px;
  margin: 0 auto;
  padding: calc(env(safe-area-inset-top) + 24px) calc(env(safe-area-inset-right) + 20px)
    calc(env(safe-area-inset-bottom) + 24px) calc(env(safe-area-inset-left) + 20px);
}

p,
ul {
  margin: 0;
}

p {
  text-align: center;
}

button {
  min-height: 48px;
  border: 0;
  border-radius: 12px;
  background: #1c1c1e;
  color: #fff;
  font: 600 17px system-ui, sans-serif;
}

button:disabled {
  opacity: 0.5;
}
```

**3. `src/main.ts`:** replace the template's file. It draws into the template's element with the ID
`app` and sells one product variant: replace `VARIANT_ID` with one of yours
([Find a product variant ID](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#2-find-a-product-variant-id)).

```ts title="main.ts"
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { AccountState } from 'capacitor-shopify-biometric-sign-in';

import { accounts } from './accounts';
import './style.css';

/** The product variant "Buy now" sells. */
const VARIANT_ID = 'gid://shopify/ProductVariant/1';

/** Escapes text for `innerHTML`. */
const escape = (text: string): string => text.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);

/** A button that `onTap` wires up by its ID. */
const button = (id: string, label: string): string => `<button id="${id}">${escape(label)}</button>`;

/** The buttons and text for each state. Replacing the whole screen removes the previous customer's data. */
function screen(state: AccountState): string {
  switch (state.kind) {
    case 'signedIn': {
      const { customer } = state.session;
      const toggle = state.biometricSignInOn
        ? button('bio-off', `Turn off ${state.biometry ?? 'biometric'} sign-in`)
        : state.biometry
          ? button('bio-on', `Use ${state.biometry} to sign in`)
          : '';
      return `<p>Signed in as ${escape(customer?.firstName ?? customer?.email ?? 'you')}</p>
        ${button('orders', 'My orders')} ${button('sign-out', 'Sign out')} ${toggle}
        <ul id="order-list"></ul>`;
    }
    case 'biometricSignIn': // no name or email here
      return `${state.biometry ? button('bio-sign-in', `Sign in with ${state.biometry}`) : ''}
        ${button('email', 'Use email instead')} ${button('not-you', 'Not you?')}`;
    case 'signedOut':
      return button('email', 'Sign in');
    case 'unavailable':
      return '<p>Accounts are not available here.</p>';
  }
}

/** The line under the screen. Kept here because a change of state draws the screen again. */
let message = '';

/** Shows a line under the screen. */
function say(text: string): void {
  message = text;
  const line = document.querySelector('#message');
  if (line) line.textContent = text;
}

/** Runs `work` when the button is tapped, once at a time, and shows why it rejected. */
function onTap(id: string, work: () => Promise<unknown>): void {
  const element = document.querySelector<HTMLButtonElement>(`#${id}`);
  element?.addEventListener('click', async () => {
    element.disabled = true; // a double tap on "Buy now" would create two carts
    say('');
    try {
      await work();
    } catch (error) {
      const failure = error as { code?: string; message?: string };
      // Closing the sign-in page is not an error, and a read cut short by a sign-out needs no message.
      if (failure.code === 'SIGN_IN_CANCELLED' || failure.code === 'NOT_SIGNED_IN') return;
      say(failure.code === 'SESSION_EXPIRED' ? 'Please sign in again.' : (failure.code ?? failure.message ?? 'Error'));
    } finally {
      element.disabled = false;
    }
  });
}

/** Runs on every account change. */
function render(state: AccountState): void {
  const buy = state.kind === 'unavailable' ? '' : button('buy', 'Buy now');
  document.querySelector('#app')!.innerHTML = `${screen(state)} ${buy}<p id="message">${escape(message)}</p>`;
  onTap('email', () => accounts.signInWithEmail());
  onTap('not-you', () => accounts.forgetThisDevice());
  onTap('sign-out', () => accounts.signOut());
  onTap('bio-on', async () => {
    const next = await accounts.enableBiometricSignIn();
    // Resolves without rejecting when the prompt was closed or failed.
    if (next.kind === 'signedIn' && !next.biometricSignInOn) say('Biometric sign-in was not turned on.');
  });
  onTap('bio-off', accounts.disableBiometricSignIn);
  onTap('bio-sign-in', async () => {
    const result = await accounts.signInWithBiometrics();
    if (result === 'failed') say('That did not work. Use email instead.');
    if (result === 'expired') say('Please sign in again.'); // the screen now offers "Sign in"
  });
  onTap('buy', () => accounts.checkOut([{ merchandiseId: VARIANT_ID, quantity: 1 }]));
  onTap('orders', async () => {
    const { orders } = await accounts.customerRead(() => ShopifyCheckoutKit.getCustomerOrders({ first: 5 }));
    document.querySelector('#order-list')!.innerHTML = orders.map((order) => `<li>${escape(order.name)}</li>`).join('');
  });
}

/** Adds your own plugin listeners, then starts accounts. */
async function start(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutFail', ({ error }) => say(`Checkout failed: ${error.code}`));
  // Rejects when a value in `accounts.ts` is missing or malformed; the message names it.
  await accounts.startAccounts(render).catch((error: Error) => say(error.message));
}

window.addEventListener('load', () => void start(), { once: true });
```

**Your own plugin listeners** (`checkoutFail`, `checkoutComplete` and the rest) go beside the
package's: add them with `ShopifyCheckoutKit.addListener` as you would without it. Do not call the
plugin's `removeAllListeners`, which removes the package's too. A development store always has a
storefront password, so checkout on one fails with `storefront_password_required`; see
[Password-protected development stores](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#password-protected-development-stores).

## Run it

```bash
npm run build && npx cap sync
```

```bash
npx cap run ios
```

```bash
npx cap run android
```

Enrol a biometric before you turn biometric sign-in on:

- **iOS Simulator:** Features > Face ID > Enrolled. At a prompt, Features > Face ID > Matching Face
  approves it.
- **Android emulator:** set a screen lock and add a fingerprint in the emulator's Settings. At a
  prompt, touch the sensor from the emulator's extended controls (Fingerprint).

## Check before using the customer

While the app is not signed in, the plugin may still hold the Shopify session, and **the plugin's own
customer methods still work**. The check is yours, through this package:

- **Read customer data with `customerRead`** (orders, profile, addresses, and the address changes). It
  rejects `NOT_SIGNED_IN` without calling your function when not signed in, and again afterwards when
  the customer signed out or changed while it ran, so a slow answer is never shown to the next person.
- **Remove their data from the screen** when the state is not `signedIn`, or when `render`'s second
  argument has `customerChanged: true`. The screen above does it by drawing everything again.
- **Names and email.** Show them only from a `signedIn` state. `getCustomerSession` and
  `customerSessionChange` carry them whether or not the app is signed in.
- **Sign in and out through `accounts`**, not the plugin's `signInCustomer` and `signOutCustomer`.
- **Open checkout through `accounts`**, never the plugin directly, so that the customer is attached
  only while signed in and the sign-out after time away knows a checkout is open:

  | You have | Call | Attaches the customer |
  | -------- | ---- | --------------------- |
  | Line items, no cart | `checkOut(lines)` or `presentCart(options)` | Only while signed in to the app |
  | Your own cart | `checkOutCart(cart)` | Only while signed in to the app |
  | A checkout URL to show as it is | `present(options)` | Never |

- **Pending checkout.** `checkPendingCheckout` returns a cart ID and a status, with no customer
  details. Follow up `ordered` with the customer's orders only through `customerRead`.

### Your own cart

If you create carts yourself ([Create a cart](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#create-a-cart)), a cart the customer
was attached to keeps their details, and a sign-out that keeps the Shopify session cannot take them
off. Give `watchCart` a way to read and replace your cart. It replaces an attached cart after any
sign-out, an expired session or a change of customer, and at start-up for a saved one, with a copy
that has the same lines and no customer.

```ts
import type { AppCart, CartHolder } from 'capacitor-shopify-biometric-sign-in';

import { accounts } from './accounts';

/** The current cart. Save every field: `attached` and `attachedCustomerId` decide whether it is safe to show. */
let cart: AppCart | undefined = JSON.parse(localStorage.getItem('cart') ?? 'null') ?? undefined;

/** Saves the cart as it is now. */
function save(): void {
  if (cart) localStorage.setItem('cart', JSON.stringify(cart));
  else localStorage.removeItem('cart');
}

/** How the package reads and replaces the cart. */
const holder: CartHolder = {
  get: () => cart,
  set: (next) => {
    cart = next;
    save(); // and draw your cart screen again
  },
};

accounts.watchCart(holder);

/** After `cartCreate`. */
export function useNewCart(id: string, checkoutUrl: string): void {
  holder.set({ id, checkoutUrl, attached: false });
}

/** Optional: when the cart screen opens, and again after the cart changes. */
export async function preload(): Promise<void> {
  if (!cart) return;
  try {
    await accounts.preloadCart(cart);
  } finally {
    save(); // `preloadCart` writes to the cart, also when it rejects
  }
}

/** "Checkout". */
export async function checkOutMyCart(): Promise<void> {
  if (!cart) return;
  try {
    await accounts.checkOutCart(cart);
  } finally {
    save();
  }
}
```

- **A copy holds the first 100 lines**, without discount codes, notes or attributes. When the old cart
  cannot be copied (offline, expired, already ordered), the cart is left **empty**. Give the holder a
  `copy` function to build the replacement from your own records instead.
- **`checkOutCart` and `preloadCart` reject `NOT_SIGNED_IN`, and present nothing,** when the cart may
  carry a customer who is not the one signed in now, also if that happens while attaching. Replace the
  cart (`isStaleCart(cart)` asks the same question).
- **Preloading.** `checkOutCart` attaches the customer right before presenting. The exception is a
  `preloadCart` made for the same customer in the last five minutes, whose URL it presents, so the
  preload is used. An older URL kept working when presented a few minutes later; nothing longer has
  been measured. `checkOut` and `presentCart` create the cart as they present, so they cannot be
  preloaded.

## What to know

- **Turning it on.** Offer it right after `signInWithEmail` and on the account screen.
  `enableBiometricSignIn` shows one prompt and, on iOS, asks for Face ID permission at a moment the
  customer expects it. It resolves with the state: `biometricSignInOn` says whether it is on. That
  prompt takes a biometric only: the device passcode is not enough to turn it on.
- **Per customer.** It applies only to the customer who turned it on. "Not you?" calls
  `forgetThisDevice`. "Use email instead" is for the same customer whose biometric did not work: if
  someone else signs in through it, biometric sign-in is turned off, but the previous session is not
  ended at Shopify (it leaves the phone, and stays valid at Shopify until it expires).
- **Sign out.** With biometric sign-in on, `signOut` keeps the Shopify session, clears the preloaded
  checkout and ignores `cartId`. Otherwise it is the plugin's `signOutCustomer({ cartId })`.
  `forgetThisDevice(cartId)` always ends the session; if that rejects, biometric sign-in stays on. A
  stored email stays on the device until biometric sign-in is turned off or someone else signs in.
  If Preferences cannot be read, `signOut` signs out of the app, clears the preload and rejects,
  keeping the Shopify session.
- **An unfinished checkout outlives a "Sign out" that keeps the session.** The plugin's
  `checkPendingCheckout` can still report the previous customer's cart, and this package cannot clear
  that record: only ending the session does. Offer "finish your checkout" only while `isSignedIn()`,
  or use `forgetThisDevice` on a shared phone.
- **Where the sign-in page appears.** While a customer has biometric sign-in on, `signInWithEmail`
  always uses the page inside the app, also when you pass `presentation: 'system'`. On Android the
  system browser keeps Shopify's sign-in cookie, so "Use email instead" could otherwise sign that
  customer in with no code and no biometric. This has not been tried on a device.
- **Who prefills the email.** `signInWithEmail` does: it passes Shopify the email of the customer who
  turned biometric sign-in on, including after `expired`. Your app passes nothing. Without biometric
  sign-in there is no saved email; give your own as `signInWithEmail({ loginHint })`.
- **When Shopify ends the session.** The plugin learns it only from a request to Shopify, so after the
  biometric, `signInWithBiometrics` reads the customer's profile and waits up to 5 seconds. A refused
  session resolves `expired` and the state becomes `signedOut`. Offline, on any other error or with no
  answer it resolves `signedIn` with a console warning, and the first later request rejects
  `SESSION_EXPIRED`. This has not
  been tried against a real store, including how soon Shopify refuses a session after a sign-out
  elsewhere. `sessionCheckTimeoutMs: false` skips the request.
- **Android Auto Backup.** The customer's ID and email are in Capacitor Preferences
  (`CapacitorStorage.xml`), which a new app backs up (`android:allowBackup="true"`). A restored copy
  cannot sign anyone in, because the Shopify session stays on the old device, but it puts an email
  address into the backup. [Install](#install) excludes that file and the plugin's session file. It
  holds all your app's Preferences, so if you need the others restored, leave its line out and accept
  the address in the backup. The rules build into an app; backup and restore have not been tried. On
  iOS the entry is in `UserDefaults`, which device backups include.
- **The first start signs out.** The first time an installation starts, `startAccounts` ends a
  Shopify session that is already on the phone and shows `signedOut`. On iOS the session is in the
  Keychain, which outlives a deleted app, while the choice of biometric sign-in does not, so a
  reinstalled app would otherwise start signed in without a biometric. For the same reason, customers
  who were signed in before your app used this package sign in once more with the email code. The
  reinstall has not been tried on a device.
- **Fallbacks.** On iOS the device passcode can sign in when Face ID or Touch ID fails; on Android the
  biometric plugin ignores that setting. Always offer "Use email instead", so a customer whose
  biometric stopped working can still sign in.
- **Signing out after time away.** With biometric sign-in on, the app is signed out when it comes back
  after more than 5 minutes in the background (`signOutAfterAwayMs`; `false` never does). The time is
  the phone's clock: if it was set back while the app was away, that counts as away, but a clock set
  back by less than the time away only makes it look shorter, and can skip the sign-out. While a
  checkout is open the sign-out waits, and happens when the checkout closes. A checkout counts as open
  until `checkoutDismiss`, and for 30 minutes at most (`checkoutOpenAtMostMs`); past that, the waiting
  sign-out happens at the next resume, checkout, preload, `customerRead` or
  `disableBiometricSignIn`, and `isSignedIn()` stays `true` until then. Signing in again drops it. The
  limit is there because a checkout that disappears without being reported closed gets that
  event late ([The event lifecycle](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#the-event-lifecycle)).
- **One gap at checkout.** If the app is signed out while `checkOut` or `presentCart` is still
  preparing the cart, checkout can still open prefilled. `checkOutCart` does not have this gap.
- **Errors.** `createBiometricSignIn` throws `INVALID_OPTIONS` for a bad `signOutAfterAwayMs`, and
  `startAccounts` rejects it for bad `customerAccounts`.
  `signInWithEmail` rejects as `signInCustomer` does, such as `SIGN_IN_CANCELLED`.
  `signInWithBiometrics` resolves `signedIn`, `cancelled` (the customer closed the prompt, or
  `signOut` was called meanwhile), `failed` (locked out, nothing enrolled, or another error) or
  `expired`. A second call while one is in progress shows no second prompt and gets the same result. Other rejections are the
  [plugin's](https://github.com/aaronksaunders/capacitor-shopify-checkout-kit-public/blob/main/docs/GUIDE.md#customer-sign-in).
- **Unavailable.** For a missing or malformed setting, `startAccounts` calls `onChange` with
  `unavailable` and then rejects `INVALID_OPTIONS`, before adding any listener; call it again with a
  corrected instance. When the plugin rejects the configuration (the web), it resolves `unavailable`
  and logs a warning. To try that again, `await accounts.stop()` and start again; `stop` also removes your
  `onAccountChange` and `watchCart` listeners. On the web the state is always `unavailable`.

## API

`createBiometricSignIn(options)` is the only runtime export. Each member is documented in the type
declarations (in your app, `node_modules/capacitor-shopify-biometric-sign-in/dist/types.d.ts`).

| Group | Members |
| ----- | ------- |
| Life cycle and state | `startAccounts`, `stop`, `accountState`, `isSignedIn`, `onAccountChange`, `customerRead` |
| Sign-in | `signInWithEmail`, `signInWithBiometrics`, `biometricLabel`, `enableBiometricSignIn`, `disableBiometricSignIn`, `signOut`, `forgetThisDevice` |
| Checkout | `checkOut`, `presentCart`, `present`, `preloadCart`, `checkOutCart`, `isStaleCart`, `copyCart`, `watchCart` |

| Option | Default | What it does |
| ------ | ------- | ------------ |
| `customerAccounts` | required | Passed to `configureCustomerAccounts`. |
| `signOutAfterAwayMs` | 5 minutes | Time in the background before the app signs out; `false` never. |
| `checkoutOpenAtMostMs` | 30 minutes | Longest a checkout counts as open. |
| `reusePreloadedMs` | 5 minutes | How long `checkOutCart` reuses a preloaded URL; `0` never. |
| `sessionCheckTimeoutMs` | 5 seconds | How long to wait for Shopify after the biometric; `false` skips it. |
| `prompts` | built-in text | `enable` and `signIn`, each with `reason` and `title` (the title is Android's). |
| `storageKey` | `biometricSignInCustomer` | Preferences key for the customer's ID and email. The mark of an earlier start is under this key followed by `.started`. |
| `dependencies` | the real modules | For tests. |

## Develop

In this folder, after `npm ci` here and at the repository root:

```bash
npm test
```

`npm test` also type-checks the TypeScript on this page. `npm run build && npm run check:esm` builds
the package, and `npm run check:capacitor8` repeats the checks against Capacitor 8 (it needs the npm
registry).
