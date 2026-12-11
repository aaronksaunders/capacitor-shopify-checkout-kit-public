// Unit tests for the analytics reporting (analytics.ts): begin_checkout on start, purchase once per
// order, and a throwing sink not escaping. Run: npx vitest run src/checkout/analytics.test.ts
import type { CheckoutEvent } from 'capacitor-shopify-checkout-kit';
import { resetAnalyticsDedupe } from 'capacitor-shopify-checkout-kit/analytics';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { trackCheckout } from './analytics';

/** A checkout event for `orderId` (none when omitted) with one 19.99 USD line. */
function event(orderId?: string): CheckoutEvent {
  return {
    checkout: {
      id: 'c',
      status: orderId ? 'completed' : 'incomplete',
      currency: 'USD',
      line_items: [
        {
          id: 'li',
          item: { id: 'v1', title: 'Board', price: 1999 },
          quantity: 1,
          totals: [{ type: 'total', amount: 1999 }],
        },
      ],
      totals: [{ type: 'total', amount: 1999 }],
      links: [],
      order: orderId ? { id: orderId, permalink_url: 'https://shop.example/o' } : undefined,
    },
  };
}

describe('trackCheckout', () => {
  let info: ReturnType<typeof vi.spyOn>;
  beforeEach(() => {
    resetAnalyticsDedupe();
    info = vi.spyOn(console, 'info').mockImplementation(() => undefined);
  });
  afterEach(() => vi.restoreAllMocks());

  it('reports begin_checkout with the total in major units', () => {
    trackCheckout('checkoutStart', event());
    expect(info).toHaveBeenCalledWith('[analytics]', 'begin_checkout', expect.objectContaining({ value: 19.99 }));
  });

  it('reports a purchase once per order', () => {
    trackCheckout('checkoutComplete', event('gid://shopify/Order/1'));
    trackCheckout('checkoutComplete', event('gid://shopify/Order/1'));
    expect(info).toHaveBeenCalledTimes(1);
    expect(info).toHaveBeenCalledWith(
      '[analytics]',
      'purchase',
      expect.objectContaining({ transaction_id: 'gid://shopify/Order/1' }),
    );
  });

  it('does not throw when the sink fails', () => {
    info.mockImplementation(() => {
      throw new Error('vendor down');
    });
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    expect(() => trackCheckout('checkoutStart', event())).not.toThrow();
    expect(error).toHaveBeenCalled();
  });
});
