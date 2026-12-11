/**
 * Turns the plugin's event stream into what the app should do next, for the checkout the app itself
 * opened. Pure logic, so the order rules from "The event lifecycle" in docs/GUIDE.md are unit-tested:
 *
 * - `checkoutComplete` means an order exists. The app shows its own confirmation right away (behind
 *   the sheet, which keeps Shopify's confirmation until the buyer closes it).
 * - `checkoutFail` means checkout cannot continue; a `checkoutDismiss` follows when it closes.
 * - `checkoutDismiss` comes exactly once per presented checkout. With no complete or fail before it,
 *   the buyer closed checkout without paying: the "checkout closed" path.
 *
 * Per-checkout flags start fresh in `begin`, where the app calls `present`, never in a
 * `checkoutStart` listener: `checkoutStart` is not guaranteed, especially with a preloaded checkout.
 */
import type { CheckoutErrorCode } from 'capacitor-shopify-checkout-kit';

import { describeCheckoutFailure } from '../lib/errors';
import type { FriendlyError } from '../lib/errors';
import type { Money } from '../lib/money';
import type { Cart, CartLine } from '../lib/storefront';

import type { CheckoutOutcome } from './checkout';

/** What the confirmation screen shows about a placed order. */
export interface PlacedOrder {
  /** Order label such as `#1001` when the store provides one, else `null`. */
  label: string | null;
  /** Order GID. */
  id: string | null;
  /** The order status page, only when it is an `https://` URL (it has been `about:blank`). */
  statusUrl: string | null;
  /** The cart lines that were checked out, from the cart as it was when checkout opened. */
  lines: CartLine[];
  /** Item subtotal of that cart. Shipping and taxes were added in checkout. */
  subtotal: Money;
  /** Number of items. */
  itemCount: number;
}

/** What the app should do after an outcome. */
export type SessionEffect =
  /** Clear the cart and show the confirmation screen. */
  | { type: 'order-placed'; order: PlacedOrder }
  /** Checkout cannot continue: show the message. A `dismiss` follows; it needs no message. */
  | { type: 'failed'; code: CheckoutErrorCode; error: FriendlyError }
  /** Closed without an order and without a failure: say the cart is saved. */
  | { type: 'closed' }
  /**
   * Nothing to do: an outcome of no checkout this app opened, a `dismiss` after an order or failure,
   * or an earlier checkout ending while a new one opens.
   */
  | { type: 'none' };

/** One checkout the app presented (or is presenting), with what has happened to it so far. */
interface Attempt {
  /** The cart being checked out, as it was when `present` was called. */
  cart: Cart;
  /** Whether `checkoutComplete` arrived for it. */
  completed: boolean;
  /** Whether `checkoutFail` arrived for it. */
  failed: boolean;
  /** Whether its `checkoutDismiss` arrived. */
  dismissed: boolean;
}

/**
 * Keeps the state of the checkouts the app opened. One instance for the app's lifetime.
 *
 * Call `begin` right before `present`, then `opened` when it resolves `true` or `cancel` when it
 * resolves `false` or rejects. Between `begin` and `opened`, events can arrive that do not belong to
 * the new checkout, so they are routed carefully:
 *
 * - iOS ends a stale checkout (one UIKit removed without telling Checkout Kit) at the start of
 *   `present`, emitting its `checkoutDismiss` first. It belongs to the earlier checkout, which is
 *   still recorded as open here, so it ends that one and shows nothing.
 * - Android emits `checkoutDismiss` (and possibly `checkoutFail`) before `present` resolves when the
 *   new checkout fails to start. With no earlier checkout open, these belong to the new one.
 * - `present` resolving `false` means a checkout is already open; the open one keeps its state.
 */
export class CheckoutSession {
  /** The presented checkout, until its `checkoutDismiss`. */
  private current: Attempt | null = null;
  /** The checkout being presented: set by `begin`, moved to `current` by `opened`. */
  private pending: Attempt | null = null;

  /** Whether `present` is in flight. A second checkout must not start meanwhile. */
  get opening(): boolean {
    return this.pending !== null;
  }

  /** Call right before `present`, with the cart being checked out. Starts with fresh flags. */
  begin(cart: Cart): void {
    this.pending = { cart, completed: false, failed: false, dismissed: false };
  }

  /** Call when `present` resolved `true`. The new checkout replaces any earlier one. */
  opened(): void {
    const attempt = this.pending;
    this.pending = null;
    if (attempt) this.current = attempt.dismissed ? null : attempt;
  }

  /** Call when `present` resolved `false` or rejected: no new sheet, and the open one is untouched. */
  cancel(): void {
    this.pending = null;
  }

  /** Decides what an outcome means. Outcomes of no checkout the app opened mean nothing. */
  handle(outcome: CheckoutOutcome): SessionEffect {
    const attempt = this.current ?? this.pending;
    if (!attempt || attempt.dismissed) return { type: 'none' };
    switch (outcome.type) {
      case 'complete': {
        if (attempt.completed) return { type: 'none' };
        attempt.completed = true;
        const order = outcome.event.checkout.order;
        const statusUrl = order?.permalink_url?.startsWith('https://') ? order.permalink_url : null;
        return {
          type: 'order-placed',
          order: {
            label: order?.label ?? null,
            id: order?.id ?? null,
            statusUrl,
            lines: attempt.cart.lines,
            subtotal: attempt.cart.subtotal,
            itemCount: attempt.cart.totalQuantity,
          },
        };
      }
      case 'fail':
        attempt.failed = true;
        return {
          type: 'failed',
          code: outcome.event.error.code,
          error: describeCheckoutFailure(outcome.event.error.code),
        };
      case 'dismiss': {
        attempt.dismissed = true;
        if (attempt === this.current) this.current = null;
        // An earlier checkout ending while a new one opens: nothing to tell the buyer.
        if (attempt !== this.pending && this.pending) return { type: 'none' };
        return !attempt.completed && !attempt.failed ? { type: 'closed' } : { type: 'none' };
      }
    }
  }
}
