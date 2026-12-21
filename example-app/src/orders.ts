/**
 * The sample app's order-history and profile calls, kept out of main.ts so they can be unit tested
 * (test/orders.test.ts). Customer accounts are configured by `accounts` (accounts.ts), and main.ts runs every
 * call here through `accounts.customerRead`, which drops the answer when the customer signed out or changed
 * while it ran. The reject codes are in docs/GUIDE.md ("Order history").
 *
 * - `customerProfile` reads the profile (`getCustomerProfile`); `firstOrderDetail` reads the newest order in
 *   full (`getCustomerOrder`), which carries the confirmation number, refunds, discounts, payment and shipment timeline.
 * - `ordersPage` reads the first page for a search, or the next one from the previous page's cursor,
 *   remembering the cursor between taps so "Next page" needs no arguments.
 * - `resetOrdersPage` forgets that cursor. A cursor belongs to one customer's session, so main.ts calls it
 *   whenever the customer signed in to the app changes.
 */
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerOrderDetail, CustomerOrderPage, CustomerProfile } from 'capacitor-shopify-checkout-kit';

/**
 * Counts `resetOrdersPage` calls. A page requested under an older count must not store its cursor, or the next
 * customer's "Next page" would send it.
 */
let sessionEpoch = 0;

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

/** Reads the signed-in customer's profile: name, email, phone and saved addresses. */
export function customerProfile(): Promise<CustomerProfile> {
  return ShopifyCheckoutKit.getCustomerProfile();
}

/** Reads the newest order in full. Rejects with an `Error` when the customer has no orders. */
export async function firstOrderDetail(): Promise<CustomerOrderDetail> {
  const { orders } = await ShopifyCheckoutKit.getCustomerOrders({ first: 1 });
  if (!orders[0]) throw new Error('The customer has no orders to open.');
  return ShopifyCheckoutKit.getCustomerOrder({ orderId: orders[0].id });
}
