/**
 * Customer sign-in for the demo, using the plugin's customer account methods (docs/GUIDE.md,
 * "Customer sign-in"). Everything secret stays in the plugin: this module only sees whether someone
 * is signed in and who.
 *
 * - `initAccount` configures customer accounts and adds the `customerSessionChange` listener once,
 *   after the window `load` event, like `initCheckout` (listeners added earlier can be dropped on
 *   Android). It runs only on iOS and Android, and only when `.env.local` sets the shop and client IDs.
 * - `signIn` opens Shopify's sign-in page, prefilled with an email (`loginHint`) and the device language;
 *   the email last used is remembered on the device so a returning shopper only enters the code.
 * - `checkoutUrlFor` is what checkout calls right before `present`: when someone is signed in it
 *   attaches them to the cart and returns the URL the plugin read back, so checkout opens prefilled.
 */
import { Capacitor } from '@capacitor/core';
import type { CustomerSession, CustomerSignInPresentation } from 'capacitor-shopify-checkout-kit';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import { pageLoaded } from '../checkout/checkout';
import type { FriendlyError } from '../lib/errors';
import { createStore } from '../lib/store';
import { STOREFRONT_API_VERSION, readSetting } from '../lib/storefront';
import { resetProfile, signInOptions } from './profile';

/** Where the email last used to sign in is remembered (an email only, never a token). */
const LAST_EMAIL_KEY = 'rl.lastSignInEmail';

/** The email last used to sign in on this device, or `''`. */
export function lastSignInEmail(): string {
  try {
    return localStorage.getItem(LAST_EMAIL_KEY) ?? '';
  } catch {
    return '';
  }
}

/** Customer account settings from `.env` / `.env.local`. */
const settings = {
  shopId: readSetting(import.meta.env.VITE_SHOPIFY_CA_SHOP_ID),
  clientId: readSetting(import.meta.env.VITE_SHOPIFY_CA_CLIENT_ID),
  storeDomain: readSetting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN),
  storefrontAccessToken: readSetting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN),
};

/** Whether sign-in can work in this build: a native platform with every setting present. */
export const accountsAvailable = Capacitor.isNativePlatform() && Object.values(settings).every((value) => value !== '');

/** The session as the plugin last reported it; `null` until `initAccount` finishes (or when unavailable). */
export const customerSession = createStore<CustomerSession | null>(null);

/**
 * Who the signed-in session belongs to, as a string for screens to key on: `signed-out`, or `customer:<id>`.
 * Ionic keeps earlier screens mounted while a later one is open, so a screen that loaded a customer's data
 * must reload or clear when this changes; otherwise customer A's order stays on screen after A signs out and B
 * (or nobody) comes back to it. Two sessions of the same customer share a scope, so a token refresh changes
 * nothing. A signed-in session with no customer object is `customer:unknown`, never `signed-out`.
 */
export function customerScope(session: CustomerSession | null | undefined): string {
  if (session?.signedIn !== true) return 'signed-out';
  return `customer:${session.customer?.id ?? 'unknown'}`;
}

/** The one setup run. */
let ready: Promise<void> | undefined;

/**
 * Configures customer accounts and listens for session changes, once. Resolves at once when sign-in
 * is unavailable. A failed setup is retried on the next call.
 */
export function initAccount(): Promise<void> {
  if (!accountsAvailable) return Promise.resolve();
  ready ??= (async () => {
    await pageLoaded();
    customerSession.set(
      await ShopifyCheckoutKit.configureCustomerAccounts({ ...settings, apiVersion: STOREFRONT_API_VERSION }),
    );
    await ShopifyCheckoutKit.addListener('customerSessionChange', ({ reason: _reason, ...session }) =>
      customerSession.set(session),
    );
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

/**
 * Shows Shopify's sign-in page, prefilled with `loginHint` (when it looks like an email) and the device
 * language. Remembers the signed-in email for next time. Resolves `null` when signed in or cancelled,
 * or a message.
 */
export async function signIn(
  presentation: CustomerSignInPresentation,
  loginHint?: string,
): Promise<FriendlyError | null> {
  try {
    await initAccount();
    resetProfile();
    const session = await ShopifyCheckoutKit.signInCustomer(signInOptions(presentation, loginHint, navigator.language));
    customerSession.set(session);
    try {
      if (session.customer?.email) localStorage.setItem(LAST_EMAIL_KEY, session.customer.email);
    } catch {
      // Storage unavailable: the hint is only a convenience.
    }
    return null;
  } catch (error) {
    return describeAccountError(error);
  }
}

/**
 * Signs out. The plugin removes the customer and their copied address from `cartId` and clears the
 * preloaded checkout, so the next checkout for this cart shows none of their details. The remembered
 * sign-in email is forgotten too, so the next person on a shared device does not see it prefilled.
 */
export async function signOut(cartId: string | undefined): Promise<void> {
  await initAccount();
  await ShopifyCheckoutKit.signOutCustomer({ cartId });
  resetProfile();
  forgetSignInEmail();
  customerSession.set({ signedIn: false });
}

/** Forgets the remembered sign-in email (see `lastSignInEmail`). Storage failures are ignored. */
export function forgetSignInEmail(): void {
  try {
    localStorage.removeItem(LAST_EMAIL_KEY);
  } catch {
    // Storage unavailable: nothing was remembered.
  }
}

/**
 * The URL to present for a cart: when a customer is signed in, the plugin attaches them to the cart
 * (refreshing the session first if needed) and returns the cart's fresh checkout URL. Resolves
 * `null` when nobody is signed in, so the caller uses the cart's own (guest) URL. If attaching fails
 * the error is logged and `null` returned: checking out as a guest beats not checking out.
 */
export async function checkoutUrlFor(cartId: string): Promise<string | null> {
  if (!accountsAvailable) return null;
  try {
    await initAccount();
    if (!customerSession.get()?.signedIn) return null;
    return (await ShopifyCheckoutKit.attachCustomerToCart({ cartId })).checkoutUrl;
  } catch (error) {
    console.warn('attachCustomerToCart failed; checking out as a guest', (error as { code?: string }).code);
    return null;
  }
}

/** A message for a failed sign-in; `null` when the shopper simply closed the page. */
export function describeAccountError(error: unknown): FriendlyError | null {
  switch ((error as { code?: string }).code) {
    case 'SIGN_IN_CANCELLED':
      return null;
    case 'REQUEST_FAILED':
      return { title: "Couldn't sign in", message: 'Check your connection and try again.' };
    default:
      return { title: "Couldn't sign in", message: 'Something went wrong. Please try again.' };
  }
}
