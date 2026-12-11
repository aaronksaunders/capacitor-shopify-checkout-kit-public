// Opens checkout for the cart and follows what happens to it. The plugin is only imported as types:
// the app passes the plugin object, so there is never a second plugin instance.
//
// The privacy rule that shapes much of it: a cart that may carry a customer's details is forgotten,
// never presented, once that customer's session ends. The end is learned from the plugin's event or,
// if the app missed it, by asking at `start` and from the answer to attaching. Logs carry error codes
// only (see log.ts).
import type {
  CheckoutErrorCode,
  CustomerSessionChangeEvent,
  ShopifyCheckoutKitPlugin,
} from 'capacitor-shopify-checkout-kit';

import type { CartController } from './cart.js';
import type { CheckoutToolResult } from './contracts.js';
import { errorCode, warn } from './log.js';
import type { StorefrontSettings } from './storefront.js';

/** The plugin methods the assistant uses; the app passes `ShopifyCheckoutKit`. */
export type AssistantPlugin = Pick<
  ShopifyCheckoutKitPlugin,
  | 'present'
  | 'attachCustomerToCart'
  | 'getCustomerSession'
  | 'checkPendingCheckout'
  | 'configureStorefront'
  | 'addListener'
>;

/**
 * What happened to a checkout this package opened. `dismissed` means it was closed without
 * completing or failing. `recovered` means a later check found that a cart was ordered: the cart
 * held at that moment, or the one that was saved when `start` was called, which covers an order
 * placed while the app was not running. It is emitted at most once per cart, never after `completed`
 * for the same cart, and not preceded by `opened` when the checkout was opened in an earlier run of
 * the app.
 *
 * `opened` comes first for each checkout, also when the plugin reports an outcome before `present`
 * resolves. `customerAttached` is true only when attaching the customer succeeded. `cartCleared`
 * says whether the failure made this package forget the cart.
 */
export type AssistantCheckoutEvent =
  | { type: 'opened'; cartId: string; customerAttached: boolean }
  | { type: 'completed'; cartId: string; orderLabel: string | null }
  | { type: 'failed'; cartId: string; code: CheckoutErrorCode; cartCleared: boolean }
  | { type: 'dismissed'; cartId: string }
  | { type: 'recovered'; cartId: string };

/** What a checkout coordinator needs. */
export interface CheckoutCoordinatorDeps {
  /** The checkout plugin. */
  plugin: AssistantPlugin;
  /** The cart to check out. */
  cart: CartController;
  /** Passed to the plugin's `configureStorefront`, which the pending-checkout check needs. */
  storefront: StorefrontSettings;
  /** Applied to the checkout URL just before it is presented; if it throws, the original URL is used. */
  transformCheckoutUrl?: (url: string) => string;
  /** Delay before checking for an order after checkout was dismissed. Default 5000 ms. */
  pendingRecheckMs?: number;
  /**
   * Schedules that check; defaults to `setTimeout`. If it returns a function, `stop` calls it to
   * cancel a check that has not run.
   */
  setTimer?: (fn: () => void, ms: number) => void | (() => void);
  /** Resolves when the page has loaded; defaults to waiting for the window `load` event. */
  pageLoaded?: () => Promise<void>;
  /** Source of `visibilitychange`; defaults to `document`. */
  doc?: Document;
}

