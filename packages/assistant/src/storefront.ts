// The Storefront API requests behind the cart: fetch, create, add, update and remove.
import type { Cart, CartLine, CartWarning } from './cart.js';
import { fromVariantGid } from './gid.js';
import { warn } from './log.js';

/** Storefront API version used when none is given; the same as the plugin's. */
export const DEFAULT_STOREFRONT_API_VERSION = '2026-10';

/** How long a request may take when `timeoutMs` is not given. */
const DEFAULT_TIMEOUT_MS = 10000;

/** Which store to talk to. Both values are public. */
export interface StorefrontSettings {
  /** The store's domain, for example `example.myshopify.com`. A scheme or trailing slash is ignored. */
  storeDomain: string;
  /** Public Storefront API access token. */
  storefrontAccessToken: string;
  /** Defaults to `DEFAULT_STOREFRONT_API_VERSION`. */
  apiVersion?: string;
}

/** Options of `createStorefrontCartApi`. */
export interface StorefrontCartApiOptions extends StorefrontSettings {
  /** Used for every request; defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
  /** A request, including reading its body, is aborted after this long. Default 10000. */
  timeoutMs?: number;
}

/**
 * Why a Storefront request failed: settings missing, no connection, timed out, non-2xx status,
 * GraphQL `errors`, a mutation's `userErrors` (or no cart), or a body that is not the expected JSON.
 * `out_of_stock` comes only from `CartController.add`: Shopify accepted the request but, for lack of
 * stock, none of the units can be said to have been added. A `StorefrontCartApi` reports that as a
 * warning on a successful cart, not as an error.
 */
export type StorefrontErrorCode =
  'not_configured' | 'network' | 'timeout' | 'http' | 'graphql' | 'user_error' | 'bad_response' | 'out_of_stock';

/** One entry of a mutation's `userErrors`. */
type UserError = { code?: string; field?: string[]; message: string };

/**
 * A failed Storefront request. When it comes from a `StorefrontCartApi`, neither the message,
 * `userErrors` nor `cause` contains the access token, even when the server or `fetch` echoes it.
 * (The constructor stores what it is given.)
 */
export class StorefrontError extends Error {
  /** What kind of failure this is. */
  readonly code: StorefrontErrorCode;
  /** HTTP status, when the code is `http`. */
  readonly status?: number;
  /** Shopify's `userErrors`, when the code is `user_error`. Empty when it sent no cart and no reason. */
  readonly userErrors?: UserError[];

  /** Builds the error; `options` fills `status` and `userErrors`. */
  constructor(code: StorefrontErrorCode, message: string, options?: { status?: number; userErrors?: UserError[] }) {
    super(message);
    this.name = 'StorefrontError';
    this.code = code;
    this.status = options?.status;
    this.userErrors = options?.userErrors;
  }
}

/** A line to put in a cart. */
export interface CartLineInput {
  /** ProductVariant GID. */
  merchandiseId: string;
  /** Number of units. */
  quantity: number;
}

/**
 * The cart operations of the Storefront API. Every method rejects with `StorefrontError`. A returned
 * cart lists at most its first 100 lines; `totalQuantity` and `subtotal` are Shopify's own totals.
 *
 * Shopify does not treat missing stock as a failure: a change succeeds with fewer units than asked
 * for, or none, and says so in `warnings`, which the returned cart carries. A sold-out line comes
 * back with quantity 0. Such lines are never listed, and after a change that returns one, one more
 * request removes them at Shopify. If that request fails it is only logged.
 */
export interface StorefrontCartApi {
  /** The cart, or null when Shopify has no such cart. */
  fetchCart(cartId: string): Promise<Cart | null>;
  /** A new cart holding `lines`. */
  createCart(lines: CartLineInput[]): Promise<Cart>;
  /** Adds `lines` to an existing cart. */
  addLines(cartId: string, lines: CartLineInput[]): Promise<Cart>;
  /** Sets the quantity of one line. */
  updateLine(cartId: string, lineId: string, quantity: number): Promise<Cart>;
  /** Removes lines. */
  removeLines(cartId: string, lineIds: string[]): Promise<Cart>;
}

/** The cart fields every operation selects; `toCart` reads exactly these. */
const CART_FRAGMENT = `fragment CartFields on Cart {
  id
  checkoutUrl
  totalQuantity
  cost { subtotalAmount { amount currencyCode } }
  lines(first: 100) {
    nodes {
      id
      quantity
      cost { amountPerQuantity { amount } }
      merchandise { ... on ProductVariant { id title image { url } product { title } } }
    }
  }
}`;

/** The document of a mutation `field` taking `parameters`, passed to the field as `args`. */
function mutation(field: string, parameters: string, args: string): string {
  return `mutation(${parameters}) { ${field}(${args}) { cart { ...CartFields } userErrors { code field message } warnings { code message } } }
${CART_FRAGMENT}`;
}

