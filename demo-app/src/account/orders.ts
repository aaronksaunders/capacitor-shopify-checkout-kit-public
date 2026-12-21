/**
 * Order history for the signed-in customer, using the plugin's order methods (docs/GUIDE.md, "Order
 * history"). The pages call these helpers; they hold the wording, the page-merging and the error
 * messages, so they can be unit tested without React or a device (orders.test.ts).
 * Every read goes through `accounts.customerRead`, which rejects `NOT_SIGNED_IN` when nobody is signed
 * in to the app, or when the customer changed while it ran.
 *
 * - `loadOrders` reads one page and `appendPage` merges the next one into the list on screen.
 * - `trackOrder` is the one-call "where is my order" lookup behind the search box on the Orders screen.
 * - `cancelReasonLabel`, `discountLabel`, `paymentStatusLabel`, `eventLabel` and `truncationNotes` word the
 *   detail screen's extra fields (cancel reason, discounts, payment, shipment timeline, lists cut short).
 * - `screenFor` gives the Orders screen's typed input (search, sort, order number, lookup message) for one customer
 *   scope, and a blank one for any other, so one customer's input is never sent to or shown to the next.
 * - `describeOrdersError` turns a rejection into a message a shopper can act on.
 */
import type {
  CustomerOrderDetail,
  CustomerOrderPage,
  CustomerOrderSortKey,
  CustomerOrderSummary,
  FulfillmentEventStatus,
  FulfillmentStatus,
  OrderCancelReason,
  OrderDiscount,
  OrderStatus,
  OrderTracking,
} from 'capacitor-shopify-checkout-kit';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import { accounts } from './accounts';
import type { FriendlyError } from '../lib/errors';

/** Orders per page on the Orders screen. */
export const ORDERS_PAGE_SIZE = 10;

/** What the Orders screen asks for; changing any part starts again from the first page. */
export interface OrdersQuery {
  /** Free text typed into the search box; blank means no search. */
  search: string;
  /** What to sort by. */
  sortBy: CustomerOrderSortKey;
  /** Newest or largest first. */
  reverse: boolean;
}

/** The query the Orders screen starts with: newest first, no search. */
export const DEFAULT_QUERY: OrdersQuery = { search: '', sortBy: 'processedAt', reverse: true };

/** What the Orders screen holds besides the loaded list: the typed input, tagged with the customer it was typed by. */
export interface OrdersScreenState {
  /** `customerScope` of the session that typed it. */
  scope: string;
  /** The search and sort. */
  query: OrdersQuery;
  /** The picker's value (a key of the page's sort choices). */
  sort: string;
  /** Text in the "Where is my order?" box. */
  number: string;
  /** The "no such order" or error line under that box, or `null`. */
  lookupMessage: string | null;
}

/**
 * The screen's input for `scope`: `held` when it was typed under that scope, otherwise a blank one (default
 * query, newest first, empty boxes). Used while rendering, so the first frame after a sign-out or a different
 * customer already shows nothing of the previous one and no request can carry their search.
 */
export function screenFor(held: OrdersScreenState | undefined, scope: string): OrdersScreenState {
  if (held && held.scope === scope) return held;
  return { scope, query: DEFAULT_QUERY, sort: 'newest', number: '', lookupMessage: null };
}

/** The orders loaded so far for one query, and where to continue. */
export interface OrdersList {
  /** Every order loaded, in the order the pages arrived. */
  orders: CustomerOrderSummary[];
  /** Whether `loadMore` has another page to get. */
  hasNextPage: boolean;
  /** Cursor for the next page, when there is one. */
  endCursor?: string;
}

/** Reads one page: the first one without `after`, the next one with the list's `endCursor`. */
export function loadOrders(query: OrdersQuery, after?: string): Promise<CustomerOrderPage> {
  return accounts.customerRead(() =>
    ShopifyCheckoutKit.getCustomerOrders({
      first: ORDERS_PAGE_SIZE,
      after,
      sortBy: query.sortBy,
      reverse: query.reverse,
      search: query.search.trim() || undefined,
    }),
  );
}

/**
 * Adds `page` to `list`, or starts a list when there is none. Orders already in the list are not added
 * twice (a new order placed meanwhile can push one onto the next page again).
 */
export function appendPage(list: OrdersList | undefined, page: CustomerOrderPage): OrdersList {
  const known = new Set(list?.orders.map((order) => order.id));
  const added = page.orders.filter((order) => !known.has(order.id));
  return { orders: [...(list?.orders ?? []), ...added], hasNextPage: page.hasNextPage, endCursor: page.endCursor };
}

/** Reads one order in full. */
export function loadOrder(orderId: string): Promise<CustomerOrderDetail> {
  return accounts.customerRead(() => ShopifyCheckoutKit.getCustomerOrder({ orderId }));
}

/**
 * "Where is my order": the shopper types the number from their email, with or without `#`. Resolves
 * `null` when they have no such order, so the screen can say so instead of showing an error.
 */
export async function trackOrder(orderNumber: string): Promise<OrderTracking | null> {
  try {
    return await accounts.customerRead(() => ShopifyCheckoutKit.getOrderTracking({ orderNumber }));
  } catch (error) {
    if ((error as { code?: string }).code === 'ORDER_NOT_FOUND') return null;
    throw error;
  }
}

