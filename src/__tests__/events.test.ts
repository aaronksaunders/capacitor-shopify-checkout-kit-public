// Unit tests for `capacitor-shopify-checkout-kit/events` (src/events.ts): setup runs once and only
// after `load` however often it is called, a failed `addListener` is undone and retried without
// duplicate listeners, and subscribers hear outcomes until they unsubscribe. The plugin is mocked;
// each test imports a fresh copy of the module. Run: npm test (or npx vitest run src/__tests__/events.test.ts).
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Listeners the module registered, by event name; a removed listener is taken out. */
const listeners = new Map<string, ((event?: unknown) => void)[]>();
/** Plugin calls in order. */
const calls: string[] = [];

vi.mock('../index', () => ({
  ShopifyCheckoutKit: {
    configure: vi.fn(async () => {
      calls.push('configure');
      return { sdkVersion: '4.2.0' };
    }),
    present: vi.fn(async () => ({ presented: true })),
    addListener: vi.fn(async (name: string, listener: (event?: unknown) => void) => {
      calls.push(`addListener:${name}`);
      listeners.set(name, [...(listeners.get(name) ?? []), listener]);
      return {
        remove: async () => {
          calls.push(`remove:${name}`);
          listeners.set(
            name,
            (listeners.get(name) ?? []).filter((added) => added !== listener),
          );
        },
      };
    }),
  },
}));

/** The four listeners setup adds, in order. */
const SETUP = [
  'configure',
  'addListener:checkoutComplete',
  'addListener:checkoutFail',
  'addListener:checkoutDismiss',
  'addListener:preloadStateChange',
];

/** Fires a plugin event at the listeners the module added. */
function fire(name: string, event?: unknown): void {
  listeners.get(name)?.forEach((listener) => listener(event));
}

/** Pretends the document is still loading until the returned function runs. */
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

/** A fresh copy of the module under test and the mocked plugin. */
async function load() {
  const events = await import('../events');
  const { ShopifyCheckoutKit } = await import('../index');
  return { ...events, plugin: vi.mocked(ShopifyCheckoutKit) };
}

beforeEach(() => {
  vi.resetModules();
  vi.clearAllMocks();
  listeners.clear();
  calls.length = 0;
});
afterEach(() => vi.restoreAllMocks());

describe('initCheckout', () => {
  it('sets up exactly once under a double call, and only after load', async () => {
    const finishLoading = holdLoad();
    const { initCheckout } = await load();
    // React StrictMode-style: setup requested twice before load, then again after it.
    const first = initCheckout({ title: 'Shop' });
    const second = initCheckout({ title: 'Ignored' });
    expect(second).toBe(first);
    await flush();
    expect(calls).toEqual([]);

    finishLoading();
    await expect(first).resolves.toEqual({ sdkVersion: '4.2.0' });
    expect(initCheckout()).toBe(first);
    await flush();
    expect(calls).toEqual(SETUP);
    for (const name of ['checkoutComplete', 'checkoutFail', 'checkoutDismiss', 'preloadStateChange']) {
      expect(listeners.get(name)).toHaveLength(1);
    }
  });

  it('passes the options of the call that starts setup to configure', async () => {
    const { initCheckout, plugin } = await load();
    await initCheckout({ title: 'Shop' });
    expect(plugin.configure).toHaveBeenCalledExactlyOnceWith({ title: 'Shop' });
  });

  it('configures with the defaults when no options were ever passed', async () => {
    const { openCheckout, plugin } = await load();
    await openCheckout('https://shop.example/c');
    expect(plugin.configure).toHaveBeenCalledExactlyOnceWith({});
  });

  it('removes the listeners a failed setup added and sets up again on the next call', async () => {
    const { initCheckout, plugin } = await load();
    const real = plugin.addListener.getMockImplementation()!;
    // checkoutComplete is added, then checkoutFail rejects.
    plugin.addListener.mockImplementationOnce(real).mockImplementationOnce(async () => {
      throw new Error('bridge gone');
    });

    const failed = initCheckout({ title: 'Shop' });
    await expect(failed).rejects.toThrow('bridge gone');
    expect(calls).toEqual(['configure', 'addListener:checkoutComplete', 'remove:checkoutComplete']);
    expect(listeners.get('checkoutComplete')).toEqual([]);

    // The retry passes no options and reuses the first call's.
    calls.length = 0;
    const retried = initCheckout();
    expect(retried).not.toBe(failed);
    await retried;
    expect(calls).toEqual(SETUP);
    expect(plugin.configure).toHaveBeenLastCalledWith({ title: 'Shop' });
    for (const name of ['checkoutComplete', 'checkoutFail', 'checkoutDismiss', 'preloadStateChange']) {
      expect(listeners.get(name)).toHaveLength(1);
    }
  });

  it('rejects with the setup error even when removing a listener fails', async () => {
    const { initCheckout, plugin } = await load();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    plugin.addListener
      .mockImplementationOnce(async () => ({
        remove: async () => {
          throw new Error('remove failed');
        },
      }))
      .mockImplementationOnce(async () => {
        throw new Error('bridge gone');
      });
    await expect(initCheckout()).rejects.toThrow('bridge gone');
    expect(error).toHaveBeenCalledWith(new Error('remove failed'));
  });

  it('retries after configure rejects, with nothing to remove', async () => {
    const { initCheckout, plugin } = await load();
    plugin.configure.mockRejectedValueOnce(new Error('bad options'));
    await expect(initCheckout()).rejects.toThrow('bad options');
    expect(plugin.addListener).not.toHaveBeenCalled();
    await expect(initCheckout()).resolves.toEqual({ sdkVersion: '4.2.0' });
  });
});

