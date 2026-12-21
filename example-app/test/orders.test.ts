/**
 * The sample app's order helpers in src/orders.ts, with a fake plugin: `ordersPage` continues from the previous
 * cursor with the same search (and `resetOrdersPage` drops it), `customerProfile` reads the profile and
 * `firstOrderDetail` opens the newest order. Run with `npm test` in example-app/.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin. */
const plugin = vi.hoisted(() => ({
  getCustomerOrders: vi.fn(),
  getCustomerOrder: vi.fn(),
  getCustomerProfile: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));

/** Loads a fresh copy of the module, so no cursor is left over. */
async function load() {
  vi.resetModules();
  return import('../src/orders');
}

describe('orders helpers', () => {
  beforeEach(() => {
    plugin.getCustomerOrders.mockReset();
    plugin.getCustomerOrder.mockReset();
    plugin.getCustomerProfile.mockReset();
  });

  it('continues from the previous cursor with a trimmed search', async () => {
    const orders = await load();
    plugin.getCustomerOrders
      .mockResolvedValueOnce({ orders: [], hasNextPage: true, endCursor: 'c1' })
      .mockResolvedValueOnce({ orders: [], hasNextPage: false });
    await orders.ordersPage(' shirt ', false);
    // The search box changed meanwhile; the next page still uses the search its cursor belongs to.
    await orders.ordersPage('hat', true);
    expect(plugin.getCustomerOrders).toHaveBeenNthCalledWith(1, { first: 5, search: 'shirt', after: undefined });
    expect(plugin.getCustomerOrders).toHaveBeenNthCalledWith(2, { first: 5, search: 'shirt', after: 'c1' });
  });

  it('rejects "next page" before any page was read and after the last one', async () => {
    const orders = await load();
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: false });
    await orders.ordersPage('', false);
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('forgets the cursor after resetOrdersPage, so another customer cannot reuse it', async () => {
    const orders = await load();
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: true, endCursor: 'first-customer' });
    await orders.ordersPage('', false);
    orders.resetOrdersPage();
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('drops a page still loading when the session ends, storing no cursor and returning nothing', async () => {
    const orders = await load();
    let answer!: (page: unknown) => void;
    plugin.getCustomerOrders.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    const pending = orders.ordersPage('', false);
    await vi.waitFor(() => expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1));
    orders.resetOrdersPage();
    answer({ orders: [], hasNextPage: true, endCursor: 'A-cursor' });

    await expect(pending).rejects.toThrow('customer changed');
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('reads the profile', async () => {
    const orders = await load();
    const profile = { id: 'c1', displayName: 'Ada', addresses: [], hasMoreAddresses: false };
    plugin.getCustomerProfile.mockResolvedValue(profile);
    await expect(orders.customerProfile()).resolves.toBe(profile);
  });

  it('opens the newest order in full, and rejects when there is none', async () => {
    const orders = await load();
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [{ id: 'gid://shopify/Order/1' }], hasNextPage: false });
    plugin.getCustomerOrder.mockResolvedValueOnce({ id: 'gid://shopify/Order/1', refunds: [] });
    await expect(orders.firstOrderDetail()).resolves.toMatchObject({ refunds: [] });
    expect(plugin.getCustomerOrder).toHaveBeenCalledWith({ orderId: 'gid://shopify/Order/1' });
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: false });
    await expect(orders.firstOrderDetail()).rejects.toThrow('no orders');
  });
});
