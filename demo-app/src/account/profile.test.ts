// Unit tests for profile.ts: the sign-in options (presentation, an email hint taken from the last
// signed-in email, a locale only when it is a valid tag), the profile read and the address lines.
// The plugin is mocked. Run: npm test (from demo-app).
import type { CustomerProfile } from 'capacitor-shopify-checkout-kit';
import { describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin's profile method. */
const { getCustomerProfile } = vi.hoisted(() => ({ getCustomerProfile: vi.fn() }));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: { getCustomerProfile } }));
/** Reads go straight through; the package's own guard is tested in packages/biometric-sign-in. */
vi.mock('./accounts', () => ({ accounts: { customerRead: (read: () => unknown) => read() } }));

import {
  addressLines,
  loadProfile,
  profileStore,
  resetProfile,
  signInOptions,
  storeWrite,
  validLocale,
} from './profile';

describe('validLocale', () => {
  it('keeps a language tag and drops anything the plugin would reject', () => {
    expect(validLocale('fr-CA')).toBe('fr-CA');
    expect(validLocale('en')).toBe('en');
    expect(validLocale('en_US')).toBeUndefined();
    expect(validLocale('')).toBeUndefined();
    expect(validLocale(undefined)).toBeUndefined();
  });
});

describe('signInOptions', () => {
  it('sends the presentation, a plausible email as loginHint and a valid locale', () => {
    expect(signInOptions('embedded', 'ada@example.com', 'fr-CA')).toEqual({
      presentation: 'embedded',
      loginHint: 'ada@example.com',
      locale: 'fr-CA',
    });
  });

  it('leaves out a hint without @ and an invalid locale', () => {
    expect(signInOptions('embedded', 'ada', 'en_US')).toEqual({ presentation: 'embedded' });
    expect(signInOptions('system')).toEqual({ presentation: 'system' });
    expect(signInOptions('embedded', 'a b@c.com')).toEqual({ presentation: 'embedded' });
    expect(signInOptions('embedded', `${'a'.repeat(250)}@c.com`)).toEqual({ presentation: 'embedded' });
  });
});

describe('loadProfile', () => {
  it('returns the plugin profile', async () => {
    const profile = { id: 'gid://shopify/Customer/1', displayName: 'Ada', addresses: [], hasMoreAddresses: false };
    getCustomerProfile.mockResolvedValueOnce(profile);
    await expect(loadProfile()).resolves.toBe(profile);
    expect(profileStore.get()).toBe(profile);
  });
});

/** A minimal profile with the given display name. */
const named = (displayName: string) =>
  ({ id: displayName, displayName, addresses: [], hasMoreAddresses: false }) as unknown as CustomerProfile;

/** A promise of a profile that the test settles by hand, to control when a read or write finishes. */
function deferred(): { promise: Promise<CustomerProfile>; finish: (value: CustomerProfile) => void } {
  const settle: { finish: (value: CustomerProfile) => void } = { finish: () => undefined };
  const promise = new Promise<CustomerProfile>((resolve) => (settle.finish = resolve));
  return { promise, finish: (value) => settle.finish(value) };
}

describe('profile store across customers and writes', () => {
  it('resetProfile empties the store, and a load that started before it cannot refill it', async () => {
    const { promise, finish } = deferred();
    getCustomerProfile.mockReturnValueOnce(promise);
    const pending = loadProfile();
    resetProfile();
    finish(named('Customer A'));
    await pending;
    expect(profileStore.get()).toBeUndefined();
  });

  it('a load that was already in flight when a write finished does not overwrite the write', async () => {
    resetProfile();
    const { promise, finish } = deferred();
    getCustomerProfile.mockReturnValueOnce(promise);
    const pending = loadProfile();
    await storeWrite(Promise.resolve(named('after write')));
    finish(named('older read'));
    await pending;
    expect(profileStore.get()?.displayName).toBe('after write');
  });

  it('a load that starts after a write is stored', async () => {
    resetProfile();
    await storeWrite(Promise.resolve(named('after write')));
    getCustomerProfile.mockResolvedValueOnce(named('fresh read'));
    await loadProfile();
    expect(profileStore.get()?.displayName).toBe('fresh read');
  });

  it('a write that finishes after sign-out is not stored', async () => {
    resetProfile();
    const { promise, finish } = deferred();
    const write = storeWrite(promise);
    resetProfile();
    finish(named('Customer A'));
    await write;
    expect(profileStore.get()).toBeUndefined();
  });
});

describe('addressLines', () => {
  it('lists name, street, city line and country, skipping what is missing', () => {
    expect(
      addressLines({
        firstName: 'Ada',
        lastName: 'L',
        address1: '1 Main',
        city: 'Des Moines',
        zoneCode: 'IA',
        zip: '50309',
        country: 'United States',
      }),
    ).toEqual(['Ada L', '1 Main', 'Des Moines IA 50309', 'United States']);
    expect(addressLines({ name: 'Bo', address1: '2 Side', address2: 'Apt 3', province: 'Ontario' })).toEqual([
      'Bo',
      '2 Side',
      'Apt 3',
      'Ontario',
    ]);
    expect(addressLines({})).toEqual([]);
  });
});
