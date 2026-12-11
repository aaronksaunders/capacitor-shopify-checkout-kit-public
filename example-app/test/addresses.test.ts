/**
 * The sample app's saved-address helpers in src/addresses.ts, with a fake plugin: listing reads the profile,
 * "make second default" picks the second saved address and fails clearly with fewer than two, and "delete
 * last" removes the last address that is not the default (and refuses when only the default is left).
 * Run with `npm test` in example-app/.
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin. */
const plugin = vi.hoisted(() => ({
  getCustomerProfile: vi.fn(),
  deleteCustomerAddress: vi.fn(),
  setDefaultCustomerAddress: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));
vi.mock('../src/orders', () => ({ ensureAccounts: vi.fn().mockResolvedValue(undefined) }));

import { deleteLastAddress, listAddresses, makeSecondDefault } from '../src/addresses';

/** A profile whose saved addresses have the given ids; the first is the default. */
function profileWith(ids: string[]) {
  const addresses = ids.map((id) => ({ id }));
  return { id: 'c1', displayName: 'Ada', addresses, defaultAddress: addresses[0], hasMoreAddresses: false };
}

describe('address helpers', () => {
  beforeEach(() => {
    plugin.getCustomerProfile.mockReset();
    plugin.deleteCustomerAddress.mockReset();
    plugin.setDefaultCustomerAddress.mockReset();
  });

  it('lists the saved addresses from the profile', async () => {
    const profile = profileWith(['a1', 'a2']);
    plugin.getCustomerProfile.mockResolvedValue(profile);
    await expect(listAddresses()).resolves.toBe(profile);
  });

  it('makes the second saved address the default', async () => {
    plugin.getCustomerProfile.mockResolvedValue(profileWith(['a1', 'a2', 'a3']));
    const refreshed = profileWith(['a2', 'a1', 'a3']);
    plugin.setDefaultCustomerAddress.mockResolvedValue(refreshed);
    await expect(makeSecondDefault()).resolves.toBe(refreshed);
    expect(plugin.setDefaultCustomerAddress).toHaveBeenCalledWith({ addressId: 'a2' });
  });

  it('rejects clearly when there is no second address', async () => {
    plugin.getCustomerProfile.mockResolvedValue(profileWith(['a1']));
    await expect(makeSecondDefault()).rejects.toThrow(/at least two/i);
    expect(plugin.setDefaultCustomerAddress).not.toHaveBeenCalled();
  });

  it('deletes the last saved address that is not the default', async () => {
    plugin.getCustomerProfile.mockResolvedValue(profileWith(['a1', 'a2', 'a3']));
    const refreshed = profileWith(['a1', 'a2']);
    plugin.deleteCustomerAddress.mockResolvedValue(refreshed);
    await expect(deleteLastAddress()).resolves.toBe(refreshed);
    expect(plugin.deleteCustomerAddress).toHaveBeenCalledWith({ addressId: 'a3' });
  });

  it('never deletes the default: with only the default left it rejects', async () => {
    plugin.getCustomerProfile.mockResolvedValue(profileWith(['a1']));
    await expect(deleteLastAddress()).rejects.toThrow(/default/i);
    expect(plugin.deleteCustomerAddress).not.toHaveBeenCalled();
  });
});