describe('onCheckoutOutcome', () => {
  it('delivers complete, fail and dismiss until the subscriber unsubscribes', async () => {
    const { initCheckout, onCheckoutOutcome } = await load();
    await initCheckout();
    const heard: unknown[] = [];
    const unsubscribe = onCheckoutOutcome((outcome) => heard.push(outcome));

    const complete = { checkout: { order: { id: 'o1' } } };
    const fail = { error: { code: 'network_error' } };
    fire('checkoutComplete', complete);
    fire('checkoutFail', fail);
    fire('checkoutDismiss');
    expect(heard).toEqual([{ type: 'complete', event: complete }, { type: 'fail', event: fail }, { type: 'dismiss' }]);

    unsubscribe();
    unsubscribe(); // harmless
    fire('checkoutDismiss');
    expect(heard).toHaveLength(3);
  });

  it('keeps notifying the others when one subscriber throws', async () => {
    const { initCheckout, onCheckoutOutcome } = await load();
    await initCheckout();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    const heard: string[] = [];
    onCheckoutOutcome(() => {
      throw new Error('bad subscriber');
    });
    onCheckoutOutcome((outcome) => heard.push(outcome.type));
    fire('checkoutDismiss');
    expect(heard).toEqual(['dismiss']);
    expect(error).toHaveBeenCalledWith(new Error('bad subscriber'));
  });
});

describe('onPreloadStateChange', () => {
  it('delivers preload states until the subscriber unsubscribes', async () => {
    const { initCheckout, onPreloadStateChange } = await load();
    await initCheckout();
    const heard: unknown[] = [];
    const unsubscribe = onPreloadStateChange((event) => heard.push(event));
    fire('preloadStateChange', { state: 'ready' });
    unsubscribe();
    fire('preloadStateChange', { state: 'idle' });
    expect(heard).toEqual([{ state: 'ready' }]);
  });
});

describe('openCheckout', () => {
  it('presents only after setup and passes the result through', async () => {
    const finishLoading = holdLoad();
    const { initCheckout, openCheckout, plugin } = await load();
    void initCheckout({ title: 'Shop' });
    const opened = openCheckout('https://shop.example/c');
    await flush();
    expect(plugin.present).not.toHaveBeenCalled();

    finishLoading();
    await expect(opened).resolves.toBe(true);
    expect(plugin.present).toHaveBeenCalledWith({ url: 'https://shop.example/c' });
    expect(calls).toEqual(SETUP);

    plugin.present.mockResolvedValueOnce({ presented: false });
    await expect(openCheckout('https://shop.example/c')).resolves.toBe(false);
  });
});
