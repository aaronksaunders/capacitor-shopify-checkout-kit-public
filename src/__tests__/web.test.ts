// Web fallback: URL validation (https only), configuration round-trip, events and navigation.
// Run with `npm test`.
import { beforeEach, describe, expect, it, vi } from 'vitest';

import type { CheckoutConfiguration, PresentOptions, PreloadOptions } from '../definitions';
import { assertCheckoutUrl, ShopifyCheckoutKitWeb } from '../web';

/** A valid checkout URL. */
const URL_OK = 'https://shop.example.com/checkouts/cn/abc?key=123';

/** What a fresh web instance reports. */
const DEFAULTS: CheckoutConfiguration = {
  appearance: { type: 'storefront' },
  preloading: true,
  telemetry: true,
  logLevel: 'warn',
  allowedMessageOrigins: [],
  sdkVersion: 'web',
};

/** Records navigations instead of leaving the page. */
class TestWeb extends ShopifyCheckoutKitWeb {
  /** URLs passed to `navigate`, in order. */
  readonly navigated: string[] = [];

  /** Records the URL instead of leaving the page. */
  protected navigate(url: string): void {
    this.navigated.push(url);
  }
}

let web: TestWeb;

beforeEach(() => {
  web = new TestWeb();
});

describe('configure / getConfiguration', () => {
  it('starts with the native defaults', async () => {
    expect(await web.getConfiguration()).toEqual(DEFAULTS);
  });

  it('applies every option and round-trips it', async () => {
    const result = await web.configure({
      appearance: { type: 'app', colorScheme: 'dark' },
      title: 'Pay',
      preloading: false,
      telemetry: false,
      logLevel: 'debug',
      allowedMessageOrigins: ['https://example.com'],
    });

    expect(result).toEqual({
      appearance: { type: 'app', colorScheme: 'dark' },
      title: 'Pay',
      preloading: false,
      telemetry: false,
      logLevel: 'debug',
      allowedMessageOrigins: ['https://example.com'],
      sdkVersion: 'web',
    });
    expect(await web.getConfiguration()).toEqual(result);
  });

  it('keeps omitted keys across calls', async () => {
    await web.configure({ title: 'Pay', telemetry: false });
    await web.configure({ logLevel: 'error' });
    await web.configure({});

    expect(await web.getConfiguration()).toEqual({ ...DEFAULTS, title: 'Pay', telemetry: false, logLevel: 'error' });
  });

  it('tolerates a missing options object', async () => {
    expect(await web.configure(undefined as never)).toEqual(DEFAULTS);
  });

  it('defaults the app color scheme to automatic and does not report colors', async () => {
    const result = await web.configure({ appearance: { type: 'app', colors: { headerTitleColor: '#fff000' } } });

    expect(result.appearance).toEqual({ type: 'app', colorScheme: 'automatic' });
  });

  it('drops the color scheme when switching back to storefront', async () => {
    await web.configure({ appearance: { type: 'app', colorScheme: 'light' } });
    const result = await web.configure({ appearance: { type: 'storefront' } });

    expect(result.appearance).toEqual({ type: 'storefront' });
  });

  it('reports the allowed origins sorted, like the native implementations', async () => {
    const result = await web.configure({
      allowedMessageOrigins: ['https://b.example.com', '*', 'https://a.example.com'],
    });

    expect(result.allowedMessageOrigins).toEqual(['*', 'https://a.example.com', 'https://b.example.com']);
  });

  it('can clear the allowed origins', async () => {
    await web.configure({ allowedMessageOrigins: ['*'] });
    const result = await web.configure({ allowedMessageOrigins: [] });

    expect(result.allowedMessageOrigins).toEqual([]);
  });

  it('returns copies that cannot change the stored configuration', async () => {
    const origins = ['https://example.com'];
    const configured = await web.configure({ appearance: { type: 'app' }, allowedMessageOrigins: origins });

    origins.push('https://input.example.com');
    configured.allowedMessageOrigins.push('https://result.example.com');
    configured.appearance.type = 'storefront';
    configured.title = 'changed';
    const read = await web.getConfiguration();
    read.allowedMessageOrigins.length = 0;
    read.appearance.colorScheme = 'dark';

    expect(await web.getConfiguration()).toEqual({
      ...DEFAULTS,
      appearance: { type: 'app', colorScheme: 'automatic' },
      allowedMessageOrigins: ['https://example.com'],
    });
  });

  it('does not share configuration between instances', async () => {
    await web.configure({ title: 'Pay' });

    expect(await new TestWeb().getConfiguration()).toEqual(DEFAULTS);
  });
});

