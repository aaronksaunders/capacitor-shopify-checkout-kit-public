/**
 * Starting checkout and preloading it: the glue between the cart, the checkout session and the
 * plugin. Dependencies are injected, so the event orders that matter are unit-tested with a fake
 * plugin (see flow.test.ts).
 *
 * Starting:
 * - A second `start` while `present` is in flight returns "Checkout is already open" at once,
 *   without waiting for React to disable the button.
 * - `present` resolving `false` (a checkout is already open, or the last one is still closing)
 *   leaves the open checkout's session untouched, so its order is still confirmed.
 *
 * Preloading follows Shopify's guidance to preload only when checkout is likely soon: when the cart
 * screen appears, and after changes made while it is showing (debounced, so a run of taps on +
 * preloads once). Nothing is preloaded at launch or from the product screen. When the cart empties,
 * or the checkout URL changes because of a setting, an earlier preload is cleared.
 */
import type { CheckoutRejectCode } from 'capacitor-shopify-checkout-kit';

import { describeRejection } from '../lib/errors';
import type { FriendlyError } from '../lib/errors';
import type { Cart } from '../lib/storefront';

import type { CheckoutSession } from './session';

/** What the flow needs; the app passes the real plugin wrapper and stores (services.ts). */
export interface CheckoutFlowDeps {
  /** Tracks which checkout events belong to. */
  session: CheckoutSession;
  /** The current cart, or `null`. */
  currentCart(): Cart | null;
  /** The URL to present or preload for a cart. Must not throw. */
  checkoutUrl(cart: Cart): string;
  /**
   * The URL to present for a cart, when it has to be fetched (a signed-in customer is attached to the
   * cart first, which returns a fresh URL). Optional; without it `start` presents `checkoutUrl(cart)`.
   * May reject: the rejection is reported like a `present` rejection.
   */
  presentUrl?(cart: Cart): Promise<string>;
  /**
   * `present` for the cart with ID `cartId`: resolves whether a sheet opened; rejects with a
   * `CheckoutRejectCode`.
   */
  open(url: string, cartId: string): Promise<boolean>;
  /** `preload(url)`, or `clearPreload()` for `null`. */
  preload(url: string | null): Promise<void>;
  /** Debounce for preloads after cart changes. Default 600 ms. */
  preloadDelayMs?: number;
}

/** Returned by `start` while a checkout is open or opening. */
export const ALREADY_OPEN: FriendlyError = {
  title: 'Checkout is already open',
  message: 'Close it first, then try again.',
};
/** Returned by `start` for an empty cart. */
export const EMPTY_CART: FriendlyError = { title: 'Your cart is empty', message: 'Add something first.' };

/** Whether a cart has something to check out. */
const hasLines = (cart: Cart | null): cart is Cart => !!cart && cart.lines.length > 0;

/** Creates the flow. One per app (services.ts). */
export function createCheckoutFlow(deps: CheckoutFlowDeps) {
  const delay = deps.preloadDelayMs ?? 600;
  /** Whether the cart screen is showing. */
  let cartVisible = false;
  /** Whether a preload may exist, so clearing is only sent when there is something to clear. */
  let preloaded = false;
  /** Pending debounced preload. */
  let timer: ReturnType<typeof setTimeout> | undefined;

  /** Preloads `cart` (or clears the preload for `null`) after `wait` ms. Failures are only logged. */
  function schedule(cart: Cart | null, wait: number): void {
    clearTimeout(timer);
    if (!cart && !preloaded) return;
    timer = setTimeout(() => {
      preloaded = !!cart;
      // Inside the promise chain, so even a throwing URL helper ends in the catch.
      void Promise.resolve()
        .then(() => deps.preload(cart ? deps.checkoutUrl(cart) : null))
        .catch((error) => console.warn('preload failed', error));
    }, wait);
  }

  return {
    /**
     * Opens checkout for the current cart. Resolves `null` when the sheet opened (outcomes then
     * arrive through the session), or a message: empty cart, already open, or the plugin's rejection.
     */
    async start(): Promise<FriendlyError | null> {
      if (deps.session.opening) return ALREADY_OPEN;
      const cart = deps.currentCart();
      if (!hasLines(cart)) return EMPTY_CART;
      deps.session.begin(cart);
      try {
        const url = deps.presentUrl ? await deps.presentUrl(cart) : deps.checkoutUrl(cart);
        if (await deps.open(url, cart.id)) {
          deps.session.opened();
          return null;
        }
        deps.session.cancel();
        return ALREADY_OPEN;
      } catch (error) {
        deps.session.cancel();
        console.warn('present rejected', error);
        return describeRejection((error as { code?: CheckoutRejectCode }).code);
      }
    },

    /** The cart store's `onCartChanged`: re-preload while the cart shows, clear when it empties. */
    cartChanged(cart: Cart | null): void {
      if (!hasLines(cart)) schedule(null, 0);
      else if (cartVisible) schedule(cart, delay);
    },

    /** Call as the cart screen appears (`true`, preloads at once) and leaves (`false`). */
    setCartVisible(visible: boolean): void {
      cartVisible = visible;
      const cart = deps.currentCart();
      if (visible && hasLines(cart)) schedule(cart, 0);
    },

    /** Call after a setting that changes the checkout URL: the old preload is for the wrong URL. */
    urlChanged(): void {
      const cart = deps.currentCart();
      schedule(cartVisible && hasLines(cart) ? cart : null, 0);
    },
  };
}

/** The flow's API, for code that receives it. */
export type CheckoutFlow = ReturnType<typeof createCheckoutFlow>;
