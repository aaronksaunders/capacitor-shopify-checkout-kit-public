/**
 * The AI assistant of the `/assistant` screen: `capacitor-shopify-assistant` wired to this app. Its
 * cart is separate from Ridgeline's own (`services.cart`).
 *
 * Importing this module creates the assistant but makes no request and adds no listener; main.tsx
 * calls `start`.
 */
import { Preferences } from '@capacitor/preferences';
import { createAssistant, createSessionTokenSource } from 'capacitor-shopify-assistant';
import type { Assistant, AssistantClientConfig, KeyValueStorage } from 'capacitor-shopify-assistant';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import { accounts } from '../account/accounts';
import { rememberAssistantCart, sharedPendingCheckout } from '../checkout/pendingReport';
import {
  STOREFRONT_API_VERSION,
  normalizeDomain,
  readSetting,
  withDevStorePasswordWorkaround,
} from '../lib/storefront';
import { settings } from '../services';

/** The example URLs in `.env.example` and the README, treated as not set. */
const PLACEHOLDER_HOST = 'your-assistant-host';

/** `value` trimmed if it is an absolute `http(s)` URL that is not a placeholder, else `null`. */
function readUrl(value: string | undefined): string | null {
  const url = (value ?? '').trim();
  // The pattern refuses what `URL` would repair, such as `https:chat.example`.
  if (!/^https?:\/\//i.test(url)) return null;
  try {
    return new URL(url).hostname === PLACEHOLDER_HOST ? null : url;
  } catch {
    return null;
  }
}

/**
 * The assistant's URLs from `.env`, trimmed, or `null` unless both are absolute `http(s)` URLs.
 * URLs on the placeholder host `your-assistant-host` count as not set.
 */
export function readAssistantEnv(env: ImportMetaEnv): { endpoint: string; sessionUrl: string } | null {
  const endpoint = readUrl(env.VITE_ASSISTANT_ENDPOINT);
  const sessionUrl = readUrl(env.VITE_ASSISTANT_SESSION_URL);
  return endpoint && sessionUrl ? { endpoint, sessionUrl } : null;
}

/** `@capacitor/preferences` as the package's storage, where setting `null` removes the key. */
const storage: KeyValueStorage = {
  get: async (key) => (await Preferences.get({ key })).value,
  set: async (key, value) => {
    if (value === null) await Preferences.remove({ key });
    else await Preferences.set({ key, value });
  },
};

/**
 * The checkout plugin as the assistant sees it. Two methods differ so that the app and the assistant
 * both hear about a lost order and each knows whose it is (checkout/pendingReport.ts): `present` first
 * records the cart as the assistant's, and `checkPendingCheckout` is shared with the app's own check.
 * The customer methods answer for the app's sign-in (account/accounts.ts), not only Shopify's session:
 * signed out of the app means no session, no attach, and a `signedOut` event when it happens, so the
 * assistant forgets a cart that carries the customer. The others are passed on, one by one because a
 * Capacitor plugin object cannot be spread.
 */
const plugin: AssistantClientConfig['plugin'] = {
  present: async (options) => {
    if (options.cartId) await rememberAssistantCart(options.cartId);
    // Through the package, so the sign-out after time away leaves an open checkout alone.
    return accounts.present(options);
  },
  checkPendingCheckout: sharedPendingCheckout,
  // The customer counts only while signed in to the app: the plugin may keep their session behind a biometric.
  attachCustomerToCart: async (options) => {
    if (!accounts.isSignedIn()) throw Object.assign(new Error('Not signed in'), { code: 'NOT_SIGNED_IN' });
    return ShopifyCheckoutKit.attachCustomerToCart(options);
  },
  getCustomerSession: async () =>
    accounts.isSignedIn() ? ShopifyCheckoutKit.getCustomerSession() : { signedIn: false },
  configureStorefront: (options) => ShopifyCheckoutKit.configureStorefront(options),
  // The cast restores the overloads, which a forwarding function cannot express.
  addListener: (async (...args: Parameters<typeof ShopifyCheckoutKit.addListener>) => {
    const handle = await ShopifyCheckoutKit.addListener(...args);
    const [name, listener] = args as unknown as [string, (event: { signedIn: boolean; reason: string }) => void];
    if (name !== 'customerSessionChange') return handle;
    // A sign-out that keeps the Shopify session sends no plugin event, so say it here too.
    const stop = accounts.onAccountChange((_state, change) => {
      if (change.customerChanged) listener({ signedIn: false, reason: 'signedOut' });
    });
    return {
      remove: async () => {
        stop();
        await handle.remove();
      },
    };
  }) as typeof ShopifyCheckoutKit.addListener,
};

/** Everything the assistant needs from this build's `.env`, or `null` when a setting is missing. */
function readConfig() {
  const urls = readAssistantEnv(import.meta.env);
  const storeDomain = normalizeDomain(readSetting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN));
  const storefrontAccessToken = readSetting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN);
  if (!urls || !storeDomain || !storefrontAccessToken) return null;
  return { ...urls, storeDomain, storefrontAccessToken };
}

/** This build's settings, read once. */
const config = readConfig();

/** The assistant for this build's `.env`, or `null` when a setting is missing. */
function create(): Assistant | null {
  if (!config) return null;
  const { endpoint, sessionUrl, storeDomain, storefrontAccessToken } = config;
  return createAssistant({
    plugin,
    storefront: { storeDomain, storefrontAccessToken, apiVersion: STOREFRONT_API_VERSION },
    endpoint,
    // One source, which the chat screen's other server calls share through `Assistant.server`.
    getSessionToken: createSessionTokenSource({ url: sessionUrl }),
    storage,
    storageKeyPrefix: 'ridgeline.assistant',
    // The demo chat server serves many stores and needs to know which one.
    forwardedProps: { store: storeDomain },
    // Read at each checkout, so the Settings switch applies without a restart.
    transformCheckoutUrl: (url) => (settings.get().devStoreWorkaround ? withDevStorePasswordWorkaround(url) : url),
  });
}

/**
 * The app's one assistant, or `null` when a setting is missing.
 *
 * It uses the `ShopifyCheckoutKit` plugin (wrapped, see `plugin` above), saves its cart in `@capacitor/preferences` under the prefix
 * `ridgeline.assistant`, sends `{ store: <store domain> }` as forwarded props, and applies the dev
 * store password workaround to checkout URLs only while that Settings switch is on.
 */
export const assistant: Assistant | null = create();

/** True when both assistant URLs (see `readAssistantEnv`) and the Storefront settings are set. */
export const assistantAvailable: boolean = assistant !== null;