/** A short label for an order status. */
export function orderStatusLabel(status: OrderStatus): string {
  switch (status) {
    case 'unfulfilled':
      return 'Preparing';
    case 'partiallyFulfilled':
      return 'Partly shipped';
    case 'fulfilled':
      return 'Shipped';
    case 'cancelled':
      return 'Cancelled';
    case 'refunded':
      return 'Refunded';
    default:
      return 'Processing';
  }
}

/**
 * A short label for one shipment's progress. `pending` means the label exists but the carrier has not
 * scanned the parcel yet, so it reads as "Waiting for the carrier": the order itself already counts as
 * shipped, and a label like "getting ready to ship" would contradict that.
 */
export function shipmentStatusLabel(status: FulfillmentStatus): string {
  switch (status) {
    case 'pending':
      return 'Waiting for the carrier';
    case 'inTransit':
      return 'On its way';
    case 'delivered':
      return 'Delivered';
    case 'failed':
      return 'Delivery problem';
    default:
      return 'Shipped';
  }
}

/** The date of an order in the device locale, for example `Jun 30, 2026`; the raw text when it cannot be read. */
export function formatOrderDate(iso: string, locale?: string): string {
  const date = new Date(iso);
  return Number.isNaN(date.getTime())
    ? iso
    : date.toLocaleDateString(locale, { year: 'numeric', month: 'short', day: 'numeric' });
}

/** A message for a failed order call. An expired session asks the shopper to sign in again. */
export function describeOrdersError(error: unknown): FriendlyError {
  switch ((error as { code?: string }).code) {
    case 'NOT_SIGNED_IN':
    case 'SESSION_EXPIRED':
      return { title: 'Please sign in', message: 'Sign in from Settings to see your orders.' };
    case 'ORDER_NOT_FOUND':
      return { title: 'Order not found', message: "We couldn't find that order on your account." };
    case 'INVALID_OPTIONS':
      return { title: "That doesn't look right", message: 'Check what you typed and try again.' };
    case 'REQUEST_FAILED':
      return { title: "Couldn't load orders", message: 'Check your connection and try again.' };
    default:
      return { title: "Couldn't load orders", message: 'Something went wrong. Please try again.' };
  }
}

/** Why an order was cancelled, in a shopper's words. */
export function cancelReasonLabel(reason: OrderCancelReason): string {
  switch (reason) {
    case 'customer':
      return 'Cancelled at your request';
    case 'inventory':
      return 'Out of stock';
    case 'declined':
      return 'Payment declined';
    case 'fraud':
      return 'Cancelled after a security check';
    default:
      return 'Cancelled';
  }
}

/** A discount line: a code is shown as `Code NAME`; automatic and other discounts by their title. */
export function discountLabel(discount: OrderDiscount): string {
  return discount.kind === 'code' ? `Code ${discount.title}` : discount.title;
}

/**
 * The payment status in words (Shopify's camel-case value; an unknown one is split into words). Empty
 * when there is none. The plugin returns no card brand or last four digits, so nothing more can be shown.
 */
export function paymentStatusLabel(status: string | undefined): string {
  switch (status) {
    case undefined:
    case '':
      return '';
    case 'paid':
      return 'Paid';
    case 'partiallyPaid':
      return 'Partly paid';
    case 'authorized':
      return 'Authorized';
    case 'partiallyRefunded':
      return 'Partly refunded';
    case 'pending':
      return 'Payment pending';
    case 'refunded':
      return 'Refunded';
    default: {
      const words = status.replace(/([A-Z])/g, ' $1').toLowerCase();
      return words.charAt(0).toUpperCase() + words.slice(1);
    }
  }
}

/** One carrier event in words; an event Shopify adds later is `Update`. */
export function eventLabel(status: FulfillmentEventStatus): string {
  const labels: Partial<Record<FulfillmentEventStatus, string>> = {
    labelPurchased: 'Label created',
    labelPrinted: 'Label printed',
    readyForPickup: 'Ready for pickup',
    pickedUp: 'Picked up',
    carrierPickedUp: 'Picked up by the carrier',
    inTransit: 'In transit',
    outForDelivery: 'Out for delivery',
    attemptedDelivery: 'Delivery attempted',
    delivered: 'Delivered',
    delayed: 'Delayed',
    failure: 'Delivery problem',
    confirmed: 'Confirmed',
  };
  return labels[status] ?? 'Update';
}

/**
 * Notes for an order that the plugin cut short (50 items, 20 shipments): the shopper is sent to the
 * order status page, which has everything. Empty when nothing was cut.
 */
export function truncationNotes(
  order: Pick<CustomerOrderDetail, 'hasMoreLineItems' | 'hasMoreFulfillments'>,
): string[] {
  const notes: string[] = [];
  if (order.hasMoreLineItems) notes.push('Some items are not shown. Open the order status page to see them all.');
  if (order.hasMoreFulfillments)
    notes.push('Some shipments are not shown. Open the order status page to see them all.');
  return notes;
}
