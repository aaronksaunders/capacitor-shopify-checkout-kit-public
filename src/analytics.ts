/**
 * `capacitor-shopify-checkout-kit/analytics`: vendor-neutral helpers that turn checkout events
 * into GA4/Firebase-style analytics events. No analytics SDK is bundled; pass the result to
 * whichever one the app uses.
 *
 * - Amounts in a UCP checkout are integers in ISO 4217 minor units; analytics tools want major
 *   units (19.99), so everything here converts with `fromMinorUnits`.
 * - The checkout shape comes from the UCP spec and any field except the documented ones may be
 *   absent, so every helper is defensive and never throws; bad input yields empty or zero values.
 * - Pure and platform independent (web, iOS and Android behave the same); the only state is the
 *   purchase de-duplication set.
 */
import type { Checkout, CheckoutEvent, Total } from './definitions.js';

/** An item in an `AnalyticsEvent`, in GA4 `items` naming with prices in major units. */
export interface AnalyticsItem {
  /** Product variant id (`line_item.item.id`). */
  item_id: string;
  /** Product title. */
  item_name: string;
  /** Unit price in major units (19.99, not 1999). 0 when the price is missing or not a number. */
  price: number;
  /** Units bought; 1 when missing or not a number. */
  quantity: number;
  /** Product image URL, when the checkout has one. */
  image_url?: string;
}

/** A GA4/Firebase-compatible event: `begin_checkout` or `purchase`, amounts in major units. */
export interface AnalyticsEvent {
  /** Event name. */
  name: 'begin_checkout' | 'purchase';
  /** Event parameters. */
  params: {
    /** ISO 4217 currency code; empty when the checkout had none. */
    currency: string;
    /** Checkout total in major units (see `checkoutValue`). */
    value: number;
    /** Items bought. */
    items: AnalyticsItem[];
    /** Order id; `purchase` only. */
    transaction_id?: string;
    /** Tax in major units; `purchase` only, present when the checkout has a `tax` total. */
    tax?: number;
    /** Shipping in major units; `purchase` only, present when the checkout has a `shipping` total. */
    shipping?: number;
  };
}

/** Most order ids remembered for de-duplication; the oldest is forgotten first. */
const MAX_REPORTED = 500;
/** Order ids already returned as `purchase`, in insertion order (a Set iterates oldest first). */
const reported = new Set<string>();

/** Whether `value` is a finite number (strings such as `'12'` are deliberately not accepted). */
function isNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

/** Returns `value` when it is a non-null object, else an empty object, so reads cannot throw. */
function asRecord(value: unknown): Record<string, any> {
  return value !== null && typeof value === 'object' ? (value as Record<string, any>) : {};
}

/** Returns `value` when it is an array, else an empty one. */
function asArray(value: unknown): unknown[] {
  return Array.isArray(value) ? value : [];
}

/** The currency of `checkout` as a string, empty when missing. */
function currencyOf(checkout: unknown): string {
  const currency = asRecord(checkout).currency;
  return typeof currency === 'string' ? currency : '';
}

/** Amount of the first numeric `type` entry in `totals`, in minor units, or undefined. */
function findTotal(totals: unknown, type: Total['type']): number | undefined {
  for (const entry of asArray(totals)) {
    const total = asRecord(entry);
    if (total.type === type && isNumber(total.amount)) return total.amount;
  }
  return undefined;
}

/**
 * Number of decimal places in the minor unit of `currency` (USD 2, JPY 0, KWD 3), taken from
 * `Intl.NumberFormat`. Unknown, empty or invalid codes, and runtimes without Intl support, give 2
 * rather than throwing.
 */
export function minorUnitExponent(currency: string): number {
  try {
    return new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits ?? 2;
  } catch {
    return 2;
  }
}

/**
 * Converts an amount in minor units to major units (1999 USD becomes 19.99), rounded so float
 * division noise does not leak into analytics. Returns 0 for anything that is not a finite number.
 */
