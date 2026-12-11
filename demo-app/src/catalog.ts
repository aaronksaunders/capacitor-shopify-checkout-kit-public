/**
 * The home grid's product list. Shopify's development stores come with a generated test catalog
 * (products named after what they test, one with no image, joke descriptions), which does not look
 * like a real shop on camera. So the grid shows a short hand-picked list, in this order, with
 * Ridgeline's own copy. The products themselves, prices, stock and cart are still the store's.
 *
 * Edit `FEATURED` for your own store. When none of its handles exist in the store, the grid falls
 * back to every product that has an image, so the app still works against any store. The Settings
 * switch "Show full catalog" (test builds only) shows every product unfiltered.
 */
import type { ProductDetail } from './lib/storefront';

/** A hand-picked product: its store handle and, optionally, copy that replaces the store's description. */
export interface FeaturedProduct {
  /** Product handle in the store. */
  handle: string;
  /** Description shown on the product screen instead of the store's; omit to keep the store's. */
  description?: string;
}

/** The curated list, in grid order. Six products fill three rows of the two-column grid. */
export const FEATURED: FeaturedProduct[] = [
  {
    handle: 'the-complete-snowboard',
    description:
      'Our all-mountain favourite. A medium flex and a forgiving camber profile that carves on groomers and floats through fresh snow. Five colourways.',
  },
  {
    handle: 'the-hidden-snowboard',
    description:
      'A quiet, stealthy deck for riders who let their riding do the talking. Stiff enough for speed, playful in the park.',
  },
  {
    handle: 'the-videographer-snowboard',
    description: 'Built light for long days of hiking features and filming laps. Soft nose, snappy tail.',
  },
  {
    handle: 'the-collection-snowboard-hydrogen',
    description: 'From our Elements collection. A lively twin that loves side hits and spring slush.',
  },
  {
    handle: 'the-collection-snowboard-liquid',
    description: 'From our Elements collection. A directional shape with a long nose for deep days and tree runs.',
  },
  {
    handle: 'gift-card',
    description: 'Not sure which board? Let them choose. Delivered by email and redeemable on anything in the shop.',
  },
];

/**
 * The product with Ridgeline's copy when it is a featured product, else unchanged. Applied to every
 * product the app loads (grid and product screen), so a background refresh never brings the store's
 * description back.
 */
export function withCuratedCopy(product: ProductDetail): ProductDetail {
  const description = FEATURED.find((featured) => featured.handle === product.handle)?.description;
  return description ? { ...product, description } : product;
}

/**
 * The products to show on the home grid, from everything the store returned (already passed
 * through `withCuratedCopy`). See the header.
 */
export function curate(products: ProductDetail[], fullCatalog: boolean): ProductDetail[] {
  if (fullCatalog) return products;
  const byHandle = new Map(products.map((product) => [product.handle, product]));
  const picked = FEATURED.flatMap(({ handle }) => {
    const product = byHandle.get(handle);
    return product?.featuredImage ? [product] : [];
  });
  return picked.length > 0 ? picked : products.filter((product) => product.featuredImage);
}