/** Runs checkouts and keeps the cart in step with their outcome. */
export interface CheckoutCoordinator {
  /**
   * The body of the `checkout` tool, also used by a UI button. Never rejects.
   *
   * A saved cart that has not been fetched (the app started offline) is fetched first; if that fails
   * the reason is `failed`.
   *
   * Attaches the signed-in customer first. Unless that rejects `NOT_CONFIGURED`, `NOT_SIGNED_IN`,
   * `SESSION_EXPIRED` or `UNIMPLEMENTED` (nothing was sent for the cart), the cart is marked as
   * attached before it is presented, also when attaching failed, because Shopify may have applied it
   * and the reply been lost. If the customer's session ends before `present` is called, the cart is
   * forgotten, nothing is presented and the reason is `failed`, whatever attaching answered. The one
   * exception: when attaching rejects `SESSION_EXPIRED` for a cart not marked as attached, the cart
   * never carried the customer, so it is kept and presented anonymously, unless a sign-out (rather
   * than an expiry) was reported meanwhile. The cart is also forgotten when attaching rejects
   * `NOT_SIGNED_IN` or `SESSION_EXPIRED` for a cart already marked as attached (that session ended
   * without this package hearing of it), or `NOT_CONFIGURED` or `UNIMPLEMENTED` (the app cannot say
   * whose it is). If the mark cannot be saved, nothing is presented either (`failed`), and the cart
   * is forgotten (see `CartController.markCustomerAttached`).
   *
   * `busy` while an earlier call has not resolved; `empty_cart` without a cart (also when fetching
   * the saved one shows Shopify no longer has it) or with no units in it; `already_open` when the
   * plugin did not present.
   *
   * Call `start` first: without it there are no listeners, so neither the outcome of the checkout nor
   * the end of the session is noticed. A call made while `start` is still running waits for it.
   */
  run(): Promise<CheckoutToolResult>;
  /**
   * Reads the saved cart id, waits for the page to load, configures the plugin, forgets an attached
   * cart whose customer is gone, adds the listeners, restores the cart and checks for a pending
   * order, in that order: the plugin reports an order only once, so the cart has to be known when it
   * is asked, and the restore forgets a cart Shopify no longer has, which includes an ordered one.
   * The id is read at once, so that an `add` made while the page is loading cannot replace it first.
   * A `restore`, `refresh` or `add` made before `start` that drops an ordered cart does lose it, and
   * `recovered` is then not emitted.
   *
   * A sign-out can go unheard (the app was ended or offline during it), so when the saved cart is
   * marked as attached the plugin's `getCustomerSession` is asked. The cart is forgotten if nobody
   * is signed in, or if the call rejects `NOT_CONFIGURED` or `UNIMPLEMENTED`: an app with customer
   * accounts must therefore call `configureCustomerAccounts` before `start`. After any other
   * rejection the cart is kept.
   *
   * Idempotent. Failures of the configuration, the session check, the restore and the pending check
   * are logged; a failure to add listeners rejects, removes those already added, and the next
   * call tries again. A sign-out or expiry that arrives while the cart is being restored still
   * forgets an attached cart.
   *
   * While started, each return of the app to the foreground runs `checkPending` and then refreshes
   * the cart.
   */
  start(): Promise<void>;
  /**
   * Removes the listeners and the visibility handler and cancels a check scheduled by a dismissal,
   * after any `start` still running has finished. `start` can be called again afterwards.
   */
  stop(): Promise<void>;
  /**
   * Asks the plugin about the last presented checkout. If it reports an order for the cart the
   * controller holds (fetched or only saved) or for the one saved when `start` was called, emits
   * `recovered`, once per cart. Only a held cart with the ordered id is cleared first; a cart started
   * since, also by an `add` still running, is kept. `recovered` is emitted even if clearing fails
   * (which is logged), because the plugin will not report the order again. Never rejects.
   */
  checkPending(): Promise<void>;
  /** Calls `fn` for every checkout event. Returns the unsubscribe function. */
  subscribe(fn: (event: AssistantCheckoutEvent) => void): () => void;
}

/**
 * Attach rejections that mean nothing was sent for the cart, so it stays anonymous. The plugin rejects
 * `SESSION_EXPIRED` while getting the customer's token, before any request for the cart.
 */
const NOTHING_SENT_CODES: ReadonlySet<string> = new Set([
  'NOT_CONFIGURED',
  'NOT_SIGNED_IN',
  'SESSION_EXPIRED',
  'UNIMPLEMENTED',
]);

