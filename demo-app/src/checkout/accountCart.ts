/**
 * What the customer account means for the cart. A Storefront cart that a signed-in customer was
 * attached to keeps their details, and a sign-out that keeps the Shopify session (biometric sign-in
 * on) cannot take them off. So this module remembers, on the device, which customer the current cart
 * was attached to, presents and preloads it through `capacitor-shopify-biometric-sign-in` (which
 * attaches the customer only while signed in to the app), and replaces the cart with a copy that has
 * the same lines and no customer as soon as it is stale. `holder` is what `watchCart` needs.
 *
 * Unit tests: accountCart.test.ts.
 */
import type { AppCart, BiometricSignIn, CartHolder } from 'capacitor-shopify-biometric-sign-in';

import type { KeyValueStorage } from '../lib/settings';
import type { Cart } from '../lib/storefront';

/** Preferences key: which customer the saved cart was attached to. */
export const CART_CUSTOMER_KEY = 'ridgeline.cartCustomer';

/** The collaborators, passed in by services.ts (fakes in tests). */
export interface AccountCartDeps {
  /** The account package's instance. */
  accounts: Pick<
    BiometricSignIn,
    'checkOutCart' | 'copyCart' | 'isSignedIn' | 'isStaleCart' | 'preloadCart' | 'present'
  >;
  /** The app's cart store. */
  cart: {
    /** The current cart. */
    get(): { cart: Cart | null };
    /** Forgets the cart. */
    clear(): Promise<void>;
    /** Makes another cart the current one. */
    adopt(cartId: string): Promise<void>;
  };
  /** Where the record survives restarts. */
  storage: KeyValueStorage;
}

/** A rejection with a `code`, like the plugin's. */
const replaced = (): Error =>
  Object.assign(new Error('The cart carried a customer who is not signed in, and was replaced'), {
    code: 'NOT_SIGNED_IN',
  });

/** Creates the link between the cart and the account. One per app (services.ts). */
export function createAccountCart(deps: AccountCartDeps) {
  /** The account fields of one cart. `preloaded` stays in memory: its URL carries the cart key. */
  let record: Omit<AppCart, 'checkoutUrl'> | undefined;
  /** The cart that was given up. It may carry a customer, so it is never offered again. */
  let discarded: string | undefined;

  /** Resolves once the saved record has been read. Unreadable data counts as none. */
  const loaded = deps.storage
    .get(CART_CUSTOMER_KEY)
    .then((value) => {
      if (value) record ??= JSON.parse(value) as Omit<AppCart, 'checkoutUrl'>;
    })
    .catch(() => undefined);

  /** The cart as the package sees it: the Storefront cart plus what is remembered about it. */
  const appCart = (id: string, checkoutUrl: string): AppCart =>
    record?.id === id ? { ...record, checkoutUrl } : { id, checkoutUrl, attached: false };

  /** Remembers what the package wrote to `cart`. */
  async function save({ checkoutUrl: _url, ...next }: AppCart): Promise<void> {
    if (next.id === discarded) return;
    record = next;
    const { preloaded: _preloaded, ...stored } = next;
    await deps.storage.set(CART_CUSTOMER_KEY, JSON.stringify(stored));
  }

  /** The cart as `watchCart` reads and replaces it. */
  const holder: CartHolder = {
    get() {
      const current = deps.cart.get().cart;
      return current && current.id !== discarded ? appCart(current.id, current.checkoutUrl) : undefined;
    },
    set(next) {
      if (!next) {
        discarded = deps.cart.get().cart?.id;
        record = undefined;
        void deps.storage.remove(CART_CUSTOMER_KEY);
        void deps.cart.clear();
      } else {
        void save(next);
        void deps.cart.adopt(next.id);
      }
    },
  };

  /**
   * Replaces the current cart if it is stale: empties it at once, then adopts a copy, unless another
   * cart was set meanwhile. When copying fails (offline, expired) the cart stays empty.
   */
  async function replaceIfStale(): Promise<void> {
    await loaded;
    const current = holder.get();
    if (!current || !deps.accounts.isStaleCart(current)) return;
    holder.set(undefined);
    const copy = await deps.accounts.copyCart(current.id).catch(() => undefined);
    if (copy && holder.get() === undefined) holder.set(copy);
  }

  return {
    holder,
    loaded,
    replaceIfStale,

    /**
     * Presents checkout for the cart `cartId`, whose own URL is `url`. Signed in to the app, the
     * customer is attached first, so checkout opens prefilled; if attaching fails for lack of a
     * connection, the cart's own URL is presented. `skipAttach` (testing only) always presents `url`.
     * A cart that may carry somebody who is not signed in is replaced, and the call rejects
     * `NOT_SIGNED_IN`. Other rejections are the plugin's.
     */
    async open(url: string, cartId: string, { skipAttach = false } = {}): Promise<{ presented: boolean }> {
      await loaded;
      const cart = appCart(cartId, url);
      /** `url` as it is, noticed by the sign-out after time away. */
      const asItIs = () => deps.accounts.present({ url, cartId });
      try {
        if (!skipAttach) return await deps.accounts.checkOutCart(cart);
        if (deps.accounts.isStaleCart(cart)) throw replaced();
        return await asItIs();
      } catch (error) {
        await save(cart);
        if (deps.accounts.isStaleCart(cart)) {
          await replaceIfStale();
          throw replaced();
        }
        // Only attaching rejects with this: checking out as before beats not checking out.
        if ((error as { code?: string }).code === 'REQUEST_FAILED') return asItIs();
        throw error;
      } finally {
        await save(cart);
      }
    },

    /**
     * Preloads the current cart, attaching the signed-in customer first so that `open` can reuse the
     * URL. Does nothing when `url` is no longer the current cart's. Rejects like the package.
     */
    async preload(url: string): Promise<void> {
      await loaded;
      const current = holder.get();
      if (current?.checkoutUrl !== url) return;
      try {
        await deps.accounts.preloadCart(current);
      } finally {
        await save(current);
        await replaceIfStale();
      }
    },
  };
}
