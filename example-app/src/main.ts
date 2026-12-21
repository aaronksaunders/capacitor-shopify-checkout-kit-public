// Wires the sample app's controls to the plugin and logs every call result and event on screen.
// Element ids and `aria-label`s are in index.html; the Maestro flows in `.maestro/` match the labels
// and log headings, so change them together. The helpers live in `dom.ts`, the product list and cart in
// `products.ts`, the plugin event listeners in `listeners.ts` and the biometric sign-in package's instance in
// `accounts.ts`. Customer calls (orders, profile, addresses, tracking, attaching the cart) go through
// `accounts.customerRead`, so they run only while the app is signed in.
import { Capacitor } from '@capacitor/core';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CheckoutAppearance, ColorScheme, PresentResult } from 'capacitor-shopify-checkout-kit';

import type { AccountChange, AccountState } from 'capacitor-shopify-biometric-sign-in';

import { accounts, signInOptions } from './accounts';
import { appearanceSelect, byId, checkoutUrl, colorSchemeSelect, onClick, run, urlInput } from './dom';
import { registerListeners } from './listeners';
import { clearLog, log, logError } from './log';
import { deleteLastAddress, listAddresses, makeSecondDefault } from './addresses';
import { customerProfile, firstOrderDetail, ordersPage, resetOrdersPage } from './orders';
import { cartAttached, currentCartCheckoutUrl, currentCartId, forgetCart, markCartAttached, renderProducts } from './products';
import {
  fetchProducts,
  hasAccessToken,
  STOREFRONT_API_VERSION,
  storeDomain,
  withDevStorePasswordWorkaround,
} from './storefront';

/** Long enough for the sheet to be up before the app closes it. */
const DISMISS_DELAY_MS = 3000;

/**
 * "Present, then dismiss after 3 s". The sheet covers the app's buttons, so closing it from code has
 * to be scheduled up front. Calls `dismiss()` only when this `present` opened a checkout.
 */
async function presentThenDismiss(): Promise<void> {
  try {
    const result = await accounts.present({ url: checkoutUrl() });
    log('present resolved', result);
    // Leave a checkout this tap did not open alone.
    if (!result.presented) return;
  } catch (error) {
    logError('present', error);
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, DISMISS_DELAY_MS));
  await run('dismiss', () => ShopifyCheckoutKit.dismiss());
}

/**
 * "Present twice", like a double tap: the second call does not wait for the first. The second is
 * expected to resolve `presented: false`.
 */
function presentTwice(): void {
  const url = checkoutUrl();
  for (const call of [1, 2]) {
    // The call number is in the payload so the two results can be told apart.
    void run(`present #${call}`, async () => ({ call, ...(await accounts.present({ url })) }));
  }
}

/** Buttons that read or change the customer's data; enabled only on the `signedIn` screen. */
const CUSTOMER_BUTTONS = [
  'load-orders',
  'next-orders',
  'open-first-order',
  'load-profile',
  'list-addresses',
  'second-default',
  'delete-last-address',
  'track-order',
];

/**
 * Shows the account screen for `state`: its buttons, the others hidden, none while accounts are unavailable.
 * The customer's name or email is shown only when signed in. On `signedIn`, offers "Use Face ID to sign in"
 * when a biometric is enrolled and it is not on yet, and "Turn off Face ID sign-in" when it is on. Customer
 * buttons are disabled outside `signedIn`.
 */
function renderAccount(state: AccountState): void {
  byId('signed-out-screen').hidden = state.kind !== 'signedOut';
  byId('biometric-screen').hidden = state.kind !== 'biometricSignIn';
  byId('signed-in-screen').hidden = state.kind !== 'signedIn';
  byId('sign-in-email').hidden = state.kind !== 'signedOut';
  byId('sign-in-email-label').hidden = state.kind !== 'signedOut';
  for (const id of CUSTOMER_BUTTONS) byId<HTMLButtonElement>(id).disabled = state.kind !== 'signedIn';

  const status = byId('account-status');
  if (state.kind === 'signedOut') status.textContent = 'Signed out.';
  if (state.kind === 'unavailable') status.textContent = 'Customer accounts unavailable.';
  if (state.kind === 'biometricSignIn') {
    status.textContent = 'Signed out. Sign in again with Face ID or your fingerprint.';
    byId('biometric-sign-in').hidden = state.biometry === null;
  }
  if (state.kind !== 'signedIn') return;

  const customer = state.session.customer;
  status.textContent = `Signed in as ${customer?.firstName ?? customer?.email ?? 'a customer'}.`;
  byId('enable-biometric').hidden = state.biometricSignInOn || state.biometry === null;
  byId('disable-biometric').hidden = !state.biometricSignInOn;
}

