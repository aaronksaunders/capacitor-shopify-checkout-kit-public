// Unit tests for the order helpers in orders.ts: the options sent to the plugin, merging pages without
// duplicates, the "where is my order" lookup (a missing order is `null`, other failures still throw),
// the Orders screen's per-customer input (`screenFor`), labels (status, cancel reason, discount, payment, carrier event), the notes for lists cut short, dates and error messages. The plugin is mocked. Run: npm test (from demo-app).
import type { CustomerOrderDetail, CustomerOrderPage, CustomerOrderSummary } from 'capacitor-shopify-checkout-kit';
import { describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin's order methods. */
const { getCustomerOrders, getOrderTracking } = vi.hoisted(() => ({
  getCustomerOrders: vi.fn(),
  getOrderTracking: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: { getCustomerOrders, getOrderTracking } }));
/** Reads go straight through; the package's own guard is tested in packages/biometric-sign-in. */
vi.mock('./accounts', () => ({ accounts: { customerRead: (read: () => unknown) => read() } }));

import {
  DEFAULT_QUERY,
  ORDERS_PAGE_SIZE,
  appendPage,
  cancelReasonLabel,
  describeOrdersError,
  discountLabel,
  eventLabel,
  formatOrderDate,
  loadOrders,
  screenFor,
  orderStatusLabel,
  paymentStatusLabel,
  shipmentStatusLabel,
  truncationNotes,
  trackOrder,
} from './orders';

/** An order summary with the given number. */
function order(n: number): CustomerOrderSummary {
  return {
    id: `gid://shopify/Order/${n}`,
    name: `#${n}`,
    processedAt: '2026-06-30T12:00:00Z',
    total: { amount: '10.00', currencyCode: 'USD' },
    status: 'fulfilled',
    cancelled: false,
    statusPageUrl: `https://shop.example/status/${n}`,
  };
}

/** A page of the given orders. */
function page(orders: CustomerOrderSummary[], endCursor?: string): CustomerOrderPage {
  return { orders, hasNextPage: endCursor !== undefined, endCursor };
}

describe('loadOrders', () => {
  it('sends the page size, sort, cursor and a trimmed search', async () => {
    getCustomerOrders.mockResolvedValue(page([]));
    await loadOrders({ search: '  shirt ', sortBy: 'total', reverse: false }, 'c1');
    expect(getCustomerOrders).toHaveBeenCalledWith({
      first: ORDERS_PAGE_SIZE,
      after: 'c1',
      sortBy: 'total',
      reverse: false,
      search: 'shirt',
    });
  });

  it('leaves the search out when it is blank', async () => {
    getCustomerOrders.mockResolvedValue(page([]));
    await loadOrders({ ...DEFAULT_QUERY, search: '   ' });
    expect(getCustomerOrders.mock.lastCall?.[0].search).toBeUndefined();
  });
});

describe('appendPage', () => {
  it('starts a list and then adds later pages, skipping orders already shown', () => {
    const first = appendPage(undefined, page([order(1), order(2)], 'c1'));
    expect(first).toEqual({ orders: [order(1), order(2)], hasNextPage: true, endCursor: 'c1' });
    const second = appendPage(first, page([order(2), order(3)]));
    expect(second.orders.map((o) => o.name)).toEqual(['#1', '#2', '#3']);
    expect(second.hasNextPage).toBe(false);
    expect(second.endCursor).toBeUndefined();
  });
});

describe('trackOrder', () => {
  it('resolves the tracking, null for a missing order, and rethrows anything else', async () => {
    const tracking = { orderId: 'gid://shopify/Order/1', name: '#1', status: 'fulfilled', fulfillments: [] };
    getOrderTracking.mockResolvedValueOnce(tracking);
    await expect(trackOrder('1')).resolves.toBe(tracking);
    getOrderTracking.mockRejectedValueOnce({ code: 'ORDER_NOT_FOUND' });
    await expect(trackOrder('2')).resolves.toBeNull();
    getOrderTracking.mockRejectedValueOnce({ code: 'REQUEST_FAILED' });
    await expect(trackOrder('3')).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
  });
});

describe('labels, dates and errors', () => {
  it('label every status, including unknown ones', () => {
    expect(orderStatusLabel('fulfilled')).toBe('Shipped');
    expect(orderStatusLabel('unknown')).toBe('Processing');
    expect(shipmentStatusLabel('pending')).toBe('Waiting for the carrier');
    expect(shipmentStatusLabel('inTransit')).toBe('On its way');
    expect(shipmentStatusLabel('unknown')).toBe('Shipped');
  });

  it('formats a date and shows an unreadable one as it came', () => {
    expect(formatOrderDate('2026-06-30T12:00:00Z', 'en-US')).toBe('Jun 30, 2026');
    expect(formatOrderDate('soon')).toBe('soon');
  });

  it('asks an expired session to sign in and never shows raw error text', () => {
    expect(describeOrdersError({ code: 'SESSION_EXPIRED' }).title).toBe('Please sign in');
    expect(describeOrdersError({ code: 'ORDER_NOT_FOUND' }).title).toBe('Order not found');
    expect(describeOrdersError(new Error('GraphQL error: secret')).message).not.toContain('secret');
  });
});

describe('labels for the detail fields', () => {
  it('words the cancel reason, with a fallback for ones Shopify adds later', () => {
    expect(cancelReasonLabel('inventory')).toBe('Out of stock');
    expect(cancelReasonLabel('customer')).toBe('Cancelled at your request');
    expect(cancelReasonLabel('other')).toBe('Cancelled');
  });

  it('words a discount by how it was applied', () => {
    expect(discountLabel({ kind: 'code', title: 'WELCOME10' })).toBe('Code WELCOME10');
    expect(discountLabel({ kind: 'automatic', title: 'Summer sale' })).toBe('Summer sale');
    expect(discountLabel({ kind: 'manual', title: 'Loyalty' })).toBe('Loyalty');
  });

  it('words the payment status and shows an unknown one readably', () => {
    expect(paymentStatusLabel('paid')).toBe('Paid');
    expect(paymentStatusLabel('partiallyPaid')).toBe('Partly paid');
    expect(paymentStatusLabel('partiallyRefunded')).toBe('Partly refunded');
    expect(paymentStatusLabel('someNewStatus')).toBe('Some new status');
    expect(paymentStatusLabel(undefined)).toBe('');
  });

  it('words each carrier event, with a fallback', () => {
    expect(eventLabel('outForDelivery')).toBe('Out for delivery');
    expect(eventLabel('labelPurchased')).toBe('Label created');
    expect(eventLabel('unknown')).toBe('Update');
  });
});

describe('truncationNotes', () => {
  /** The flags of an order, the rest being irrelevant here. */
  const flags = (more: Partial<Pick<CustomerOrderDetail, 'hasMoreLineItems' | 'hasMoreFulfillments'>>) =>
    ({ hasMoreLineItems: false, hasMoreFulfillments: false, ...more }) as CustomerOrderDetail;

  it('says nothing when everything is shown', () => {
    expect(truncationNotes(flags({}))).toEqual([]);
  });

  it('points to the status page when items or shipments are cut off', () => {
    expect(truncationNotes(flags({ hasMoreLineItems: true }))).toEqual([
      'Some items are not shown. Open the order status page to see them all.',
    ]);
    expect(truncationNotes(flags({ hasMoreLineItems: true, hasMoreFulfillments: true }))).toHaveLength(2);
  });
});

describe('screenFor', () => {
  const alice = {
    scope: 'customer:1',
    query: { search: 'secret-gift-for-bob', sortBy: 'total' as const, reverse: false },
    sort: 'lowest',
    number: '1042',
    lookupMessage: 'No order 1042 on your account.',
  };

  it('keeps what a customer typed while that customer is signed in', () => {
    expect(screenFor(alice, 'customer:1')).toBe(alice);
  });

  it('gives the next customer, or nobody, a blank screen with none of the previous input', () => {
    for (const scope of ['customer:2', 'signed-out']) {
      expect(screenFor(alice, scope)).toEqual({
        scope,
        query: DEFAULT_QUERY,
        sort: 'newest',
        number: '',
        lookupMessage: null,
      });
    }
  });

  it('starts blank when nothing was typed yet', () => {
    expect(screenFor(undefined, 'customer:1').query).toBe(DEFAULT_QUERY);
  });
});
