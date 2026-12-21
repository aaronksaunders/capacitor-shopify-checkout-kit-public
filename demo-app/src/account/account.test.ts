// Unit tests for account.ts: `customerSession` shows a customer only while they are signed in to the app,
// signing out and "Not you?" forget the remembered sign-in email, so a shared device does not prefill the
// previous customer's address, biometric results become messages, and `customerScope` tells one customer's
// session from another's (and from signed out). The account package and checkout are mocked.
// Run: npm test (from demo-app).
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the account package's instance. */
const accounts = vi.hoisted(() => ({
  startAccounts: vi.fn(),
  stop: vi.fn(),
  signOut: vi.fn(),
  forgetThisDevice: vi.fn(),
  signInWithBiometrics: vi.fn(),
}));
vi.mock('./accounts', () => ({
  accounts,
  customerAccountSettings: { shopId: '1', clientId: 'c', storeDomain: 's.example', storefrontAccessToken: 't' },
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: {} }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => true } }));
vi.mock('../checkout/checkout', () => ({ pageLoaded: () => Promise.resolve() }));

import {
  accountState,
  customerScope,
  customerSession,
  forgetSignInEmail,
  forgetThisDevice,
  initAccount,
  lastSignInEmail,
  onAccountsStarted,
  signInWithBiometric,
  signOut,
} from './account';
import { profileStore } from './profile';

/** A customer's profile, to see that it is dropped. */
const PROFILE = { id: 'a', displayName: 'Customer A', addresses: [], hasMoreAddresses: false };

beforeEach(() => {
  localStorage.clear();
  for (const method of Object.values(accounts)) method.mockReset().mockResolvedValue({ kind: 'signedOut' });
});

describe('forgetSignInEmail', () => {
  it('removes the remembered email', () => {
    localStorage.setItem('rl.lastSignInEmail', 'ada@example.com');
    expect(lastSignInEmail()).toBe('ada@example.com');
    forgetSignInEmail();
    expect(lastSignInEmail()).toBe('');
  });
});

describe('initAccount', () => {
  it('retries a refused setup, then draws each state: a customer only while signed in to the app', async () => {
    const started = vi.fn();
    onAccountsStarted(started);
    accounts.startAccounts.mockResolvedValueOnce({ kind: 'unavailable' });
    await expect(initAccount()).rejects.toThrow('could not be configured');
    expect(accounts.stop).toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();

    await initAccount();
    expect(started).toHaveBeenCalledTimes(1);
    const render = accounts.startAccounts.mock.lastCall![0];
    const session = { signedIn: true, customer: { id: 'a', email: 'ada@example.com' } };
    render({ kind: 'signedIn', session, biometricSignInOn: true, biometry: 'Face ID' }, { customerChanged: false });
    expect(customerSession.get()).toEqual(session);

    profileStore.set(PROFILE);
    render({ kind: 'biometricSignIn', biometry: 'Face ID' }, { customerChanged: true });
    expect(customerSession.get()).toEqual({ signedIn: false });
    expect(accountState.get().kind).toBe('biometricSignIn');
    expect(profileStore.get()).toBeUndefined();
  });
});

describe('signing out', () => {
  it.each([
    ['signOut', signOut, accounts.signOut],
    ['forgetThisDevice', forgetThisDevice, accounts.forgetThisDevice],
  ])('%s passes the cart on and forgets the email and profile', async (_name, run, method) => {
    localStorage.setItem('rl.lastSignInEmail', 'ada@example.com');
    profileStore.set(PROFILE);
    await run('gid://shopify/Cart/1');
    expect(method).toHaveBeenCalledWith('gid://shopify/Cart/1');
    expect(lastSignInEmail()).toBe('');
    expect(profileStore.get()).toBeUndefined();
  });
});

describe('signInWithBiometric', () => {
  it('says nothing for a sign-in or a closed prompt, and why for the others', async () => {
    for (const [result, title] of [
      ['signedIn', undefined],
      ['cancelled', undefined],
      ['failed', "That didn't work"],
      ['expired', 'Please sign in again'],
    ]) {
      accounts.signInWithBiometrics.mockResolvedValueOnce(result);
      expect((await signInWithBiometric())?.title).toBe(title);
    }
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