/** Plugin rejections that mean the app has no customer session it could vouch for. */
const NO_ACCOUNTS_CODES: ReadonlySet<string> = new Set(['NOT_CONFIGURED', 'UNIMPLEMENTED']);

/** Attach rejections after which a cart already marked as attached must not be presented. */
const NO_CUSTOMER_CODES: ReadonlySet<string> = new Set(['NOT_SIGNED_IN', 'SESSION_EXPIRED', ...NO_ACCOUNTS_CODES]);

/** `checkoutFail` codes after which the cart can never be checked out, so it is forgotten. */
const DEAD_CART_CODES: ReadonlySet<CheckoutErrorCode> = new Set(['cart_completed', 'cart_expired', 'invalid_cart']);

/** One checkout this package asked the plugin to present. */
interface Attempt {
  /** The cart being checked out. */
  cartId: string;
  /** Whether attaching the customer succeeded. */
  customerAttached: boolean;
  /** Whether `opened` was emitted. */
  announced: boolean;
  /** How it ended, once the plugin said; a dismissal after either is not reported. */
  outcome: 'completed' | 'failed' | null;
}

/** The domain without the scheme and trailing slashes `StorefrontSettings` allows and the plugin rejects. */
function bareHost(storeDomain: string): string {
  return storeDomain
    .trim()
    .replace(/^[a-z][a-z0-9+.-]*:\/\//i, '')
    .replace(/\/+$/, '');
}

/** Resolves once the window `load` event has fired, at once if it already has. */
function windowLoaded(): Promise<void> {
  if (document.readyState === 'complete') return Promise.resolve();
  return new Promise((resolve) => window.addEventListener('load', () => resolve(), { once: true }));
}

/** A checkout coordinator. It touches the plugin only once `start`, `run` or `checkPending` is called. */
export function createCheckoutCoordinator(deps: CheckoutCoordinatorDeps): CheckoutCoordinator {
  const { plugin, cart, storefront, transformCheckoutUrl, pendingRecheckMs = 5000 } = deps;
  const pageLoaded = deps.pageLoaded ?? windowLoaded;
  /** `deps.setTimer`, else `setTimeout`. */
  const setTimer =
    deps.setTimer ??
    ((fn: () => void, ms: number): (() => void) => {
      const timer = setTimeout(fn, ms);
      return () => clearTimeout(timer);
    });

  /** Functions given to `subscribe`. */
  const subscribers = new Set<(event: AssistantCheckoutEvent) => void>();
  /** The checkout `present` confirmed and the plugin has not dismissed. */
  let open: Attempt | null = null;
  /**
   * The checkout whose `present` has not resolved. Kept apart from `open` because Android can emit
   * `checkoutDismiss` first, and because a second `present` that does nothing must not replace `open`.
   */
  let pending: Attempt | null = null;
  /** True from the first line of `run` until it resolves. */
  let running = false;
  /**
   * The cart `run` is preparing but has not yet presented, which may be attached without being marked
   * yet. Null once attaching has shown that it never carried the customer.
   */
  let preparingCartId: string | null = null;
  /** Counts session ends, so that `run` and `start` can tell whether one happened while they waited. */
  let sessionEnds = 0;
  /** The current or finished `start`; null before it, after `stop` and after a failed `start`. */
  let starting: Promise<void> | null = null;
  /** Undoes every listener added by `start`. */
  let removers: Array<() => unknown> = [];
  /** Cancels each scheduled check that has not run yet. */
  const scheduled = new Set<() => void>();
  /** The cart id saved when `start` was last called with one: its restore may forget that cart. */
  let savedAtStart: string | null = null;
  /** Carts whose order has been reported, as `completed` or `recovered`. */
  const reportedOrders = new Set<string>();

  /** Calls every subscriber; one that throws is logged and does not affect the others. */
  function emit(event: AssistantCheckoutEvent): void {
    for (const fn of [...subscribers]) {
      try {
        fn(event);
      } catch (error) {
        warn('a checkout subscriber threw', error);
      }
    }
  }

  /** Emits `opened` for `attempt`, once. */
  function announce(attempt: Attempt): void {
    if (attempt.announced) return;
    attempt.announced = true;
    emit({ type: 'opened', cartId: attempt.cartId, customerAttached: attempt.customerAttached });
  }

  /**
   * Clears the cart; with `expectedId`, only if that is still the current one. Resolves whether it
   * was cleared; a failure is logged and resolves false.
   */
  async function clearCart(expectedId?: string): Promise<boolean> {
    try {
      return await cart.clear(expectedId);
    } catch (error) {
      warn('could not clear the cart', error);
      return false;
    }
  }

  /** `checkoutComplete`: forgets the ordered cart, unless another one has replaced it. */
  async function onComplete(orderLabel: string | null): Promise<void> {
    const attempt = open ?? pending;
    if (!attempt || attempt.outcome === 'completed') return;
    attempt.outcome = 'completed';
    reportedOrders.add(attempt.cartId);
    announce(attempt);
    await clearCart(attempt.cartId);
    emit({ type: 'completed', cartId: attempt.cartId, orderLabel });
  }

  /** `checkoutFail`: forgets the cart if the code says it is unusable and it is still the current one. */
  async function onFail(code: CheckoutErrorCode): Promise<void> {
    const attempt = open ?? pending;
    if (!attempt || attempt.outcome === 'completed') return;
    attempt.outcome = 'failed';
    announce(attempt);
    const cartCleared = DEAD_CART_CODES.has(code) && (await clearCart(attempt.cartId));
    emit({ type: 'failed', cartId: attempt.cartId, code, cartCleared });
  }

  /**
   * `checkoutDismiss`: ends the checkout. Without an outcome, reports `dismissed` and checks a little
   * later for an order, which can be placed without `checkoutComplete` arriving.
   */
  function onDismiss(): void {
    const attempt = open ?? pending;
    if (!attempt) return;
    if (open === attempt) open = null;
    // So that `run` does not record it as open when `present` resolves afterwards.
    if (pending === attempt) pending = null;
    if (attempt.outcome) return;
    announce(attempt);
    emit({ type: 'dismissed', cartId: attempt.cartId });
    scheduleCheck();
  }

  /** Runs `checkPending` after `pendingRecheckMs`, unless `stop` cancels it first. */
  function scheduleCheck(): void {
    const cancel = setTimer(() => {
      if (cancel) scheduled.delete(cancel);
      void checkPending();
    }, pendingRecheckMs);
    if (cancel) scheduled.add(cancel);
  }

  /**
   * The customer signed out or the session expired: forgets a cart that is marked as attached, also
   * one that is not loaded, and on a sign-out the cart `run` is preparing, which may be attached but
   * not yet marked. After an expiry that cart is left to `run`: the plugin reports the expiry just
   * before rejecting the attach with `SESSION_EXPIRED`, which means the cart was never attached.
   */
  function onSessionEnd(reason: CustomerSessionChangeEvent['reason']): void {
    sessionEnds += 1;
    const preparing = reason !== 'expired' && preparingCartId !== null && cart.get()?.id === preparingCartId;
    if (preparing || cart.isCustomerAttached()) void clearCart();
  }

  /** On return to the foreground. The check goes first: a refresh may forget the ordered cart. */
  async function onVisible(): Promise<void> {
    await checkPending();
    try {
      await cart.refresh();
    } catch (error) {
      warn('could not refresh the cart', error);
    }
  }

  /** See `CheckoutCoordinator.checkPending`. */
  async function checkPending(): Promise<void> {
    try {
      const result = await plugin.checkPendingCheckout();
      if (result.status !== 'ordered' || !result.cartId) return;
      const { cartId } = result;
      // `get` is null for a saved cart that could not be fetched, which must be forgotten too.
      const held = (cart.get()?.id ?? (await cart.savedCartId())) === cartId;
      if (!held && cartId !== savedAtStart) return;
      // No `await` between this test and the `add`, so concurrent checks report it once.
      if (reportedOrders.has(cartId)) return;
      reportedOrders.add(cartId);
      // Conditional: an `add` still running may be replacing the ordered cart.
      await clearCart(cartId);
      emit({ type: 'recovered', cartId });
    } catch (error) {
      warn('could not check for a pending order', error);
    }
  }

  /** Adds the four plugin listeners and the visibility handler. If one fails, removes the others. */
  async function addListeners(): Promise<void> {
    const doc = deps.doc ?? document;
    /** Remembers how to remove a plugin listener once it is added. */
    const keep = async (adding: Promise<{ remove: () => Promise<void> }>): Promise<void> => {
      const handle = await adding;
      removers.push(() => handle.remove());
    };
    try {
      await keep(
        plugin.addListener('checkoutComplete', (event) => void onComplete(event.checkout.order?.label ?? null)),
      );
      await keep(plugin.addListener('checkoutFail', (event) => void onFail(event.error.code)));
      await keep(plugin.addListener('checkoutDismiss', onDismiss));
      await keep(
        plugin.addListener('customerSessionChange', (event) => {
          if (!event.signedIn) onSessionEnd(event.reason);
        }),
      );
    } catch (error) {
      await removeListeners();
      throw error;
    }
    /** Reacts only to the page becoming visible, not to it being hidden. */
    const onVisibilityChange = (): void => {
      if (doc.visibilityState === 'visible') void onVisible();
    };
    doc.addEventListener('visibilitychange', onVisibilityChange);
    removers.push(() => doc.removeEventListener('visibilitychange', onVisibilityChange));
  }

  /**
   * Removes everything `addListeners` added and cancels scheduled checks; a removal that fails is
   * logged.
   */
  async function removeListeners(): Promise<void> {
    for (const cancel of scheduled) cancel();
    scheduled.clear();
    const removing = removers;
    removers = [];
    for (const remove of removing) {
      try {
        await remove();
      } catch (error) {
        warn('could not remove a listener', error);
      }
    }
  }

  /**
   * Forgets a cart marked as attached unless its customer may still be signed in. See
   * `CheckoutCoordinator.start`.
   */
  async function forgetIfSignedOut(): Promise<void> {
    if (!cart.isCustomerAttached()) return;
    const id = await cart.savedCartId();
    if (id === null) return;
    try {
      if ((await plugin.getCustomerSession()).signedIn) return;
    } catch (error) {
      const code = errorCode(error);
      if (code === undefined || !NO_ACCOUNTS_CODES.has(code)) {
        warn('could not read the customer session', error);
        return;
      }
    }
    await clearCart(id);
  }

  /** One attempt at `start`. */
  async function startUp(): Promise<void> {
    // Queued before anything else can change the cart. Awaited once the plugin is configured.
    const reading = cart.savedCartId().catch((error: unknown) => {
      warn('could not read the saved cart', error);
      return null;
    });
    await pageLoaded();
    try {
      const { storeDomain, storefrontAccessToken, apiVersion } = storefront;
      await plugin.configureStorefront({
        storeDomain: bareHost(storeDomain),
        storefrontAccessToken,
        ...(apiVersion === undefined ? {} : { apiVersion }),
      });
    } catch (error) {
      warn('could not configure the Storefront settings', error);
    }
    savedAtStart = (await reading) ?? savedAtStart;
    // Before the restore, so that such a cart is not even fetched.
    await forgetIfSignedOut();
    // Read before the listeners exist, as the plugin may deliver a held event as soon as they do.
    const endsBefore = sessionEnds;
    await addListeners();
    try {
      await cart.restore();
    } catch (error) {
      warn('could not restore the cart', error);
    }
    // The listener could not know that a cart still being restored was attached.
    if (sessionEnds !== endsBefore && cart.isCustomerAttached()) await clearCart();
    await checkPending();
  }

  /** `run` without the `busy` guard. May throw; `run` turns that into `failed`. */
  async function openCheckout(): Promise<CheckoutToolResult> {
    const endsBefore = sessionEnds;
    // A failed `start` is reported to its own caller; checkout is still worth opening.
    if (starting) await starting.catch(() => undefined);

    let current = cart.get();
    if (!current && (await cart.savedCartId()) !== null) {
      // Saved but never fetched. A fetch that finds it gone forgets the id, which leaves no cart.
      await cart.refresh();
      current = cart.get();
      if (!current && (await cart.savedCartId()) !== null) return { opened: false, reason: 'failed' };
    }
    if (!current || current.totalQuantity === 0) return { opened: false, reason: 'empty_cart' };
    const cartId = current.id;
    preparingCartId = cartId;

    /** Whether attaching was rejected `SESSION_EXPIRED`, so this call attached nothing. */
    let expired = false;
    /**
     * Whether the end of a session since `run` began means nothing may be presented; if so, makes sure
     * the cart is forgotten. False for the current cart when it is not marked as attached and
     * attaching was rejected `SESSION_EXPIRED`.
     */
    const interrupted = async (): Promise<boolean> => {
      if (sessionEnds === endsBefore) return false;
      const current = cart.get()?.id === cartId;
      if (expired && current && !cart.isCustomerAttached()) return false;
      if (current || cart.isCustomerAttached()) await clearCart();
      return true;
    };

    let url = current.checkoutUrl;
    let customerAttached = false;
    let mayBeAttached = true;
    try {
      ({ checkoutUrl: url } = await plugin.attachCustomerToCart({ cartId }));
      customerAttached = true;
    } catch (error) {
      const code = errorCode(error);
      mayBeAttached = code === undefined || !NOTHING_SENT_CODES.has(code);
      if (mayBeAttached) warn('could not attach the customer', error);
      // The cart may carry the details of a customer nobody can say is still signed in.
      if (code !== undefined && NO_CUSTOMER_CODES.has(code) && cart.isCustomerAttached()) {
        await clearCart(cartId);
        return { opened: false, reason: 'failed' };
      }
      expired = code === 'SESSION_EXPIRED';
      // A sign-out from here on has nothing of this customer's to protect.
      if (expired) preparingCartId = null;
    }
    if (await interrupted()) return { opened: false, reason: 'failed' };

    // Saved before presenting, so that the cart is still known as attached if the app is ended.
    if (mayBeAttached) await cart.markCustomerAttached(cartId);
    if (await interrupted()) return { opened: false, reason: 'failed' };

    if (transformCheckoutUrl) {
      try {
        url = transformCheckoutUrl(url);
      } catch (error) {
        warn('transformCheckoutUrl threw, using the original URL', error);
      }
    }

    const attempt: Attempt = { cartId, customerAttached, announced: false, outcome: null };
    pending = attempt;
    preparingCartId = null;
    try {
      const { presented } = await plugin.present({ url, cartId });
      if (!presented) return { opened: false, reason: 'already_open' };
      // No longer `pending` means it was dismissed already.
      if (pending === attempt) open = attempt;
      announce(attempt);
      return { opened: true };
    } finally {
      if (pending === attempt) pending = null;
    }
  }

  return {
    async run() {
      if (running) return { opened: false, reason: 'busy' };
      running = true;
      try {
        return await openCheckout();
      } catch (error) {
        warn('could not open checkout', error);
        return { opened: false, reason: 'failed' };
      } finally {
        running = false;
        preparingCartId = null;
      }
    },
    start() {
      starting ??= startUp().catch((error: unknown) => {
        starting = null;
        throw error;
      });
      return starting;
    },
    async stop() {
      const stopping = starting;
      if (!stopping) return;
      await stopping.catch(() => undefined);
      // Another `stop` may have finished the job while this one waited.
      if (starting !== stopping) return;
      starting = null;
      await removeListeners();
    },
    checkPending,
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
  };
}
