/**
 * `createBiometricSignIn`: the account state machine. The contract of every method is on
 * `BiometricSignIn` in `types.ts`; comments here explain how and why.
 *
 * Two facts are kept apart. `session` is the plugin's Shopify session. `appSignedIn` is whether the
 * app treats the customer as signed in, which can be `false` while the session lives on: that is
 * the state a biometric gets the customer out of. All changes to the two go through `apply`.
 */
import { App } from '@capacitor/app';
import type { PluginListenerHandle } from '@capacitor/core';
import { Preferences } from '@capacitor/preferences';
import { BiometricAuthError, BiometryType, NativeBiometric } from '@capgo/capacitor-native-biometric';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerSession } from 'capacitor-shopify-checkout-kit';

import { accountOptionsProblem, normalizedAccountOptions } from './account-options.js';
import { copyStorefrontCart } from './storefront-cart.js';
import type {
  AccountChange,
  AccountListener,
  AccountState,
  AppCart,
  BiometricSignIn,
  BiometricSignInOptions,
  BiometricSignInResult,
  CartHolder,
} from './types.js';

/** See `BiometricSignInOptions.signOutAfterAwayMs`. */
const SIGN_OUT_AFTER_AWAY_MS = 5 * 60 * 1000;
/** See `BiometricSignInOptions.checkoutOpenAtMostMs`. */
const CHECKOUT_OPEN_AT_MOST_MS = 30 * 60 * 1000;
/** See `BiometricSignInOptions.reusePreloadedMs`. */
const REUSE_PRELOADED_MS = 5 * 60 * 1000;
/** See `BiometricSignInOptions.sessionCheckTimeoutMs`. */
const SESSION_CHECK_TIMEOUT_MS = 5000;
/** See `BiometricSignInOptions.storageKey`. */
const STORAGE_KEY = 'biometricSignInCustomer';
/**
 * Biometric attempts per prompt. Only Android reads it, where the biometric plugin allows 1 to 5 and
 * defaults to 1, so that a single misread would end the prompt. iOS does its own retries.
 */
const MAX_ATTEMPTS = 3;

/** Starts every warning of a session check that gave no answer. */
const UNCHECKED = 'Signed in without checking the session with Shopify';

/** The customer who turned biometric sign-in on, on this device. Not a secret; the email is personal data. */
interface BiometricCustomer {
  /** Customer GID. */
  id: string;
  /**
   * Prefills Shopify's sign-in page. No `AccountState` of a signed-out customer carries it, but
   * `signInWithEmail` passes it to that page for "Use email instead" and after `expired`, so whoever
   * holds the phone can see it there.
   */
  email?: string;
}

/** A rejection with a `code`, like the plugin's. */
function codedError(code: string, message: string): Error {
  return Object.assign(new Error(message), { code });
}

/** The `code` of a plugin rejection, or `undefined`. */
function codeOf(error: unknown): string | undefined {
  return (error as { code?: string } | null)?.code;
}

