/**
 * The sample app's customer-account and order-history calls, kept out of main.ts so they can be
 * unit tested (test/orders.test.ts). Settings come from `.env` at build time and are all public
 * identifiers; see `.env.example` and docs/GUIDE.md ("Customer sign-in", "Order history").
 *
 * - `ensureAccounts` configures customer accounts once, before the first sign-in or order call.
 * - `signInWithHint` signs in with an email to prefill (`loginHint`) and the device language (`locale`).
 * - `customerProfile` reads the profile (`getCustomerProfile`); `firstOrderDetail` reads the newest order in
 *   full (`getCustomerOrder`), which carries the confirmation number, refunds, discounts, payment and shipment timeline.
 * - `ordersPage` reads the first page for a search, or the next one from the previous page's cursor,
 *   remembering the cursor between taps so "Next page" needs no arguments.
 * - `sessionScoped` drops the answer of any customer call that was still running when the session ended.
 * - `resetOrdersPage` forgets that cursor. A cursor belongs to one customer's session, so main.ts and
 *   listeners.ts call it whenever the session ends or changes.
 */
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type {
  CustomerOrderDetail,
  CustomerOrderPage,
  CustomerProfile,
  CustomerSession,
} from 'capacitor-shopify-checkout-kit';

import { STOREFRONT_API_VERSION, hasAccessToken, storeDomain } from './storefront';

/** Values from `.env.example`, treated as not set. */
const PLACEHOLDERS = ['your-shop-id', 'your-customer-account-client-id'];

/** The trimmed `.env` value, or `''` when missing or still the placeholder. */
function setting(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return PLACEHOLDERS.includes(trimmed) ? '' : trimmed;
}

/** Numeric shop ID from `.env`; `''` when not set. */
const shopId = setting(import.meta.env.VITE_SHOPIFY_CA_SHOP_ID);
/** Customer Account API client ID (type Public (mobile app)) from `.env`; `''` when not set. */
const clientId = setting(import.meta.env.VITE_SHOPIFY_CA_CLIENT_ID);

/** Whether `.env` has everything customer accounts need, so the UI can say what is missing. */
export const accountsConfigured = shopId !== '' && clientId !== '' && storeDomain !== '' && hasAccessToken;

/** The one configuration call in flight or done; cleared when it fails so the next tap retries. */
let configured: Promise<unknown> | undefined;

/**
 * Configures customer accounts once. Rejects with an `Error` naming the missing `.env` settings when
 * they are not all there, without calling the plugin.
 */
export function ensureAccounts(): Promise<unknown> {
  if (!accountsConfigured) {
    return Promise.reject(
      new Error('Set VITE_SHOPIFY_CA_SHOP_ID and VITE_SHOPIFY_CA_CLIENT_ID in .env, plus the store domain and token.'),
    );
  }
  configured ??= ShopifyCheckoutKit.configureCustomerAccounts({
    shopId,
    clientId,
    storeDomain,
    storefrontAccessToken: import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN ?? '',
    apiVersion: STOREFRONT_API_VERSION,
  }).catch((error: unknown) => {
    configured = undefined;
    throw error;
  });
  return configured;
}

/**
 * Counts customer-session endings. A request started under an older count must not store its cursor or hand its
 * page back: its customer is gone, and the next customer's "Next page" would otherwise send that cursor.
 */
let sessionEpoch = 0;

/**
 * Runs a customer call and rejects with an `Error`, handing back nothing, when the customer session ended or changed
 * (`resetOrdersPage`) before it answered. Without it, a profile, address list, order or tracking answer that arrives after
 * sign-out would be logged for the next person to read. The plugin does not drop such answers itself: reads
 * already in flight when `signOutCustomer` runs still resolve with the previous customer's data.
 */
export async function sessionScoped<T>(work: () => Promise<T>): Promise<T> {
  const epoch = sessionEpoch;
  const result = await work();
  if (epoch !== sessionEpoch) throw new Error('The customer changed while the request was running.');
  return result;
}

/** Where "next page" continues: the cursor of the page last read and the search that produced it. */
let continuation: { cursor: string; search: string } | undefined;

/**
 * Forgets the remembered cursor, so the next "Next page" rejects instead of sending a cursor that came from
 * another customer's session (or from one that expired). A page still loading when this runs is dropped too:
 * its `ordersPage` call rejects and stores no cursor. Safe to call at any time.
 */
export function resetOrdersPage(): void {
  sessionEpoch += 1;
  continuation = undefined;
}

/**
 * Reads the first page of orders matching `search` (blank means all). With `next` it reads the page
 * after the one last read, with the search that page used (a cursor only works with its own search,
 * so the current text of the search box is ignored). Rejects with an `Error` when there is no next page
 * to read, or when `resetOrdersPage` ran while the page was loading (the customer changed; nothing is stored or shown). Sorting is the plugin's default, newest first. Returns the page; `hasNextPage` says
 * whether `next` can be used again.
 */
export async function ordersPage(search: string, next: boolean): Promise<CustomerOrderPage> {
  await ensureAccounts();
  if (next && !continuation) throw new Error('No next page: load orders first, or this was the last page.');
  const epoch = sessionEpoch;
  const query = next ? continuation!.search : search.trim();
  const page = await ShopifyCheckoutKit.getCustomerOrders({
    first: 5,
    search: query || undefined,
    after: next ? continuation!.cursor : undefined,
  });
  if (epoch !== sessionEpoch) throw new Error('The customer changed while the orders were loading.');
  continuation = page.endCursor ? { cursor: page.endCursor, search: query } : undefined;
  return page;
}

/** A BCP 47 language tag the plugin accepts, such as `fr` or `fr-CA`. */
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * Signs in. `loginHint` (trimmed) prefills Shopify's page when it contains `@`, so a returning customer only
 * enters the code; `locale` sets the page's language when it is a valid tag. An invalid value is left out
 * rather than sent, because the plugin rejects it with `INVALID_OPTIONS`.
 */
export async function signInWithHint(loginHint: string, locale?: string): Promise<CustomerSession> {
  await ensureAccounts();
  const hint = loginHint.trim();
  return ShopifyCheckoutKit.signInCustomer({
    ...(hint.includes('@') && hint.length <= 254 && !/\s/.test(hint) ? { loginHint: hint } : {}),
    ...(locale && LOCALE.test(locale) ? { locale } : {}),
  });
}

/** Reads the signed-in customer's profile: name, email, phone and saved addresses. */
export async function customerProfile(): Promise<CustomerProfile> {
  await ensureAccounts();
  return ShopifyCheckoutKit.getCustomerProfile();
}

/** Reads the newest order in full. Rejects with an `Error` when the customer has no orders. */
export async function firstOrderDetail(): Promise<CustomerOrderDetail> {
  await ensureAccounts();
  const { orders } = await ShopifyCheckoutKit.getCustomerOrders({ first: 1 });
  if (!orders[0]) throw new Error('The customer has no orders to open.');
  return ShopifyCheckoutKit.getCustomerOrder({ orderId: orders[0].id });
}
