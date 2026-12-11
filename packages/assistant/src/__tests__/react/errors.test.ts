// Unit tests for what the chat says when a reply or a checkout fails.
//
//   npx vitest run src/__tests__/react/errors.test.ts   (in packages/assistant)
import { describe, expect, it } from 'vitest';

import { CHAT_NO_ANSWER, describeChatFailure, describeCheckoutFailure } from '../../react/errors.js';

describe('describeChatFailure', () => {
  it("shows the server's own message", () => {
    expect(describeChatFailure(new Error('Busy today.'), 'Busy today.')).toBe('Something went wrong: Busy today.');
  });

  it('words a refused request by its status, its own or its cause’s', () => {
    expect(describeChatFailure(Object.assign(new Error('HTTP 429'), { status: 429 }), null)).toMatch(/Too many/);
    expect(describeChatFailure(new Error('x', { cause: { status: 503 } }), null)).toMatch(/unavailable/);
  });

  it('never shows the library’s text', () => {
    expect(describeChatFailure(new Error('Load failed'), null)).toBe(CHAT_NO_ANSWER);
  });
});

describe('describeCheckoutFailure', () => {
  it.each([
    ['storefront_password_required', /password/],
    ['cart_expired', /cleared/],
    ['cart_completed', /cleared/],
    ['invalid_cart', /cleared/],
    ['customer_account_required', /signed-in/],
    ['network_error', /connection/],
    ['web_view_not_supported', /WebView/],
    ['unknown', /Something went wrong/],
  ] as const)('words %s', (code, words) => {
    expect(describeCheckoutFailure(code)).toMatch(words);
  });
});
