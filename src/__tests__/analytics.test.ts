// Unit tests for `capacitor-shopify-checkout-kit/analytics` (src/analytics.ts): minor-unit
// conversion for 0/2/3-decimal currencies, checkout value and item mapping on complete and
// malformed UCP snapshots, event mapping, and the bounded purchase de-duplication.
// Run: npm test (or npx vitest run src/__tests__/analytics.test.ts).
import { beforeEach, describe, expect, it } from 'vitest';

import {
  checkoutValue,
  fromMinorUnits,
  minorUnitExponent,
  resetAnalyticsDedupe,
  toAnalyticsEvent,
  toAnalyticsItems,
} from '../analytics';
import type { Checkout, CheckoutEvent } from '../definitions';

/** Builds a checkout with one line item (2 x 1000 minor units) and the given overrides. */
function checkout(overrides: Record<string, unknown> = {}): Checkout {
  return {
    id: 'c1',
    status: 'incomplete',
    currency: 'USD',
    line_items: [
      {
        id: 'li1',
        item: { id: 'gid://v/1', title: 'Shirt', price: 1000, image_url: 'https://x/i.png' },
        quantity: 2,
        totals: [
          { type: 'subtotal', amount: 2000 },
          { type: 'total', amount: 2000 },
        ],
      },
    ],
    totals: [
      { type: 'subtotal', amount: 2000 },
      { type: 'tax', amount: 160 },
      { type: 'shipping', amount: 500 },
      { type: 'total', amount: 2660 },
    ],
    links: [],
    ...overrides,
  } as Checkout;
}

/** Wraps a checkout in an event, with an order when `orderId` is given. */
function event(orderId?: string, overrides: Record<string, unknown> = {}): CheckoutEvent {
  return {
    checkout: checkout({
      ...(orderId ? { order: { id: orderId, permalink_url: 'https://x/o' } } : {}),
      ...overrides,
    }),
  };
}

beforeEach(() => resetAnalyticsDedupe());

describe('minorUnitExponent / fromMinorUnits', () => {
  it('knows 2, 0 and 3 decimal currencies', () => {
    expect(minorUnitExponent('USD')).toBe(2);
    expect(minorUnitExponent('JPY')).toBe(0);
    expect(minorUnitExponent('KWD')).toBe(3);
  });
  it('falls back to 2 for unknown or invalid currencies', () => {
    expect(minorUnitExponent('???')).toBe(2);
    expect(minorUnitExponent('')).toBe(2);
    expect(minorUnitExponent(undefined as unknown as string)).toBe(2);
  });
  it('converts without float noise', () => {
    expect(fromMinorUnits(1999, 'USD')).toBe(19.99);
    expect(fromMinorUnits(1999, 'JPY')).toBe(1999);
    expect(fromMinorUnits(1234, 'KWD')).toBe(1.234);
    expect(fromMinorUnits(1005, 'USD')).toBe(10.05);
  });
  it('returns 0 for non-finite amounts', () => {
    expect(fromMinorUnits(NaN, 'USD')).toBe(0);
    expect(fromMinorUnits('5' as unknown as number, 'USD')).toBe(0);
  });
});

describe('checkoutValue', () => {
  it('uses the top-level total', () => {
    expect(checkoutValue(checkout())).toBe(26.6);
  });
  it('falls back to the sum of line totals', () => {
    expect(checkoutValue(checkout({ totals: [] }))).toBe(20);
  });
  it('is 0 with nothing usable', () => {
    expect(checkoutValue(checkout({ totals: [], line_items: [] }))).toBe(0);
    expect(checkoutValue(checkout({ totals: undefined, line_items: undefined }))).toBe(0);
  });
  it('ignores string amounts', () => {
    expect(checkoutValue(checkout({ totals: [{ type: 'total', amount: '2660' }] }))).toBe(20);
  });
  it('respects zero-decimal currencies', () => {
    expect(checkoutValue(checkout({ currency: 'JPY' }))).toBe(2660);
  });
  it('never throws on malformed input', () => {
    expect(checkoutValue(null as unknown as Checkout)).toBe(0);
    expect(checkoutValue({} as Checkout)).toBe(0);
    expect(checkoutValue(checkout({ totals: [null, 3, { type: 'total' }], line_items: [null, { totals: 'x' }] }))).toBe(
      0,
    );
  });
});