describe('assertCheckoutUrl', () => {
  it.each([URL_OK, 'https://localhost:3000/checkout', 'HTTPS://SHOP.EXAMPLE.COM/cart', `  ${URL_OK}  `])(
    'accepts %j',
    (url) => {
      expect(() => assertCheckoutUrl(url)).not.toThrow();
    },
  );

  it.each([undefined, null, 42, {}, '', '   '])('requires a url (%j)', (url) => {
    expect(() => assertCheckoutUrl(url)).toThrow('A checkout `url` is required.');
  });

  it.each(['not a url', '/checkout', 'shop.example.com/cart', 'https://'])('rejects invalid url %j', (url) => {
    expect(() => assertCheckoutUrl(url)).toThrow('Invalid checkout url');
  });

  it.each([
    'http://shop.example.com/cart',
    'HTTP://SHOP.EXAMPLE.COM/cart',
    'http://localhost:3000/checkout',
    'javascript:alert(1)',
    'data:text/html,hi',
    'file:///etc/hosts',
    'myapp://checkout',
  ])('rejects non-https scheme %j', (url) => {
    expect(() => assertCheckoutUrl(url)).toThrow('must use https');
  });

  // `new URL` accepts these, but `location.assign` resolves them against the current page.
  it.each(['https:checkout', 'https:/checkout', 'https:\\\\shop.example.com', 'https:///checkout'])(
    'rejects non-absolute https url %j',
    (url) => {
      expect(() => assertCheckoutUrl(url)).toThrow('Invalid checkout url');
    },
  );
});

describe('url errors', () => {
  it.each(['', 'nope', 'http://shop.example.com/cart', 'ftp://shop.example.com', 'https:checkout'])(
    'use the native INVALID_URL code (%j)',
    async (url) => {
      await expect(web.present({ url })).rejects.toMatchObject({ code: 'INVALID_URL' });
      await expect(web.preload({ url })).rejects.toMatchObject({ code: 'INVALID_URL' });
    },
  );
});

describe('preload', () => {
  it('emits an idle preloadStateChange to every listener', async () => {
    const first = vi.fn();
    const second = vi.fn();
    await web.addListener('preloadStateChange', first);
    await web.addListener('preloadStateChange', second);

    await web.preload({ url: URL_OK });

    expect(first).toHaveBeenCalledExactlyOnceWith({ state: 'idle' });
    expect(second).toHaveBeenCalledExactlyOnceWith({ state: 'idle' });
    expect(web.navigated).toEqual([]);
  });

  it('stops notifying removed listeners', async () => {
    const removed = vi.fn();
    const handle = await web.addListener('preloadStateChange', removed);
    await handle.remove();
    const cleared = vi.fn();
    await web.addListener('preloadStateChange', cleared);
    await web.removeAllListeners();

    await web.preload({ url: URL_OK });

    expect(removed).not.toHaveBeenCalled();
    expect(cleared).not.toHaveBeenCalled();
  });

  it('rejects a bad url without emitting', async () => {
    const listener = vi.fn();
    await web.addListener('preloadStateChange', listener);

    await expect(web.preload({ url: 'nope' })).rejects.toThrow('Invalid checkout url');
    await expect(web.preload(undefined as unknown as PreloadOptions)).rejects.toThrow('required');
    expect(listener).not.toHaveBeenCalled();
  });
});

