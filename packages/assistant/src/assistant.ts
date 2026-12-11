// `createAssistant`: the cart, the client tools, the chat options and the checkout lifecycle in one.
// It only wires the other modules together; the behaviour of each is documented there.
import { clientTools, createChatClientOptions, fetchServerSentEvents } from '@tanstack/ai-client';

import { createCartController } from './cart.js';
import type { CartController } from './cart.js';
import { createCheckoutCoordinator } from './checkout.js';
import type { AssistantCheckoutEvent, AssistantPlugin } from './checkout.js';
import { CLIENT_TOOL_NAMES, addToCartDef, checkoutDef } from './contracts.js';
import type { CheckoutToolResult } from './contracts.js';
import { warn } from './log.js';
import { createAuthorizedFetch } from './session.js';
import type { GetSessionToken } from './session.js';
import { localStorageStorage } from './storage.js';
import type { KeyValueStorage } from './storage.js';
import { createStorefrontCartApi } from './storefront.js';
import type { StorefrontSettings } from './storefront.js';

/** The `add_to_cart` tool with its client implementation. */
export type AddToCartClientTool = ReturnType<typeof addToCartDef.client>;

/** The `checkout` tool with its client implementation. */
export type CheckoutClientTool = ReturnType<typeof checkoutDef.client>;

/** Options for `useChat` or `new ChatClient`. */
export type AssistantChatOptions = ReturnType<
  typeof createChatClientOptions<readonly [AddToCartClientTool, CheckoutClientTool]>
>;

/** Configuration of `createAssistant`. */
export interface AssistantClientConfig {
  /** The checkout plugin: pass `ShopifyCheckoutKit`. */
  plugin: AssistantPlugin;
  /** The store the cart lives in. The domain and token must not be blank. */
  storefront: StorefrontSettings;
  /** Absolute `http(s)` URL of the chat endpoint (POST, server-sent events). */
  endpoint: string;
  /** Session token for the chat endpoint; called again with `refresh: true` after a 401. */
  getSessionToken: GetSessionToken;
  /** Where the cart id is saved. Default `localStorageStorage()`. */
  storage?: KeyValueStorage;
  /** Prefix of the storage keys. Default `shopify-assistant`. */
  storageKeyPrefix?: string;
  /** Sent with every chat request. The package adds `clientTools`, which wins over a value given here. */
  forwardedProps?: Record<string, unknown>;
  /** Chat thread id. Default `assistant-<timestamp>`. */
  threadId?: string;
  /** Applied to the checkout URL just before it is presented; if it throws, the original URL is used. */
  transformCheckoutUrl?: (url: string) => string;
  /** Used for Storefront and chat requests; defaults to `globalThis.fetch`. */
  fetch?: typeof fetch;
}

/**
 * How to reach the assistant server, for callers that need more from it than the chat, such as the
 * React chat (`capacitor-shopify-assistant/react`).
 */
export interface AssistantServer {
  /** The chat endpoint, as configured. The server's other endpoints are on the same host. */
  endpoint: string;
  /** The store's domain, as configured in `storefront`. */
  storeDomain: string;
  /** The configured token source; sharing it keeps one cached token for every caller. */
  getSessionToken: GetSessionToken;
  /** The configured `fetch`; absent for `globalThis.fetch`. */
  fetch?: typeof fetch;
}

