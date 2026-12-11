/**
 * Types of the demo's Storefront API client: the error class, the shapes screens work with (products,
 * cart) and the client's interface. `storefront.ts` re-exports all of it, so screens import from there.
 */
import type { Money } from './money';

/** What went wrong, from the shopper's point of view. */
export type StorefrontErrorKind =
  /** `.env` has no store domain or token, so no request was sent. */
  | 'not-configured'
  /** The request never got an HTTP response (offline, DNS, TLS). */
  | 'offline'
  /** Shopify answered with a non-2xx status; see `status`. */
  | 'http'
  /** The GraphQL response had `errors`, or no `data`. */
  | 'api'
  /** A cart mutation returned `userErrors` (for example a sold-out variant). */
  | 'cart';

/** A failed Storefront API call. `message` is diagnostic; show `describeError(error)` to people. */
export class StorefrontError extends Error {
  /** Category used to pick the user-facing message. */
  readonly kind: StorefrontErrorKind;
  /** HTTP status when `kind` is `http`. */
  readonly status?: number;
  /** Shopify's own messages for `cart` errors. They are written for buyers, so they may be shown. */
  readonly userMessages: string[];

  /** Creates an error of `kind`; `options` carries the HTTP status or Shopify's user error messages. */
  constructor(kind: StorefrontErrorKind, message: string, options: { status?: number; userMessages?: string[] } = {}) {
    super(message);
    this.name = 'StorefrontError';
    this.kind = kind;
    this.status = options.status;
    this.userMessages = options.userMessages ?? [];
  }
}

/** A product or variant image. */
export interface ShopImage {
  /** CDN URL, already resized by the query's `transform`. */
  url: string;
  /** Alt text from Shopify admin; `null` when the merchant left it empty. */
  altText: string | null;
}

/** A product as the grid shows it. */
export interface ProductSummary {
  /** Product GID. */
  id: string;
  /** URL handle, used in the app's own route `/product/:handle`. */
  handle: string;
  /** Product title. */
  title: string;
  /** Main image; `null` when the product has none. */
  featuredImage: ShopImage | null;
  /** Lowest variant price ("from" price when variants differ). */
  price: Money;
  /** Lowest compare-at price; `null` or not higher than `price` when there is no sale. */
  compareAtPrice: Money | null;
  /** Whether any variant can be bought. */
  availableForSale: boolean;
}

/** A product option such as Color, with its values in the merchant's order. */
export interface ProductOption {
  /** Option name, for example `Color`. */
  name: string;
  /** Values, for example `["Ice", "Dawn"]`. */
  values: string[];
}

/** One buyable variant of a product. */
export interface ProductVariant {
  /** Variant GID: the `merchandiseId` of a cart line. */
  id: string;
  /** Variant title, `Default Title` for products without options. */
  title: string;
  /** Whether it can be added to a cart. */
  availableForSale: boolean;
  /** Price of one unit. */
  price: Money;
  /** "Was" price, when the merchant set one. */
  compareAtPrice: Money | null;
  /** Variant image; `null` falls back to the product images. */
  image: ShopImage | null;
  /** The option values that select this variant. */
  selectedOptions: { name: string; value: string }[];
}

/** A product with everything the detail screen needs. */
export interface ProductDetail extends ProductSummary {
  /** Plain-text description (Shopify strips the HTML). */
  description: string;
  /** Up to six images, the featured one first. */
  images: ShopImage[];
  /** Options; a single `Title` option means the product has no real choices. */
  options: ProductOption[];
  /** Up to 50 variants. */
  variants: ProductVariant[];
}

/** One line of the cart. */
export interface CartLine {
  /** Cart line GID, used to change or remove the line. */
  id: string;
  /** Units on this line. */
  quantity: number;
  /** Line total after discounts. */
  total: Money;
  /** The variant on this line. */
  merchandise: {
    /** Variant GID. */
    id: string;
    /** Variant title, `Default Title` when the product has no options. */
    title: string;
    /** Variant image, else the product's featured image. */
    image: ShopImage | null;
    /** Price of one unit. */
    price: Money;
    /** The product it belongs to. */
    product: { title: string; handle: string };
  };
}

/** A Storefront API cart, reduced to what the app shows. */
export interface Cart {
  /** Cart GID; saved on the device so the cart survives restarts. */
  id: string;
  /** The URL to present with the plugin. It carries the cart key, so never log it. */
  checkoutUrl: string;
  /** Sum of all line quantities: the badge count. */
  totalQuantity: number;
  /** Sum of line totals before taxes and shipping. */
  subtotal: Money;
  /** Lines in the order Shopify returns them. */
  lines: CartLine[];
}

/** How to reach the store. Tests pass their own `fetch`. */
export interface StorefrontConfig {
  /** Host such as `your-store.myshopify.com`; a scheme or trailing slash is removed. */
  storeDomain: string;
  /** The PUBLIC Storefront API token. */
  accessToken: string;
  /** Defaults to the global `fetch`. */
  fetch?: typeof fetch;
}

/** The operations the app needs. All reject with `StorefrontError`. */
export interface StorefrontClient {
  /** Whether a domain and token are set; when `false` every call rejects with `not-configured`. */
  readonly configured: boolean;
  /** The store host, for display in Settings (never the token). */
  readonly storeDomain: string;
  /** The ISO 4217 code of the currency the store sells in, for example `USD`. */
  fetchShopCurrency(): Promise<string>;
  /** The first `first` products, in the store's default order, with all the detail fields. */
  fetchProducts(first?: number): Promise<ProductDetail[]>;
  /** One product by handle; `null` when no product has that handle on this storefront. */
  fetchProduct(handle: string): Promise<ProductDetail | null>;
  /**
   * The handle of the product with this global ID (`gid://shopify/Product/…`, as an order line carries
   * it), or `null` when the store no longer sells it (deleted, or not on this storefront's sales channel).
   */
  fetchProductHandle(productId: string): Promise<string | null>;
  /** The cart, or `null` when it no longer exists (expired or already checked out). */
  fetchCart(cartId: string): Promise<Cart | null>;
  /** Creates a cart holding `quantity` of one variant. */
  createCart(variantId: string, quantity: number): Promise<Cart>;
  /** Adds `quantity` of a variant; Shopify merges it into an existing line of that variant. */
  addLines(cartId: string, variantId: string, quantity: number): Promise<Cart>;
  /** Sets a line's quantity. Use `removeLines` for zero. */
  updateLine(cartId: string, lineId: string, quantity: number): Promise<Cart>;
  /** Removes lines. */
  removeLines(cartId: string, lineIds: string[]): Promise<Cart>;
}
