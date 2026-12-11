// Unit tests for variant selection on the product screen. Run: npm test
import { describe, expect, it } from 'vitest';

import { makeVariant } from '../test/fixtures';

import { findVariant, initialSelection, isValueAvailable, visibleOptions } from './variants';

/** Three variants of a board in two colours and sizes; the first is sold out. */
const variants = [
  makeVariant('ice-s', { Color: 'Ice', Size: 'S' }, false),
  makeVariant('ice-m', { Color: 'Ice', Size: 'M' }),
  makeVariant('dawn-s', { Color: 'Dawn', Size: 'S' }),
];

describe('variants', () => {
  it('hides the single Default Title option', () => {
    expect(visibleOptions([{ name: 'Title', values: ['Default Title'] }])).toEqual([]);
    expect(visibleOptions([{ name: 'Color', values: ['Ice', 'Dawn'] }])).toHaveLength(1);
  });

  it('starts on the first variant for sale', () => {
    expect(initialSelection(variants)).toEqual({ Color: 'Ice', Size: 'M' });
    expect(initialSelection([variants[0]])).toEqual({ Color: 'Ice', Size: 'S' });
    expect(initialSelection([])).toEqual({});
  });

  it('starts on the variant a link names, sold out or not', () => {
    const linked = [
      makeVariant('gid://shopify/ProductVariant/11', { Color: 'Ice' }),
      makeVariant('gid://shopify/ProductVariant/1', { Color: 'Dawn' }, false),
    ];
    expect(initialSelection(linked, '1')).toEqual({ Color: 'Dawn' });
    expect(initialSelection(linked, '11')).toEqual({ Color: 'Ice' });
    expect(initialSelection(linked, '999')).toEqual({ Color: 'Ice' });
    expect(initialSelection(linked, null)).toEqual({ Color: 'Ice' });
  });

  it('finds the variant for a full selection only', () => {
    expect(findVariant(variants, { Color: 'Dawn', Size: 'S' })?.id).toBe('dawn-s');
    expect(findVariant(variants, { Color: 'Dawn', Size: 'M' })).toBeUndefined();
    expect(findVariant(variants, { Color: 'Dawn' })).toBeUndefined();
  });

  it('marks values that lead to a sold-out or missing variant as unavailable', () => {
    const selection = { Color: 'Ice', Size: 'M' };
    expect(isValueAvailable(variants, selection, 'Size', 'S')).toBe(false); // ice-s sold out
    expect(isValueAvailable(variants, selection, 'Color', 'Dawn')).toBe(false); // dawn-m missing
    expect(isValueAvailable(variants, { Color: 'Dawn', Size: 'M' }, 'Size', 'S')).toBe(true);
  });
});