/**
 * Runs on every change of the account state. When the customer signed in to the app changed (sign-out, expiry,
 * time away, another customer), removes their data first: the orders cursor, a cart that may carry them (the next
 * "Add to cart" starts a new one; its lines are not copied) and the log, which holds their orders, profile and
 * addresses.
 */
function accountChanged(state: AccountState, { customerChanged }: AccountChange): void {
  if (customerChanged) {
    resetOrdersPage();
    if (cartAttached()) forgetCart();
    clearLog();
  }
  renderAccount(state);
}

/** Runs an account action and logs its outcome under `name`. The screen follows through `accountChanged`. */
async function accountAction(name: string, action: () => Promise<AccountState>): Promise<void> {
  try {
    log(`${name} resolved`, { state: (await action()).kind });
  } catch (error) {
    logError(name, error);
  }
}

/**
 * "Check out cart": presents the current cart's checkout. When the app is signed in, attaches the customer right
 * before presenting and presents the URL attaching returned, so checkout opens prefilled; otherwise presents the
 * cart's guest URL. Applies the dev store workaround when its box is ticked. Rejects with an `Error` without a
 * cart or when the cart carries a signed-out customer, `NOT_SIGNED_IN` when the app signed out while attaching
 * (the cart is then forgotten, as it may carry the customer), and as `attachCustomerToCart` and `present` do; a
 * failed attach leaves the cart marked as attached. The package's `checkOutCart` does the same for an app that
 * needs no dev store workaround.
 */
async function checkOutCart(): Promise<PresentResult> {
  const cartId = currentCartId();
  let url = currentCartCheckoutUrl();
  if (!cartId || !url) throw new Error('Add a product to the cart first.');
  if (accounts.isSignedIn()) {
    // Before the call: if its reply is lost, Shopify may have attached the customer anyway.
    markCartAttached();
    url = (await accounts.customerRead(() => ShopifyCheckoutKit.attachCustomerToCart({ cartId }))).checkoutUrl;
  } else if (cartAttached()) {
    forgetCart();
    throw new Error('This cart carries the signed-out customer. Add the products to a new cart.');
  }
  if (byId<HTMLInputElement>('dev-store-workaround').checked) url = withDevStorePasswordWorkaround(url);
  return accounts.present({ url });
}

/** "Preload": refuses a cart that carries the customer while the app is signed out, then preloads the URL field. */
async function preloadCheckout(): Promise<void> {
  if (cartAttached() && !accounts.isSignedIn()) {
    throw new Error('Not preloading a cart that carries the signed-out customer.');
  }
  await ShopifyCheckoutKit.preload({ url: checkoutUrl() });
}

/** "Sign in with Face ID": logs the outcome. `cancelled` stays on the screen; `expired` shows signedOut. */
async function biometricSignIn(): Promise<void> {
  try {
    const outcome = await accounts.signInWithBiometrics();
    log('signInWithBiometrics resolved', { outcome });
    if (outcome === 'failed') log('Face ID did not work. Use email instead.');
  } catch (error) {
    logError('signInWithBiometrics', error);
  }
}

/** The `appearance` option matching the two pickers. */
function selectedAppearance(): CheckoutAppearance {
  if (appearanceSelect.value === 'app') {
    return { type: 'app', colorScheme: colorSchemeSelect.value as ColorScheme };
  }
  return { type: 'storefront' };
}

