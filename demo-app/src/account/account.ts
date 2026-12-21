/**
 * Customer sign-in for the demo, with biometric sign-in from `capacitor-shopify-biometric-sign-in`
 * (accounts.ts). Everything secret stays in the plugin: this module only holds what screens draw.
 *
 * There are two facts (see the package README): whether the plugin holds a Shopify session, and
 * whether the app treats its owner as signed in. With biometric sign-in on, "Sign out" keeps the
 * session and only ends the second. `customerSession` follows the second, so every screen that keys
 * on it shows nothing of a customer who is not signed in to the app.
 *
 * - `initAccount` starts the package once, after the window `load` event, like `initCheckout`
 *   (listeners added earlier can be dropped on Android). It runs only on iOS and Android, and only
 *   when `.env.local` sets the shop and client IDs. `onAccountsStarted` hears each successful start.
 * - `signIn` opens Shopify's sign-in page, prefilled with an email (`loginHint`) and the device language;
 *   the email last used is remembered on the device so a returning shopper only enters the code.
 * - `signInWithBiometric`, `enableBiometric`, `disableBiometric`, `signOut` and `forgetThisDevice`
 *   are the package's methods with the app's messages and clean-up.
 * - Checkout for a signed-in customer is in checkout/accountCart.ts.
 */
import { Capacitor } from '@capacitor/core';
import type { AccountChange, AccountState } from 'capacitor-shopify-biometric-sign-in';
import type { CustomerSession, CustomerSignInPresentation } from 'capacitor-shopify-checkout-kit';

import { pageLoaded } from '../checkout/checkout';
import type { FriendlyError } from '../lib/errors';
import { createStore } from '../lib/store';
import { accounts, customerAccountSettings } from './accounts';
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

/** Whether sign-in can work in this build: a native platform with every setting present. */
export const accountsAvailable =
  Capacitor.isNativePlatform() && Object.values(customerAccountSettings).every((value) => value !== '');

/** Which account screen to show; `unavailable` until `initAccount` finishes, and where sign-in cannot work. */
export const accountState = createStore<AccountState>({ kind: 'unavailable' });

/**
 * The session of the customer signed in to the app, `{ signedIn: false }` when nobody is (also while
 * the plugin keeps a session behind a biometric), and `null` until `initAccount` finishes.
 */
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

/** Functions `onAccountsStarted` registered. */
const startedListeners = new Set<() => void>();

/** Calls `listener` after each successful start of the package, which is when `watchCart` can be added. */
export function onAccountsStarted(listener: () => void): void {
  startedListeners.add(listener);
}

/** Draws a new state: called by the package after every change. */
function render(state: AccountState, change: AccountChange): void {
  // Also covers sign-outs the app did not ask for: time away, an ended or replaced session.
  if (change.customerChanged) resetProfile();
  accountState.set(state);
  customerSession.set(state.kind === 'signedIn' ? state.session : { signedIn: false });
}

/** The one setup run. */
let ready: Promise<void> | undefined;

/**
 * Starts the package, once. Resolves at once when sign-in is unavailable in this build. Rejects when
 * the plugin refuses the settings, and is then retried on the next call.
 */
export function initAccount(): Promise<void> {
  if (!accountsAvailable) return Promise.resolve();
  ready ??= (async () => {
    await pageLoaded();
    const state = await accounts.startAccounts(render);
    if (state.kind === 'unavailable') {
      await accounts.stop();
      throw new Error('Customer accounts could not be configured');
    }
    startedListeners.forEach((listener) => listener());
  })().catch((error: unknown) => {
    ready = undefined;
    throw error;
  });
  return ready;
}

/**
 * Shows Shopify's sign-in page, prefilled with `loginHint` (when it looks like an email) and the device
 * language; the package prefills the email of the customer who turned biometric sign-in on. Remembers
 * the signed-in email for next time. Resolves `null` when signed in or cancelled, or a message.
 */
export async function signIn(
  presentation: CustomerSignInPresentation,
  loginHint?: string,
): Promise<FriendlyError | null> {
  try {
    await initAccount();
    resetProfile();
    const state = await accounts.signInWithEmail(signInOptions(presentation, loginHint, navigator.language));
    const email = state.kind === 'signedIn' ? state.session.customer?.email : undefined;
    try {
      if (email) localStorage.setItem(LAST_EMAIL_KEY, email);
    } catch {
      // Storage unavailable: the hint is only a convenience.
    }
    return null;
  } catch (error) {
    return describeAccountError(error);
  }
}

/**
 * Signs in to the app with Face ID, Touch ID or a fingerprint. Resolves `null` when signed in or the
 * prompt was closed, or a message: the biometric failed, or Shopify ended the session (the screen
 * then offers "Sign in").
 */
export async function signInWithBiometric(): Promise<FriendlyError | null> {
  try {
    const result = await accounts.signInWithBiometrics();
    if (result === 'failed') {
      return { title: "That didn't work", message: 'Use email instead to sign in.' };
    }
    if (result === 'expired') {
      return { title: 'Please sign in again', message: 'Your session has ended. Sign in with your email.' };
    }
    return null;
  } catch (error) {
    return describeAccountError(error);
  }
}

/**
 * Turns biometric sign-in on for the signed-in customer, after one prompt. Resolves whether it is on:
 * `false` when the prompt was closed or failed.
 */
export async function enableBiometric(): Promise<boolean> {
  const state = await accounts.enableBiometricSignIn();
  return state.kind === 'signedIn' && state.biometricSignInOn;
}

/** Turns biometric sign-in off. Does nothing unless signed in. */
export async function disableBiometric(): Promise<void> {
  await accounts.disableBiometricSignIn();
}

/**
 * "Sign out". With biometric sign-in on, the Shopify session stays on the device behind the biometric,
 * which is a JavaScript gate in the app, not one tied to the Keychain or Keystore (see the package
 * README); otherwise the plugin signs out and removes the customer and their copied address from `cartId`.
 * Either way the preloaded checkout is cleared, an attached cart is replaced (accountCart.ts) and the
 * demo's own remembered sign-in email is forgotten. With biometric sign-in on, the package still holds
 * the email and prefills it on Shopify's page for "Use email instead", so the next person on a shared
 * device can see it there until "Not you?".
 */
export async function signOut(cartId: string | undefined): Promise<void> {
  await initAccount();
  await accounts.signOut(cartId);
  resetProfile();
  forgetSignInEmail();
}

/** "Not you?": ends the Shopify session, turns biometric sign-in off and forgets the email. */
export async function forgetThisDevice(cartId: string | undefined): Promise<void> {
  await initAccount();
  await accounts.forgetThisDevice(cartId);
  resetProfile();
  forgetSignInEmail();
}

/** Forgets the remembered sign-in email (see `lastSignInEmail`). Storage failures are ignored. */
export function forgetSignInEmail(): void {
  try {
    localStorage.removeItem(LAST_EMAIL_KEY);
  } catch {
    // Storage unavailable: nothing was remembered.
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
