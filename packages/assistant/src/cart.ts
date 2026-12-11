// The shopper's cart: a Storefront cart whose id is saved on the device.
import { toVariantGid } from './gid.js';
import { warn } from './log.js';
import type { KeyValueStorage } from './storage.js';
import { StorefrontError } from './storefront.js';
import type { StorefrontCartApi, StorefrontErrorCode } from './storefront.js';

/** The largest quantity the Storefront API accepts: the maximum of a GraphQL `Int`. */
const MAX_QUANTITY = 2147483647;

/** Failures after which Shopify may have applied a change: the request left, but no usable reply came. */
const LOST_REPLY_CODES: ReadonlySet<StorefrontErrorCode> = new Set(['timeout', 'network', 'bad_response']);

/** The warning codes with which Shopify says it added or set fewer units than asked for. */
const STOCK_WARNING_CODES: ReadonlySet<string> = new Set(['MERCHANDISE_OUT_OF_STOCK', 'MERCHANDISE_NOT_ENOUGH_STOCK']);

/** Something Shopify changed or left out while accepting a change, for example for lack of stock. */
export interface CartWarning {
  /** Shopify's code, for example `MERCHANDISE_OUT_OF_STOCK` or `MERCHANDISE_NOT_ENOUGH_STOCK`. */
  code: string;
  /** Shopify's text, which can be shown to the shopper. */
  message: string;
}

/** One line of the cart. */
export interface CartLine {
  /** Storefront cart line id, used to change or remove the line. */
  id: string;
  /** Numeric variant id. */
  variantId: number;
  /** "Product - Variant", or the product title alone for a product without options. */
  title: string;
  /** Number of units; never 0. */
  quantity: number;
  /** Price of one unit, as Shopify's decimal string. */
  price: string;
  /** Variant image URL, if it has one. */
  image: string | null;
}

/** The cart as Shopify last reported it. */
export interface Cart {
  /** Storefront cart GID. */
  id: string;
  /** Where to check this cart out without a signed-in customer. */
  checkoutUrl: string;
  /** Units across all lines. */
  totalQuantity: number;
  /** Subtotal, as Shopify's decimal string. */
  subtotal: string;
  /** ISO 4217 currency of the prices. */
  currencyCode: string;
  /** The lines. A line Shopify reports with no units, as for a sold-out item, is left out. */
  lines: CartLine[];
  /**
   * Shopify's warnings about the change that returned this cart. Absent when there were none, and on
   * a fetched cart, so the next fetch or change drops them.
   */
  warnings?: CartWarning[];
}

/**
 * Owns the current cart. `savedCartId`, `restore`, `refresh`, `add`, `setQuantity`, `clear` and
 * `markCustomerAttached` run one at a time in call order; a failed one does not block later ones.
 * Each of them except a `clear` without an id first loads the saved cart id, if that has not happened
 * yet, so an `add` without a `restore` still goes to the saved cart.
 *
 * Storage failures: `savedCartId`, `restore` and `refresh` resolve null. `add`, `setQuantity`,
 * `markCustomerAttached` and a `clear` with an id reject, changing nothing, if the saved id cannot be
 * read. When saving fails, `clear` and `markCustomerAttached` reject after changing the cart in
 * memory (both leave no cart), while `add` and `setQuantity` only log it, because the cart has already
 * changed at Shopify.
 * Logs name errors by code or name only.
 */
