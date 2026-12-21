/**
 * Creates the app's long-lived objects once, at import time, and wires them together: the Storefront
 * client, saved settings, the cart, the checkout session, the checkout flow (start and preload) and the
 * link between the cart and the customer account (checkout/accountCart.ts).
 * Pages import from here and never construct their own.
 */
import { Preferences } from '@capacitor/preferences';

import { initAccount, onAccountsStarted } from './account/account';
import { accounts, setCheckoutUrlTransform } from './account/accounts';
import { createCartStore } from './cart/cartStore';
import { withCuratedCopy } from './catalog';
import { createAccountCart } from './checkout/accountCart';
import { openCheckout, preloadCheckout } from './checkout/checkout';
import { createCheckoutFlow } from './checkout/flow';
import { CheckoutSession } from './checkout/session';
import type { PlacedOrder } from './checkout/session';
import type { FriendlyError } from './lib/errors';
import { TEST_KNOBS_ENABLED, createSettingsStore } from './lib/settings';
import type { KeyValueStorage } from './lib/settings';
import { createStore } from './lib/store';
import { createStorefrontClient, readSetting, withDevStorePasswordWorkaround } from './lib/storefront';
import type { ProductDetail } from './lib/storefront';

/** @capacitor/preferences as a `KeyValueStorage`. */
const preferences: KeyValueStorage = {
  get: async (key) => (await Preferences.get({ key })).value,
  set: (key, value) => Preferences.set({ key, value }),
  remove: (key) => Preferences.remove({ key }),
};

/** The store from `.env`. The token is public by design, but the app still never displays it. */
export const storefront = createStorefrontClient({
  storeDomain: readSetting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN),
  accessToken: readSetting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN),
});

/** Every product from the last grid load, by handle, so the product screen can render without waiting. */
const catalog = new Map<string, ProductDetail>();

/**
 * Loads every product (the home grid filters them with `curate`) and remembers each for
 * `cachedProduct`. Featured products carry Ridgeline's copy (catalog.ts).
 */
export async function loadProducts(): Promise<ProductDetail[]> {
  const products = (await storefront.fetchProducts(24)).map(withCuratedCopy);
  products.forEach((product) => catalog.set(product.handle, product));
  return products;
}

/** Fetches one product for the product screen, with the same copy as the grid. `null` when not found. */
export async function loadProduct(handle: string): Promise<ProductDetail | null> {
  const product = await storefront.fetchProduct(handle);
  return product ? withCuratedCopy(product) : null;
}

/**
 * The in-app route of the product an order line was bought from, or `null` when it cannot be opened: the
 * line has no product ID (custom line, or the product was deleted) or the store no longer sells it.
 * Rejects with `StorefrontError` when the lookup itself fails (offline), so the caller can tell
 * "gone" from "try again".
 */
export async function productPathForOrderLine(productId: string | undefined): Promise<string | null> {
  if (!productId) return null;
  const handle = await storefront.fetchProductHandle(productId);
  return handle ? `/product/${encodeURIComponent(handle)}` : null;
}

/** The product as the grid last loaded it, or `undefined` (for example after opening a deep link). */
export function cachedProduct(handle: string): ProductDetail | undefined {
  return catalog.get(handle);
}

/** Testing knobs (Settings screen); hidden and forced off in builds without them (settings.ts). */
export const settings = createSettingsStore(preferences, TEST_KNOBS_ENABLED);

/**
 * `url` with the testing-only dev store workaround when that setting is on; unchanged if it cannot be
 * parsed, so it never throws.
 */
function withWorkaroundSetting(url: string): string {
  if (!settings.get().devStoreWorkaround) return url;
  try {
    return withDevStorePasswordWorkaround(url);
  } catch {
    return url;
  }
}

/** The checkout the app opened. Outcomes are fed to it by `CheckoutOutcomes` in App.tsx. */
export const session = new CheckoutSession();

/** Starting and preloading checkout. It reads `cart` (declared below) only when called. */
const flow = createCheckoutFlow({
  session,
  currentCart: () => cart.get().cart,
  // Without the workaround: it is applied on the way to the plugin (accounts.ts).
  checkoutUrl: (value) => value.checkoutUrl,
  open: (url, cartId) =>
    openCheckout(url, cartId, async () => {
      await accountsReady();
      return accountCart.open(url, cartId, { skipAttach: settings.get().skipCustomerAttach });
    }),
  preload: (url) =>
    preloadCheckout(url, async (value) => {
      await accountsReady();
      await accountCart.preload(value);
    }),
});

/** The cart. Changes reach the flow, which preloads only while the cart screen shows (flow.ts). */
export const cart = createCartStore({ api: storefront, storage: preferences, onCartChanged: flow.cartChanged });

/** The cart as the account package sees it: who it carries, and its replacement after a sign-out. */
const accountCart = createAccountCart({ accounts, cart, storage: preferences });

/** Waits for customer accounts. A setup that fails is logged by main.tsx; checkout then runs as a guest. */
function accountsReady(): Promise<void> {
  return initAccount().catch(() => undefined);
}

/** Whether accounts have started, which is when "not signed in" can be trusted. */
let watching = false;
onAccountsStarted(() => {
  watching = true;
  accounts.watchCart(accountCart.holder);
});
// `watchCart` looks on account changes only, and the saved cart may be restored after the last one.
cart.subscribe(() => {
  if (watching) void accountCart.replaceIfStale();
});

// Adds the testing-only workaround, when on, to every checkout URL the account package sends.
setCheckoutUrlTransform(withWorkaroundSetting);

// The workaround changes the checkout URL, so an earlier preload is for the wrong URL.
settings.subscribe(() => flow.urlChanged());

/** The last placed order, for the confirmation screen. In memory only. */
export const lastOrder = createStore<PlacedOrder | null>(null);

/**
 * Opens checkout for the current cart. Resolves `null` when the sheet opens, or a message when it
 * did not: empty cart, already open or opening, or rejected by the plugin. See flow.ts.
 */
export function startCheckout(): Promise<FriendlyError | null> {
  return flow.start();
}

/** Tells the flow whether the cart screen is showing, which is when checkout is preloaded. */
export function setCartVisible(visible: boolean): void {
  flow.setCartVisible(visible);
}
