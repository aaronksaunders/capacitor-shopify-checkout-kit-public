/**
 * Follows up on a checkout whose outcome the app may have missed. `checkoutComplete` is lost when the
 * buyer closes the sheet while it is still processing the payment, or when the system ends the app
 * while the buyer approves the payment in another app. The plugin remembers the cart of the last
 * checkout it presented, and `checkPendingCheckout` reports `ordered` once that cart is gone.
 *
 * The app runs `followUpPendingOrder` when the app starts, when it returns to the foreground, and
 * after checkout closed without an order (with `retryOpenAfterMs`, because the order may still be
 * processing when the sheet closes). On `ordered` it forgets the cart if it is still the current one
 * and tells the buyer. Overlapping calls share one run, so one lost order is reported once.
 */
import type { PendingCheckoutResult } from 'capacitor-shopify-checkout-kit';

/** What the follow-up needs; App.tsx passes the plugin wrapper, the cart store and an alert. */
export interface PendingOrderDeps {
  /**
   * `checkPendingOrder` (checkout.ts): the plugin's result, without the assistant's orders, or `null`
   * when the check could not run.
   */
  check(): Promise<PendingCheckoutResult | null>;
  /** ID of the cart the app currently holds, or `null`. */
  currentCartId(): string | null;
  /** Forgets the current cart. */
  clearCart(): void;
  /** Tells the buyer their order was placed. */
  showRecoveredOrder(): void;
  /** Waits `ms` milliseconds. */
  wait(ms: number): Promise<void>;
}

/** The run in progress, shared by overlapping calls. */
let running: Promise<boolean> | undefined;

/**
 * Checks once (and, when the cart is still `open` and `retryOpenAfterMs` is given, once more after
 * that delay). Resolves `true` when a lost order was found and reported. Never rejects: a failed
 * check counts as nothing found.
 */
export function followUpPendingOrder(deps: PendingOrderDeps, retryOpenAfterMs?: number): Promise<boolean> {
  running ??= (async () => {
    try {
      let result = await deps.check();
      if (result?.status === 'open' && retryOpenAfterMs !== undefined) {
        await deps.wait(retryOpenAfterMs);
        result = await deps.check();
      }
      if (result?.status !== 'ordered') return false;
      if (result.cartId && deps.currentCartId() === result.cartId) deps.clearCart();
      deps.showRecoveredOrder();
      return true;
    } catch (error) {
      console.warn('pending order follow-up failed', error);
      return false;
    } finally {
      running = undefined;
    }
  })();
  return running;
}
