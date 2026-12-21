// Unit tests for the user-facing error messages. Run: npm test
import { describe, expect, it } from 'vitest';

import { describeCheckoutFailure, describeError, describeRejection } from './errors';
import { StorefrontError } from './storefront';

describe('describeError', () => {
  it('gives each failure kind its own message and never leaks the diagnostic text', () => {
    const cases: [StorefrontError, string][] = [
      [new StorefrontError('not-configured', 'x'), 'Store not connected'],
      [new StorefrontError('offline', 'TypeError: Load failed'), "You're offline"],
      [new StorefrontError('http', 'HTTP 401', { status: 401 }), 'Store unavailable'],
      [new StorefrontError('http', 'HTTP 429', { status: 429 }), 'Busy right now'],
      [new StorefrontError('http', 'HTTP 503', { status: 503 }), 'Store unavailable'],
      [new StorefrontError('api', 'Field products doesnt exist'), 'Something went wrong'],
    ];
    for (const [error, title] of cases) {
      const friendly = describeError(error);
      expect(friendly.title).toBe(title);
      expect(friendly.message).not.toContain(error.message);
    }
    expect(describeError(new Error('boom')).message).not.toContain('boom');
  });

  it("shows Shopify's buyer-facing cart message", () => {
    const error = new StorefrontError('cart', 'x', { userMessages: ['Only 2 left in stock.'] });
    expect(describeError(error)).toEqual({ title: "Couldn't update your cart", message: 'Only 2 left in stock.' });
    expect(describeError(new StorefrontError('cart', 'x')).message).toBe('Please try again.');
  });
});

describe('describeCheckoutFailure', () => {
  it('points the password case at the Settings workaround', () => {
    expect(describeCheckoutFailure('storefront_password_required').message).toContain('Settings');
  });
  it('maps cart problems and has a fallback', () => {
    expect(describeCheckoutFailure('cart_completed').title).toBe('Your cart has changed');
    expect(describeCheckoutFailure('network_error').title).toBe("You're offline");
    expect(describeCheckoutFailure('sdk_error').title).toBe("Checkout didn't finish");
  });
});

describe('describeRejection', () => {
  it('says the sign-in changed when attaching the customer was refused', () => {
    for (const code of ['NOT_SIGNED_IN', 'SESSION_EXPIRED']) {
      expect(describeRejection(code as never).title).toBe('Your sign-in changed');
    }
  });

  it('explains invalid URLs and falls back for the rest', () => {
    expect(describeRejection('INVALID_URL').message).toContain('valid checkout link');
    expect(describeRejection(undefined).message).toBe('Please try again in a moment.');
  });
});
