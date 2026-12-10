/**
 * `capacitor-shopify-checkout-kit/events`: the setup every framework app needs, done once in the
 * plugin so apps do not hand-write it. Additive; the core API in `./index` is unchanged.
 *
 * - `initCheckout` configures the plugin and adds the `checkoutComplete`, `checkoutFail`,
 *   `checkoutDismiss` and `preloadStateChange` listeners exactly once, after the window `load` event.
 *   On Android, Capacitor can drop listeners added before the page has loaded (see "Add listeners
 *   after the page has loaded" in docs/GUIDE.md), and React StrictMode runs effects twice, so
 *   components must never add plugin listeners themselves.
 * - Components hear what happened through `onCheckoutOutcome` and `onPreloadStateChange`, whose
 *   return value is the unsubscribe function (a React effect cleanup, or what Vue's `onUnmounted`
 *   and Angular's `ngOnDestroy` call).
 * - `openCheckout` waits for setup, so a tap before `load` still has listeners in place.
 *
 * On the web the fallback never emits `checkoutComplete`, `checkoutFail` or `checkoutDismiss`, so
 * outcome subscribers are not called there; setup itself works the same way.
 */
import type { PluginListenerHandle } from '@capacitor/core';

import type {
  CheckoutConfiguration,
  CheckoutEvent,
  CheckoutFailEvent,
  ConfigureOptions,
  PreloadStateChangeEvent,
} from './definitions.js';
import { ShopifyCheckoutKit } from './index.js';

/**
 * How a checkout ended, as `onCheckoutOutcome` subscribers hear it: `complete` (from
 * `checkoutComplete`), `fail` (from `checkoutFail`) or `dismiss` (from `checkoutDismiss`). A
 * `dismiss` follows every checkout that opened, including one that completed or failed, so do not
 * let it overwrite what `complete` or `fail` reported.
 */
export type CheckoutOutcome =
  { type: 'complete'; event: CheckoutEvent } | { type: 'fail'; event: CheckoutFailEvent } | { type: 'dismiss' };

/** Functions `onCheckoutOutcome` registered. */
const outcomeSubscribers = new Set<(outcome: CheckoutOutcome) => void>();
/** Functions `onPreloadStateChange` registered. */
const preloadSubscribers = new Set<(event: PreloadStateChangeEvent) => void>();
/** Handles of the listeners the current setup added, stored one by one as each resolves. */
const handles: PluginListenerHandle[] = [];
/** The one setup run, shared by every `initCheckout` call; cleared when setup fails. */
let ready: Promise<CheckoutConfiguration> | undefined;
/** Options of the last `initCheckout` call that passed any, reused when a call passes none. */
let lastOptions: ConfigureOptions = {};

/** Resolves once the window `load` event has fired, at once if it already has. */
function pageLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
}

/**
 * Calls every subscriber in `subscribers` with `value`. One that throws is logged with
 * `console.error` and does not stop the others or reach the plugin.
 */
function notify<T>(subscribers: Set<(value: T) => void>, value: T): void {
  subscribers.forEach((subscriber) => {
    try {
      subscriber(value);
    } catch (error) {
      console.error(error);
    }
  });
}

/**
 * Configures the plugin and adds its listeners, once per app run, after the window `load` event.
 *
 * Safe to call from anywhere, any number of times, before or after `load`: while a setup is running
 * or after it succeeded, every call returns the same promise and its `options` are ignored. Call it
 * at startup without awaiting it (awaiting would hold the first render until `load`).
 *
 * Order: waits for `load`, calls `configure(options)` (which clears any earlier preload), then adds
 * `checkoutComplete`, `checkoutFail`, `checkoutDismiss` and `preloadStateChange` in that order.
 * Resolves with what `configure` resolved, including the native `sdkVersion`.
 *
 * If `configure` or an `addListener` call rejects, the listeners this setup had already added are
 * removed, the returned promise rejects with that error, and the next call starts a fresh setup.
 *
 * @param options Passed to `configure`. When omitted, the options of the last call that passed
 * some are used, else `{}` (the plugin's defaults).
 */
export function initCheckout(options?: ConfigureOptions): Promise<CheckoutConfiguration> {
  if (ready) return ready;
  if (options) lastOptions = options;
  const configureOptions = lastOptions;
  ready = (async () => {
    await pageLoaded();
    const configuration = await ShopifyCheckoutKit.configure(configureOptions);
    // One push per listener, so a handle is stored as soon as it exists. With a single
    // push(await a, await b), a rejection from b would lose a's handle and the retry would add a
    // second copy of a.
    handles.push(
      await ShopifyCheckoutKit.addListener('checkoutComplete', (event) =>
        notify(outcomeSubscribers, { type: 'complete', event }),
      ),
    );
    handles.push(
      await ShopifyCheckoutKit.addListener('checkoutFail', (event) =>
        notify(outcomeSubscribers, { type: 'fail', event }),
      ),
    );
    handles.push(
      await ShopifyCheckoutKit.addListener('checkoutDismiss', () => notify(outcomeSubscribers, { type: 'dismiss' })),
    );
    handles.push(
      await ShopifyCheckoutKit.addListener('preloadStateChange', (event) => notify(preloadSubscribers, event)),
    );
    return configuration;
  })().catch(async (error: unknown) => {
    // Remove only what this setup added, so the retry does not add it twice. A failed removal is
    // logged rather than thrown, so the caller sees the error that stopped setup.
    await Promise.all(handles.splice(0).map((handle) => handle.remove().catch((reason) => console.error(reason))));
    ready = undefined;
    throw error;
  });
  return ready;
}

/**
 * Subscribes `subscriber` to checkout outcomes and returns the function that unsubscribes it, so
 * it can be a React `useEffect` cleanup or be called from Vue's `onUnmounted`. Every subscriber
 * hears every outcome, in subscription order; one that throws is logged and does not stop the
 * others. Subscribing does not start setup: call `initCheckout` too. Unsubscribing twice is
 * harmless.
 */
export function onCheckoutOutcome(subscriber: (outcome: CheckoutOutcome) => void): () => void {
  outcomeSubscribers.add(subscriber);
  return () => {
    outcomeSubscribers.delete(subscriber);
  };
}

/**
 * Subscribes `subscriber` to `preloadStateChange` events and returns the function that
 * unsubscribes it. Behaves like `onCheckoutOutcome`. Past states are not replayed.
 */
export function onPreloadStateChange(subscriber: (event: PreloadStateChangeEvent) => void): () => void {
  preloadSubscribers.add(subscriber);
  return () => {
    preloadSubscribers.delete(subscriber);
  };
}

/**
 * Waits for `initCheckout` (starting it with the last options if no setup is running or done),
 * then calls `present`. Resolves `true` when a sheet starts to open and `false` when one is already
 * open or closing (see `present` for the platform details). Rejects with setup's error, or with
 * `present`'s error, whose `code` is a `CheckoutRejectCode`.
 */
export async function openCheckout(checkoutUrl: string): Promise<boolean> {
  await initCheckout();
  const { presented } = await ShopifyCheckoutKit.present({ url: checkoutUrl });
  return presented;
}
