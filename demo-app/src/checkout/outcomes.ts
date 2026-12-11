/**
 * What the app does for each session effect, as a plain function so it is unit-tested without
 * React. `CheckoutOutcomes` in App.tsx passes the real navigation, toast and alert.
 *
 * - order placed → clear the cart (a cart checks out only once), then show the confirmation;
 * - failed → a friendly alert; when the cart itself is dead (`cart_completed`, `cart_expired`,
 *   `invalid_cart`) the cart is cleared too, or every retry would fail the same way. The password
 *   case offers Settings only in builds that have the testing switches;
 * - closed → a short "cart is saved" message.
 */
import { isDeadCart } from '../lib/errors';
import type { FriendlyError } from '../lib/errors';

import type { PlacedOrder, SessionEffect } from './session';

/** The side effects `applyEffect` may run. */
export interface OutcomeActions {
  /** Forgets the cart (Storefront cart id and state). */
  clearCart(): void;
  /** Remembers the order and shows the confirmation screen. */
  showOrder(order: PlacedOrder): void;
  /** Says checkout closed and the cart is kept. */
  showClosed(): void;
  /** Shows a failure; `offerSettings` adds a button that opens Settings. */
  showFailure(error: FriendlyError, offerSettings: boolean): void;
}

/** Runs the actions for one effect. `testKnobs` says whether Settings has the testing switches. */
export function applyEffect(effect: SessionEffect, actions: OutcomeActions, testKnobs: boolean): void {
  switch (effect.type) {
    case 'order-placed':
      actions.clearCart();
      actions.showOrder(effect.order);
      break;
    case 'failed':
      if (isDeadCart(effect.code)) actions.clearCart();
      actions.showFailure(effect.error, testKnobs && effect.code === 'storefront_password_required');
      break;
    case 'closed':
      actions.showClosed();
      break;
    case 'none':
      break;
  }
}