export interface CartController {
  /** The current cart, or null. Makes no request. */
  get(): Cart | null;
  /**
   * The id of the current cart, also when the cart has not been fetched: the saved id is loaded if
   * necessary. Makes no request. Queued like `restore`, so it sees the changes called before it.
   * Resolves null when there is no cart or storage cannot be read. Never rejects.
   *
   * Checkout reads it before `restore`, which forgets a cart Shopify no longer has, including one
   * that was ordered while the app was not running.
   */
  savedCartId(): Promise<string | null>;
  /**
   * Loads the saved cart id and fetches the cart. A cart Shopify no longer has is forgotten and this
   * resolves null. On a failed request the id and attached flag are kept (so `isCustomerAttached` is
   * still true for an attached cart) and this resolves null. Never rejects.
   */
  restore(): Promise<Cart | null>;
  /**
   * Fetches the current cart again, with the same rules as `restore`. When the request fails, `get`
   * keeps returning the cart as it was. Makes no request when there is no cart.
   */
  refresh(): Promise<Cart | null>;
  /**
   * Adds units of a variant, creating the cart on the first add. When Shopify reports a user error,
   * the cart is fetched again: if Shopify no longer has it, a new cart (without the attached flag) is
   * created once; if it does, `get` returns the fetched cart and the user error is thrown. If that
   * fetch fails, its error is thrown and the cart is kept.
   *
   * Resolving does not mean that all `quantity` units were added: with too little stock Shopify adds
   * what it has, and the resolved cart carries a warning. Compare the line's quantity to learn how
   * many. When there is a stock warning and the cart does not hold more units of the variant than
   * before, this rejects with `out_of_stock`; `get` then returns the cart Shopify sent, warnings
   * included. It also rejects so when what the cart held before is not known (see below), although
   * some units may have been added. A first add that is sold out still creates and keeps a cart,
   * which is empty.
   *
   * A request that times out, loses the connection or gets an unreadable reply may still have been
   * applied by Shopify, so adding again could double the quantity. The cart is then fetched, and the
   * add resolves if it holds more units of the variant than before (possibly fewer than `quantity`
   * more, as stock may have run short; the warning is lost with the reply). Otherwise the
   * original error is thrown, after taking the fetched cart (or forgetting a cart Shopify no longer
   * has; no new one is created). **The outcome is unknown, although this rejects,** when that fetch
   * fails too, or when what the cart held before is not known (it was never fetched, or an earlier
   * outcome is still unknown). Shopify can also apply a timed out request after the fetch. A failure
   * while creating the first cart is thrown at once: without an id there is nothing to fetch.
   *
   * @throws StorefrontError when a request fails.
   * @throws RangeError for a quantity that is not an integer from 1 to 2147483647, or a bad variant id.
   */
  add(variantId: number, quantity: number): Promise<Cart>;
  /**
   * Sets a line's quantity; 0 removes the line. The emptied cart is kept.
   *
   * With too little stock this still resolves: the line has the quantity Shopify could set, or is gone
   * when that is none, and the cart carries a warning.
   *
   * @throws StorefrontError when the request fails.
   * @throws RangeError for a quantity that is not an integer from 0 to 2147483647.
   * @throws Error when there is no cart.
   */
  setQuantity(lineId: string, quantity: number): Promise<Cart>;
  /**
   * Forgets the cart and its attached flag, and resolves true. The next `add` starts a new cart.
   *
   * With `expectedId`, does so only if that is the id of the current cart when the call's turn in the
   * queue comes, and otherwise resolves false. Use it after learning something about a particular
   * cart, as an `add` queued earlier may have replaced it.
   */
  clear(expectedId?: string): Promise<boolean>;
  /**
   * Records that the signed-in customer was, or may have been, attached to `cartId`. Ignored when it
   * is not the current cart. Does not call subscribers when the mark is saved.
   *
   * If it cannot be saved, the cart is forgotten, as by `clear` (subscribers get null), and this
   * rejects with the storage error: after a restart an unmarked cart would count as anonymous, and
   * would be kept and presented although it may carry a customer's details. Where storage refuses the
   * removal too, that is logged and the saved id can come back after a restart.
   */
  markCustomerAttached(cartId: string): Promise<void>;
  /** Whether the current cart may carry a customer's details. False until the saved flag is loaded. */
  isCustomerAttached(): boolean;
  /**
   * Calls `fn` with the cart each time it is fetched or changed, and with null when it is cleared or
   * forgotten. A subscriber that throws is logged and does not affect the others. Returns the
   * unsubscribe function.
   */
  subscribe(fn: (cart: Cart | null) => void): () => void;
}

/** What a cart controller needs. */
export interface CartControllerDeps {
  /** Storefront cart requests. */
  api: StorefrontCartApi;
  /** Where the cart id and attached flag are saved. */
  storage: KeyValueStorage;
  /** Keys are `<prefix>.cartId` and `<prefix>.customerAttached`. Default `shopify-assistant`. */
  storageKeyPrefix?: string;
}

