// Stand-ins for the four native modules (the checkout plugin, the biometric plugin, Preferences and
// App) as Vitest mocks, plus `setup`, which wires them into `createBiometricSignIn`. Nothing native
// runs and no request is made. Used by the other test files of this package.
//
// The fake plugin behaves like the real one where the library relies on it: it keeps one session,
// emits `customerSessionChange` after sign-in and sign-out, and `signOutCustomer` without a session
// emits nothing. Script other results with the mock methods (`plugin.present.mockResolvedValueOnce`),
// deliver events with `plugin.emit`, and drive the app life cycle with `app.away(milliseconds)`.
import type { Customer, CustomerSession } from 'capacitor-shopify-checkout-kit';
import { vi } from 'vitest';

import { createBiometricSignIn } from '../biometric-sign-in.js';
import type {
  AccountChange,
  AccountState,
  AppCart,
  BiometricSignInDependencies,
  BiometricSignInOptions,
} from '../types.js';

/** The first customer. */
export const ANA: Customer = { id: 'gid://shopify/Customer/1', email: 'ana@example.com', firstName: 'Ana' };
/** Someone else. */
export const BO: Customer = { id: 'gid://shopify/Customer/2', email: 'bo@example.com', firstName: 'Bo' };

/** The settings every test passes. */
export const ACCOUNTS = {
  shopId: '123',
  clientId: 'client',
  storeDomain: 'shop.myshopify.com',
  storefrontAccessToken: 'public-token',
};

/** The key the library stores the biometric customer under by default. */
export const KEY = 'biometricSignInCustomer';
/** The key of the mark that this installation has started before. */
export const STARTED_KEY = `${KEY}.started`;

/** An error shaped like a plugin rejection. */
export function pluginError(code: string): Error & { code: string } {
  return Object.assign(new Error(`fake rejected: ${code}`), { code });
}

/** Listeners by event, with handles that remove them. */
function createEmitter() {
  const listeners = new Map<string, Set<(payload?: unknown) => void>>();
  return {
    /** As a plugin's `addListener`. */
    addListener: vi.fn(async (eventName: string, listener: (payload?: unknown) => void) => {
      const set = listeners.get(eventName) ?? new Set();
      listeners.set(eventName, set.add(listener));
      return { remove: async () => void set.delete(listener) };
    }),
    /** Calls the listeners of `eventName`, synchronously. */
    emit(eventName: string, payload?: unknown): void {
      for (const listener of [...(listeners.get(eventName) ?? [])]) listener(payload);
    },
    /** How many listeners are attached in all. */
    count: () => [...listeners.values()].reduce((sum, set) => sum + set.size, 0),
  };
}

/** A new fake checkout plugin holding `customer`'s session, or none. */
function createFakePlugin(customer: Customer | null) {
  const events = createEmitter();
  let session: CustomerSession = customer ? { signedIn: true, customer } : { signedIn: false };
  /** Who the next `signInCustomer` signs in. */
  let next = ANA;
  /** Ends the session, emitting the event only if there was one. */
  const end = (reason: 'signedOut' | 'expired') => {
    const had = session.signedIn;
    session = { signedIn: false };
    if (had) events.emit('customerSessionChange', { ...session, reason });
  };
  return {
    ...events,
    /** The next sign-in is this customer's. */
    nextSignIn(who: Customer): void {
      next = who;
    },
    /** Shopify ended the session and the plugin found out. */
    expire: () => end('expired'),
    configureCustomerAccounts: vi.fn(async () => session),
    getCustomerSession: vi.fn(async () => session),
    signInCustomer: vi.fn(async (_options?: unknown) => {
      session = { signedIn: true, customer: next, expiresAt: 1 };
      events.emit('customerSessionChange', { ...session, reason: 'signedIn' });
      return session;
    }),
    signOutCustomer: vi.fn(async (_options?: unknown) => end('signedOut')),
    getCustomerProfile: vi.fn(async () => ({}) as never),
    attachCustomerToCart: vi.fn(async ({ cartId }: { cartId: string }) => ({
      checkoutUrl: `https://shop.example/${cartId}?customer=${session.customer?.id.slice(-1)}`,
    })),
    present: vi.fn(async (_options: unknown) => ({ presented: true })),
    presentCart: vi.fn(async (_options: unknown) => ({
      presented: true,
      cartId: 'cart',
      checkoutUrl: 'https://shop.example/cart',
      customerAttached: false,
    })),
    preload: vi.fn(async (_options: unknown) => undefined),
    clearPreload: vi.fn(async () => undefined),
  };
}

