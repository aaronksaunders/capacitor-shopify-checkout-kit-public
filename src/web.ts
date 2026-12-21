import { WebPlugin } from '@capacitor/core';

import type {
  CartLineInput,
  CheckoutConfiguration,
  ConfigureOptions,
  GeolocationResponseOptions,
  PreloadOptions,
  PresentCartOptions,
  PresentCartRejectCode,
  PresentCartResult,
  PresentOptions,
  PresentResult,
  PendingCheckoutResult,
  StorefrontOptions,
  AttachCustomerToCartOptions,
  AttachCustomerToCartResult,
  CustomerAccountOptions,
  CustomerOrderDetail,
  CustomerAddressLookup,
  CustomerOrderLookup,
  CustomerOrderPage,
  CustomerProfile,
  RegisterDeviceOptions,
  RegisterDeviceResult,
  CustomerOrdersOptions,
  CustomerSession,
  OrderTracking,
  ShopifyCheckoutKitPlugin,
  SignInCustomerOptions,
  SignOutCustomerOptions,
} from './definitions.js';

/** Builds an `Error` carrying `code: 'INVALID_URL'`, the code the native implementations reject with. */
function invalidUrl(message: string): Error {
  return Object.assign(new Error(message), { code: 'INVALID_URL' });
}

/**
 * Throws, with code `INVALID_URL`, unless `url` is a string holding an absolute `https://` URL with a
 * host. `http://` and every other scheme are rejected, as on iOS and Android; surrounding whitespace
 * is accepted.
 */
export function assertCheckoutUrl(url: unknown): asserts url is string {
  if (typeof url !== 'string' || url.trim() === '') {
    throw invalidUrl('A checkout `url` is required.');
  }
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    throw invalidUrl(`Invalid checkout url: ${url}`);
  }
  // Checkout Kit only loads https, so anything else would fail after `present` resolved.
  if (parsed.protocol !== 'https:') {
    throw invalidUrl(`Checkout url must use https: ${url}`);
  }
  // `new URL` also accepts `https:path` (which `location.assign` would resolve against the page)
  // and `https:///path` (which the native implementations reject for having no host).
  if (!/^\s*https:\/\/[^/\\]/i.test(url)) {
    throw invalidUrl(`Invalid checkout url: ${url}`);
  }
}

/**
 * `value` lower-cased when it is a `<store>.myshopify.com` host, else `''`. The Storefront token is sent to this
 * host, so no other is accepted. Same rule as `StoreDomain.kt` and `StoreDomain.swift`; keep the three in step.
 */
const storeDomainOf = (value: string): string => {
  const domain = value.toLowerCase();
  return /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/.test(domain) ? domain : '';
};

/**
 * `value` when it is `YYYY-MM` or `unstable`, else `''`. It is part of request URLs, so nothing else is accepted.
 * Same rule as `ApiVersion.kt` and `ApiVersion.swift`; keep the three in step.
 */
const apiVersionOf = (value: string): string => (/^(\d{4}-(0[1-9]|1[0-2])|unstable)$/.test(value) ? value : '');

/** Storefront API version used when `configureStorefront` is given none; the same default as iOS and Android. */
const DEFAULT_API_VERSION = '2026-10';

/** The only `merchandiseId` form `presentCart` accepts. */
const VARIANT_GID = /^gid:\/\/shopify\/ProductVariant\/\d+$/;

/** Largest `quantity` `presentCart` accepts: the largest GraphQL `Int`, which is what Shopify takes. */
const MAX_QUANTITY = 2147483647;

/**
 * The Storefront API mutation `presentCart` creates the cart with. `totalQuantity` and `warnings` are
 * how missing stock shows: Shopify leaves `userErrors` empty and returns a cart holding fewer units
 * than asked for, or none.
 */
const CART_CREATE_MUTATION =
  'mutation($input: CartInput!) { cartCreate(input: $input) { cart { id checkoutUrl totalQuantity } userErrors { field message code } warnings { code message } } }';