export function fromMinorUnits(amount: number, currency: string): number {
  if (!isNumber(amount)) return 0;
  const exponent = minorUnitExponent(currency);
  return Number((amount / 10 ** exponent).toFixed(exponent));
}

/**
 * The value of a checkout in major units: the top-level `total` total, else the sum of the line
 * items' `total` totals, else 0. Non-numeric amounts are ignored. Never throws.
 */
export function checkoutValue(checkout: Checkout): number {
  const record = asRecord(checkout);
  const currency = currencyOf(record);
  const top = findTotal(record.totals, 'total');
  if (top !== undefined) return fromMinorUnits(top, currency);
  let sum = 0;
  for (const line of asArray(record.line_items)) {
    sum += findTotal(asRecord(line).totals, 'total') ?? 0;
  }
  return fromMinorUnits(sum, currency);
}

/**
 * Maps the checkout's line items to `AnalyticsItem`s. Entries without an `item` object are
 * skipped; a missing price becomes 0 and a missing quantity 1. Never throws.
 */
export function toAnalyticsItems(checkout: Checkout): AnalyticsItem[] {
  const record = asRecord(checkout);
  const currency = currencyOf(record);
  const items: AnalyticsItem[] = [];
  for (const line of asArray(record.line_items)) {
    const lineRecord = asRecord(line);
    if (lineRecord.item === null || typeof lineRecord.item !== 'object') continue;
    const item = asRecord(lineRecord.item);
    const mapped: AnalyticsItem = {
      item_id: typeof item.id === 'string' ? item.id : '',
      item_name: typeof item.title === 'string' ? item.title : '',
      price: fromMinorUnits(item.price, currency),
      quantity: isNumber(lineRecord.quantity) ? lineRecord.quantity : 1,
    };
    if (typeof item.image_url === 'string') mapped.image_url = item.image_url;
    items.push(mapped);
  }
  return items;
}

/**
 * Maps a `checkoutStart` or `checkoutComplete` event to an analytics event: `begin_checkout` or
 * `purchase`. Returns undefined, never throwing, when the event has no `checkout` object or the type is
 * unknown.
 *
 * For `checkoutComplete`, `transaction_id` is `checkout.order.id`, and undefined is returned when
 * it is missing or was already returned before (the native SDKs can deliver `checkoutComplete`
 * again, and a double `purchase` inflates revenue). The id is remembered only when an event is
 * returned, so a retry after a malformed event still works. At most 500 ids are remembered, oldest
 * forgotten first; see `resetAnalyticsDedupe`.
 */
export function toAnalyticsEvent(
  type: 'checkoutStart' | 'checkoutComplete',
  event: CheckoutEvent,
): AnalyticsEvent | undefined {
  try {
    const raw = asRecord(event).checkout;
    if (raw === null || typeof raw !== 'object') return undefined;
    const checkout = raw as Checkout;
    const params: AnalyticsEvent['params'] = {
      currency: currencyOf(checkout),
      value: checkoutValue(checkout),
      items: toAnalyticsItems(checkout),
    };
    if (type === 'checkoutStart') return { name: 'begin_checkout', params };
    if (type !== 'checkoutComplete') return undefined;

    const orderId = asRecord(checkout.order).id;
    if (typeof orderId !== 'string' || orderId === '' || reported.has(orderId)) return undefined;
    params.transaction_id = orderId;
    const tax = findTotal(checkout.totals, 'tax');
    if (tax !== undefined) params.tax = fromMinorUnits(tax, params.currency);
    const shipping = findTotal(checkout.totals, 'shipping');
    if (shipping !== undefined) params.shipping = fromMinorUnits(shipping, params.currency);

    reported.add(orderId);
    if (reported.size > MAX_REPORTED) reported.delete(reported.values().next().value as string);
    return { name: 'purchase', params };
  } catch {
    return undefined;
  }
}

/** Forgets every reported order id, so `toAnalyticsEvent` can return their `purchase` again. For tests and logout. */
export function resetAnalyticsDedupe(): void {
  reported.clear();
}