/** A fake biometric plugin: Face ID enrolled, every prompt passes. */
function createFakeBiometric() {
  return {
    isAvailable: vi.fn(async () => ({ isAvailable: true, biometryType: 2 }) as never),
    verifyIdentity: vi.fn(async (_options?: unknown): Promise<void> => undefined),
  };
}

/** Preferences in a `Map`. */
function createFakePreferences() {
  const values = new Map<string, string>();
  return {
    values,
    get: vi.fn(async ({ key }: { key: string }) => ({ value: values.get(key) ?? null })),
    set: vi.fn(async ({ key, value }: { key: string; value: string }) => void values.set(key, value)),
    remove: vi.fn(async ({ key }: { key: string }) => void values.delete(key)),
  };
}

/** A fake `App`. `away` needs `vi.useFakeTimers()`. */
function createFakeApp() {
  const events = createEmitter();
  return {
    ...events,
    /** Sends the app to the background for this long, then brings it back. */
    async away(milliseconds: number): Promise<void> {
      events.emit('pause');
      vi.setSystemTime(Date.now() + milliseconds);
      events.emit('resume');
      await settle();
    },
  };
}

/** Lets the work started by events finish. */
export async function settle(): Promise<void> {
  for (let i = 0; i < 50; i += 1) await Promise.resolve();
}

/** What `setup` needs to know about the device before start-up. */
export interface Setup {
  /** Whose session the plugin holds. */
  session?: Customer;
  /** Who turned biometric sign-in on. */
  biometricFor?: Customer;
  /** Extra options of the library. */
  options?: Partial<BiometricSignInOptions>;
  /** The app was just installed: Preferences has no mark of an earlier start. Default `false`. */
  firstStart?: boolean;
}

/** The library over fakes, not yet started. `states` and `changes` record what `onChange` received. */
export function setup({ session, biometricFor, options, firstStart = false }: Setup = {}) {
  const plugin = createFakePlugin(session ?? null);
  const biometric = createFakeBiometric();
  const preferences = createFakePreferences();
  const app = createFakeApp();
  if (!firstStart) preferences.values.set(STARTED_KEY, '1');
  if (biometricFor) {
    preferences.values.set(KEY, JSON.stringify({ id: biometricFor.id, email: biometricFor.email }));
  }
  const fetcher = vi.fn<typeof fetch>();
  const dependencies = {
    plugin,
    biometric,
    preferences,
    app,
    fetch: fetcher,
  } as unknown as BiometricSignInDependencies;
  const accounts = createBiometricSignIn({ customerAccounts: ACCOUNTS, dependencies, ...options });
  const states: AccountState[] = [];
  const changes: AccountChange[] = [];
  /** Records what the library reports. */
  const onChange = (state: AccountState, change: AccountChange) => {
    states.push(state);
    changes.push(change);
  };
  return { accounts, plugin, biometric, preferences, app, fetcher, dependencies, states, changes, onChange };
}

/** `setup`, then `startAccounts`. */
export async function started(given: Setup = {}) {
  const fakes = setup(given);
  await fakes.accounts.startAccounts(fakes.onChange);
  return fakes;
}

/** A cart of the app's own, without a customer. */
export function newCart(id = 'one'): AppCart {
  return { id, checkoutUrl: `https://shop.example/${id}`, attached: false };
}
