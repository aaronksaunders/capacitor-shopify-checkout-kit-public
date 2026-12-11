/**
 * What the demo asks the Storefront API for and how it reads the answer: the GraphQL field selections,
 * the shapes the API returns, and the mappers from those to the app's `ProductDetail` and `Cart`.
 * `storefront.ts` sends the requests; nothing here touches the network.
 */
import type { Money } from './money';
import { StorefrontError } from './storefrontTypes';
import type { Cart, ProductDetail, ProductSummary, ProductVariant, ShopImage } from './storefrontTypes';

/**
 * Image fields with a size cap, so nothing downloads full-size photos. The grid and the product
 * gallery use the same size, so the gallery's first image is already in the image cache.
 */
export const IMAGE = 'url(transform: { maxWidth: 800 }) altText';
/** Money fields. */
export const MONEY = 'amount currencyCode';
/** Product fields the grid and the detail screen share. */
export const SUMMARY = `id handle title availableForSale
  featuredImage { ${IMAGE} }
  priceRange { minVariantPrice { ${MONEY} } }
  compareAtPriceRange { minVariantPrice { ${MONEY} } }`;
/**
 * Everything the product screen needs. The grid asks for it too, so opening a product renders at
 * once from the list instead of waiting for a second request during the page transition.
 */
export const DETAIL = `${SUMMARY}
  description
  images(first: 6) { nodes { ${IMAGE} } }
  options { name optionValues { name } }
  variants(first: 50) { nodes {
    id title availableForSale
    price { ${MONEY} } compareAtPrice { ${MONEY} }
    image { ${IMAGE} }
    selectedOptions { name value }
  } }`;
/** Cart fields; matches `RawCart`. */
export const CART = `id checkoutUrl totalQuantity
  cost { subtotalAmount { ${MONEY} } }
  lines(first: 100) { nodes {
    id quantity
    cost { totalAmount { ${MONEY} } }
    merchandise { ... on ProductVariant {
      id title image { ${IMAGE} } price { ${MONEY} }
      product { title handle featuredImage { ${IMAGE} } }
    } }
  } }`;
/** Selection every cart mutation returns. */
export const CART_PAYLOAD = `cart { ${CART} } userErrors { field message }`;

/** Product fields as the API returns them; `toSummary` maps them to `ProductSummary`. */
export interface RawSummary {
  /** Product GID. */
  id: string;
  /** URL handle. */
  handle: string;
  /** Product title. */
  title: string;
  /** Whether any variant is for sale. */
  availableForSale: boolean;
  /** Main image, if any. */
  featuredImage: ShopImage | null;
  /** Cheapest variant price. */
  priceRange: { minVariantPrice: Money };
  /** Cheapest compare-at price; Shopify sends `0.0` when there is none. */
  compareAtPriceRange: { minVariantPrice: Money } | null;
}

/** A product with `DETAIL`'s fields as the API returns it; `toDetail` maps it to `ProductDetail`. */
export interface RawDetail extends RawSummary {
  /** Plain-text description. */
  description: string;
  /** Up to six images. */
  images: { nodes: ShopImage[] };
  /** Options with their values. */
  options: { name: string; optionValues: { name: string }[] }[];
  /** Up to 50 variants, already in `ProductVariant`'s shape. */
  variants: { nodes: ProductVariant[] };
}

/** A cart as the API returns it; `toCart` maps it to `Cart`. */
export interface RawCart {
  /** Cart GID. */
  id: string;
  /** URL to present. */
  checkoutUrl: string;
  /** Sum of line quantities. */
  totalQuantity: number;
  /** Cart cost; only the subtotal is used. */
  cost: { subtotalAmount: Money };
  /** Up to 100 lines, each with its variant and product. */
  lines: {
    nodes: {
      id: string;
      quantity: number;
      cost: { totalAmount: Money };
      merchandise: {
        id: string;
        title: string;
        image: ShopImage | null;
        price: Money;
        product: { title: string; handle: string; featuredImage: ShopImage | null };
      };
    }[];
  };
}

/** What every cart mutation returns. */
export interface CartPayload {
  /** The cart after the change; `null` when it failed. */
  cart: RawCart | null;
  /** Why it failed, in words written for buyers; empty on success. */
  userErrors: { field: string[] | null; message: string }[];
}

/** Maps the API's product fields to `ProductSummary`. */
export function toSummary(raw: RawSummary): ProductSummary {
  return {
    id: raw.id,
    handle: raw.handle,
    title: raw.title,
    featuredImage: raw.featuredImage,
    price: raw.priceRange.minVariantPrice,
    compareAtPrice: raw.compareAtPriceRange?.minVariantPrice ?? null,
    availableForSale: raw.availableForSale,
  };
}

/** Maps the API's product fields to `ProductDetail`. */
export function toDetail(raw: RawDetail): ProductDetail {
  return {
    ...toSummary(raw),
    description: raw.description,
    images: raw.images.nodes,
    options: raw.options.map((option) => ({
      name: option.name,
      values: option.optionValues.map((value) => value.name),
    })),
    variants: raw.variants.nodes,
  };
}

/** Maps the API's cart to `Cart`; a line without a variant image uses the product image. */
export function toCart(raw: RawCart): Cart {
  return {
    id: raw.id,
    checkoutUrl: raw.checkoutUrl,
    totalQuantity: raw.totalQuantity,
    subtotal: raw.cost.subtotalAmount,
    lines: raw.lines.nodes.map((line) => ({
      id: line.id,
      quantity: line.quantity,
      total: line.cost.totalAmount,
      merchandise: {
        id: line.merchandise.id,
        title: line.merchandise.title,
        image: line.merchandise.image ?? line.merchandise.product.featuredImage,
        price: line.merchandise.price,
        product: { title: line.merchandise.product.title, handle: line.merchandise.product.handle },
      },
    })),
  };
}

/** The cart from a mutation payload, or a `cart` error carrying Shopify's user errors. */
export function unwrapCart(payload: CartPayload): Cart {
  if (payload.userErrors.length || !payload.cart) {
    const userMessages = payload.userErrors.map((error) => error.message);
    throw new StorefrontError('cart', userMessages.join('; ') || 'No cart returned', { userMessages });
  }
  return toCart(payload.cart);
}
