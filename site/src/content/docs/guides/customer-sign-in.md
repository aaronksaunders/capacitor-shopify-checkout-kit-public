---
title: "Customer Sign-In"
description: "Native Shopify customer account sign-in that prefills checkout."
---

A customer who signs in gets a checkout that opens with their email, saved address and shipping method filled in. The plugin does the whole job natively: Shopify's sign-in page, the token exchange, storing and refreshing the session, attaching the customer to the cart, and sign-out. Your JavaScript never sees a token, only who is signed in.

Why native: Shopify's token and logout endpoints refuse requests from the app's web view (`capacitor://localhost` on iOS, `https://localhost` on Android), so a JavaScript OAuth library cannot finish the sign-in.

## Set Up the Store

1. In the Shopify admin, open **Settings → Customer accounts** and use **new customer accounts**. The account URL shown there, `https://shopify.com/<shop ID>/account`, contains your numeric **shop ID**.
2. In **Settings → Apps → Sales channels**, install **Headless** and add a storefront. You can use the same storefront for the public Storefront API token from [step 1](/getting-started/before-you-start/#1-get-a-store-domain-and-a-public-storefront-api-token).
3. In that storefront, open **Customer Account API → Manage**, set **Client type** to **Public (mobile app)** and save. Shopify adds the callback `shop.<shop ID>.app://callback` itself. Copy the **Client ID**; it is public, not a secret. A _Public (web app)_ client does not work: it refuses the app's callback ("Redirect url is not secured").
4. Turn on the permissions your features need. In the same **Customer Account API** settings, open **Permissions** and click the pencil icon:
   - **Read customer orders** is all the order history calls need (`getCustomerOrders`, `getCustomerOrder`, `getOrderTracking`).
   - **Read customer details** is needed for `getCustomerProfile` (name, email, phone, addresses).
   - **Modify customer details** (`customer_write_customers`) is needed for `deleteCustomerAddress` and `setDefaultCustomerAddress`. Without it those calls reject `REQUEST_FAILED` with Shopify's access-denied message.

   Save. Two things to know: these permissions are shared by every Headless storefront in the store, and the permission is applied when the customer signs in, so customers who were already signed in must sign in again before a newly enabled permission takes effect.
5. For testing, add a customer under **Customers** with an email inbox you can read. New customer accounts sign in with a one-time code sent by email.

## Set Up the App

- **iOS** needs nothing extra. With `presentation: 'system'`, the system sign-in sheet shows "“<your app name>” Wants to Use “shopify.com” to Sign In", so give the app a display name (`CFBundleDisplayName`); without one it reads "App".
- **Android**: set your shop ID in `android/variables.gradle`. The plugin's manifest registers a redirect activity for `shop.<shop ID>.app://callback`, so you do not edit your own activity.

  ```groovy
  ext {
      // ... the existing values ...
      shopifyCustomerAccountShopId = '12345678901'
  }
  ```

- **Android Auto Backup**: the session is encrypted with a key that never leaves the device, so a backup restored elsewhere cannot be read and the customer simply signs in again. To avoid restoring it at all, exclude the shared preferences file `io.github.aaronksaunders.shopifycheckoutkit.customer-session.xml` in your backup rules.

## Sign In, Attach, Check Out, Sign Out

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerSession } from 'capacitor-shopify-checkout-kit';

/** Once at start-up, after the page has loaded. Resolves with the stored session, if any. */
export async function setUpAccounts(): Promise<CustomerSession> {
  await ShopifyCheckoutKit.addListener('customerSessionChange', ({ signedIn, reason }) => {
    console.log('customer', signedIn ? 'signed in' : 'signed out', reason);
  });
  return ShopifyCheckoutKit.configureCustomerAccounts({
    shopId: '12345678901',
    clientId: 'your-customer-account-api-client-id',
    storeDomain: '{your-store}.myshopify.com',
    storefrontAccessToken: 'your-public-storefront-token',
  });
}

/** From a "Sign in" button. Rejects `SIGN_IN_CANCELLED` when the customer closes the page (Cancel, swipe down on iOS, Back on Android). */
export async function signIn(): Promise<void> {
  const session = await ShopifyCheckoutKit.signInCustomer();
  console.log('hello', session.customer?.firstName ?? session.customer?.email);
}

/** Right before presenting: a signed-in customer gets a prefilled checkout. */
export async function checkOut(cartId: string, guestCheckoutUrl: string): Promise<void> {
  const { signedIn } = await ShopifyCheckoutKit.getCustomerSession();
  const url = signedIn ? (await ShopifyCheckoutKit.attachCustomerToCart({ cartId })).checkoutUrl : guestCheckoutUrl;
  await ShopifyCheckoutKit.present({ url });
}

