// Unit tests for addresses.ts: the Saved addresses screen's logic (default first, which actions each row
// allows, the plugin calls and the wording of a failure). The plugin is mocked.
// Run: npm test (from demo-app).
import type { CustomerProfile } from 'capacitor-shopify-checkout-kit';
import { describe, expect, it, vi } from 'vitest';

/** Stand-ins for the plugin's address methods. */
const { deleteCustomerAddress, setDefaultCustomerAddress } = vi.hoisted(() => ({
  deleteCustomerAddress: vi.fn(),
  setDefaultCustomerAddress: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({
  ShopifyCheckoutKit: { deleteCustomerAddress, setDefaultCustomerAddress },
}));
/** Reads go straight through; the package's own guard is tested in packages/biometric-sign-in. */
vi.mock('./accounts', () => ({ accounts: { customerRead: (read: () => unknown) => read() } }));

import {
  addressActions,
  deleteConfirmTitle,
  describeAddressError,
  limitNote,
  makeDefault,
  orderedAddresses,
  removeAddress,
} from './addresses';
import { profileStore } from './profile';

/** A profile with three saved addresses, the second of them the default. */
function profile(overrides: Partial<CustomerProfile> = {}): CustomerProfile {
  const addresses = [{ id: 'a1' }, { id: 'a2' }, { id: 'a3' }];
  return {
    id: 'c1',
    displayName: 'Ada',
    addresses,
    defaultAddress: addresses[1],
    hasMoreAddresses: false,
    ...overrides,
  } as CustomerProfile;
}

describe('orderedAddresses', () => {
  it('puts the default first and keeps the others in order', () => {
    expect(orderedAddresses(profile()).map((a) => a.id)).toEqual(['a2', 'a1', 'a3']);
  });

  it('keeps the list as it is without a default, and does not change the profile', () => {
    const noDefault = profile({ defaultAddress: undefined });
    expect(orderedAddresses(noDefault).map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
    const original = profile();
    orderedAddresses(original);
    expect(original.addresses.map((a) => a.id)).toEqual(['a1', 'a2', 'a3']);
  });
});

describe('addressActions', () => {
  it('lets a non-default address be made default or deleted', () => {
    expect(addressActions(profile(), 'a1')).toEqual({ isDefault: false, canMakeDefault: true, canDelete: true });
  });

  it('blocks deleting the default and says why', () => {
    expect(addressActions(profile(), 'a2')).toEqual({
      isDefault: true,
      canMakeDefault: false,
      canDelete: false,
      deleteHint: 'Choose another default first',
    });
  });
});

describe('limitNote', () => {
  it('says the list was cut only when the plugin reports more addresses', () => {
    expect(limitNote(profile({ hasMoreAddresses: true }))).toBe('Showing the first 20');
    expect(limitNote(profile())).toBeUndefined();
  });
});

describe('the plugin calls', () => {
  it('deletes by id, returns the refreshed profile and shares it with the Settings card', async () => {
    const refreshed = profile({ addresses: [] });
    deleteCustomerAddress.mockResolvedValueOnce(refreshed);
    await expect(removeAddress('a1')).resolves.toBe(refreshed);
    expect(deleteCustomerAddress).toHaveBeenCalledWith({ addressId: 'a1' });
    expect(profileStore.get()).toBe(refreshed);
  });

  it('sets the default by id, returns the refreshed profile and shares it with the Settings card', async () => {
    const refreshed = profile();
    setDefaultCustomerAddress.mockResolvedValueOnce(refreshed);
    await expect(makeDefault('a3')).resolves.toBe(refreshed);
    expect(setDefaultCustomerAddress).toHaveBeenCalledWith({ addressId: 'a3' });
    expect(profileStore.get()).toBe(refreshed);
  });
});

describe('describeAddressError', () => {
  it('words each reject code a shopper can meet', () => {
    expect(describeAddressError({ code: 'ADDRESS_NOT_FOUND' }).message).toMatch(/no longer|couldn't find/i);
    expect(describeAddressError({ code: 'DEFAULT_ADDRESS_DELETE' }).message).toMatch(/another default/i);
    expect(describeAddressError({ code: 'SESSION_EXPIRED' }).title).toBe('Please sign in');
    expect(describeAddressError({ code: 'NOT_SIGNED_IN' }).title).toBe('Please sign in');
    expect(describeAddressError({ code: 'REQUEST_FAILED' }).message).toMatch(/connection/i);
    expect(describeAddressError(new Error('boom')).message).toMatch(/try again/i);
  });
});

describe('deleteConfirmTitle', () => {
  it('names the street', () => {
    expect(deleteConfirmTitle({ id: 'a', address1: '1 Test Address One St', city: 'Omaha' })).toBe(
      'Delete 1 Test Address One St?',
    );
  });
  it('falls back to the name, then the city', () => {
    expect(deleteConfirmTitle({ id: 'a', firstName: 'Ada', lastName: 'Lovelace', city: 'Omaha' })).toBe(
      'Delete Ada Lovelace?',
    );
    expect(deleteConfirmTitle({ id: 'a', city: 'Omaha' })).toBe('Delete the address in Omaha?');
  });
  it('uses the plain question when nothing identifies it', () => {
    expect(deleteConfirmTitle({ id: 'a' })).toBe('Delete this address?');
  });
});