/** Throws `RangeError` unless `quantity` is an integer from `min` to `MAX_QUANTITY`. */
function checkQuantity(quantity: number, min: number): void {
  if (!Number.isInteger(quantity) || quantity < min || quantity > MAX_QUANTITY) {
    throw new RangeError(`Quantity must be an integer from ${min} to ${MAX_QUANTITY}: ${quantity}`);
  }
}

/** A cart controller. It holds no cart until one of its asynchronous methods loads or creates one. */
export function createCartController(deps: CartControllerDeps): CartController {
  const { api, storage, storageKeyPrefix = 'shopify-assistant' } = deps;
  const idKey = `${storageKeyPrefix}.cartId`;
  const attachedKey = `${storageKeyPrefix}.customerAttached`;
  const subscribers = new Set<(cart: Cart | null) => void>();

  /** The cart as last reported. Null with a `cartId` when the saved cart could not be fetched yet. */
  let current: Cart | null = null;
  /** Id of the cart that changes apply to. */
  let cartId: string | null = null;
  /** Whether the cart `cartId` may carry a customer's details. */
  let attached = false;
  /** Whether the three above are authoritative, so storage need not be read (again). */
  let loaded = false;
  /** Whether `current` may be missing an add whose outcome could not be found out. */
  let outdated = false;
  /** Settles when every queued task has finished. Never rejects. */
  let tail: Promise<unknown> = Promise.resolve();

  /** Runs `task` after all tasks queued before it. */
  function enqueue<T>(task: () => Promise<T>): Promise<T> {
    const result = tail.then(task);
    tail = result.catch(() => undefined);
    return result;
  }

  /** Reads the saved id and flag once. A failed read is tried again next time. */
  async function load(): Promise<void> {
    if (loaded) return;
    const savedId = await storage.get(idKey);
    const savedFlag = await storage.get(attachedKey);
    cartId = savedId;
    attached = savedId !== null && savedFlag === '1';
    loaded = true;
  }

  /** Calls every subscriber with the current cart. */
  function notify(): void {
    for (const fn of [...subscribers]) {
      try {
        fn(current);
      } catch (error) {
        warn('a cart subscriber threw', error);
      }
    }
  }

  /** Runs storage writes whose failure must not fail the operation: it has happened at Shopify. */
  async function trySave(write: () => Promise<void>): Promise<void> {
    try {
      await write();
    } catch (error) {
      warn('could not save the cart', error);
    }
  }

  /** Takes `cart` as the new state of the current cart, saving its id if that changed. */
  async function update(cart: Cart): Promise<Cart> {
    const changedId = cart.id !== cartId;
    current = cart;
    cartId = cart.id;
    outdated = false;
    if (changedId) await trySave(() => storage.set(idKey, cart.id));
    notify();
    return cart;
  }

  /**
   * Creates a cart holding the line and makes it current, with no customer attached.
   *
   * @throws StorefrontError `out_of_stock` when the new cart got none of the units.
   */
  async function create(merchandiseId: string, variantId: number, quantity: number): Promise<Cart> {
    const cart = await api.createCart([{ merchandiseId, quantity }]);
    attached = false;
    // The old flag goes first. If its removal fails and the new id is saved, the new cart counts as
    // attached after a restart, which errs on the side of forgetting it.
    await trySave(() => storage.set(attachedKey, null));
    return requireAdded(await update(cart), variantId, 0);
  }

  /** Drops the cart in memory, tells subscribers, then removes both keys. Rejects if removal fails. */
  async function forget(): Promise<void> {
    current = null;
    cartId = null;
    attached = false;
    loaded = true;
    outdated = false;
    notify();
    // The id goes first: if its removal fails, the attached flag must stay with it.
    await storage.set(idKey, null);
    await storage.set(attachedKey, null);
  }

  /** Units of a variant across the lines of `cart`. */
  function unitsOf(cart: Cart, variantId: number): number {
    return cart.lines.reduce((units, line) => units + (line.variantId === variantId ? line.quantity : 0), 0);
  }

  /**
   * Returns `cart`, the reply to an add, unless stock may have kept every unit out of it.
   * `unitsBefore` is what the cart held of the variant before, or null if unknown.
   *
   * @throws StorefrontError `out_of_stock` when there is a stock warning and the cart cannot be shown
   *   to hold more of the variant. The warning alone does not tell: it can be about another line, or
   *   come with some of the units added.
   */
  function requireAdded(cart: Cart, variantId: number, unitsBefore: number | null): Cart {
    const short = cart.warnings?.filter((warning) => STOCK_WARNING_CODES.has(warning.code)) ?? [];
    if (short.length === 0 || (unitsBefore !== null && unitsOf(cart, variantId) > unitsBefore)) return cart;
    throw new StorefrontError(
      'out_of_stock',
      `Nothing was added: ${short.map((warning) => warning.message).join('; ')}`,
    );
  }

  /**
   * After an add whose reply was lost: fetches the cart `id` and resolves with it if it holds the
   * more of the variant than before. Throws `failure` otherwise. `before` is the cart before the add, or null if unknown.
   * See `CartController.add`.
   */
  async function confirmAdd(
    id: string,
    before: Cart | null,
    variantId: number,
    failure: StorefrontError,
  ): Promise<Cart> {
    let after: Cart | null;
    try {
      after = await api.fetchCart(id);
    } catch (error) {
      outdated = true;
      warn('could not tell whether the add was applied', error);
      throw failure;
    }
    if (!after) {
      await trySave(forget);
      throw failure;
    }
    await update(after);
    if (before && unitsOf(after, variantId) > unitsOf(before, variantId)) return after;
    throw failure;
  }

  /** The shared body of `restore` and `refresh`. */
  function fetchCurrent(): Promise<Cart | null> {
    return enqueue(async () => {
      try {
        await load();
        if (cartId === null) return null;
        const cart = await api.fetchCart(cartId);
        if (cart) return await update(cart);
        await trySave(forget);
      } catch (error) {
        warn('could not fetch the cart', error);
      }
      return null;
    });
  }

  return {
    /** See `CartController`. */
    get: () => current,
    /** See `CartController`. */
    savedCartId: () =>
      enqueue(async () => {
        try {
          await load();
        } catch (error) {
          warn('could not read the saved cart id', error);
          return null;
        }
        return cartId;
      }),
    /** See `CartController`. */
    restore: fetchCurrent,
    /** See `CartController`. */
    refresh: fetchCurrent,
    /** See `CartController`. */
    async add(variantId, quantity) {
      const merchandiseId = toVariantGid(variantId);
      checkQuantity(quantity, 1);
      return enqueue(async () => {
        await load();
        const id = cartId;
        if (id === null) return create(merchandiseId, variantId, quantity);
        const before = outdated ? null : current;
        let added: Cart;
        try {
          added = await update(await api.addLines(id, [{ merchandiseId, quantity }]));
        } catch (error) {
          if (!(error instanceof StorefrontError)) throw error;
          if (LOST_REPLY_CODES.has(error.code)) return confirmAdd(id, before, variantId, error);
          if (error.code !== 'user_error') throw error;
          // A user error can mean the cart has expired; only fetching it tells.
          const existing = await api.fetchCart(id);
          if (existing) {
            await update(existing);
            throw error;
          }
          await trySave(forget);
          return create(merchandiseId, variantId, quantity);
        }
        return requireAdded(added, variantId, before && unitsOf(before, variantId));
      });
    },
    /** See `CartController`. */
    async setQuantity(lineId, quantity) {
      checkQuantity(quantity, 0);
      return enqueue(async () => {
        await load();
        if (cartId === null) throw new Error('There is no cart');
        return update(
          quantity === 0 ? await api.removeLines(cartId, [lineId]) : await api.updateLine(cartId, lineId, quantity),
        );
      });
    },
    /** See `CartController`. */
    clear: (expectedId) =>
      enqueue(async () => {
        if (expectedId !== undefined) {
          await load();
          if (cartId !== expectedId) return false;
        }
        await forget();
        return true;
      }),
    /** See `CartController`. */
    markCustomerAttached: (id) =>
      enqueue(async () => {
        await load();
        if (id !== cartId) return;
        attached = true;
        try {
          await storage.set(attachedKey, '1');
        } catch (error) {
          await trySave(forget);
          throw error;
        }
      }),
    /** See `CartController`. */
    isCustomerAttached: () => attached,
    /** See `CartController`. */
    subscribe(fn) {
      subscribers.add(fn);
      return () => {
        subscribers.delete(fn);
      };
    },
  };
}