/** From a "Sign out" button. Pass the current cart so it stops carrying the customer. */
export async function signOut(cartId: string): Promise<void> {
  await ShopifyCheckoutKit.signOutCustomer({ cartId });
}
```

What to know:

- **Attach right before `present`** and present the URL it returns. `attachCustomerToCart` sends the session's access token to the Storefront API as the cart's `buyerIdentity.customerAccessToken` (`cartBuyerIdentityUpdate`) and resolves with the cart's fresh `checkoutUrl`. The customer belongs to the cart, not to the URL, and every cart read returns a different URL, so do not cache it. Attaching refreshes the session first when it expires within five minutes (access tokens last an hour; refresh tokens rotate on every refresh).
- **Prefill the sign-in page.** `signInCustomer({ loginHint, locale })` takes the customer's email, which Shopify puts in the email field, and a language tag such as `fr` or `fr-CA` for the page's language. Both are optional and only hints: Shopify can ignore them, and the customer can still change the email. A `loginHint` without an `@`, with whitespace anywhere in it, not a string, or longer than 254 characters, or a `locale` that is not a language tag, rejects `INVALID_OPTIONS` before any page opens; blank counts as absent. Use `loginHint` for "sign in again as ..." after `SESSION_EXPIRED` and when you already know the email from your own account system.
- **Where the page appears.** By default (`presentation: 'embedded'`) the sign-in page opens in a web view inside the app, so the customer never leaves it; it shares no cookies with the browser, so a customer signed in to Shopify there signs in again, and some third-party sign-in providers refuse embedded web views. **`presentation: 'system'`** uses the system browser session instead: `ASWebAuthenticationSession` on iOS; on Android an Auth Tab when the browser supports one, otherwise a Custom Tab. A customer already signed in to Shopify in that browser goes straight through, but the app hands over to the browser while they do. On Android, Auth Tab needs a browser that supports it, such as Chrome 137 or later; the plugin's manifest already declares the Custom Tabs `<queries>` entry needed to find it.
- **Sign-out with `cartId`** removes the customer from that cart and also removes the cart's delivery addresses, because attaching copies the customer's saved address onto the cart and removing the customer leaves it there. It then ends the session at Shopify (so the next system sign-in asks for an email again), deletes the stored session, removes the in-app sign-in page's cookies (so the next in-app sign-in asks for an email even if the logout request failed offline) and clears the preloaded checkout, which may have been loaded with the customer's details. Carts you do not pass keep the customer. A sign-in or refresh still in flight cannot bring the session back. An `attachCustomerToCart` still in flight is handled too: Android runs it before the sign-out, and on iOS an attach that succeeds late removes the customer again and rejects `NOT_SIGNED_IN`. If it rejects `REQUEST_FAILED` instead, call `signOutCustomer({ cartId })` again, because Shopify may have attached the customer anyway.
- **Sign-out during `presentCart`** needs nothing from you. Just before presenting an attached cart it checks that the same customer is still signed in. If not, it presents and records nothing, tries to remove the customer from that cart and rejects `NOT_SIGNED_IN`. When attaching itself failed, it presents a new anonymous cart instead.
- **`customerSessionChange`** fires with `signedIn`, `signedOut` or `expired`. `expired` means Shopify refused the refresh token with HTTP 400 or 401 (for example after the customer signed out on another device); the session is deleted and `attachCustomerToCart` rejects `SESSION_EXPIRED`. Any other refresh failure (offline, 408, 429, 5xx) rejects `REQUEST_FAILED` and keeps the session, so try again later.
- **If the device cannot store the session** (a Keychain or Keystore failure), sign-in still succeeds and the customer stays signed in until the app restarts; the plugin never crashes on a storage error. On Android an unexpected native error in any customer method rejects `REQUEST_FAILED` instead of crashing the app.
- **Errors** reject with a `code`: `INVALID_OPTIONS`, `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SIGN_IN_CANCELLED`, `SIGN_IN_FAILED`, `SESSION_EXPIRED`, `REQUEST_FAILED`, `CART_UPDATE_FAILED`, `NO_VIEW_CONTROLLER` (iOS), `NO_ACTIVITY` (Android) or `UNIMPLEMENTED` (web); each method's entry in the [API reference](/reference/api/#configurecustomeraccounts) says which. If attaching fails, presenting the cart's own URL does not guarantee a guest checkout: if the reply was lost, Shopify may already have attached the customer to that cart. For a guaranteed guest checkout, create a fresh cart and present its URL.
- **Web** rejects every customer method with `UNIMPLEMENTED`.
- **`customer_account_required`.** If a store requires customer accounts, a guest checkout fails with this [`checkoutFail` code](/guides/error-handling/#checkoutfail). Sign the buyer in and present the URL from `attachCustomerToCart`. Not verified against a store that requires accounts.

What was measured on the test store (December 2026, Customer Account API `2026-10`):

- Sign-in returns a refresh token on both platforms, with both presentations. Each refresh returns a new refresh token and no new ID token, so the plugin keeps the ID token from sign-in for sign-out.
- Access tokens last one hour (`expires_in: 3600`), for sign-in and for refresh.
- Every read of the same cart returns a different `checkoutUrl`. Older URLs keep working: one presented a few minutes later still opened prefilled. Nothing was measured past the one-hour token expiry.
- A checkout preloaded while the customer was attached was reused for the same URL after sign-out, showing their details. `signOutCustomer` therefore calls `clearPreload` itself. After sign-out, checkout opened empty without restarting the app (iOS and Android).
- Token, refresh and logout requests sent from the web view fail with CORS errors on both platforms, which is why the plugin makes them natively.