/** Attaches the handlers for every control. */
function bindControls(): void {
  // Enter closes the keyboard, which would otherwise cover the buttons.
  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') urlInput.blur();
  });

  onClick('load-products', async () => {
    try {
      const products = await fetchProducts();
      renderProducts(products);
      log('loadProducts resolved', { count: products.length });
    } catch (error) {
      logError('loadProducts', error);
    }
  });

  /** The color scheme only applies to the `app` appearance. */
  const syncColorScheme = (): void => {
    colorSchemeSelect.disabled = appearanceSelect.value !== 'app';
  };
  appearanceSelect.addEventListener('change', syncColorScheme);
  syncColorScheme();

  onClick('configure', () =>
    run('configure', () => ShopifyCheckoutKit.configure({ appearance: selectedAppearance() })),
  );
  onClick('preload', () => run('preload', preloadCheckout));
  onClick('check-out', () => run('checkOutCart', checkOutCart));
  onClick('present', () => run('present', () => accounts.present({ url: checkoutUrl() })));
  onClick('present-then-dismiss', presentThenDismiss);
  onClick('present-twice', presentTwice);
  // While the native sheet covers the app this button cannot be tapped, so it is
  // mostly useful for checking that dismissing with nothing open is harmless.
  onClick('dismiss', () => run('dismiss', () => ShopifyCheckoutKit.dismiss()));
  /** Shopify's email code. The package prefills the email of the customer who turned biometric sign-in on. */
  const emailSignIn = (typedEmail: string) =>
    accountAction('signInWithEmail', () => accounts.signInWithEmail(signInOptions(typedEmail, navigator.language)));
  onClick('sign-in', () => emailSignIn(byId<HTMLInputElement>('sign-in-email').value));
  // The email box is hidden on this screen, so whatever it still holds is not sent.
  onClick('use-email', () => emailSignIn(''));
  onClick('sign-out', () => accountAction('signOut', () => accounts.signOut(currentCartId())));
  onClick('forget-device', () => accountAction('forgetThisDevice', () => accounts.forgetThisDevice(currentCartId())));
  onClick('biometric-sign-in', biometricSignIn);
  onClick('enable-biometric', () => accountAction('enableBiometricSignIn', accounts.enableBiometricSignIn));
  onClick('disable-biometric', () => accountAction('disableBiometricSignIn', accounts.disableBiometricSignIn));
  /** Search text of the Orders section. */
  const orderSearch = byId<HTMLInputElement>('order-search');
  onClick('load-orders', () => run('getCustomerOrders', () => accounts.customerRead(() => ordersPage(orderSearch.value, false))));
  onClick('next-orders', () =>
    run('getCustomerOrders (next page)', () => accounts.customerRead(() => ordersPage(orderSearch.value, true))),
  );
  onClick('load-profile', () => run('getCustomerProfile', () => accounts.customerRead(customerProfile)));
  onClick('list-addresses', () => run('getCustomerProfile (addresses)', () => accounts.customerRead(listAddresses)));
  onClick('second-default', () => run('setDefaultCustomerAddress (second)', () => accounts.customerRead(makeSecondDefault)));
  onClick('delete-last-address', () => run('deleteCustomerAddress (last)', () => accounts.customerRead(deleteLastAddress)));
  onClick('open-first-order', () => run('getCustomerOrder (newest)', () => accounts.customerRead(firstOrderDetail)));
  onClick('track-order', () =>
    run('getOrderTracking', () =>
      accounts.customerRead(() =>
        ShopifyCheckoutKit.getOrderTracking({ orderNumber: byId<HTMLInputElement>('order-number').value }),
      ),
    ),
  );
  onClick('clear-log', clearLog);
}

/** Shows which `.env` settings the build has, never the token itself. */
function showStoreStatus(): void {
  byId('store-domain-status').textContent = storeDomain ? `set (${storeDomain})` : 'not set';
  byId('store-token-status').textContent = hasAccessToken ? 'set' : 'not set';
  byId('api-version').textContent = STOREFRONT_API_VERSION;
}

/**
 * Entry point. "Ready on <platform>" appears once listeners and controls are set up; the Maestro
 * launch subflow waits for it. Then the biometric sign-in package chooses the account screen: a stored Shopify
 * session signs the app in, unless biometric sign-in is on, which shows "Sign in with Face ID" first. The first
 * start of an installation ends a stored session (see the package README). When customer accounts cannot be
 * configured (missing `.env` settings) the status line shows why; on the web it only says they are unavailable.
 */
async function start(): Promise<void> {
  showStoreStatus();
  // Listen first, so no event from an early tap is missed.
  try {
    await registerListeners();
  } catch (error) {
    logError('addListener', error);
  }
  bindControls();
  byId('app-status').textContent = `Ready on ${Capacitor.getPlatform()}`;
  try {
    await accounts.startAccounts(accountChanged);
  } catch (error) {
    byId('account-status').textContent = `Customer accounts unavailable: ${(error as Error)?.message ?? error}`;
  }
}

// Capacitor's Android bridge drops every plugin listener when the page starts loading
// (`Bridge.reset()` from `onPageStarted`), and that callback can arrive after early scripts have
// already called `addListener`, which silently loses all events. Starting after the window `load`
// event keeps the listeners. See the "Known limitations" section of the plugin README.
if (document.readyState === 'complete') {
  void start();
} else {
  window.addEventListener('load', () => void start(), { once: true });
}
