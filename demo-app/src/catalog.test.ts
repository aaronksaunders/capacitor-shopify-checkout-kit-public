// Unit tests for the curated home grid (catalog.ts): order, hidden products, copy, the full-catalog
// switch and the fallback for stores without the featured handles. Run: npm test
import { describe, expect, it } from 'vitest';

import { FEATURED, curate, withCuratedCopy } from './catalog';
import type { ProductDetail } from './lib/storefront';
import { usd } from './test/fixtures';

/** A product with `handle`; `image` false gives it no image. */
function product(handle: string, image = true): ProductDetail {
  return {
    id: `gid://shopify/Product/${handle}`,
    handle,
    title: handle,
    featuredImage: image ? { url: `https://cdn.example/${handle}.png`, altText: null } : null,
    price: usd('10'),
    compareAtPrice: null,
    availableForSale: true,
    description: 'This PREMIUM snowboard is so SUPERDUPER awesome!',
    images: [],
    options: [],
    variants: [],
  };
}

/** What a development store's generated catalog returns, in the store's order. */
const store = [
  product('the-inventory-not-tracked-snowboard'),
  product('gift-card'),
  product('the-minimal-snowboard', false),
  product('the-hidden-snowboard'),
  product('the-complete-snowboard'),
  product('the-videographer-snowboard'),
  product('selling-plans-ski-wax'),
  product('the-collection-snowboard-hydrogen'),
  product('the-out-of-stock-snowboard'),
  product('the-collection-snowboard-liquid'),
];

describe('curate', () => {
  it('shows the featured products in the curated order', () => {
    expect(curate(store, false).map((p) => p.handle)).toEqual(FEATURED.map((f) => f.handle));
  });

  it('keeps test-sounding products and products without an image out', () => {
    const handles = curate(store, false).map((p) => p.handle);
    for (const hidden of [
      'the-inventory-not-tracked-snowboard',
      'the-minimal-snowboard',
      'selling-plans-ski-wax',
      'the-out-of-stock-snowboard',
    ]) {
      expect(handles).not.toContain(hidden);
    }
  });

  it('replaces the store description of featured products with the curated copy', () => {
    const complete = withCuratedCopy(product('the-complete-snowboard'));
    expect(complete.description).not.toContain('SUPERDUPER');
    expect(complete.description).toBe(FEATURED[0].description);
    const other = product('the-minimal-snowboard');
    expect(withCuratedCopy(other)).toBe(other);
  });

  it('drops a featured product that has no image', () => {
    const withoutImage = store.map((p) => (p.handle === 'the-hidden-snowboard' ? product(p.handle, false) : p));
    expect(curate(withoutImage, false).map((p) => p.handle)).not.toContain('the-hidden-snowboard');
  });

  it('shows everything, unchanged, with the full catalog switch on', () => {
    expect(curate(store, true)).toBe(store);
  });

  it('falls back to every product with an image for a store without the featured handles', () => {
    const other = [product('a'), product('b', false), product('c')];
    expect(curate(other, false).map((p) => p.handle)).toEqual(['a', 'c']);
  });
});
