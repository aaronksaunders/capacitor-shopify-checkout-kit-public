/**
 * The sample app's order helpers in src/orders.ts, with a fake plugin: accounts are configured once
 * (and again after a failure), missing `.env` settings reject without calling the plugin, and
 * `ordersPage` continues from the previous cursor with the same search (and `resetOrdersPage` drops it), `signInWithHint` sends an email hint and
 * the locale only when valid, `customerProfile` reads the profile and `firstOrderDetail` opens the newest order. Run with `npm test` in example-app/.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin. */
const plugin = vi.hoisted(() => ({
  configureCustomerAccounts: vi.fn(),
  getCustomerOrders: vi.fn(),
  getCustomerOrder: vi.fn(),
  getCustomerProfile: vi.fn(),
  signInCustomer: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));

/** Loads a fresh copy of the module with the given `.env` values. */
async function load(env: Record<string, string>) {
  vi.resetModules();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import('../src/orders');
}

/** Every setting present. */
const FULL = {
  VITE_SHOPIFY_STORE_DOMAIN: 'shop.myshopify.com',
  VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN: 'token',
  VITE_SHOPIFY_CA_SHOP_ID: '123',
  VITE_SHOPIFY_CA_CLIENT_ID: 'client',
};

describe('orders helpers', () => {
  beforeEach(() => {
    vi.unstubAllEnvs();
    plugin.configureCustomerAccounts.mockReset().mockResolvedValue({ signedIn: false });
    plugin.getCustomerOrders.mockReset();
    plugin.getCustomerOrder.mockReset();
    plugin.getCustomerProfile.mockReset();
    plugin.signInCustomer.mockReset();
  });

  it('rejects without calling the plugin when a setting is missing', async () => {
    const orders = await load({ ...FULL, VITE_SHOPIFY_CA_CLIENT_ID: 'your-customer-account-client-id' });
    expect(orders.accountsConfigured).toBe(false);
    await expect(orders.ensureAccounts()).rejects.toThrow('VITE_SHOPIFY_CA_SHOP_ID');
    expect(plugin.configureCustomerAccounts).not.toHaveBeenCalled();
  });

  it('configures once, and again after a failure', async () => {
    const orders = await load(FULL);
    plugin.configureCustomerAccounts.mockRejectedValueOnce(new Error('boom'));
    await expect(orders.ensureAccounts()).rejects.toThrow('boom');
    await orders.ensureAccounts();
    await orders.ensureAccounts();
    expect(plugin.configureCustomerAccounts).toHaveBeenCalledTimes(2);
    expect(plugin.configureCustomerAccounts.mock.lastCall?.[0]).toMatchObject({ shopId: '123', clientId: 'client' });
  });

  it('continues from the previous cursor with a trimmed search', async () => {
    const orders = await load(FULL);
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
    const orders = await load(FULL);
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: false });
    await orders.ordersPage('', false);
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('forgets the cursor after resetOrdersPage, so another customer cannot reuse it', async () => {
    const orders = await load(FULL);
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: true, endCursor: 'first-customer' });
    await orders.ordersPage('', false);
    orders.resetOrdersPage();
    await expect(orders.ordersPage('', true)).rejects.toThrow('No next page');
    expect(plugin.getCustomerOrders).toHaveBeenCalledTimes(1);
  });

  it('drops a page still loading when the session ends, storing no cursor and returning nothing', async () => {
    const orders = await load(FULL);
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

  it('signs in with an email hint and the device language, leaving out invalid ones', async () => {
    const orders = await load(FULL);
    plugin.signInCustomer.mockResolvedValue({ signedIn: true });
    await orders.signInWithHint(' ada@example.com ', 'fr-CA');
    expect(plugin.signInCustomer).toHaveBeenLastCalledWith({ loginHint: 'ada@example.com', locale: 'fr-CA' });
    await orders.signInWithHint('not an email', 'en_US');
    expect(plugin.signInCustomer).toHaveBeenLastCalledWith({});
  });

  it('reads the profile after configuring accounts', async () => {
    const orders = await load(FULL);
    const profile = { id: 'c1', displayName: 'Ada', addresses: [], hasMoreAddresses: false };
    plugin.getCustomerProfile.mockResolvedValue(profile);
    await expect(orders.customerProfile()).resolves.toBe(profile);
    expect(plugin.configureCustomerAccounts).toHaveBeenCalledTimes(1);
  });

  it('opens the newest order in full, and rejects when there is none', async () => {
    const orders = await load(FULL);
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [{ id: 'gid://shopify/Order/1' }], hasNextPage: false });
    plugin.getCustomerOrder.mockResolvedValueOnce({ id: 'gid://shopify/Order/1', refunds: [] });
    await expect(orders.firstOrderDetail()).resolves.toMatchObject({ refunds: [] });
    expect(plugin.getCustomerOrder).toHaveBeenCalledWith({ orderId: 'gid://shopify/Order/1' });
    plugin.getCustomerOrders.mockResolvedValueOnce({ orders: [], hasNextPage: false });
    await expect(orders.firstOrderDetail()).rejects.toThrow('no orders');
  });
});