/** Reads one cart. */
const CART_QUERY = `query($id: ID!) { cart(id: $id) { ...CartFields } }
${CART_FRAGMENT}`;
/** Creates a cart. */
const CART_CREATE = mutation('cartCreate', '$input: CartInput!', 'input: $input');
/** Adds lines to a cart. */
const CART_LINES_ADD = mutation(
  'cartLinesAdd',
  '$cartId: ID!, $lines: [CartLineInput!]!',
  'cartId: $cartId, lines: $lines',
);
/** Changes lines of a cart. */
const CART_LINES_UPDATE = mutation(
  'cartLinesUpdate',
  '$cartId: ID!, $lines: [CartLineUpdateInput!]!',
  'cartId: $cartId, lines: $lines',
);
/** Removes lines from a cart. */
const CART_LINES_REMOVE = mutation(
  'cartLinesRemove',
  '$cartId: ID!, $lineIds: [ID!]!',
  'cartId: $cartId, lineIds: $lineIds',
);

/** A JSON object whose fields have not been checked yet. */
type Json = Record<string, unknown>;

/** The error for a reply that is not what the request should produce. */
const badResponse = (): StorefrontError =>
  new StorefrontError('bad_response', 'The Storefront API sent an unexpected response');

/** `value` as an object. @throws StorefrontError `bad_response` when it is not one. */
function object(value: unknown): Json {
  if (typeof value !== 'object' || value === null || Array.isArray(value)) throw badResponse();
  return value as Json;
}

/** `value` as a string. @throws StorefrontError `bad_response` when it is not one. */
function string(value: unknown): string {
  if (typeof value !== 'string') throw badResponse();
  return value;
}

/** `value` as a number. @throws StorefrontError `bad_response` when it is not one. */
function number(value: unknown): number {
  if (typeof value !== 'number') throw badResponse();
  return value;
}

/** `value` as an array. @throws StorefrontError `bad_response` when it is not one. */
function array(value: unknown): unknown[] {
  if (!Array.isArray(value)) throw badResponse();
  return value;
}

/** The numeric id in a ProductVariant GID. @throws StorefrontError `bad_response` for anything else. */
function variantId(value: unknown): number {
  try {
    return fromVariantGid(string(value));
  } catch {
    throw badResponse();
  }
}

/** A line of `CART_FRAGMENT` as a `CartLine`. @throws StorefrontError `bad_response` */
function toLine(value: unknown): CartLine {
  const line = object(value);
  const variant = object(line.merchandise);
  const product = string(object(variant.product).title);
  const title = string(variant.title);
  return {
    id: string(line.id),
    variantId: variantId(variant.id),
    // Shopify names the only variant of a product without options "Default Title".
    title: title === 'Default Title' ? product : `${product} - ${title}`,
    quantity: number(line.quantity),
    price: string(object(object(line.cost).amountPerQuantity).amount),
    image: variant.image === null ? null : string(object(variant.image).url),
  };
}

/**
 * A cart of `CART_FRAGMENT` as a `Cart`, without its zero-quantity lines, and the ids of those lines.
 *
 * @throws StorefrontError `bad_response`
 */
function parseCart(value: unknown): { cart: Cart; emptyLineIds: string[] } {
  const cart = object(value);
  const subtotal = object(object(cart.cost).subtotalAmount);
  const lines = array(object(cart.lines).nodes).map(toLine);
  return {
    cart: {
      id: string(cart.id),
      checkoutUrl: string(cart.checkoutUrl),
      totalQuantity: number(cart.totalQuantity),
      subtotal: string(subtotal.amount),
      currencyCode: string(subtotal.currencyCode),
      lines: lines.filter((line) => line.quantity > 0),
    },
    emptyLineIds: lines.filter((line) => line.quantity <= 0).map((line) => line.id),
  };
}

/**
 * The Storefront cart client for one store. Makes no request until a method is called; with a blank
 * domain or token every method rejects with `not_configured`. Requests are not retried.
 */
