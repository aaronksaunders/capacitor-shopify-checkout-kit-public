// Unit tests for account.ts: signing out forgets the remembered sign-in email, so a shared device
// does not prefill the previous customer's address, and `customerScope` tells one customer's session
// from another's (and from signed out) so screens can drop the previous customer's data. The plugin and checkout are mocked.
// Run: npm test (from demo-app).
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin's sign-out. */
const { signOutCustomer } = vi.hoisted(() => ({ signOutCustomer: vi.fn() }));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: { signOutCustomer } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock('../checkout/checkout', () => ({ pageLoaded: () => Promise.resolve() }));

import { customerScope, forgetSignInEmail, lastSignInEmail, signOut } from './account';
import { profileStore } from './profile';

describe('forgetSignInEmail', () => {
  beforeEach(() => localStorage.clear());

  it('removes the remembered email', () => {
    localStorage.setItem('rl.lastSignInEmail', 'ada@example.com');
    expect(lastSignInEmail()).toBe('ada@example.com');
    forgetSignInEmail();
    expect(lastSignInEmail()).toBe('');
  });
});

describe('signOut', () => {
  it("forgets the previous customer's profile so the next person never sees it", async () => {
    signOutCustomer.mockResolvedValueOnce(undefined);
    profileStore.set({ id: 'a', displayName: 'Customer A', addresses: [], hasMoreAddresses: false });
    await signOut('gid://shopify/Cart/1');
    expect(profileStore.get()).toBeUndefined();
  });
});

describe('customerScope', () => {
  it('is signed-out for no session and for a signed-out one', () => {
    expect(customerScope(null)).toBe('signed-out');
    expect(customerScope(undefined)).toBe('signed-out');
    expect(customerScope({ signedIn: false })).toBe('signed-out');
  });

  it('differs between customers, so a screen can tell A from B', () => {
    const a = customerScope({ signedIn: true, customer: { id: 'gid://shopify/Customer/1' } });
    const b = customerScope({ signedIn: true, customer: { id: 'gid://shopify/Customer/2' } });
    expect(a).not.toBe(b);
    expect(a).not.toBe('signed-out');
  });

  it('stays the same across a token refresh of one customer', () => {
    const customer = { id: 'gid://shopify/Customer/1' };
    expect(customerScope({ signedIn: true, customer, expiresAt: 1 })).toBe(
      customerScope({ signedIn: true, customer, expiresAt: 2 }),
    );
  });

  it('never calls a signed-in session without a customer signed out', () => {
    expect(customerScope({ signedIn: true })).toBe('customer:unknown');
  });
});
