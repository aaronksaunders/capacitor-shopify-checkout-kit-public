// Unit tests for `iterateCustomerOrders` (src/orders.ts): pages are chained with the previous
// `endCursor`, the options are reused, empty pages with `hasNextPage` are still followed, and a
// rejection ends the loop. The plugin is a stub. Run: npm test (or npx vitest run src/__tests__/orders.test.ts).
import { describe, expect, it, vi } from 'vitest';

import type { CustomerOrderPage, CustomerOrdersOptions } from '../definitions';
import { iterateCustomerOrders } from '../orders';

/** A page with the given number of orders and cursor state. */
function page(count: number, endCursor?: string): CustomerOrderPage {
  return {
    orders: Array.from({ length: count }, (_, i) => ({
      id: `gid://shopify/Order/${i}`,
      name: `#${1000 + i}`,
      processedAt: '2026-06-30T12:00:00Z',
      total: { amount: '10.00', currencyCode: 'USD' },
      status: 'fulfilled' as const,
      cancelled: false,
      statusPageUrl: 'https://example.com/status',
    })),
    hasNextPage: endCursor !== undefined,
    endCursor,
  };
}

describe('iterateCustomerOrders', () => {
  it('chains pages with the previous endCursor and keeps the options', async () => {
    const getCustomerOrders = vi.fn<(o?: CustomerOrdersOptions) => Promise<CustomerOrderPage>>();
    getCustomerOrders.mockResolvedValueOnce(page(2, 'c1')).mockResolvedValueOnce(page(1));
    const seen: number[] = [];
    for await (const p of iterateCustomerOrders({ getCustomerOrders }, { first: 2, search: 'shirt' })) {
      seen.push(p.orders.length);
    }
    expect(seen).toEqual([2, 1]);
    expect(getCustomerOrders).toHaveBeenNthCalledWith(1, { first: 2, search: 'shirt', after: undefined });
    expect(getCustomerOrders).toHaveBeenNthCalledWith(2, { first: 2, search: 'shirt', after: 'c1' });
  });

  it('yields an empty page that still has a next page', async () => {
    const getCustomerOrders = vi.fn<(o?: CustomerOrdersOptions) => Promise<CustomerOrderPage>>();
    getCustomerOrders.mockResolvedValueOnce(page(0, 'c1')).mockResolvedValueOnce(page(3));
    const counts: number[] = [];
    for await (const p of iterateCustomerOrders({ getCustomerOrders })) counts.push(p.orders.length);
    expect(counts).toEqual([0, 3]);
  });

  it('starts at options.after and makes no request until iterated', async () => {
    const getCustomerOrders = vi.fn<(o?: CustomerOrdersOptions) => Promise<CustomerOrderPage>>();
    getCustomerOrders.mockResolvedValue(page(1));
    const iterator = iterateCustomerOrders({ getCustomerOrders }, { after: 'start' });
    expect(getCustomerOrders).not.toHaveBeenCalled();
    await iterator.next();
    expect(getCustomerOrders).toHaveBeenCalledWith({ after: 'start' });
  });

  it('throws the rejection from the loop and stops when the caller breaks out', async () => {
    const getCustomerOrders = vi.fn<(o?: CustomerOrdersOptions) => Promise<CustomerOrderPage>>();
    getCustomerOrders.mockResolvedValueOnce(page(1, 'c1')).mockRejectedValueOnce(new Error('SESSION_EXPIRED'));
    await expect(
      (async () => {
        for await (const _ of iterateCustomerOrders({ getCustomerOrders })) void _;
      })(),
    ).rejects.toThrow('SESSION_EXPIRED');

    getCustomerOrders.mockReset();
    getCustomerOrders.mockResolvedValue(page(1, 'more'));
    for await (const _ of iterateCustomerOrders({ getCustomerOrders })) {
      void _;
      break;
    }
    expect(getCustomerOrders).toHaveBeenCalledTimes(1);
  });
});
