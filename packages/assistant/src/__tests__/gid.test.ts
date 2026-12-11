// Product variant GIDs (src/gid.ts).
//
//   npx vitest run src/__tests__/gid.test.ts   (in packages/assistant)
import { describe, expect, it } from 'vitest';

import { fromVariantGid, toVariantGid } from '../gid.js';

describe('toVariantGid', () => {
  it('builds a ProductVariant GID', () => {
    expect(toVariantGid(44713213985049)).toBe('gid://shopify/ProductVariant/44713213985049');
  });

  it.each([1, 44713213985049, Number.MAX_SAFE_INTEGER])('round-trips %d', (id) => {
    expect(fromVariantGid(toVariantGid(id))).toBe(id);
  });

  it.each([0, -1, 1.5, 2 ** 53])('throws RangeError for %d', (id) => {
    expect(() => toVariantGid(id)).toThrow(RangeError);
  });
});

describe('fromVariantGid', () => {
  it.each(['gid://shopify/Product/1', 'gid://shopify/ProductVariant/abc'])('throws RangeError for %s', (gid) => {
    expect(() => fromVariantGid(gid)).toThrow(RangeError);
  });
});
