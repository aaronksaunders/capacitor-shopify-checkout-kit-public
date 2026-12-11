// Unit tests for the lost-order follow-up (pendingOrder.ts): what each plugin status leads to, the
// retry while the order may still be processing, and overlapping calls reporting one order once.
// Run: npx vitest run src/checkout/pendingOrder.test.ts
import type { PendingCheckoutResult } from 'capacitor-shopify-checkout-kit';
import { describe, expect, it, vi } from 'vitest';

import { followUpPendingOrder } from './pendingOrder';

/** Deps whose `check` answers `results` in turn (then `none`), with the current cart `cartId`. */
function setup(results: (PendingCheckoutResult | null)[], cartId: string | null = 'cart-1') {
  const queue = [...results];
  return {
    check: vi.fn(async () => (queue.length ? queue.shift()! : { status: 'none' as const })),
    currentCartId: () => cartId,
    clearCart: vi.fn(),
    showRecoveredOrder: vi.fn(),
    wait: vi.fn(async () => undefined),
  };
}

describe('followUpPendingOrder', () => {
  it('ordered: forgets the current cart and tells the buyer', async () => {
    const deps = setup([{ status: 'ordered', cartId: 'cart-1' }]);
    expect(await followUpPendingOrder(deps)).toBe(true);
    expect(deps.clearCart).toHaveBeenCalledTimes(1);
    expect(deps.showRecoveredOrder).toHaveBeenCalledTimes(1);
  });

  it('ordered for another cart: tells the buyer but keeps the current cart', async () => {
    const deps = setup([{ status: 'ordered', cartId: 'old-cart' }]);
    expect(await followUpPendingOrder(deps)).toBe(true);
    expect(deps.clearCart).not.toHaveBeenCalled();
    expect(deps.showRecoveredOrder).toHaveBeenCalledTimes(1);
  });

  it.each([{ status: 'none' as const }, { status: 'unknown' as const, cartId: 'cart-1' }, null])(
    'nothing to report for %o',
    async (result) => {
      const deps = setup([result]);
      expect(await followUpPendingOrder(deps, 5000)).toBe(false);
      expect(deps.check).toHaveBeenCalledTimes(1);
      expect(deps.showRecoveredOrder).not.toHaveBeenCalled();
    },
  );

  it('open: checks again after the delay when asked to, and reports an order that landed meanwhile', async () => {
    const deps = setup([
      { status: 'open', cartId: 'cart-1' },
      { status: 'ordered', cartId: 'cart-1' },
    ]);
    expect(await followUpPendingOrder(deps, 5000)).toBe(true);
    expect(deps.wait).toHaveBeenCalledWith(5000);
    expect(deps.check).toHaveBeenCalledTimes(2);
  });

  it('open without a retry delay: checks once', async () => {
    const deps = setup([{ status: 'open', cartId: 'cart-1' }]);
    expect(await followUpPendingOrder(deps)).toBe(false);
    expect(deps.check).toHaveBeenCalledTimes(1);
  });

  it('overlapping calls share one run, so one order is reported once', async () => {
    const deps = setup([{ status: 'ordered', cartId: 'cart-1' }]);
    const [first, second] = await Promise.all([followUpPendingOrder(deps), followUpPendingOrder(deps)]);
    expect([first, second]).toEqual([true, true]);
    expect(deps.check).toHaveBeenCalledTimes(1);
    expect(deps.showRecoveredOrder).toHaveBeenCalledTimes(1);
  });

  it('a throwing check counts as nothing found', async () => {
    const deps = setup([]);
    deps.check.mockRejectedValueOnce(new Error('boom'));
    vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    expect(await followUpPendingOrder(deps)).toBe(false);
  });
});
