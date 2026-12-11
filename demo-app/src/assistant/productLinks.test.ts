// Unit tests for the app's routes to products tapped in the chat.
//
//   npx vitest run src/assistant/productLinks.test.ts   (in demo-app)
import { describe, expect, it } from 'vitest';

import { chatProductRoute, isFromChat } from './productLinks';

describe('chatProductRoute', () => {
  it('marks the route as opened from the chat, with or without a variant', () => {
    expect(chatProductRoute('the-board')).toBe('/product/the-board?from=assistant');
    expect(chatProductRoute('café-board', '42')).toBe('/product/caf%C3%A9-board?variant=42&from=assistant');
  });

  it('is recognised from the query string', () => {
    expect(isFromChat('?variant=1&from=assistant')).toBe(true);
    expect(isFromChat('?variant=1')).toBe(false);
    expect(isFromChat('')).toBe(false);
  });
});
