// Unit tests for the plugin module: listeners are added once and only after `load` (StrictMode and
// the Android listener race), outcomes reach subscribers, preload waits for configure, and a failed
// setup is retried without duplicate listeners. The plugin is mocked as in docs/GUIDE.md
// "Unit-testing your app". Run: npx vitest run src/checkout/checkout.test.ts
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Listeners the module registered, by event name. */
const listeners = new Map<string, ((event?: unknown) => void)[]>();
/** Order of plugin calls, to check that configure precedes preload. */
const calls: string[] = [];
/** Handles' `remove` mocks. */
const removed: string[] = [];

vi.mock('capacitor-shopify-checkout-kit', () => ({
  ShopifyCheckoutKit: {
    configure: vi.fn(async () => {
      calls.push('configure');
      return { sdkVersion: '4.2.0' };
    }),
    getConfiguration: vi.fn(async () => ({ sdkVersion: '4.2.0' })),
    present: vi.fn(async () => ({ presented: true })),
    preload: vi.fn(async () => {
      calls.push('preload');
    }),
    clearPreload: vi.fn(async () => {
      calls.push('clearPreload');
    }),
    addListener: vi.fn(async (name: string, listener: (event?: unknown) => void) => {
      calls.push(`addListener:${name}`);
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      return {
        remove: async () => {
          removed.push(name);
        },
      };
    }),
  },
}));

/** Fires a plugin event at the listeners the module added. */
function fire(name: string, event?: unknown): void {
  listeners.get(name)?.forEach((listener) => listener(event));
}

/** Pretends the document is still loading until `finishLoading` runs. */
function holdLoad(): () => void {
  let state: DocumentReadyState = 'loading';
  vi.spyOn(document, 'readyState', 'get').mockImplementation(() => state);
  return () => {
    state = 'complete';
    window.dispatchEvent(new Event('load'));
  };
}

/** Lets pending promise callbacks run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

beforeEach(() => {
  vi.resetModules();
  listeners.clear();
  calls.length = 0;
  removed.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('initCheckout', () => {
  it('adds each listener exactly once, only after load, however often it is called', async () => {
    const finishLoading = holdLoad();
    const { initCheckout } = await import('./checkout');
    // StrictMode-style: setup requested twice before load, and once more after.
    const first = initCheckout();
    const second = initCheckout();
    expect(second).toBe(first);
    await flush();
    expect(calls).toEqual([]);
    finishLoading();
    await first;
    await initCheckout();
    expect(calls).toEqual([
      'configure',
      'addListener:checkoutStart',
      'addListener:checkoutComplete',
      'addListener:checkoutFail',
      'addListener:checkoutDismiss',
      'addListener:preloadStateChange',
    ]);
    for (const name of ['checkoutStart', 'checkoutComplete', 'checkoutFail', 'checkoutDismiss', 'preloadStateChange']) {
      expect(listeners.get(name)).toHaveLength(1);
    }
  });

  it('resolves with the configuration and sends the brand options', async () => {
    const { initCheckout, CHECKOUT_OPTIONS } = await import('./checkout');
    const { ShopifyCheckoutKit } = await import('capacitor-shopify-checkout-kit');
    await expect(initCheckout()).resolves.toEqual({ sdkVersion: '4.2.0' });
    expect(ShopifyCheckoutKit.configure).toHaveBeenCalledWith(CHECKOUT_OPTIONS);
    expect(CHECKOUT_OPTIONS.appearance).toMatchObject({ type: 'app', colorScheme: 'automatic' });
  });

  it('removes what a failed setup added and retries on the next call', async () => {
    const { ShopifyCheckoutKit } = await import('capacitor-shopify-checkout-kit');
    const addListener = vi.mocked(ShopifyCheckoutKit.addListener);
    const real = addListener.getMockImplementation()!;
    // checkoutStart is added, then checkoutComplete throws.
    addListener.mockImplementationOnce(real).mockImplementationOnce(async () => {
      throw new Error('bridge gone');
    });
    const { initCheckout } = await import('./checkout');
    await expect(initCheckout()).rejects.toThrow('bridge gone');
    expect(removed).toEqual(['checkoutStart']);
    listeners.clear(); // the removed listener is gone on the native side too
    await initCheckout();
    expect(listeners.get('checkoutStart')).toHaveLength(1);
    expect(listeners.get('checkoutComplete')).toHaveLength(1);
    expect(listeners.get('checkoutDismiss')).toHaveLength(1);
  });
});

describe('outcomes', () => {
  it('delivers complete, fail and dismiss to subscribers until they unsubscribe', async () => {
    const { initCheckout, onCheckoutOutcome } = await import('./checkout');
    await initCheckout();
    const heard: string[] = [];
    const unsubscribe = onCheckoutOutcome((outcome) => heard.push(outcome.type));
    // A throwing subscriber does not stop the others.
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const unsubscribeBad = onCheckoutOutcome(() => {
      throw new Error('bad subscriber');
    });
    fire('checkoutComplete', { checkout: { order: { id: 'o1' } } });
    fire('checkoutFail', { error: { code: 'network_error' } });
    fire('checkoutDismiss');
    expect(heard).toEqual(['complete', 'fail', 'dismiss']);
    expect(error).toHaveBeenCalledTimes(3);
    unsubscribe();
    unsubscribeBad();
    fire('checkoutDismiss');
    expect(heard).toHaveLength(3);
  });

  it('records the last preload state for Settings', async () => {
    const { initCheckout, preloadState } = await import('./checkout');
    await initCheckout();
    fire('preloadStateChange', { state: 'ready' });
    expect(preloadState.get()).toEqual({ state: 'ready' });
  });
});

describe('present and preload', () => {
  it('opens checkout only after setup and passes the result through', async () => {
    const finishLoading = holdLoad();
    const { openCheckout } = await import('./checkout');
    const { ShopifyCheckoutKit } = await import('capacitor-shopify-checkout-kit');
    const opened = openCheckout('https://shop.example/c');
    await flush();
    expect(ShopifyCheckoutKit.present).not.toHaveBeenCalled();
    finishLoading();
    await expect(opened).resolves.toBe(true);
    vi.mocked(ShopifyCheckoutKit.present).mockResolvedValueOnce({ presented: false });
    await expect(openCheckout('https://shop.example/c')).resolves.toBe(false);
  });

  it('preloads after configure, and clears the preload for an empty cart', async () => {
    const { preloadCheckout, readCheckoutConfiguration } = await import('./checkout');
    await preloadCheckout('https://shop.example/c');
    await preloadCheckout(null);
    expect(calls.filter((call) => !call.startsWith('addListener'))).toEqual(['configure', 'preload', 'clearPreload']);
    await expect(readCheckoutConfiguration()).resolves.toEqual({ sdkVersion: '4.2.0' });
  });
});
