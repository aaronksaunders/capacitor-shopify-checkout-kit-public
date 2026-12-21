/**
 * The shopping cart: a Storefront API cart whose id is saved on the device, plus the state screens
 * render (badge count, busy flags, the last error). Plain TypeScript with injected dependencies, so it
 * is unit-tested without React, Shopify or the plugin.
 *
 * Mutations run one at a time in call order, so fast taps on + and − cannot apply out of order.
 * After every change `onCartChanged` runs with the new cart, or `null` when it became empty or was
 * cleared; the app passes it to the checkout flow, which decides whether to preload (`checkout/flow.ts`).
 */
import type { KeyValueStorage } from '../lib/settings';
import { createStore } from '../lib/store';
import { StorefrontError } from '../lib/storefront';
import type { Cart, StorefrontClient } from '../lib/storefront';

/** Preferences key holding the cart id. */
export const CART_ID_KEY = 'ridgeline.cartId';

/** What screens render. */
export interface CartState {
  /** The cart, or `null` before the first add, after checkout, or when the saved one is gone. */
  cart: Cart | null;
  /** `restoring` until the saved cart has been fetched at start-up, then `ready`. */
  status: 'restoring' | 'ready';
  /** The variant being added, so its button can show a spinner. */
  addingVariantId: string | null;
  /** Lines whose quantity is being changed, so their steppers can be disabled. */
  updatingLineIds: string[];
  /** The last failure, cleared by the next successful change or by `clearError`. */
  error: unknown;
}

/** Collaborators, injected for testing. */
export interface CartStoreDeps {
  /** Storefront API client. */
  api: Pick<StorefrontClient, 'fetchCart' | 'createCart' | 'addLines' | 'updateLine' | 'removeLines'>;
  /** Where the cart id is kept between launches. */
  storage: KeyValueStorage;
  /**
   * Runs after each change with the new cart, or `null` when the cart became empty or was cleared.
   * Errors it throws are ignored, so a failed preload never breaks the cart.
   */
  onCartChanged?: (cart: Cart | null) => void;
}

/** The initial state. */
const INITIAL: CartState = { cart: null, status: 'restoring', addingVariantId: null, updatingLineIds: [], error: null };

/** Whether a cart mutation failed because the saved cart no longer accepts changes. */
function mayBeStale(error: unknown): boolean {
  return error instanceof StorefrontError && error.kind === 'cart';
}

