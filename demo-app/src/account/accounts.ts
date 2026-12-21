/**
 * The app's one `capacitor-shopify-biometric-sign-in` instance (packages/biometric-sign-in). It owns
 * the account state: who the plugin's Shopify session belongs to, and whether the app treats them as
 * signed in. Everything else reaches the customer through it (account.ts, checkout/accountCart.ts,
 * assistant/setup.ts).
 *
 * It is kept apart from account.ts so that the data modules (orders, profile, addresses) can read
 * through `accounts.customerRead` without the screen state that account.ts holds.
 *
 * The package calls the checkout plugin through `plugin` below. `dependencies` is meant for tests,
 * but it is also the only way to change the checkout URL of `checkOutCart` and `preloadCart`, which
 * the dev store password workaround has to do (`setCheckoutUrlTransform`).
 */
import { createBiometricSignIn } from 'capacitor-shopify-biometric-sign-in';
import type { BiometricSignInDependencies } from 'capacitor-shopify-biometric-sign-in';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import { STOREFRONT_API_VERSION, readSetting } from '../lib/storefront';

/** Customer account settings from `.env` / `.env.local`; an unset or placeholder value is `''`. */
export const customerAccountSettings = {
  shopId: readSetting(import.meta.env.VITE_SHOPIFY_CA_SHOP_ID),
  clientId: readSetting(import.meta.env.VITE_SHOPIFY_CA_CLIENT_ID),
  storeDomain: readSetting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN),
  storefrontAccessToken: readSetting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN),
};

/** Applied to every URL the package presents or preloads. */
let transformUrl: (url: string) => string = (url) => url;

/** Sets the change made to checkout URLs on their way to the plugin (services.ts). Must not throw. */
export function setCheckoutUrlTransform(transform: (url: string) => string): void {
  transformUrl = transform;
}

/**
 * The checkout plugin as the package sees it. Methods are passed on one by one because a Capacitor
 * plugin object cannot be spread.
 */
const plugin: NonNullable<BiometricSignInDependencies['plugin']> = {
  // The cast restores the overloads, which a forwarding function cannot express.
  addListener: ((...args: Parameters<typeof ShopifyCheckoutKit.addListener>) =>
    ShopifyCheckoutKit.addListener(...args)) as typeof ShopifyCheckoutKit.addListener,
  attachCustomerToCart: (options) => ShopifyCheckoutKit.attachCustomerToCart(options),
  clearPreload: () => ShopifyCheckoutKit.clearPreload(),
  configureCustomerAccounts: (options) => ShopifyCheckoutKit.configureCustomerAccounts(options),
  getCustomerProfile: () => ShopifyCheckoutKit.getCustomerProfile(),
  getCustomerSession: () => ShopifyCheckoutKit.getCustomerSession(),
  preload: (options) => ShopifyCheckoutKit.preload({ ...options, url: transformUrl(options.url) }),
  present: (options) => ShopifyCheckoutKit.present({ ...options, url: transformUrl(options.url) }),
  presentCart: (options) => ShopifyCheckoutKit.presentCart(options),
  signInCustomer: (options) => ShopifyCheckoutKit.signInCustomer(options),
  signOutCustomer: (options) => ShopifyCheckoutKit.signOutCustomer(options),
};

/** The app's one instance. account.ts starts it. */
export const accounts = createBiometricSignIn({
  customerAccounts: { ...customerAccountSettings, apiVersion: STOREFRONT_API_VERSION },
  prompts: {
    enable: { reason: 'Turn on biometric sign-in for Ridgeline', title: 'Ridgeline' },
    signIn: { reason: 'Sign in to your Ridgeline account', title: 'Ridgeline' },
  },
  dependencies: { plugin },
});
