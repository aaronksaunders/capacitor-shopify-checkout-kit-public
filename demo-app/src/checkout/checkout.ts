/**
 * The one place the app's own checkout talks to the Checkout Kit plugin (the lost-order check goes
 * through pendingReport.ts, which the assistant shares; presenting and preloading the cart go through
 * the account package, see accountCart.ts). It follows "In a framework app (React,
 * Angular, Vue)" in docs/GUIDE.md:
 *
 * - The plugin is configured and its listeners are added once per app run, by `initCheckout`, after
 *   the window `load` event. On Android, Capacitor drops listeners added before the page has loaded
 *   ("Add listeners after the page has loaded" in the guide). Components never call `addListener`,
 *   so React StrictMode's double render and double effects cannot add duplicates.
 * - Analytics (`checkoutStart` and `checkoutComplete`) goes through `trackCheckout` in analytics.ts.
 * - Components hear outcomes through `onCheckoutOutcome`, whose return value is the effect cleanup.
 * - `preloadCheckout` and `openCheckout` await `initCheckout`, so a tap before `load` still waits
 *   for the listeners, and `configure` (which clears the preload) always runs before any preload.
 * - `openCheckout` passes the cart ID, so `checkPendingOrder` can find out about an order whose
 *   `checkoutComplete` was lost (the buyer closed the sheet while it was processing, or the app was
 *   ended during payment).
 */
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type {
  PendingCheckoutResult,
  CheckoutConfiguration,
  CheckoutEvent,
  CheckoutFailEvent,
  ConfigureOptions,
  PreloadStateChangeEvent,
} from 'capacitor-shopify-checkout-kit';
import type { PluginListenerHandle } from '@capacitor/core';

import { brand } from '../brand';
import { trackCheckout } from './analytics';
import { appPendingCheckout } from './pendingReport';
import { createStore } from '../lib/store';
import { STOREFRONT_API_VERSION, readSetting } from '../lib/storefront';

/** What the rest of the app hears about a checkout. */
export type CheckoutOutcome =
  { type: 'complete'; event: CheckoutEvent } | { type: 'fail'; event: CheckoutFailEvent } | { type: 'dismiss' };

/**
 * Checkout Kit's own styling, following the device's light or dark mode live, with the brand accent
 * on the progress bar and header colors that match the app's toolbars.
 */
export const CHECKOUT_OPTIONS: ConfigureOptions = {
  title: brand.checkoutTitle,
  appearance: {
    type: 'app',
    colorScheme: 'automatic',
    colors: {
      light: { progressIndicatorColor: brand.accent, headerBackgroundColor: '#ffffff', headerTitleColor: '#111827' },
      // #1d1d1f is the surface of Shopify's dark checkout (sampled on iOS and Android), so the header and body match.
      dark: { progressIndicatorColor: brand.accentDark, headerBackgroundColor: '#1d1d1f', headerTitleColor: '#f3f4f6' },
    },
  },
};

/** The last `preloadStateChange`, for the Settings readout; `null` until the first one. */
export const preloadState = createStore<PreloadStateChangeEvent | null>(null);

/** Functions `onCheckoutOutcome` registered. */
const subscribers = new Set<(outcome: CheckoutOutcome) => void>();
/** Handles of the listeners this module added. */
const handles: PluginListenerHandle[] = [];
/** The one setup run, shared by every `initCheckout` call. */
let ready: Promise<CheckoutConfiguration> | undefined;

/** Resolves once the window `load` event has fired, at once if it already has. */
export function pageLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
}

/** Sends an outcome to every subscriber. One that throws does not stop the others. */
function notify(outcome: CheckoutOutcome): void {
  subscribers.forEach((subscriber) => {
    try {
      subscriber(outcome);
    } catch (error) {
      console.error(error);
    }
  });
}

/**
 * Configures the plugin and adds its listeners, once, after the page has loaded. Safe to call any
 * number of times: every call returns the same promise, which resolves with the configuration
 * (including the native `sdkVersion`). A failed setup removes what it added and is retried on the
 * next call.
 */