describe('toAnalyticsItems', () => {
  it('maps line items to major-unit items', () => {
    expect(toAnalyticsItems(checkout())).toEqual([
      { item_id: 'gid://v/1', item_name: 'Shirt', price: 10, quantity: 2, image_url: 'https://x/i.png' },
    ]);
  });
  it('omits image_url when absent and defaults bad values', () => {
    const items = toAnalyticsItems(
      checkout({ line_items: [{ id: 'a', item: { id: 'i', title: 't', price: 'x' }, quantity: 'y' }] }),
    );
    expect(items).toEqual([{ item_id: 'i', item_name: 't', price: 0, quantity: 1 }]);
    expect('image_url' in items[0]).toBe(false);
  });
  it('skips entries without an item and tolerates malformed input', () => {
    expect(toAnalyticsItems(checkout({ line_items: [null, {}, 'x'] }))).toEqual([]);
    expect(toAnalyticsItems(checkout({ line_items: undefined }))).toEqual([]);
    expect(toAnalyticsItems(null as unknown as Checkout)).toEqual([]);
  });
});

describe('toAnalyticsEvent', () => {
  it('maps checkoutStart to begin_checkout', () => {
    expect(toAnalyticsEvent('checkoutStart', event())).toEqual({
      name: 'begin_checkout',
      params: {
        currency: 'USD',
        value: 26.6,
        items: [{ item_id: 'gid://v/1', item_name: 'Shirt', price: 10, quantity: 2, image_url: 'https://x/i.png' }],
      },
    });
  });
  it('does not dedupe begin_checkout', () => {
    expect(toAnalyticsEvent('checkoutStart', event('o1'))).toBeDefined();
    expect(toAnalyticsEvent('checkoutStart', event('o1'))).toBeDefined();
  });
  it('maps checkoutComplete to purchase with tax and shipping', () => {
    const result = toAnalyticsEvent('checkoutComplete', event('o1'));
    expect(result?.name).toBe('purchase');
    expect(result?.params).toMatchObject({ transaction_id: 'o1', value: 26.6, tax: 1.6, shipping: 5, currency: 'USD' });
  });
  it('omits tax and shipping when absent', () => {
    const result = toAnalyticsEvent('checkoutComplete', event('o1', { totals: [{ type: 'total', amount: 100 }] }));
    expect(result && 'tax' in result.params).toBe(false);
    expect(result && 'shipping' in result.params).toBe(false);
  });
  it('returns undefined without an order id', () => {
    expect(toAnalyticsEvent('checkoutComplete', event())).toBeUndefined();
    expect(toAnalyticsEvent('checkoutComplete', event('', {}))).toBeUndefined();
    expect(toAnalyticsEvent('checkoutComplete', event(undefined, { order: { id: 5 } }))).toBeUndefined();
  });
  it('reports a duplicate complete once', () => {
    expect(toAnalyticsEvent('checkoutComplete', event('o1'))).toBeDefined();
    expect(toAnalyticsEvent('checkoutComplete', event('o1'))).toBeUndefined();
    expect(toAnalyticsEvent('checkoutComplete', event('o2'))).toBeDefined();
  });
  it('does not record dedupe when nothing is returned', () => {
    expect(toAnalyticsEvent('checkoutComplete', event())).toBeUndefined();
    expect(toAnalyticsEvent('checkoutComplete', event('o1'))).toBeDefined();
  });
  it('resetAnalyticsDedupe allows re-reporting', () => {
    toAnalyticsEvent('checkoutComplete', event('o1'));
    resetAnalyticsDedupe();
    expect(toAnalyticsEvent('checkoutComplete', event('o1'))).toBeDefined();
  });
  it('evicts the oldest order id beyond 500', () => {
    for (let i = 0; i < 501; i++) toAnalyticsEvent('checkoutComplete', event(`o${i}`));
    expect(toAnalyticsEvent('checkoutComplete', event('o0'))).toBeDefined(); // evicted, re-added (evicts o1)
    expect(toAnalyticsEvent('checkoutComplete', event('o500'))).toBeUndefined(); // still remembered
  });
  it('never throws on malformed events', () => {
    expect(toAnalyticsEvent('checkoutStart', null as unknown as CheckoutEvent)).toBeUndefined();
    expect(toAnalyticsEvent('checkoutComplete', {} as CheckoutEvent)).toBeUndefined();
    expect(toAnalyticsEvent('checkoutStart', { checkout: {} } as CheckoutEvent)?.params).toMatchObject({
      currency: '',
      value: 0,
      items: [],
    });
    expect(toAnalyticsEvent('other' as 'checkoutStart', event())).toBeUndefined();
  });
});