/** A configured assistant. */
export interface Assistant {
  /** The shopper's cart. */
  cart: CartController;
  /** The server connection the assistant was configured with. */
  server: AssistantServer;
  /**
   * The client tools, for apps that build their own chat options. Neither rejects.
   *
   * `add_to_cart` adds `quantity` (default 1) of `variantId`, ignoring the title, price and image the
   * model sent, and answers `{ added: true, cartItemCount }`. `added: true` means at least one unit
   * went in, not necessarily all of them: with too little stock only `cartItemCount` and
   * `cart.get().warnings` show it. On any failure, including a sold-out item, it logs the error's
   * code or name and answers `added: false` with the count of the cart as last fetched (0 if none).
   * When a reply is lost the cart is fetched to find out what happened, but if that is not possible
   * `added: false` means the outcome is unknown: the item may be in the cart. The same holds for a
   * stock shortage on a cart whose earlier contents are not known. See `CartController.add`.
   * `checkout` is `checkout()` below.
   */
  tools: readonly [AddToCartClientTool, CheckoutClientTool];
  /**
   * Connection, thread, tools and forwarded props for the chat. Requests carry the session token and
   * are retried once with a new one after a 401.
   */
  chatOptions: AssistantChatOptions;
  /** Same as the `checkout` tool, for a UI button. Never rejects. See `CheckoutCoordinator.run`. */
  checkout(): Promise<CheckoutToolResult>;
  /**
   * Starts the checkout lifecycle; call once when the app starts, before anything else changes or
   * fetches the cart, or an order placed while the app was not running may go unreported.
   * Idempotent. See `CheckoutCoordinator.start`.
   */
  start(): Promise<void>;
  /** Removes everything `start` added. */
  stop(): Promise<void>;
  /**
   * Calls `fn` for every checkout event. Returns the unsubscribe function. Subscribe before `start`,
   * which can emit `recovered`.
   */
  onCheckout(fn: (event: AssistantCheckoutEvent) => void): () => void;
}

/** Whether `value` is a string with something other than whitespace in it. */
function isFilled(value: unknown): boolean {
  return typeof value === 'string' && value.trim() !== '';
}

/** Whether `value` is an absolute `http` or `https` URL. */
function isHttpUrl(value: string): boolean {
  // The pattern refuses what `URL` would repair, such as `http:chat.example`.
  if (!/^https?:\/\//i.test(value)) return false;
  try {
    new URL(value);
    return true;
  } catch {
    return false;
  }
}

/**
 * Creates an assistant. Makes no request, asks for no session token and adds no listener until it is
 * used.
 *
 * @throws TypeError when `endpoint` is not an absolute http(s) URL, or the store domain or access
 *   token is empty or blank.
 */
export function createAssistant(config: AssistantClientConfig): Assistant {
  const { plugin, storefront, endpoint, getSessionToken, transformCheckoutUrl } = config;
  if (!isHttpUrl(endpoint)) throw new TypeError('endpoint must be an absolute http(s) URL');
  if (!isFilled(storefront.storeDomain)) throw new TypeError('storefront.storeDomain is required');
  if (!isFilled(storefront.storefrontAccessToken)) {
    throw new TypeError('storefront.storefrontAccessToken is required');
  }

  const cart = createCartController({
    api: createStorefrontCartApi({ ...storefront, fetch: config.fetch }),
    storage: config.storage ?? localStorageStorage(),
    storageKeyPrefix: config.storageKeyPrefix,
  });
  const coordinator = createCheckoutCoordinator({ plugin, cart, storefront, transformCheckoutUrl });

  /** See `Assistant.tools`. */
  const addToCart = addToCartDef.client(async (input) => {
    try {
      const { totalQuantity } = await cart.add(input.variantId, input.quantity ?? 1);
      return { added: true, cartItemCount: totalQuantity };
    } catch (error) {
      // Error text goes neither to the model nor to the log.
      warn('could not add to the cart', error);
      return { added: false, cartItemCount: cart.get()?.totalQuantity ?? 0 };
    }
  });
  /** See `Assistant.tools`. */
  const checkout = checkoutDef.client(() => coordinator.run());
  // Typed as the interface declares it: `ChatClientOptions` treats a mutable tuple as another type.
  const tools: Assistant['tools'] = clientTools(addToCart, checkout);

  return {
    cart,
    server: { endpoint, storeDomain: storefront.storeDomain, getSessionToken, fetch: config.fetch },
    tools,
    chatOptions: createChatClientOptions<Assistant['tools']>({
      connection: fetchServerSentEvents(endpoint, {
        fetchClient: createAuthorizedFetch(getSessionToken, config.fetch),
      }),
      threadId: config.threadId ?? `assistant-${Date.now()}`,
      tools,
      // The server declares only the tools listed here, so the caller cannot override the list.
      forwardedProps: { ...config.forwardedProps, clientTools: [...CLIENT_TOOL_NAMES] },
    }),
    checkout: () => coordinator.run(),
    start: () => coordinator.start(),
    stop: () => coordinator.stop(),
    onCheckout: (fn) => coordinator.subscribe(fn),
  };
}
