// Moved from shopify-ai-assistant-demo app/src/server/options.test.ts (phase-2-catalog 02d9b6c):
// the picker cases that need only these helpers. The cards the server test built with
// `buildOptionsCard` are written out here, and checked against the tool contract.
//
//   npx vitest run src/assistant/ui/shared/options.test.ts   (in demo-app)
import assert from 'node:assert/strict';
import { describe, it } from 'vitest';
import { findVariant, initialSelection, optionState, selectValue } from '../../../react/shared/options.js';
import { optionsCard } from '../../../react/shared/tools.js';

/** A made-up photo URL named after `c`. */
const photo = (c: string) => `https://cdn.shopify.com/${c}.jpg`;

/** Shape of pawpine.example.com's cushioned harness (trimmed): Color x Size, per-color photos. */
const wild = optionsCard.parse({
  productId: 1,
  title: 'Cushioned Dog Harness',
  handle: 'cushioned-dog-harness',
  url: 'https://x.com/products/cushioned-dog-harness',
  productType: 'Harness',
  image: photo('Oxford'),
  options: [
    {
      name: 'Color',
      values: [
        { value: 'Oxford', swatch: photo('Oxford') },
        { value: 'Cocoa', swatch: photo('Cocoa') },
      ],
    },
    {
      name: 'Harness Size',
      values: [
        { value: 'XS', swatch: null },
        { value: 'S', swatch: null },
      ],
    },
  ],
  variants: [
    {
      id: 1,
      options: ['Oxford', 'XS'],
      price: '36.00',
      compareAtPrice: '48.00',
      available: false,
      image: null,
      lowStock: null,
    },
    {
      id: 2,
      options: ['Oxford', 'S'],
      price: '36.00',
      compareAtPrice: '48.00',
      available: true,
      image: null,
      lowStock: null,
    },
    {
      id: 3,
      options: ['Cocoa', 'XS'],
      price: '38.00',
      compareAtPrice: null,
      available: true,
      image: photo('Cocoa'),
      lowStock: 3,
    },
    {
      id: 4,
      options: ['Cocoa', 'S'],
      price: '38.00',
      compareAtPrice: null,
      available: false,
      image: photo('Cocoa'),
      lowStock: null,
    },
  ],
  selected: ['Oxford', 'S'],
  siblings: null,
});

/** A single-variant product (huebloom shade) with no options. */
const shade = optionsCard.parse({
  productId: 2,
  title: 'Pink Aura',
  handle: 'pink-aura-super-shock-highlighter',
  url: 'https://x.com/products/pink-aura-super-shock-highlighter',
  productType: 'Super Shock Highlighter',
  image: photo('pink'),
  options: [],
  variants: [{ id: 9, options: [], price: '9.00', compareAtPrice: null, available: true, image: null, lowStock: null }],
  selected: [],
  siblings: null,
});

describe('picker choices', () => {
  it('disables sold-out combinations and moves to a real one when a click has no exact match', () => {
    const card = wild;
    const sel = card.selected; // Oxford / S
    assert.equal(optionState(card, sel, 1, 'XS'), 'soldout');
    assert.equal(optionState(card, sel, 0, 'Cocoa'), 'ok'); // Cocoa has XS in stock, so it stays clickable
    assert.deepEqual(selectValue(card, sel, 0, 'Cocoa'), ['Cocoa', 'XS']); // Cocoa / S is sold out -> size moves
    assert.deepEqual(selectValue(card, sel, 1, 'S'), ['Oxford', 'S']);
    assert.equal(findVariant(card, ['Cocoa', 'S'])!.available, false);
    assert.equal(optionState(card, ['Cocoa', 'XS'], 1, 'S'), 'soldout');
  });
  it('finds the only variant of a product with no options', () => {
    assert.equal(findVariant(shade, shade.selected)!.id, 9);
  });
});

describe('initialSelection', () => {
  it('falls back to the first variant when everything is sold out', () => {
    const v = [
      { id: 1, options: ['A'], price: '1.00', compareAtPrice: null, available: false, image: null, lowStock: null },
    ];
    assert.deepEqual(initialSelection(v), ['A']);
  });
});