/** Makes the app's one `BiometricSignIn`. Throws when `signOutAfterAwayMs` is not `false` or positive. */
export function createBiometricSignIn(options: BiometricSignInOptions): BiometricSignIn {
  const {
    customerAccounts,
    signOutAfterAwayMs = SIGN_OUT_AFTER_AWAY_MS,
    checkoutOpenAtMostMs = CHECKOUT_OPEN_AT_MOST_MS,
    reusePreloadedMs = REUSE_PRELOADED_MS,
    sessionCheckTimeoutMs = SESSION_CHECK_TIMEOUT_MS,
    prompts,
    storageKey = STORAGE_KEY,
    dependencies = {},
  } = options;
  if (signOutAfterAwayMs !== false && !(signOutAfterAwayMs > 0)) {
    throw codedError('INVALID_OPTIONS', 'signOutAfterAwayMs must be a positive number or false');
  }
  const plugin = dependencies.plugin ?? ShopifyCheckoutKit;
  const biometric = dependencies.biometric ?? NativeBiometric;
  const preferences = dependencies.preferences ?? Preferences;
  const app = dependencies.app ?? App;

  /** The plugin's Shopify session, kept up to date by `customerSessionChange`. */
  let session: CustomerSession = { signedIn: false };
  /** Whether the app treats the customer as signed in. */
  let appSignedIn = false;
  /** `configureCustomerAccounts` succeeded. */
  let configured = false;
  /** Counts the times the customer signed in to the app stopped being that. */
  let epoch = 0;
  /** Presentations requested and not yet answered. */
  let presenting = 0;
  /** When the open checkout was presented; 0 when none is open. */
  let checkoutOpenedAt = 0;
  /** When the app went to the background; 0 while in the foreground. */
  let pausedAt = 0;
  /**
   * The sign-out after time away came due and has not happened yet, because a checkout was open. It is
   * applied by `applyDueSignOut`, and dropped by a sign-in, any other sign-out and `stop`.
   */
  let signOutDue = false;
  /** `startAccounts` in progress or done. */
  let started: Promise<AccountState> | undefined;
  /** Raised by `stop`, so that a `startAccounts` still running gives up. */
  let generation = 0;
  /** Listeners added to `App` and the plugin. */
  let handles: PluginListenerHandle[] = [];
  /** The `onChange` of `startAccounts`. */
  let onStartChange: AccountListener | undefined;
  /** Listeners of `onAccountChange`. */
  const listeners = new Set<AccountListener>();
  /** The last state sent to listeners. */
  let emitted: AccountState | undefined;
  /** `epoch` when it was sent. */
  let emittedEpoch = 0;
  /** Numbers the state computations, so that a slow older one cannot overwrite a newer one. */
  let computation = 0;
  /** Counts `signOut` and `forgetThisDevice` calls, so a biometric sign-in still running gives way to them. */
  let appSignOuts = 0;
  /** The `signInWithBiometrics` in progress, which a second call joins instead of prompting again. */
  let biometricSignIn: Promise<BiometricSignInResult> | undefined;
  /** Preferences key of the mark that this installation has started before; see `forgetOlderInstallation`. */
  const startedKey = `${storageKey}.started`;

  /** The ID of the customer signed in to the app (`''` if the session names none), else `undefined`. */
  function signedInAs(): string | undefined {
    return session.signedIn && appSignedIn ? (session.customer?.id ?? '') : undefined;
  }

  /** The one place `session` and `appSignedIn` change. Raises `epoch` synchronously. */
  function apply(next: CustomerSession, signedIn: boolean): void {
    const before = signedInAs();
    session = next;
    appSignedIn = signedIn;
    if (before !== signedInAs()) signOutDue = false;
    if (before !== undefined && before !== signedInAs()) epoch += 1;
  }

  /** The saved `BiometricCustomer`; unreadable data counts as none. */
  async function biometricCustomer(): Promise<BiometricCustomer | null> {
    const { value } = await preferences.get({ key: storageKey });
    try {
      return value ? (JSON.parse(value) as BiometricCustomer) : null;
    } catch {
      return null;
    }
  }

  /** Whether biometric sign-in is on for the customer whose Shopify session the plugin holds. */
  async function biometricReady(): Promise<boolean> {
    const saved = await biometricCustomer();
    return session.signedIn && saved !== null && saved.id === session.customer?.id;
  }

  /** See `BiometricSignIn.biometricLabel`. */
  async function biometricLabel(): Promise<string | null> {
    const { isAvailable, biometryType } = await biometric.isAvailable({ useFallback: false });
    if (!isAvailable) return null;
    if (biometryType === BiometryType.FACE_ID) return 'Face ID';
    if (biometryType === BiometryType.TOUCH_ID) return 'Touch ID';
    if (biometryType === BiometryType.FINGERPRINT) return 'fingerprint';
    if (biometryType === BiometryType.FACE_AUTHENTICATION) return 'face unlock';
    return 'biometrics'; // several kinds enrolled, or one the plugin cannot name
  }

  /**
   * `biometricReady`, or `false` with a warning when Preferences cannot be read, so that a state can always be
   * computed and the listeners told that the customer is signed out.
   */
  async function biometricReadyOrNot(): Promise<boolean> {
    return biometricReady().catch((error) => {
      console.warn(`Could not read whether biometric sign-in is on: ${String(error)}`);
      return false;
    });
  }

  /** See `BiometricSignIn.accountState`. */
  async function accountState(): Promise<AccountState> {
    if (!configured) return { kind: 'unavailable' };
    const biometry = await biometricLabel().catch(() => null);
    const ready = await biometricReadyOrNot();
    if (signedInAs() !== undefined) return { kind: 'signedIn', session, biometricSignInOn: ready, biometry };
    return ready ? { kind: 'biometricSignIn', biometry } : { kind: 'signedOut' };
  }

  /** Calls one listener, keeping its exception to itself. */
  function call(listener: AccountListener, state: AccountState, change: AccountChange): void {
    try {
      listener(state, change);
    } catch (error) {
      console.error(error);
    }
  }

  /**
   * Computes the state and tells the listeners, unless nothing changed (the plugin's event and the
   * method that caused it both get here) or a newer computation has started.
   */
  async function changed(): Promise<AccountState> {
    const mine = ++computation;
    const state = await accountState();
    if (mine !== computation) return state;
    const change = { customerChanged: epoch !== emittedEpoch };
    if (!change.customerChanged && JSON.stringify(state) === JSON.stringify(emitted)) return state;
    emitted = state;
    emittedEpoch = epoch;
    if (onStartChange) call(onStartChange, state, change);
    for (const listener of [...listeners]) call(listener, state, change);
    return state;
  }

  /** See `BiometricSignIn.signOut`. */
  async function signOut(cartId?: string): Promise<AccountState> {
    appSignOuts += 1;
    // Sign out of the app before anything asynchronous, so no checkout attaches the customer meanwhile.
    apply(session, false);
    let keepSession: boolean;
    try {
      keepSession = await biometricReady();
    } catch (error) {
      // Which sign-out this is cannot be known: leave the session, but drop the preload and say signed out.
      await plugin.clearPreload().catch((failure) => console.warn(`Could not clear the preload: ${String(failure)}`));
      await changed();
      throw error;
    }
    if (!keepSession) return endSession(cartId);
    try {
      // A checkout preloaded while signed in may show the customer's details.
      await plugin.clearPreload();
    } catch (error) {
      await changed();
      throw error;
    }
    return changed();
  }

  /** The plugin's full sign-out. `customerSessionChange` may arrive before or after it resolves. */
  async function endSession(cartId?: string): Promise<AccountState> {
    try {
      await plugin.signOutCustomer({ cartId });
    } catch (error) {
      await changed();
      throw error;
    }
    apply({ signedIn: false }, false);
    return changed();
  }

  /**
   * Whether a checkout may be on screen: the sign-out after time away leaves the app alone then. The age is
   * compared in both directions, so that a clock set far back does not keep a vanished checkout open.
   */
  function checkoutOpen(): boolean {
    return presenting > 0 || (checkoutOpenedAt > 0 && Math.abs(Date.now() - checkoutOpenedAt) < checkoutOpenAtMostMs);
  }

  /**
   * Runs a presentation and records it. The time is set after it resolves, not before, because iOS
   * delivers the late `checkoutDismiss` of a vanished checkout before the new one resolves, and that
   * must not clear the new one; `presenting` covers the gap. `presented: false` leaves the time of
   * the checkout that is already open. `madeAt` is the `epoch` in which a URL that may carry the customer was
   * made: when they are no longer signed in by now, it rejects and presents nothing.
   */
  async function presented<T extends { presented: boolean }>(present: () => Promise<T>, madeAt?: number): Promise<T> {
    // Before counting this one, so that a due sign-out is not held off by the checkout it asks for.
    if (signOutDue) await applyDueSignOut();
    if (madeAt !== undefined && madeAt !== epoch) throw replaceTheCart();
    presenting += 1;
    try {
      const result = await present();
      if (result.presented) checkoutOpenedAt = Date.now();
      return result;
    } finally {
      presenting -= 1;
      // If nothing opened, no `checkoutDismiss` will follow. Not awaited: the result is the presentation's.
      void applyDueSignOut().catch((error) => console.error(error));
    }
  }

  /**
   * The sign-out after time away, once it is due and no checkout is open: at `resume`, at
   * `checkoutDismiss`, after a presentation that opened nothing, and before the next presentation,
   * preload, customer read or `disableBiometricSignIn` (which covers a checkout that vanished without
   * `checkoutDismiss`, past `checkoutOpenAtMostMs`). `isSignedIn` is synchronous and applies nothing.
   */
  async function applyDueSignOut(): Promise<void> {
    if (!signOutDue || checkoutOpen()) return;
    const ready = await biometricReady();
    // A sign-in, a sign-out, `stop` or a new checkout may have happened meanwhile.
    if (!signOutDue || checkoutOpen()) return;
    signOutDue = false;
    if (ready && signedInAs() !== undefined) await signOut();
  }

  /**
   * The `resume` listener. An open checkout is left alone, as the customer may have been approving a
   * payment in another app: the sign-out stays due (see `applyDueSignOut`).
   *
   * The time away is measured with the device's clock. A negative one means the clock was set back, so it
   * counts as away. A clock set back by less than the time away is not noticed: it only looks shorter.
   */
  async function resumed(): Promise<void> {
    const since = pausedAt;
    pausedAt = 0;
    const elapsed = Date.now() - since;
    const away = signOutAfterAwayMs !== false && since > 0 && (elapsed < 0 || elapsed > signOutAfterAwayMs);
    if (away && signedInAs() !== undefined) signOutDue = true;
    await applyDueSignOut();
  }

  /**
   * On the first start of an installation, ends a Shopify session that is already there. On iOS the
   * session is in the Keychain, which outlives the app, while Preferences, where biometric sign-in
   * is recorded, does not: without this, deleting and reinstalling the app would start it signed in
   * with no biometric. The mark is written only once the session is gone, so a sign-out that
   * rejects is tried again at the next start; `signInWithEmail` writes it too, so that a customer
   * who signs in after such a failure is not signed out by that retry.
   */
  async function forgetOlderInstallation(): Promise<void> {
    if ((await preferences.get({ key: startedKey })).value) return;
    if (session.signedIn) {
      try {
        await plugin.signOutCustomer({});
      } catch (error) {
        console.warn(`Could not end the session of an earlier installation: ${codeOf(error) ?? String(error)}`);
        return;
      }
      apply({ signedIn: false }, false);
    }
    await preferences.set({ key: startedKey, value: '1' });
  }

  /** The body of `startAccounts`. */
  async function start(mine: number): Promise<AccountState> {
    const problem = accountOptionsProblem(customerAccounts);
    if (problem) {
      // Show `unavailable`, also on a retry, and add no listeners.
      emitted = undefined;
      await changed();
      throw codedError('INVALID_OPTIONS', problem);
    }
    /** Keeps a listener for `stop`, or removes it at once when `stop` already ran. */
    const keep = async (adding: Promise<PluginListenerHandle>): Promise<void> => {
      const handle = await adding;
      if (mine === generation) handles.push(handle);
      else await handle.remove();
    };
    await keep(
      app.addListener('pause', () => {
        pausedAt = Date.now();
      }),
    );
    await keep(app.addListener('resume', () => void resumed().catch((error) => console.error(error))));
    await keep(
      plugin.addListener('checkoutDismiss', () => {
        checkoutOpenedAt = 0;
        void applyDueSignOut().catch((error) => console.error(error));
      }),
    );
    await keep(
      plugin.addListener('customerSessionChange', ({ reason: _reason, ...next }) => {
        // signedIn comes only from signInCustomer, a sign-in to the app; signedOut and expired end both.
        if (next.signedIn) signOutDue = false;
        apply(next, next.signedIn);
        void changed().catch((error) => console.error(error));
      }),
    );
    if (mine !== generation) return accountState();
    try {
      apply(await plugin.configureCustomerAccounts(customerAccounts), false);
      configured = true;
    } catch (error) {
      console.warn(`Customer accounts are unavailable: ${codeOf(error) ?? String(error)}`);
      return changed();
    }
    await forgetOlderInstallation();
    if (mine !== generation) return accountState();
    // Without biometric sign-in a stored session means signed in; with it, ask for a biometric first.
    // A session of an earlier installation that could not be ended stays signed out of the app.
    const known = Boolean((await preferences.get({ key: startedKey })).value);
    const ready = await biometricReady();
    if (mine !== generation) return accountState();
    apply(session, session.signedIn && known && !ready);
    return changed();
  }

  /** The body of `signInWithBiometrics`; see `BiometricSignIn.signInWithBiometrics`. */
  async function biometricSignInOnce(): Promise<BiometricSignInResult> {
    const signOutsBefore = appSignOuts;
    apply(await plugin.getCustomerSession(), appSignedIn);
    if (!(await biometricReady())) {
      await changed();
      return 'expired';
    }
    try {
      await biometric.verifyIdentity({
        reason: 'Sign in to your account',
        title: 'Sign in',
        ...prompts?.signIn,
        useFallback: true,
        maxAttempts: MAX_ATTEMPTS,
      });
    } catch (error) {
      const cancelled = [
        BiometricAuthError.USER_CANCEL,
        BiometricAuthError.SYSTEM_CANCEL,
        BiometricAuthError.APP_CANCEL,
      ];
      return cancelled.includes(Number(codeOf(error))) ? 'cancelled' : 'failed';
    }
    if (await sessionEnded()) {
      // The plugin has deleted the session; its event may not have arrived yet.
      apply({ signedIn: false }, false);
      await changed();
      return 'expired';
    }
    // "Not you?" or an expiry may have happened during the prompt or the request.
    if (!(await biometricReady())) {
      await changed();
      return 'expired';
    }
    // So may a `signOut`, which keeps the session: it wins over this sign-in.
    if (appSignOuts !== signOutsBefore) return 'cancelled';
    signOutDue = false;
    apply(session, true);
    await changed();
    return 'signedIn';
  }

  /**
   * Says why the session check gave no answer. A permission missing on the Customer Account API
   * client fails like being offline (`REQUEST_FAILED`), and would go on unnoticed without this.
   * Only the message tells them apart: the plugin starts it `GraphQL error:` when Shopify answered
   * and refused, so that is used for the hint and nothing else.
   */
  function warnUnchecked(error: unknown): void {
    const message = (error as { message?: string } | null)?.message ?? String(error);
    const hint = message.startsWith('GraphQL error:')
      ? '. Shopify refused the profile read: check that the Customer Account API client has "Read customer details"'
      : '';
    console.warn(`${UNCHECKED}: ${codeOf(error) ?? 'error'} ${message}${hint}`);
  }

  /**
   * Whether Shopify says the session has ended. The plugin reads its stored session without asking
   * Shopify, so only a request can tell. Any other failure, or no answer in time, is not an answer.
   */
  async function sessionEnded(): Promise<boolean> {
    if (sessionCheckTimeoutMs === false) return false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const answer = plugin.getCustomerProfile().then(
      () => false,
      (error) => {
        if (['SESSION_EXPIRED', 'NOT_SIGNED_IN'].includes(codeOf(error) ?? '')) return true;
        warnUnchecked(error);
        return false;
      },
    );
    const timeout = new Promise<boolean>((resolve) => {
      timer = setTimeout(() => {
        console.warn(`${UNCHECKED}: no answer within ${sessionCheckTimeoutMs} ms`);
        resolve(false);
      }, sessionCheckTimeoutMs);
    });
    try {
      return await Promise.race([answer, timeout]);
    } finally {
      clearTimeout(timer);
    }
  }

  /** The rejection for a cart that must not be presented. */
  function replaceTheCart(): Error {
    return codedError('NOT_SIGNED_IN', 'The cart may carry a customer who is not signed in: replace the cart');
  }

  /** See `BiometricSignIn.isStaleCart`. */
  function isStaleCart(cart: AppCart): boolean {
    if (!cart.attached) return false;
    const who = signedInAs();
    return who === undefined || (cart.attachedCustomerId !== undefined && cart.attachedCustomerId !== who);
  }

  /** The checkout URL to present for `cart`, attaching the customer first when signed in. */
  async function cartCheckoutUrl(cart: AppCart): Promise<string> {
    if (isStaleCart(cart)) throw replaceTheCart();
    const who = signedInAs();
    if (who === undefined) return cart.checkoutUrl;
    const before = epoch;
    // Before the call: Shopify may attach the customer even if the reply is lost.
    cart.attached = true;
    cart.attachedCustomerId = who;
    const { checkoutUrl } = await plugin.attachCustomerToCart({ cartId: cart.id });
    // A sign-out that keeps the session does not stop the attach, so look again.
    if (epoch !== before) throw replaceTheCart();
    return checkoutUrl;
  }

  /** See `BiometricSignIn.copyCart`. */
  async function copyCart(cartId: string): Promise<AppCart> {
    const problem = accountOptionsProblem(customerAccounts);
    if (problem) throw codedError('INVALID_OPTIONS', problem);
    const fetcher = dependencies.fetch ?? ((input, init) => fetch(input, init));
    return copyStorefrontCart(cartId, normalizedAccountOptions(customerAccounts), fetcher);
  }

  /** Replaces the holder's cart if it is stale, as `BiometricSignIn.watchCart` describes. */
  async function replaceStaleCart(holder: CartHolder): Promise<void> {
    const cart = holder.get();
    if (!cart || !isStaleCart(cart)) return;
    // Never present the old cart while it is being copied.
    holder.set(undefined);
    const copy = await (holder.copy?.(cart.id) ?? copyCart(cart.id)).catch(() => undefined);
    if (copy && holder.get() === undefined) holder.set(copy);
  }

  /** See `BiometricSignIn.onAccountChange`. */
  function onAccountChange(listener: AccountListener): () => void {
    listeners.add(listener);
    if (emitted) call(listener, emitted, { customerChanged: false });
    return () => void listeners.delete(listener);
  }

  /** See `BiometricSignIn.presentCart`. */
  const presentCart: BiometricSignIn['presentCart'] = (cartOptions) =>
    presented(() =>
      plugin.presentCart({
        ...cartOptions,
        attachCustomer: cartOptions.attachCustomer !== false && signedInAs() !== undefined,
      }),
    );

  /** See `BiometricSignIn.present`. */
  const present: BiometricSignIn['present'] = (presentOptions) => presented(() => plugin.present(presentOptions));

  return {
    accountState,
    biometricLabel,
    copyCart,
    isStaleCart,
    onAccountChange,
    present,
    presentCart,
    signOut,
    isSignedIn: () => signedInAs() !== undefined,
    checkOut: (lines, cartOptions) => presentCart({ ...cartOptions, lines }),
    watchCart: (holder) => onAccountChange(() => void replaceStaleCart(holder).catch((error) => console.error(error))),

    async startAccounts(onChange) {
      onStartChange = onChange;
      if (started) {
        await started;
        if (onChange && emitted) call(onChange, emitted, { customerChanged: false });
        return accountState();
      }
      started = start(generation).catch((error) => {
        started = undefined;
        throw error;
      });
      return started;
    },

    async stop() {
      generation += 1;
      started = undefined;
      signOutDue = false;
      pausedAt = 0;
      onStartChange = undefined;
      listeners.clear();
      emitted = undefined;
      const removing = handles;
      handles = [];
      await Promise.all(removing.map((handle) => handle.remove()));
    },

    async customerRead<T>(read: () => Promise<T>): Promise<T> {
      /** Built twice: before the read, and after it. */
      const notSignedIn = () => codedError('NOT_SIGNED_IN', 'Not signed in to the app');
      if (signOutDue) await applyDueSignOut();
      if (signedInAs() === undefined) throw notSignedIn();
      const before = epoch;
      const result = await read();
      if (epoch !== before) throw notSignedIn();
      return result;
    },

    async signInWithEmail(signInOptions) {
      const saved = await biometricCustomer();
      const previous = session.customer?.id;
      // With the system browser on Android the Shopify sign-in cookie stays in the browser, so the page
      // could sign the kept customer in again with no code and no biometric. The embedded page keeps none.
      const embedded = saved && signInOptions?.presentation === 'system' ? { presentation: 'embedded' as const } : {};
      const next = await plugin.signInCustomer({ loginHint: saved?.email, ...signInOptions, ...embedded });
      signOutDue = false;
      apply(next, true);
      // See `forgetOlderInstallation`.
      await preferences.set({ key: startedKey, value: '1' });
      // Someone else signed in: biometric sign-in was the previous customer's, and so was any preload.
      if (saved && saved.id !== next.customer?.id) await preferences.remove({ key: storageKey });
      if (previous && previous !== next.customer?.id) await plugin.clearPreload();
      return changed();
    },

    async enableBiometricSignIn() {
      const customer = session.customer;
      const before = epoch;
      if (signedInAs() === undefined || !customer || (await biometricLabel().catch(() => null)) === null) {
        return accountState();
      }
      try {
        await biometric.verifyIdentity({
          reason: 'Turn on biometric sign-in',
          title: 'Turn on biometric sign-in',
          ...prompts?.enable,
          // Biometric only: the device passcode must not be enough to turn it on.
          useFallback: false,
          maxAttempts: MAX_ATTEMPTS,
        });
      } catch {
        return accountState();
      }
      if (epoch !== before) return accountState();
      const saved: BiometricCustomer = { id: customer.id, email: customer.email };
      await preferences.set({ key: storageKey, value: JSON.stringify(saved) });
      return changed();
    },

    async disableBiometricSignIn() {
      if (signOutDue) await applyDueSignOut();
      if (signedInAs() !== undefined) await preferences.remove({ key: storageKey });
      return changed();
    },

    signInWithBiometrics() {
      // One at a time: a double tap must not show two prompts, or report `failed` for the second.
      biometricSignIn ??= biometricSignInOnce().finally(() => {
        biometricSignIn = undefined;
      });
      return biometricSignIn;
    },

    async forgetThisDevice(cartId) {
      appSignOuts += 1;
      apply(session, false);
      // The session first: if this rejects, the biometric still guards it.
      await endSession(cartId);
      await preferences.remove({ key: storageKey });
      return changed();
    },

    async preloadCart(cart) {
      if (signOutDue) await applyDueSignOut();
      const url = await cartCheckoutUrl(cart);
      cart.preloaded = { url, at: Date.now(), customerId: signedInAs() };
      await plugin.preload({ url });
    },

    async checkOutCart(cart, presentOptions) {
      // Before the customer is attached, not only when `present` is reached.
      if (signOutDue) await applyDueSignOut();
      const before = epoch;
      const { preloaded } = cart;
      const reuse =
        preloaded !== undefined &&
        !isStaleCart(cart) &&
        Date.now() - preloaded.at < reusePreloadedMs &&
        preloaded.customerId === signedInAs();
      const url = reuse ? preloaded.url : await cartCheckoutUrl(cart);
      // `present`, plus a check that the customer the URL was made for is still signed in by then.
      return presented(() => plugin.present({ ...presentOptions, url, cartId: cart.id }), before);
    },
  };
}