/** The `cartCreate` reply, as far as it is read. Every field may be missing in a bad reply. */
interface CartCreateReply {
  /** Absent or null when the request as a whole failed. */
  data?: {
    cartCreate?: {
      cart?: { id?: unknown; checkoutUrl?: unknown; totalQuantity?: unknown } | null;
      userErrors?: { message?: string }[];
      warnings?: { message?: string }[];
    } | null;
  } | null;
  /** GraphQL errors; any means the request failed. */
  errors?: { message?: string }[];
}

/** Builds an `Error` carrying one of the `presentCart` / `configureStorefront` reject codes. */
function rejection(code: PresentCartRejectCode, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/**
 * Returns the lines to send, holding only `merchandiseId` and `quantity`. Throws `INVALID_OPTIONS`
 * unless `lines` is a non-empty array and every line is valid (see `CartLineInput`).
 */
function cartLines(lines: unknown): CartLineInput[] {
  if (!Array.isArray(lines) || lines.length === 0) {
    throw rejection('INVALID_OPTIONS', '`lines` must be a non-empty array.');
  }
  return lines.map((line: Partial<CartLineInput> | null | undefined) => {
    const { merchandiseId, quantity } = line ?? {};
    if (typeof merchandiseId !== 'string' || !VARIANT_GID.test(merchandiseId)) {
      throw rejection('INVALID_OPTIONS', '`merchandiseId` must be gid://shopify/ProductVariant/<digits>.');
    }
    if (typeof quantity !== 'number' || !Number.isInteger(quantity) || quantity < 1 || quantity > MAX_QUANTITY) {
      throw rejection('INVALID_OPTIONS', `\`quantity\` must be a whole number from 1 to ${MAX_QUANTITY}.`);
    }
    return { merchandiseId, quantity };
  });
}

/**
 * Web fallback, not web checkout support: it exists so code shared with a native app runs in a
 * browser. There is no native sheet on the web, so `present` navigates the page to the checkout URL
 * (the buyer leaves the app, no checkout events are emitted and nothing returns the buyer).
 * `presentCart` does create the cart (a Storefront API request from the browser) before navigating.
 * Configuration is kept in memory so `getConfiguration` round-trips.
 */
export class ShopifyCheckoutKitWeb extends WebPlugin implements ShopifyCheckoutKitPlugin {
  /**
   * In-memory copy of the configuration, starting from the native defaults. Nothing on the web reads
   * it except `getConfiguration`; it is lost when the page reloads.
   */
  private configuration: CheckoutConfiguration = {
    appearance: { type: 'storefront' },
    preloading: true,
    telemetry: true,
    logLevel: 'warn',
    allowedMessageOrigins: [],
    sdkVersion: 'web',
  };

  /** Settings from the last successful `configureStorefront`, used by `presentCart`; lost on reload. */
  private storefront?: Required<StorefrontOptions>;

  /**
   * Records the given options and resolves with the result; omitted keys keep their value. Colors are
   * dropped, unknown appearance types are ignored and `allowedMessageOrigins` is stored sorted.
   * Never rejects.
   */
  async configure(options: ConfigureOptions): Promise<CheckoutConfiguration> {
    const { appearance, title, preloading, telemetry, logLevel, allowedMessageOrigins } = options ?? {};
    const next: CheckoutConfiguration = { ...this.configuration };
    if (title !== undefined) next.title = title;
    if (preloading !== undefined) next.preloading = preloading;
    if (telemetry !== undefined) next.telemetry = telemetry;
    if (logLevel !== undefined) next.logLevel = logLevel;
    if (allowedMessageOrigins !== undefined) {
      // Sorted, as the native implementations report them.
      next.allowedMessageOrigins = [...allowedMessageOrigins].sort();
    }
    if (appearance?.type === 'storefront') {
      next.appearance = { type: 'storefront' };
    } else if (appearance?.type === 'app') {
      next.appearance = { type: 'app', colorScheme: appearance.colorScheme ?? 'automatic' };
    }
    this.configuration = next;
    return this.getConfiguration();
  }

  /** Resolves with a copy, so changing the result does not change the stored configuration. */
  async getConfiguration(): Promise<CheckoutConfiguration> {
    return {
      ...this.configuration,
      appearance: { ...this.configuration.appearance },
      allowedMessageOrigins: [...this.configuration.allowedMessageOrigins],
    };
  }

  /**
   * Rejects with `INVALID_URL` for a bad URL. Otherwise caches nothing and emits
   * `preloadStateChange` with `idle`.
   */
  async preload(options: PreloadOptions): Promise<void> {
    assertCheckoutUrl(options?.url);
    // Nothing to cache on the web; report that no checkout is preloaded.
    this.notifyListeners('preloadStateChange', { state: 'idle' });
  }

  /** Does nothing: the web caches no checkout. */
  async clearPreload(): Promise<void> {
    // Nothing is cached on the web.
  }

  /**
   * Rejects with `INVALID_URL` for a bad URL. Otherwise navigates this page to it and resolves
   * `{ presented: true }`. `linkAction` is ignored and no `checkout*` events are ever emitted.
   */
  async present(options: PresentOptions): Promise<PresentResult> {
    assertCheckoutUrl(options?.url);
    this.navigate(options.url);
    return { presented: true };
  }

  /** Does nothing: there is no sheet to close, and `checkoutDismiss` is not emitted. */
  async dismiss(): Promise<void> {
    // The page has already navigated to checkout; there is no sheet to close.
  }

  /** Does nothing: `geolocationRequest` is only emitted on Android. */
  async respondToGeolocationRequest(_options: GeolocationResponseOptions): Promise<void> {
    // Android only.
  }

  /**
   * Keeps the settings, trimmed, in memory for `presentCart`; `apiVersion` defaults to `2026-10`.
   * Makes no request. Rejects `INVALID_OPTIONS`, keeping the earlier settings, when the domain or
   * token is missing or blank, the domain is not a `<store>.myshopify.com` host (see `storeDomainOf`), or a
   * non-blank `apiVersion` is neither `YYYY-MM` nor `unstable` (see `apiVersionOf`).
   */
  async configureStorefront(options: StorefrontOptions): Promise<void> {
    /** `value` trimmed, or `''` when it is not a string. */
    const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');
    const storeDomain = storeDomainOf(text(options?.storeDomain));
    const storefrontAccessToken = text(options?.storefrontAccessToken);
    if (!storeDomain || !storefrontAccessToken) {
      throw rejection('INVALID_OPTIONS', 'storeDomain (<store>.myshopify.com) and storefrontAccessToken are required.');
    }
    const apiVersion = apiVersionOf(text(options.apiVersion) || DEFAULT_API_VERSION);
    if (!apiVersion) throw rejection('INVALID_OPTIONS', 'apiVersion must be YYYY-MM or unstable.');
    this.storefront = { storeDomain, storefrontAccessToken, apiVersion };
  }

  /**
   * Creates a cart, then navigates to its checkout as `present` does; see
   * `ShopifyCheckoutKitPlugin.presentCart`. On the web a customer is never attached
   * (`attachCustomer` is ignored, `customerAttached` is `false`), `linkAction` has no effect and
   * `presented` is always `true`. Rejects `INVALID_OPTIONS`, `NOT_CONFIGURED`, `REQUEST_FAILED`,
   * `CART_UPDATE_FAILED`, or `INVALID_URL` when the cart's checkout URL is not https.
   */
  async presentCart(options: PresentCartOptions): Promise<PresentCartResult> {
    const lines = cartLines(options?.lines);
    const { cartId, checkoutUrl } = await this.createCart(lines);
    const { presented } = await this.present({ url: checkoutUrl, linkAction: options.linkAction });
    return { presented, cartId, checkoutUrl, customerAttached: false };
  }

  /**
   * Runs `cartCreate` with the configured Storefront settings. Throws `NOT_CONFIGURED` (without a
   * request), `REQUEST_FAILED` (network, non-2xx, GraphQL `errors`, unreadable body) or
   * `CART_UPDATE_FAILED` (`userErrors`; no cart, cart `id` or `checkoutUrl`; or a cart whose
   * `totalQuantity` is 0, with the messages of `warnings`). A cart with only some of the units is
   * returned as it is.
   */
  private async createCart(lines: CartLineInput[]): Promise<{ cartId: string; checkoutUrl: string }> {
    if (!this.storefront) {
      throw rejection('NOT_CONFIGURED', 'Call configureStorefront first.');
    }
    const { storeDomain, storefrontAccessToken, apiVersion } = this.storefront;
    let reply: CartCreateReply | null;
    try {
      const response = await this.fetchStorefront(`https://${storeDomain}/api/${apiVersion}/graphql.json`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          'X-Shopify-Storefront-Access-Token': storefrontAccessToken,
        },
        body: JSON.stringify({ query: CART_CREATE_MUTATION, variables: { input: { lines } } }),
      });
      if (!response.ok) {
        throw new Error(`HTTP ${response.status}`);
      }
      reply = await response.json();
    } catch (error) {
      throw rejection('REQUEST_FAILED', `cartCreate failed: ${(error as Error).message}`);
    }
    if (reply?.errors?.length) {
      throw rejection('REQUEST_FAILED', `GraphQL error: ${reply.errors.map((e) => e.message).join('; ')}`);
    }
    if (!reply?.data) {
      throw rejection('REQUEST_FAILED', 'cartCreate returned no data.');
    }
    const payload = reply.data.cartCreate;
    if (payload?.userErrors?.length) {
      throw rejection('CART_UPDATE_FAILED', payload.userErrors.map((e) => e.message).join('; '));
    }
    const { id, checkoutUrl, totalQuantity } = payload?.cart ?? {};
    if (typeof id !== 'string' || !id || typeof checkoutUrl !== 'string' || !checkoutUrl) {
      throw rejection('CART_UPDATE_FAILED', 'cartCreate returned no cart with an id and checkoutUrl.');
    }
    if (totalQuantity === 0) {
      const reasons = payload?.warnings?.map((w) => w.message).join('; ');
      throw rejection('CART_UPDATE_FAILED', reasons || 'cartCreate returned an empty cart.');
    }
    return { cartId: id, checkoutUrl };
  }

  /**
   * Sends one Storefront API request; `fetch` by default. Protected so tests can replace it, like
   * `navigate`.
   */
  protected fetchStorefront(url: string, init: RequestInit): Promise<Response> {
    return fetch(url, init);
  }

  /**
   * Resolves `{ status: 'none' }`: on the web `present` navigates away from the app, so there is no
   * checkout to follow up on.
   */
  async checkPendingCheckout(): Promise<PendingCheckoutResult> {
    return { status: 'none' };
  }

  /**
   * Customer accounts need native sign-in and storage, and Shopify's token endpoint refuses browser
   * origins, so every customer account method rejects `UNIMPLEMENTED` on the web.
   */
  async configureCustomerAccounts(_options: CustomerAccountOptions): Promise<CustomerSession> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async signInCustomer(_options?: SignInCustomerOptions): Promise<CustomerSession> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async getCustomerSession(): Promise<CustomerSession> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async attachCustomerToCart(_options: AttachCustomerToCartOptions): Promise<AttachCustomerToCartResult> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async signOutCustomer(_options?: SignOutCustomerOptions): Promise<void> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /**
   * Sends the browser to the checkout URL. Protected so tests can replace it.
   */
  protected navigate(url: string): void {
    window.location.assign(url);
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async getCustomerOrders(_options?: CustomerOrdersOptions): Promise<CustomerOrderPage> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async getCustomerOrder(_options: CustomerOrderLookup): Promise<CustomerOrderDetail> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async getCustomerProfile(): Promise<CustomerProfile> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async deleteCustomerAddress(_options: CustomerAddressLookup): Promise<CustomerProfile> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async setDefaultCustomerAddress(_options: CustomerAddressLookup): Promise<CustomerProfile> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`; see `configureCustomerAccounts`. */
  async getOrderTracking(_options: CustomerOrderLookup): Promise<OrderTracking> {
    throw this.unimplemented('Customer accounts are only available on iOS and Android.');
  }

  /** Rejects `UNIMPLEMENTED`: the customer's access token exists only in the native session. */
  async registerDevice(_options: RegisterDeviceOptions): Promise<RegisterDeviceResult> {
    throw this.unimplemented('registerDevice is only available on iOS and Android.');
  }
}
