// A stand-in for the checkout plugin in tests: the six methods in `AssistantPlugin`, as Vitest mocks.
// It touches no native code and makes no request. Used by checkout.test.ts.
//
// Script a result with the usual mock methods (`fake.present.mockResolvedValueOnce(...)`,
// `fake.attachCustomerToCart.mockRejectedValueOnce(pluginError('REQUEST_FAILED'))`), read the calls
// from `.mock.calls`, and deliver a plugin event with `fake.emit(name, payload)`.
import { vi } from 'vitest';

import type { AssistantPlugin } from '../checkout.js';

/** What `addListener` returned for one call, and whether it was removed since. */
export interface FakeListenerHandle {
  /** Event the listener was added for. */
  eventName: string;
  /** The function that was added. */
  listener: (payload?: unknown) => void;
  /** True once `remove` ran; `emit` then skips the listener. */
  removed: boolean;
  /** Removes this listener only. */
  remove: () => Promise<void>;
}

/** An error shaped like a Capacitor plugin rejection: an `Error` with a `code`. */
export function pluginError(code: string): Error & { code: string } {
  return Object.assign(new Error(`fake plugin rejected: ${code}`), { code });
}

/**
 * A new fake plugin. By default `present` presents, `attachCustomerToCart` rejects `NOT_SIGNED_IN`
 * (a shopper who never signed in) and `getCustomerSession` agrees (`signedIn: false`), `checkPendingCheckout` reports `none`, and `configureStorefront`
 * and `addListener` succeed.
 */
export function createFakePlugin() {
  /** One entry per successful `addListener` call, in call order. */
  const handles: FakeListenerHandle[] = [];

  /** Records the listener and returns its handle, as the plugin does. */
  const addListener = vi.fn(async (eventName: string, listener: (payload?: unknown) => void) => {
    const handle: FakeListenerHandle = {
      eventName,
      listener,
      removed: false,
      remove: async () => {
        handle.removed = true;
      },
    };
    handles.push(handle);
    return handle;
  });

  const present = vi.fn<AssistantPlugin['present']>(async () => ({ presented: true }));
  const attachCustomerToCart = vi.fn<AssistantPlugin['attachCustomerToCart']>(async () => {
    throw pluginError('NOT_SIGNED_IN');
  });
  const getCustomerSession = vi.fn<AssistantPlugin['getCustomerSession']>(async () => ({ signedIn: false }));
  const checkPendingCheckout = vi.fn<AssistantPlugin['checkPendingCheckout']>(async () => ({ status: 'none' }));
  const configureStorefront = vi.fn<AssistantPlugin['configureStorefront']>(async () => undefined);

  return {
    /** What to pass as `deps.plugin`. The cast is needed because `addListener` is overloaded. */
    plugin: {
      present,
      attachCustomerToCart,
      getCustomerSession,
      checkPendingCheckout,
      configureStorefront,
      addListener,
    } as unknown as AssistantPlugin,
    present,
    attachCustomerToCart,
    getCustomerSession,
    checkPendingCheckout,
    configureStorefront,
    addListener,
    handles,
    /** Names of the events that have a listener not yet removed, one per listener, sorted. */
    activeListeners(): string[] {
      return handles
        .filter((handle) => !handle.removed)
        .map((handle) => handle.eventName)
        .sort();
    },
    /** Calls every listener of `eventName` that has not been removed, synchronously. */
    emit(eventName: string, payload?: unknown): void {
      handles
        .filter((handle) => handle.eventName === eventName && !handle.removed)
        .forEach((handle) => handle.listener(payload));
    },
  };
}

/** The type of `createFakePlugin`'s result. */
export type FakePlugin = ReturnType<typeof createFakePlugin>;
