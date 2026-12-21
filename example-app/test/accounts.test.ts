/**
 * src/accounts.ts: the settings the sample passes to `capacitor-shopify-biometric-sign-in` from `.env`, and the
 * options of an email sign-in. The package itself is replaced by a fake; its behaviour with the screens is in
 * main.test.ts. Run with `npm test` in example-app/.
 */
import { afterEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the package's factory. */
const create = vi.hoisted(() => vi.fn(() => ({})));
vi.mock('capacitor-shopify-biometric-sign-in', () => ({ createBiometricSignIn: create }));

/** Loads a fresh copy of the module with the given `.env` values. */
async function load(env: Record<string, string>) {
  vi.resetModules();
  create.mockClear();
  for (const [key, value] of Object.entries(env)) vi.stubEnv(key, value);
  return import('../src/accounts');
}

/** Every setting present. */
const FULL = {
  VITE_SHOPIFY_STORE_DOMAIN: 'shop.myshopify.com',
  VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN: 'token',
  VITE_SHOPIFY_CA_SHOP_ID: '123',
  VITE_SHOPIFY_CA_CLIENT_ID: 'client',
};

afterEach(() => vi.unstubAllEnvs());

describe('accounts', () => {
  it('passes the .env settings to the package', async () => {
    await load(FULL);
    expect(create).toHaveBeenCalledExactlyOnceWith({
      customerAccounts: {
        shopId: '123',
        clientId: 'client',
        storeDomain: 'shop.myshopify.com',
        storefrontAccessToken: 'token',
        apiVersion: '2026-10',
      },
    });
  });

  it('passes a placeholder from .env.example as not set', async () => {
    await load({ ...FULL, VITE_SHOPIFY_CA_CLIENT_ID: 'your-customer-account-client-id' });
    expect(create).toHaveBeenCalledWith({ customerAccounts: expect.objectContaining({ clientId: '' }) });
  });

  it('gives an email hint and the device language, leaving out invalid ones', async () => {
    const { signInOptions } = await load(FULL);
    expect(signInOptions(' ada@example.com ', 'fr-CA')).toEqual({ loginHint: 'ada@example.com', locale: 'fr-CA' });
    // Not even `loginHint: undefined`, which would replace the email the package prefills.
    expect(signInOptions('not an email', 'en_US')).toStrictEqual({});
  });
});
