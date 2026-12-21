/**
 * The sample app's one `BiometricSignIn` from `capacitor-shopify-biometric-sign-in` (its README says what each
 * method does), with the store settings from `.env`. main.ts starts it and draws the screens. Tested in
 * test/accounts.test.ts and, with the screens, in test/main.test.ts (`npm test` in example-app/).
 *
 * The plugin keeps the customer's Shopify session in the Keychain or Keystore and answers its customer
 * methods while it holds one, also when the app shows "signed out". So the app reads customer data only
 * through `accounts.customerRead`, and opens checkout only through `accounts.present`.
 *
 * Platform: iOS and Android. On the web accounts are `unavailable`.
 */
import { createBiometricSignIn } from 'capacitor-shopify-biometric-sign-in';
import type { SignInCustomerOptions } from 'capacitor-shopify-checkout-kit';

import { STOREFRONT_API_VERSION, storeDomain } from './storefront';

/** Values from `.env.example`, treated as not set. */
const PLACEHOLDERS = ['your-shop-id', 'your-customer-account-client-id', 'your-storefront-access-token'];

/** The trimmed `.env` value, or `''` when missing or still the placeholder. */
function setting(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return PLACEHOLDERS.includes(trimmed) ? '' : trimmed;
}

/**
 * Make one per app. A missing setting makes `startAccounts` reject `INVALID_OPTIONS`, naming it. All four
 * values are public identifiers.
 */
export const accounts = createBiometricSignIn({
  customerAccounts: {
    shopId: setting(import.meta.env.VITE_SHOPIFY_CA_SHOP_ID),
    clientId: setting(import.meta.env.VITE_SHOPIFY_CA_CLIENT_ID),
    storeDomain,
    storefrontAccessToken: setting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN),
    apiVersion: STOREFRONT_API_VERSION,
  },
});

/** A BCP 47 language tag the plugin accepts, such as `fr` or `fr-CA`. */
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/**
 * Options for `signInWithEmail`. `email` (trimmed) prefills Shopify's page when it looks like an address;
 * `locale` sets the page's language when it is a valid tag. An invalid value is left out: the plugin rejects
 * it with `INVALID_OPTIONS`, and an empty `loginHint` would replace the saved email the package prefills.
 */
export function signInOptions(email: string, locale?: string): SignInCustomerOptions {
  const hint = email.trim();
  return {
    ...(hint.includes('@') && hint.length <= 254 && !/\s/.test(hint) ? { loginHint: hint } : {}),
    ...(locale && LOCALE.test(locale) ? { locale } : {}),
  };
}
