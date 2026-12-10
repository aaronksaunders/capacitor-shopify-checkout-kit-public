import { WebPlugin } from '@capacitor/core';

import type {
  CheckoutConfiguration,
  ConfigureOptions,
  GeolocationResponseOptions,
  PreloadOptions,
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
 * Web fallback, not web checkout support: it exists so code shared with a native app runs in a
 * browser. There is no native sheet on the web, so `present` navigates the page to the checkout URL
 * (the buyer leaves the app, no checkout events are emitted and nothing returns the buyer).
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

  /** Does nothing: the web cannot track checkout outcomes (see `checkPendingCheckout`). */
  async configureStorefront(_options: StorefrontOptions): Promise<void> {
    return;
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
}
