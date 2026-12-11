// How the assistant screen words the client tools (`add_to_cart`, `checkout`): their results, and calls
// that are still running or failed, also for outputs that are missing or malformed. Nothing claims
// that an order was placed.
//
//   npx vitest run src/assistant/render.test.ts   (in demo-app)
import { describe, expect, it } from 'vitest';

import { ADD_FAILED, checkoutText, clientToolText, failedText, runningText } from '../../react/render.js';

/** Matches any wording that claims an order exists. */
const ORDER_CLAIM = /order (has been |was |is )?(placed|confirmed|complete)|thank you for your order|paid/i;

describe('clientToolText', () => {
  it('says whether an item was added', () => {
    expect(clientToolText('add_to_cart', { added: true, cartItemCount: 1 })).toBe('Added to cart');
    expect(clientToolText('add_to_cart', { added: false, cartItemCount: 0 })).toBe(ADD_FAILED);
  });

  it('words a checkout result as checkoutText does, never as an order', () => {
    for (const reason of [undefined, 'empty_cart', 'already_open', 'busy', 'failed']) {
      const output = { opened: false, reason };
      expect(clientToolText('checkout', output)).toBe(checkoutText(output));
      expect(clientToolText('checkout', output)).not.toMatch(ORDER_CLAIM);
    }
    expect(clientToolText('checkout', { opened: true })).toBe('Checkout opened');
  });

  it.each(['search_products', 'get_product_details', 'ask_business', 'mystery_tool'])('is null for %s', (name) => {
    expect(clientToolText(name, { added: true, opened: true })).toBeNull();
  });

  it.each(['add_to_cart', 'checkout'])('is null while %s has no output yet', (name) => {
    expect(clientToolText(name, undefined)).toBeNull();
  });

  it.each([null, 'nope', 7, {}])('never claims success for a malformed output: %s', (output) => {
    expect(clientToolText('add_to_cart', output)).toBe(ADD_FAILED);
    expect(clientToolText('checkout', output)).toBe("Couldn't open checkout");
  });
});

describe('failed and running tool wording', () => {
  it('names what failed without showing error text', () => {
    expect(failedText('add_to_cart')).toBe(ADD_FAILED);
    expect(failedText('checkout')).toBe("Couldn't open checkout");
    expect(failedText('search_products')).toBe("Couldn't look that up");
  });

  it('says what is still running', () => {
    expect(runningText('add_to_cart')).toBe('Adding to cart…');
    expect(runningText('checkout')).toBe('Opening checkout…');
    expect(runningText('search_products')).toBe('Looking that up…');
  });
});