/** Creates the cart store. Call `restore()` once at start-up. */
export function createCartStore(deps: CartStoreDeps) {
  const store = createStore<CartState>(INITIAL);
  /** The saved cart id; kept even when fetching the cart failed, so a later add can reuse it. */
  let cartId: string | null = null;
  /** Tail of the mutation queue. */
  let queue: Promise<unknown> = Promise.resolve();

  /** Applies a partial state. */
  const patch = (next: Partial<CartState>) => store.set((previous) => ({ ...previous, ...next }));

  /** Tells the app the cart changed; a non-empty cart is passed, an empty one becomes `null`. */
  const notify = (cart: Cart | null) => {
    try {
      deps.onCartChanged?.(cart && cart.lines.length ? cart : null);
    } catch (error) {
      console.warn('onCartChanged failed', error);
    }
  };

  /** Stores a new cart and its id. */
  const accept = async (cart: Cart) => {
    if (cart.id !== cartId) {
      cartId = cart.id;
      await deps.storage.set(CART_ID_KEY, cart.id);
    }
    patch({ cart, error: null });
    notify(cart);
  };

  /** Forgets the cart and its saved id. */
  const forget = async () => {
    cartId = null;
    await deps.storage.remove(CART_ID_KEY);
    patch({ cart: null });
    notify(null);
  };

  /** Runs `task` after every earlier mutation has settled; rejections do not block later tasks. */
  const enqueue = <T>(task: () => Promise<T>): Promise<T> => {
    const run = queue.then(task, task);
    queue = run.catch(() => undefined);
    return run;
  };

  /** Queues a change to one line, marking the line busy while `run` (given the cart id) is pending. */
  const changeLine = (lineId: string, run: (cartId: string) => Promise<Cart>): Promise<Cart> =>
    enqueue(async () => {
      if (!cartId) throw new Error('No cart');
      patch({ updatingLineIds: [...store.get().updatingLineIds, lineId] });
      try {
        const cart = await run(cartId);
        await accept(cart);
        return cart;
      } catch (error) {
        patch({ error });
        throw error;
      } finally {
        patch({ updatingLineIds: store.get().updatingLineIds.filter((other) => other !== lineId) });
      }
    });

  return {
    get: store.get,
    subscribe: store.subscribe,

    /**
     * Loads the saved cart. A cart Shopify no longer has (expired or checked out) is forgotten. On a
     * network error the id is kept and `error` is set; browsing still works.
     */
    restore(): Promise<void> {
      return enqueue(async () => {
        try {
          cartId = await deps.storage.get(CART_ID_KEY);
          if (!cartId) return;
          const cart = await deps.api.fetchCart(cartId);
          if (cart) await accept(cart);
          else await forget();
        } catch (error) {
          patch({ error });
        } finally {
          patch({ status: 'ready' });
        }
      });
    },

    /**
     * Adds `quantity` of a variant, creating the cart on the first add. If the saved cart rejects the
     * change and Shopify no longer has it, a new cart is created once. Rejects with the
     * `StorefrontError` after putting it in `error`.
     */
    add(variantId: string, quantity = 1): Promise<Cart> {
      return enqueue(async () => {
        patch({ addingVariantId: variantId });
        try {
          let cart: Cart;
          if (!cartId) {
            cart = await deps.api.createCart(variantId, quantity);
          } else {
            try {
              cart = await deps.api.addLines(cartId, variantId, quantity);
            } catch (error) {
              if (!mayBeStale(error) || (await deps.api.fetchCart(cartId))) throw error;
              cart = await deps.api.createCart(variantId, quantity);
            }
          }
          await accept(cart);
          return cart;
        } catch (error) {
          patch({ error });
          throw error;
        } finally {
          patch({ addingVariantId: null });
        }
      });
    },

    /** Sets a line's quantity; zero or less removes the line. Rejects like `add`. */
    setQuantity(lineId: string, quantity: number): Promise<Cart> {
      return changeLine(lineId, (id) =>
        quantity > 0 ? deps.api.updateLine(id, lineId, quantity) : deps.api.removeLines(id, [lineId]),
      );
    },

    /** Removes a line. Rejects like `add`. */
    remove(lineId: string): Promise<Cart> {
      return changeLine(lineId, (id) => deps.api.removeLines(id, [lineId]));
    },

    /**
     * Forgets the cart, for example after `checkoutComplete`: a cart can be checked out only once,
     * so the next add starts a new one.
     */
    clear(): Promise<void> {
      return enqueue(forget);
    },

    /**
     * Makes `newCartId` the cart, for example the copy without a customer that replaces a cart after a
     * sign-out (checkout/accountCart.ts). Keeps the ID even when the cart cannot be fetched now; then
     * `error` is set, as in `restore`.
     */
    adopt(newCartId: string): Promise<void> {
      return enqueue(async () => {
        cartId = newCartId;
        await deps.storage.set(CART_ID_KEY, newCartId);
        try {
          const cart = await deps.api.fetchCart(newCartId);
          if (cart) await accept(cart);
          else await forget();
        } catch (error) {
          patch({ error });
        }
      });
    },

    /** Clears `error`, for example when its toast is dismissed. */
    clearError(): void {
      patch({ error: null });
    },
  };
}

/** The cart store type, for code that receives it. */
export type CartStore = ReturnType<typeof createCartStore>;