export function createStorefrontCartApi(options: StorefrontCartApiOptions): StorefrontCartApi {
  const domain = options.storeDomain
    .trim()
    .replace(/^https?:\/\//i, '')
    .replace(/\/+$/, '');
  const token = options.storefrontAccessToken.trim();
  const apiVersion = options.apiVersion ?? DEFAULT_STOREFRONT_API_VERSION;
  const timeoutMs = options.timeoutMs ?? DEFAULT_TIMEOUT_MS;
  // The global is looked up per request, and called on `globalThis` as browsers require.
  const send: typeof fetch = options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  /** `text` with the access token blanked out. Applied to everything an error quotes. */
  const redact = (text: unknown): string => String(text).split(token).join('[redacted]');

  /**
   * Sends one GraphQL request and returns the reply's `data`.
   *
   * @throws StorefrontError for every failure except `user_error`, which the caller detects.
   */
  async function request(query: string, variables: Json): Promise<Json> {
    if (!domain || !token) {
      throw new StorefrontError('not_configured', 'The store domain and Storefront access token are required');
    }
    // Not `AbortSignal.timeout`, which older WebViews lack.
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    let response: Response;
    let text: string;
    try {
      response = await send(`https://${domain}/api/${apiVersion}/graphql.json`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'X-Shopify-Storefront-Access-Token': token },
        body: JSON.stringify({ query, variables }),
        signal: controller.signal,
      });
      text = await response.text();
    } catch (error) {
      if (controller.signal.aborted) {
        throw new StorefrontError('timeout', `The Storefront API did not answer within ${timeoutMs} ms`);
      }
      // The original error is not attached as `cause`: it may quote the request headers.
      throw new StorefrontError('network', `Could not reach the Storefront API: ${redact(error)}`);
    } finally {
      clearTimeout(timer);
    }
    if (!response.ok) {
      throw new StorefrontError('http', `The Storefront API answered with status ${response.status}`, {
        status: response.status,
      });
    }
    let body: unknown;
    try {
      body = JSON.parse(text);
    } catch {
      // The parse error quotes the body, so it is dropped.
      throw badResponse();
    }
    const { errors, data } = object(body);
    if (Array.isArray(errors) && errors.length > 0) {
      const messages = errors.map((error: { message?: unknown } | null) => redact(error?.message)).join('; ');
      throw new StorefrontError('graphql', `The Storefront API reported: ${messages}`);
    }
    return object(data);
  }

  /** A `userErrors` entry with only the known fields, all redacted. */
  function toUserError(value: unknown): UserError {
    const { code, field, message } = object(value);
    return {
      ...(code != null && { code: redact(code) }),
      ...(Array.isArray(field) && { field: field.map(redact) }),
      message: redact(message),
    };
  }

  /** A `warnings` entry with only the known fields, both redacted. */
  function toWarning(value: unknown): CartWarning {
    const { code, message } = object(value);
    return { code: redact(code), message: redact(message) };
  }

  /**
   * Runs a mutation and parses the cart under `data[field]`, adding the warnings if there are any.
   *
   * @throws StorefrontError `user_error` when there are `userErrors` (even alongside a cart) or the
   *   cart is null.
   */
  async function run(field: string, query: string, variables: Json): Promise<ReturnType<typeof parseCart>> {
    const result = object((await request(query, variables))[field]);
    const userErrors = array(result.userErrors).map(toUserError);
    if (userErrors.length > 0 || result.cart === null) {
      const reasons = userErrors.map((error) => error.message).join('; ') || 'no cart was returned';
      throw new StorefrontError('user_error', `${field} failed: ${reasons}`, { userErrors });
    }
    const parsed = parseCart(result.cart);
    const warnings = array(result.warnings ?? []).map(toWarning);
    if (warnings.length > 0) parsed.cart.warnings = warnings;
    return parsed;
  }

  /**
   * `run`, followed by the removal of any zero-quantity lines it returned. The cart returned is the
   * one from the first request: removing empty lines changes no total. Never rejects because of the
   * removal. See `StorefrontCartApi`.
   */
  async function mutate(field: string, query: string, variables: Json): Promise<Cart> {
    const { cart, emptyLineIds } = await run(field, query, variables);
    if (emptyLineIds.length > 0) {
      try {
        await run('cartLinesRemove', CART_LINES_REMOVE, { cartId: cart.id, lineIds: emptyLineIds });
      } catch (error) {
        warn('could not remove an empty cart line', error);
      }
    }
    return cart;
  }

  return {
    /** See `StorefrontCartApi`. */
    async fetchCart(cartId) {
      const { cart } = await request(CART_QUERY, { id: cartId });
      // Only an explicit null means "no such cart"; a missing field is a bad response.
      return cart === null ? null : parseCart(cart).cart;
    },
    /** See `StorefrontCartApi`. */
    createCart: (lines) => mutate('cartCreate', CART_CREATE, { input: { lines } }),
    /** See `StorefrontCartApi`. */
    addLines: (cartId, lines) => mutate('cartLinesAdd', CART_LINES_ADD, { cartId, lines }),
    /** See `StorefrontCartApi`. */
    updateLine: (cartId, lineId, quantity) =>
      mutate('cartLinesUpdate', CART_LINES_UPDATE, { cartId, lines: [{ id: lineId, quantity }] }),
    /** See `StorefrontCartApi`. */
    removeLines: (cartId, lineIds) => mutate('cartLinesRemove', CART_LINES_REMOVE, { cartId, lineIds }),
  };
}