describe('present', () => {
  it('navigates to the checkout url unchanged', async () => {
    await expect(web.present({ url: URL_OK, linkAction: 'handled' })).resolves.toEqual({ presented: true });
    expect(web.navigated).toEqual([URL_OK]);
  });

  it('emits no checkout events', async () => {
    const listener = vi.fn();
    await web.addListener('checkoutStart', listener);
    await web.addListener('checkoutDismiss', listener);

    await web.present({ url: URL_OK });

    expect(listener).not.toHaveBeenCalled();
  });

  it('rejects a bad url without navigating', async () => {
    await expect(web.present({ url: 'javascript:alert(1)' })).rejects.toThrow('must use https');
    await expect(web.present({ url: 'http://shop.example.com' })).rejects.toThrow('must use https');
    await expect(web.present({ url: '' })).rejects.toThrow('required');
    await expect(web.present(undefined as unknown as PresentOptions)).rejects.toThrow('required');
    expect(web.navigated).toEqual([]);
  });

  it('navigates with window.location.assign by default', async () => {
    const assign = vi.fn();
    const location = window.location;
    // jsdom's `location.assign` cannot be redefined, so replace the whole object.
    vi.stubGlobal('window', { location: { ...location, assign } });
    try {
      await new ShopifyCheckoutKitWeb().present({ url: URL_OK });
    } finally {
      vi.unstubAllGlobals();
    }

    expect(assign).toHaveBeenCalledExactlyOnceWith(URL_OK);
  });
});

describe('methods with nothing to do on the web', () => {
  it('resolve without navigating', async () => {
    await expect(web.dismiss()).resolves.toBeUndefined();
    await expect(web.clearPreload()).resolves.toBeUndefined();
    await expect(web.respondToGeolocationRequest({ allow: true })).resolves.toBeUndefined();
    await expect(web.respondToGeolocationRequest({ allow: false })).resolves.toBeUndefined();
    expect(web.navigated).toEqual([]);
  });
});

describe('customer accounts on the web', () => {
  it('reject every method with UNIMPLEMENTED', async () => {
    const options = { shopId: '1', clientId: 'c', storeDomain: 's.myshopify.com', storefrontAccessToken: 't' };
    const calls = [
      web.configureCustomerAccounts(options),
      web.signInCustomer(),
      web.getCustomerSession(),
      web.attachCustomerToCart({ cartId: 'gid://shopify/Cart/1' }),
      web.signOutCustomer(),
      web.getCustomerOrders(),
      web.getCustomerOrder({ orderNumber: '1042' }),
      web.getOrderTracking({ orderNumber: '1042' }),
      web.getCustomerProfile(),
      web.deleteCustomerAddress({ addressId: 'gid://shopify/CustomerAddress/1' }),
      web.setDefaultCustomerAddress({ addressId: 'gid://shopify/CustomerAddress/1' }),
      web.registerDevice({ serverUrl: 'https://example.com', pushToken: 't', platform: 'ios' }),
    ];
    for (const call of calls) {
      await expect(call).rejects.toMatchObject({ code: 'UNIMPLEMENTED' });
    }
    expect(web.navigated).toEqual([]);
  });
});

describe('lost-order detection on the web', () => {
  it('configureStorefront resolves and checkPendingCheckout reports nothing, even after present with a cartId', async () => {
    await expect(
      web.configureStorefront({ storeDomain: 'shop.myshopify.com', storefrontAccessToken: 'token' }),
    ).resolves.toBeUndefined();
    await web.present({ url: URL_OK, cartId: 'gid://shopify/Cart/1' });
    await expect(web.checkPendingCheckout()).resolves.toEqual({ status: 'none' });
  });
});