export function initCheckout(): Promise<CheckoutConfiguration> {
  ready ??= (async () => {
    await pageLoaded();
    const configuration = await ShopifyCheckoutKit.configure(CHECKOUT_OPTIONS);
    // One push per listener: with a single push(await a, await b), a throw from b would lose a's
    // handle, and the retry would add a second copy of a.
    handles.push(
      await ShopifyCheckoutKit.addListener('checkoutStart', (event) => trackCheckout('checkoutStart', event)),
    );
    handles.push(
      await ShopifyCheckoutKit.addListener('checkoutComplete', (event) => {
        // Analytics first and isolated (it never throws), so it cannot hold back the confirmation.
        trackCheckout('checkoutComplete', event);
        notify({ type: 'complete', event });
      }),
    );
    handles.push(await ShopifyCheckoutKit.addListener('checkoutFail', (event) => notify({ type: 'fail', event })));
    handles.push(await ShopifyCheckoutKit.addListener('checkoutDismiss', () => notify({ type: 'dismiss' })));
    handles.push(await ShopifyCheckoutKit.addListener('preloadStateChange', (event) => preloadState.set(event)));
    return configuration;
  })().catch(async (error: unknown) => {
    ready = undefined;
    // Remove only what this setup added, so the retry does not add it twice.
    await Promise.all(handles.splice(0).map((handle) => handle.remove()));
    throw error;
  });
  return ready;
}

/** Subscribes to checkout outcomes. Returns the function that unsubscribes. */
export function onCheckoutOutcome(subscriber: (outcome: CheckoutOutcome) => void): () => void {
  subscribers.add(subscriber);
  return () => {
    subscribers.delete(subscriber);
  };
}

/**
 * Opens the native checkout sheet once setup has finished. Resolves `true` when a sheet starts to
 * open, `false` when one is already open or closing. Rejects with the plugin's error (its `code` is
 * a `CheckoutRejectCode`) when the URL is invalid or nothing could be presented. `cartId` lets the
 * plugin remember the cart for `checkPendingOrder`. `present` replaces the plugin call, for checkout that
 * goes through the account package (accountCart.ts).
 */
export async function openCheckout(
  checkoutUrl: string,
  cartId?: string,
  present: () => Promise<{ presented: boolean }> = () => ShopifyCheckoutKit.present({ url: checkoutUrl, cartId }),
): Promise<boolean> {
  await initCheckout();
  const { presented } = await present();
  return presented;
}

/** The one `configureStorefront` run, shared by every `checkPendingOrder`. */
let storefrontReady: Promise<void> | undefined;

/**
 * Asks the plugin whether the last checkout opened by `openCheckout` placed an order the app never
 * heard about (see `checkPendingCheckout` in the plugin). Configures the plugin's Storefront settings
 * from `.env` on first use. Resolves the result, or `null` when the check could not run (it is logged);
 * a failed setup is retried on the next call.
 *
 * The assistant asks the plugin too, so the answer comes through `appPendingCheckout`
 * (pendingReport.ts): an order the assistant's check received still arrives here, once, and an order of
 * the assistant's cart is reported as `none`.
 */
export async function checkPendingOrder(): Promise<PendingCheckoutResult | null> {
  try {
    storefrontReady ??= ShopifyCheckoutKit.configureStorefront({
      storeDomain: readSetting(import.meta.env.VITE_SHOPIFY_STORE_DOMAIN),
      storefrontAccessToken: readSetting(import.meta.env.VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN),
      apiVersion: STOREFRONT_API_VERSION,
    }).catch((error: unknown) => {
      storefrontReady = undefined;
      throw error;
    });
    await storefrontReady;
    return await appPendingCheckout();
  } catch (error) {
    console.warn('checkPendingCheckout failed', (error as { code?: string }).code);
    return null;
  }
}

/**
 * Preloads checkout for `checkoutUrl` so the sheet opens faster, or discards the preload when
 * `checkoutUrl` is `null` (an empty cart). Each call refreshes the preload, so call it after every
 * cart change. Waits for `initCheckout`, because `configure` clears any earlier preload. A failed
 * preload never fires `checkoutFail`; `present` then loads checkout normally. `preload` replaces the
 * plugin call, like `openCheckout`'s `present`.
 */
export async function preloadCheckout(
  checkoutUrl: string | null,
  preload: (url: string) => Promise<void> = (url) => ShopifyCheckoutKit.preload({ url }),
): Promise<void> {
  await initCheckout();
  if (checkoutUrl) await preload(checkoutUrl);
  else await ShopifyCheckoutKit.clearPreload();
}

/** The plugin's current configuration and native SDK version, for the Settings screen. */
export async function readCheckoutConfiguration(): Promise<CheckoutConfiguration> {
  await initCheckout();
  return ShopifyCheckoutKit.getConfiguration();
}
