// Unit tests for applyEffect: which actions each session effect runs. Run: npm test
import { describe, expect, it, vi } from 'vitest';

import { describeCheckoutFailure } from '../lib/errors';
import { makeCart } from '../test/fixtures';

import { applyEffect } from './outcomes';
import type { PlacedOrder } from './session';

/** Spy actions. */
const spies = () => ({ clearCart: vi.fn(), showOrder: vi.fn(), showClosed: vi.fn(), showFailure: vi.fn() });

describe('applyEffect', () => {
  it('order placed: clears the cart before showing the confirmation', () => {
    const actions = spies();
    const cart = makeCart('c1');
    const order: PlacedOrder = {
      label: null,
      id: null,
      statusUrl: null,
      lines: cart.lines,
      subtotal: cart.subtotal,
      itemCount: 1,
    };
    applyEffect({ type: 'order-placed', order }, actions, false);
    expect(actions.clearCart).toHaveBeenCalledOnce();
    expect(actions.showOrder).toHaveBeenCalledWith(order);
    expect(actions.clearCart.mock.invocationCallOrder[0]).toBeLessThan(actions.showOrder.mock.invocationCallOrder[0]);
  });

  it.each(['cart_completed', 'cart_expired', 'invalid_cart'] as const)('%s clears the dead cart', (code) => {
    const actions = spies();
    applyEffect({ type: 'failed', code, error: describeCheckoutFailure(code) }, actions, false);
    expect(actions.clearCart).toHaveBeenCalledOnce();
    expect(actions.showFailure).toHaveBeenCalledWith(describeCheckoutFailure(code), false);
  });

  it('other failures keep the cart', () => {
    const actions = spies();
    applyEffect(
      { type: 'failed', code: 'network_error', error: describeCheckoutFailure('network_error') },
      actions,
      false,
    );
    expect(actions.clearCart).not.toHaveBeenCalled();
  });

  it('offers Settings for the password case only when the testing switches exist', () => {
    const effect = {
      type: 'failed',
      code: 'storefront_password_required',
      error: describeCheckoutFailure('storefront_password_required'),
    } as const;
    const withKnobs = spies();
    applyEffect(effect, withKnobs, true);
    expect(withKnobs.showFailure).toHaveBeenCalledWith(effect.error, true);
    const without = spies();
    applyEffect(effect, without, false);
    expect(without.showFailure).toHaveBeenCalledWith(effect.error, false);
  });

  it('closed shows the message; none does nothing', () => {
    const actions = spies();
    applyEffect({ type: 'closed' }, actions, false);
    applyEffect({ type: 'none' }, actions, false);
    expect(actions.showClosed).toHaveBeenCalledOnce();
    expect(actions.clearCart).not.toHaveBeenCalled();
  });
});
