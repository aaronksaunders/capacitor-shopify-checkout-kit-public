// Unit tests for the checkout session: which screen or message follows each event sequence from
// docs/GUIDE.md "The event lifecycle", including events that arrive while `present` is in flight
// (an iOS stale dismiss, an Android failure to start, a second checkout). Run: npm test
import type { CheckoutEvent } from 'capacitor-shopify-checkout-kit';
import { describe, expect, it } from 'vitest';

import { makeCart } from '../test/fixtures';

import { CheckoutSession } from './session';

/** A `checkoutComplete` event with an order. */
function complete(permalink = 'https://shop.example/orders/1', label: string | null = '#1001') {
  const event = {
    checkout: {
      id: 'c',
      status: 'completed',
      currency: 'USD',
      line_items: [],
      totals: [],
      links: [],
      order: { id: 'gid://shopify/Order/1', permalink_url: permalink, label: label ?? undefined },
    },
  } as CheckoutEvent;
  return { type: 'complete' as const, event };
}
/** A `checkoutFail` event. */
const fail = (code: 'storefront_password_required' | 'network_error') => ({
  type: 'fail' as const,
  event: { error: { code, message: 'diagnostic' } },
});
/** A `checkoutDismiss` event. */
const dismiss = { type: 'dismiss' as const };

describe('CheckoutSession', () => {
  /** A session whose checkout for `cart` has been presented. */
  function presented(cart = makeCart('c1')) {
    const session = new CheckoutSession();
    session.begin(cart);
    session.opened();
    return session;
  }

  it('ignores events when the app opened no checkout', () => {
    const session = new CheckoutSession();
    expect(session.handle(complete())).toEqual({ type: 'none' });
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('complete then dismiss: confirmation once, no closed message', () => {
    const cart = makeCart('c1', [['l1', 2]]);
    const session = presented(cart);
    expect(session.handle(complete())).toEqual({
      type: 'order-placed',
      order: {
        label: '#1001',
        id: 'gid://shopify/Order/1',
        statusUrl: 'https://shop.example/orders/1',
        lines: cart.lines,
        subtotal: cart.subtotal,
        itemCount: 2,
      },
    });
    expect(session.handle(complete())).toEqual({ type: 'none' });
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
    expect(session.handle(complete())).toEqual({ type: 'none' });
  });

  it('drops an order page that is not https (it has been about:blank)', () => {
    const effect = presented().handle(complete('about:blank', null));
    expect(effect.type === 'order-placed' && effect.order).toMatchObject({ statusUrl: null, label: null });
  });

  it('dismiss alone: the checkout closed path', () => {
    const session = presented();
    expect(session.handle(dismiss)).toEqual({ type: 'closed' });
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('fail then dismiss: one friendly message, by code', () => {
    const session = presented();
    const effect = session.handle(fail('storefront_password_required'));
    expect(effect).toMatchObject({ type: 'failed', code: 'storefront_password_required' });
    expect(effect.type === 'failed' && effect.error.message).not.toContain('diagnostic');
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('starts each checkout with fresh flags, set at begin rather than checkoutStart', () => {
    const session = presented();
    session.handle(fail('network_error'));
    session.handle(dismiss);
    session.begin(makeCart('c2'));
    session.opened();
    expect(session.handle(dismiss)).toEqual({ type: 'closed' });
  });

  it('cancel without an earlier checkout: later events are ignored', () => {
    const session = new CheckoutSession();
    session.begin(makeCart('c1'));
    expect(session.opening).toBe(true);
    session.cancel();
    expect(session.opening).toBe(false);
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('M1: a stale dismiss of an earlier checkout during present does not swallow the new order', () => {
    const session = presented(makeCart('old'));
    const next = makeCart('new', [['n1', 3]]);
    session.begin(next);
    // iOS ends the vanished earlier checkout inside present, before it resolves.
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
    session.opened();
    const effect = session.handle(complete());
    expect(effect.type === 'order-placed' && effect.order.itemCount).toBe(3);
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('M1: with no earlier checkout, a dismiss during present belongs to the new one (Android start failure)', () => {
    const session = new CheckoutSession();
    session.begin(makeCart('c1'));
    expect(session.handle(fail('network_error'))).toMatchObject({ type: 'failed' });
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
    session.opened();
    expect(session.handle(complete())).toEqual({ type: 'none' });
  });

  it('M1: a bare dismiss during present closes the new checkout', () => {
    const session = new CheckoutSession();
    session.begin(makeCart('c1'));
    expect(session.handle(dismiss)).toEqual({ type: 'closed' });
    session.opened();
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('M2: present resolving false keeps the open checkout, so its order still counts', () => {
    const session = presented(makeCart('open', [['o1', 2]]));
    session.begin(makeCart('second'));
    session.cancel();
    const effect = session.handle(complete());
    expect(effect.type === 'order-placed' && effect.order.itemCount).toBe(2);
  });

  it('M2: an order in the open checkout while a second present is in flight goes to the open one', () => {
    const session = presented(makeCart('open', [['o1', 2]]));
    session.begin(makeCart('second'));
    const effect = session.handle(complete());
    expect(effect.type === 'order-placed' && effect.order.itemCount).toBe(2);
    session.cancel();
    expect(session.handle(dismiss)).toEqual({ type: 'none' });
  });

  it('a checkout whose dismiss never came is replaced by the next presented one', () => {
    const session = presented(makeCart('lost'));
    session.begin(makeCart('next', [['x', 4]]));
    session.opened();
    const effect = session.handle(complete());
    expect(effect.type === 'order-placed' && effect.order.itemCount).toBe(4);
  });
});
