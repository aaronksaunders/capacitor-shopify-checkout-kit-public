// Moved from shopify-ai-assistant-demo app/src/components/Demo.tsx (main 0d8a3df), via the demo app's
// AssistantPage.tsx.
/**
 * The assistant chat: the store's logo and colour and the cart pill; the thread (greeting, welcome
 * shelf, messages and their cards, ChatThread.tsx); starter chips, composer and footer line; and the
 * cart drawer, where quantities can be changed and lines removed, and whose button opens the native
 * checkout sheet.
 *
 * It has no page chrome or navigation of its own beyond `DefaultLayout`; an app with its own passes
 * `components.Layout`. The styles are `capacitor-shopify-assistant/react/styles.css`.
 *
 * Branding comes from the assistant server. Until it answers, and if it cannot, `fallback` is used.
 * The server's prices have no currency, so they are shown in the one `loadCurrency` answers; failing
 * that, the cart's; failing that, as bare amounts.
 *
 * With `onOpenProduct`, a link in the thread to one of the store's products is handed to the app.
 * Other links, and all links without it, open as ordinary links.
 *
 * The cart is the assistant's and is fetched again each time the chat mounts. The conversation is held
 * by this component, so unmounting it discards it; the cart is saved. When a reply fails, a line ends
 * the thread: the server's message if the server sent one, otherwise our own words for what happened
 * (`describeChatFailure`). An add that fails says only that it did, or that the item is sold out. A
 * quantity change that fails, or that stock only partly allows, is explained in the drawer. A checkout
 * that fails after its sheet opened is explained above the composer.
 */
import { useChat } from '@tanstack/ai-react';
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from 'react';
import type { ComponentType, CSSProperties, MouseEvent } from 'react';

import type { Assistant } from '../assistant.js';
import type { Cart, CartLine } from '../cart.js';
import type { CheckoutToolResult } from '../contracts.js';
import { StorefrontError } from '../storefront.js';
import { loadStarter, loadStore, type PublicStoreConfig, type Starter } from './api.js';
import { ChatThread, ProductCard, ProductCardContext, type ProductCardProps } from './ChatThread.js';
import type { BundleAddResult, BundleCartApi, BundleFailureReason } from './components/BundleCard.js';
import { OptionsContext, type AddResult, type CartAdd } from './context.js';
import { CHAT_NO_ANSWER, describeChatFailure, describeCheckoutFailure } from './errors.js';
import { DefaultLayout, type ChatLayoutProps } from './Layout.js';
import { formatMoney } from './money.js';
import { productLink, type ProductLink } from './productLinks.js';
import { QuantityStepper, type QuantityStepperProps } from './QuantityStepper.js';
import { RichText } from './RichText.js';
import type { BundleLine } from './shared/tools.js';

/** The parts of the chat an app can replace. Each default is exported too. */
export interface AssistantChatComponents {
  /** Arranges the header, thread, composer and drawer; replace it to use the app's own page chrome. */
  Layout?: ComponentType<ChatLayoutProps>;
  /** One product in a grid or in the welcome shelf. */
  ProductCard?: ComponentType<ProductCardProps>;
  /** The quantity control of a cart drawer line. */
  QuantityStepper?: ComponentType<QuantityStepperProps>;
}

/** The chat's own wording that an app can replace. The store's texts come from the server. */
export interface AssistantChatText {
  /** The composer's placeholder. Default "Ask <store name> anything…". */
  placeholder?: string;
  /** The composer's send button. */
  send?: string;
  /** The button that stops a reply. */
  stop?: string;
  /** The label of the header's cart button. */
  cart?: string;
  /** The cart drawer's heading. */
  cartTitle?: string;
  /** What an empty drawer says. */
  emptyCart?: string;
  /** The drawer's checkout button. Default "Check out on <store name>". */
  checkout?: string;
  /** The line under the composer. Default "AI demo built on <domain>'s live catalog"; `''` hides it. */
  footer?: string;
  /** What to say when checkout fails after its sheet opened, by the event's code. */
  checkoutFailed?: (code: Parameters<typeof describeCheckoutFailure>[0]) => string;
}

/** Branding and texts shown until the server's arrive, and when they cannot be had. */
export type AssistantChatFallback = Partial<Omit<PublicStoreConfig, 'currency'>>;

/** Props of `AssistantChat`. */
export interface AssistantChatProps {
  /** The assistant from `createAssistant`. Call its `start` once when the app starts. */
  assistant: Assistant;
  /** Replacements for parts of the chat. Define them outside the render, or they remount every time. */
  components?: AssistantChatComponents;
  /** Replacements for the chat's wording. */
  text?: AssistantChatText;
  /** Used until the server's branding arrives; set at least `name`. */
  fallback?: AssistantChatFallback;
  /** The ISO 4217 code of the store's prices, asked once per store. */
  loadCurrency?: () => Promise<string>;
  /** Called instead of following a link to one of the store's products. */
  onOpenProduct?: (handle: string, link: ProductLink) => void;
}

/** What to say when the drawer's checkout button did not open checkout. */
const CHECKOUT_PROBLEMS: Record<NonNullable<CheckoutToolResult['reason']>, string> = {
  empty_cart: 'Your cart is empty',
  already_open: 'Checkout is already open',
  busy: 'Checkout is already opening',
  failed: "Couldn't open checkout. Please try again.",
};

/**
 * The cart errors after which an add may still have been applied: no usable reply came back. See
 * `CartController.add`, which fetches the cart to find out but cannot always.
 */
const LOST_REPLY_CODES: ReadonlySet<string> = new Set(['timeout', 'network', 'bad_response']);

/** Shopify's warning codes for a change that stock did not fully allow. */
const STOCK_WARNINGS: ReadonlySet<string> = new Set(['MERCHANDISE_OUT_OF_STOCK', 'MERCHANDISE_NOT_ENOUGH_STOCK']);

/**
 * What to say after Shopify accepted a change of `line` to `wanted` units and answered with `cart`, or
 * `''` when the cart has what was asked for. Missing stock is not an error to Shopify: it sets fewer
 * units, or drops the line.
 */
function quantityNotice(cart: Cart, line: CartLine, wanted: number): string {
  const got = cart.lines.find((l) => l.id === line.id)?.quantity ?? 0;
  if (got < wanted) {
    return got === 0
      ? `${line.title} is out of stock, so it was removed from your cart.`
      : `Only ${got} of ${line.title} available.`;
  }
  if (got > wanted) return `Couldn't update ${line.title}. Please try again.`;
  const short = cart.warnings?.some((warning) => STOCK_WARNINGS.has(warning.code));
  return short ? 'Some items changed because of stock. Check your cart.' : '';
}

/**
 * What is shown until the server's branding arrives, and when it cannot be had, unless `fallback`
 * says otherwise: no colour of the store's (`brandColor: null`) and the server's own default texts.
 */
const FALLBACK_CONFIG: Omit<PublicStoreConfig, 'currency' | 'domain'> = {
  name: 'Store',
  assistantName: 'Shopping Assistant',
  greeting: 'Hi! I can help you find the right product, check sizing, or answer questions about shipping and returns.',
  logoIsIcon: false,
  brandColor: null,
  brandText: '',
  suggestions: [
    'What are your best sellers?',
    "What's on sale right now?",
    'Help me find a gift',
    "What's your return policy?",
  ],
  autoSuggestions: true,
};

/** An add that did not go in. */
type NotAdded = { added: false; reason: BundleFailureReason };

/** The branded chat: thread, suggestion chips, composer and cart drawer. See the file's header. */
export function AssistantChat({
  assistant,
  components,
  text = {},
  fallback,
  loadCurrency,
  onOpenProduct,
}: AssistantChatProps) {
  const Layout = components?.Layout ?? DefaultLayout;
  const Stepper = components?.QuantityStepper ?? QuantityStepper;
  const store = assistant.server.storeDomain;
  const cart = useSyncExternalStore(assistant.cart.subscribe, assistant.cart.get, assistant.cart.get);
  const [cartOpen, setCartOpen] = useState(false);
  const [input, setInput] = useState('');
  const [opening, setOpening] = useState(false);
  /** The cart line whose quantity is being changed. */
  const [changingLine, setChangingLine] = useState<string | null>(null);
  /** Why the last quantity change did not do what was asked; shown in the cart drawer. */
  const [cartNotice, setCartNotice] = useState('');
  /** Why checkout did not open, or failed; shown above the composer. */
  const [notice, setNotice] = useState('');
  const endRef = useRef<HTMLDivElement>(null);
  // The product of each variant a card added: Shopify's cart lines don't carry the handle.
  const handles = useRef(new Map<number, string>());
  const [shopCurrency, setShopCurrency] = useState<string>();
  // Through a ref, so an inline function does not ask again on every render.
  const currencyLoader = useRef(loadCurrency);
  currencyLoader.current = loadCurrency;
  useEffect(() => {
    let live = true;
    setShopCurrency(undefined);
    currencyLoader.current?.().then(
      (code) => live && setShopCurrency(code),
      (error: unknown) => console.warn('could not load the currency', error instanceof Error ? error.name : error),
    );
    return () => {
      live = false;
    };
  }, [store]);
  const currency = shopCurrency ?? cart?.currencyCode;

  const [served, setConfig] = useState<PublicStoreConfig>();
  const config = served ?? { ...FALLBACK_CONFIG, domain: store, ...fallback };
  useEffect(() => {
    let live = true;
    // `loadStore` never rejects; on `{ error }` the fallback stays.
    void loadStore({ data: { store } }, assistant.server).then(
      (res) => live && 'config' in res && setConfig(res.config),
    );
    return () => {
      live = false;
    };
  }, [store, assistant]);

  // A saved cart that could not be fetched at start (offline) would otherwise show as empty.
  // The drawer opens whenever the count rises after that fetch, which covers the model's
  // add_to_cart without opening for the cart the screen starts with. `refresh` never rejects.
  useEffect(() => {
    /** The cart's item count as last seen; null until the first fetch has settled. */
    let seen: number | null = null;
    const unsubscribe = assistant.cart.subscribe((next) => {
      if (seen === null) return;
      const count = next?.totalQuantity ?? 0;
      if (count > seen) setCartOpen(true);
      seen = count;
    });
    void assistant.cart.refresh().then(() => {
      seen = assistant.cart.get()?.totalQuantity ?? 0;
    });
    return unsubscribe;
  }, [assistant]);

  // Through a ref, so a new `text` object does not resubscribe.
  const checkoutFailed = useRef(text.checkoutFailed);
  checkoutFailed.current = text.checkoutFailed;

  // The model only learns that the sheet opened, so a failure after that has to be said here.
  useEffect(
    () =>
      assistant.onCheckout((event) => {
        if (event.type === 'failed') setNotice((checkoutFailed.current ?? describeCheckoutFailure)(event.code));
      }),
    [assistant],
  );

  /** Adds to the assistant's cart, and says why when the item did not go in. */
  const tryAdd = useCallback(
    async (item: CartAdd): Promise<{ added: true; cartItemCount: number } | NotAdded> => {
      // Before the add, so the handle is known when the cart's change redraws the page.
      if (item.handle) handles.current.set(item.variantId, item.handle);
      setCartNotice('');
      try {
        const next = await assistant.cart.add(item.variantId, item.quantity ?? 1);
        setCartOpen(true);
        return { added: true, cartItemCount: next.totalQuantity };
      } catch (error) {
        const code = error instanceof StorefrontError ? error.code : '';
        const reason = code === 'out_of_stock' ? 'soldout' : LOST_REPLY_CODES.has(code) ? 'unknown' : 'error';
        return { added: false, reason };
      }
    },
    [assistant],
  );

  // Used by the cards' own buttons; the add_to_cart tool adds to the same cart.
  const addItem = useCallback(
    async (item: CartAdd): Promise<AddResult> => {
      const result = await tryAdd(item);
      if (result.added) return result;
      return { added: false, reason: result.reason === 'soldout' ? 'soldout' : 'error' };
    },
    [tryAdd],
  );

  // Why each variant a bundle failed to add did not go in, until it does. Kept here, so a
  // second bundle card with the same item knows too.
  const bundleFailures = useRef(new Map<number, BundleFailureReason>());

  /**
   * Adds bundle lines straight to the cart, without going through the model; every line is tried,
   * except as follows, so that none is added twice. A line the cart holds by the time its turn comes
   * is left alone and counts as added: the model may add it while the bundle is being added. A retry
   * (any line failed before) first fetches the cart, which shows whether an add whose reply was lost
   * was applied. If the cart cannot be fetched, such a line is not sent again and stays failed.
   */
  const addBundleItems = async (lines: BundleLine[]): Promise<BundleAddResult> => {
    const failures = bundleFailures.current;
    let cartIsCurrent = true;
    if (lines.some((l) => failures.has(l.variantId))) {
      // `refresh` resolves null both when the request fails and when there is no cart.
      cartIsCurrent = (await assistant.cart.refresh()) !== null || (await assistant.cart.savedCartId()) === null;
    }
    const failed: BundleAddResult['failed'] = [];
    for (const l of lines) {
      // Resolves after the cart changes already under way, so that `get` includes them.
      await assistant.cart.savedCartId();
      if (assistant.cart.get()?.lines.some((held) => held.variantId === l.variantId)) {
        handles.current.set(l.variantId, l.handle);
        failures.delete(l.variantId);
        continue;
      }
      if (!cartIsCurrent && failures.get(l.variantId) === 'unknown') {
        failed.push({ variantId: l.variantId, reason: 'unknown' });
        continue;
      }
      const result = await tryAdd({
        variantId: l.variantId,
        title: l.variantTitle ? `${l.title} - ${l.variantTitle}` : l.title,
        price: l.price,
        quantity: 1,
        image: l.image,
        handle: l.handle,
      });
      if (result.added) failures.delete(l.variantId);
      else {
        failures.set(l.variantId, result.reason);
        failed.push({ variantId: l.variantId, reason: result.reason });
      }
    }
    return { failed };
  };
  const lines = cart?.lines ?? [];
  const bundleCart: BundleCartApi = {
    inCart: new Set(lines.map((i) => i.variantId)),
    productsInCart: new Set(lines.flatMap((i) => handles.current.get(i.variantId) ?? [])),
    addItems: addBundleItems,
  };

  /** The message of the last `RUN_ERROR` event of the reply being written, or null. */
  const runError = useRef<string | null>(null);
  /** What the error bubble says. */
  const [failure, setFailure] = useState(CHAT_NO_ANSWER);
  const { messages, sendMessage, isLoading, error, stop } = useChat({
    ...assistant.chatOptions,
    onChunk: (chunk) => {
      if (chunk.type === 'RUN_STARTED') runError.current = null;
      else if (chunk.type === 'RUN_ERROR') runError.current = chunk.message;
    },
    // Called once per reply, with the first error. `error` is not used for the text: when a request
    // fails, the library follows up with a `RUN_ERROR` of its own carrying the raw text, which
    // replaces `error`. A server's `RUN_ERROR` reaches `onChunk` before this is called; the
    // library's own only after.
    onError: (first) => setFailure(describeChatFailure(first, runError.current)),
  });

  // The welcome shelf loads after first paint, so the branded page shows at once.
  // undefined = loading, null = unavailable (the greeting alone still works).
  const [starter, setStarter] = useState<Starter | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    loadStarter({ data: { store } }, assistant.server)
      .then((res) => live && setStarter('starter' in res ? res.starter : null))
      .catch(() => live && setStarter(null));
    return () => {
      live = false;
    };
  }, [store, assistant]);
  // Chips built from the catalog replace the generic defaults, never the store's own.
  const suggestions = config.autoSuggestions && starter?.suggestions.length ? starter.suggestions : config.suggestions;

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  /** Sends `text`, unless it is blank or a reply is still arriving. */
  const send = (text: string) => {
    if (!text.trim() || isLoading) return;
    setNotice('');
    // The last reply's events must not vouch for this one's error.
    runError.current = null;
    setFailure(CHAT_NO_ANSWER);
    void sendMessage(text.trim());
    setInput('');
  };
  /** Opens checkout; a success needs no message, because the sheet is on screen. */
  const checkout = async () => {
    setOpening(true);
    setNotice('');
    try {
      const result = await assistant.checkout();
      if (!result.opened) setNotice(CHECKOUT_PROBLEMS[result.reason ?? 'failed']);
    } finally {
      setOpening(false);
    }
  };
  /**
   * Sets a line's quantity from the drawer; 0 removes it. One change at a time. After a failure the
   * cart is fetched again, so the drawer shows what Shopify has; a lost reply may still have been
   * applied, so that message does not say the change failed.
   */
  const changeQuantity = async (line: CartLine, quantity: number) => {
    setChangingLine(line.id);
    setCartNotice('');
    try {
      setCartNotice(quantityNotice(await assistant.cart.setQuantity(line.id, quantity), line, quantity));
    } catch (error) {
      const code = error instanceof StorefrontError ? error.code : '';
      // `refresh` never rejects.
      await assistant.cart.refresh();
      setCartNotice(
        LOST_REPLY_CODES.has(code)
          ? `Couldn't confirm the change to ${line.title}. Check the quantity before trying again.`
          : `Couldn't update ${line.title}. Please try again.`,
      );
    } finally {
      setChangingLine(null);
    }
  };

  /**
   * Hands a tapped product link to the app. One handler for the thread, so it covers every card and
   * the links in the assistant's text. Taps a card has already handled, and modified clicks, are left.
   */
  const openProduct = (event: MouseEvent) => {
    if (
      !onOpenProduct ||
      event.defaultPrevented ||
      event.metaKey ||
      event.ctrlKey ||
      event.shiftKey ||
      event.button !== 0
    )
      return;
    const link = (event.target as Element).closest('a');
    // `config.domain` is the server's name for the store, which its links use.
    const product = link && productLink(link.href, [store, config.domain]);
    if (!product) return;
    event.preventDefault();
    onOpenProduct(product.handle, product);
  };
  const itemCount = cart?.totalQuantity ?? 0;
  const closeCart = useCallback(() => setCartOpen(false), []);

  const footerText = text.footer ?? `AI demo built on ${config.domain}'s live catalog`;

  return (
    <ProductCardContext.Provider value={components?.ProductCard ?? ProductCard}>
      <Layout
        className="sa-chat"
        style={
          config.brandColor
            ? ({ '--sa-store-accent': config.brandColor, '--sa-store-accent-text': config.brandText } as CSSProperties)
            : undefined
        }
        cartOpen={cartOpen}
        closeCart={closeCart}
        brand={
          <div className="brand">
            {!config.logoUrl ? (
              <div className="monogram">{config.name[0]}</div>
            ) : config.logoIsIcon ? (
              <img className="brand-icon" src={config.logoUrl} alt="" />
            ) : (
              <img className="brand-logo" src={config.logoUrl} alt={config.name} />
            )}
            <div>
              {/* A wordmark logo already shows the name; keep it for screen readers only. */}
              <strong className={config.logoUrl && !config.logoIsIcon ? 'sr-only' : undefined}>{config.name}</strong>
              <span>{config.assistantName}</span>
            </div>
          </div>
        }
        cartButton={
          <>
            {/* The label is on the button because a button hides its children's labels. */}
            <button
              type="button"
              className="cart-btn"
              aria-label={`Items in the assistant's cart: ${itemCount}`}
              onClick={() => setCartOpen((o) => !o)}
            >
              {text.cart ?? 'Cart'}
              {itemCount > 0 && (
                <span className="badge" data-testid="assistant-cart-count">
                  {itemCount}
                </span>
              )}
            </button>
          </>
        }
        thread={
          <OptionsContext.Provider value={{ store, server: assistant.server, currency, addItem }}>
            <div className="thread" aria-live="polite" onClick={openProduct}>
              <div className="msg assistant">
                <RichText text={config.greeting} />
              </div>
              <ChatThread
                messages={messages}
                isLoading={isLoading}
                currency={currency}
                bundleCart={bundleCart}
                domain={config.domain}
                starter={starter}
              />
              {error && (
                <div className="msg error" role="alert">
                  {failure}
                </div>
              )}
              <div ref={endRef} />
            </div>
          </OptionsContext.Provider>
        }
        footer={
          <>
            {notice && (
              <p className="sa-notice" role="status">
                {notice}
              </p>
            )}
            {messages.length === 0 && (
              <div className="suggestions">
                {suggestions.map((s) => (
                  <button type="button" key={s} onClick={() => send(s)}>
                    {s}
                  </button>
                ))}
              </div>
            )}

            <form
              className="composer"
              onSubmit={(e) => {
                e.preventDefault();
                send(input);
              }}
            >
              <input
                aria-label="Message"
                enterKeyHint="send"
                value={input}
                onChange={(e) => setInput(e.target.value)}
                placeholder={text.placeholder ?? `Ask ${config.name} anything…`}
              />
              {/* Keyed, so a tap on Stop cannot submit the form through a button React reused for Send. */}
              {isLoading ? (
                <button key="stop" type="button" onClick={stop}>
                  {text.stop ?? 'Stop'}
                </button>
              ) : (
                <button key="send" type="submit" disabled={!input.trim()}>
                  {text.send ?? 'Send'}
                </button>
              )}
            </form>
            {footerText && <div className="sa-footer">{footerText}</div>}
          </>
        }
        drawer={
          cartOpen && (
            <aside className="cart">
              <div className="cart-head">
                <strong>{text.cartTitle ?? 'Your cart'}</strong>
                <button type="button" onClick={() => closeCart()}>
                  ×
                </button>
              </div>
              {!cart || lines.length === 0 ? (
                <p className="muted">{text.emptyCart ?? 'Ask the assistant to add something.'}</p>
              ) : (
                <>
                  {lines.map((i) => (
                    <div className="cart-item" key={i.id}>
                      {i.image && <img src={i.image} alt="" />}
                      <div>
                        <div className="cart-title">{i.title}</div>
                        <div className="muted">
                          {formatMoney({ amount: i.price, currencyCode: cart.currencyCode })} each
                        </div>
                        <div className="cart-controls">
                          <Stepper
                            name={i.title}
                            quantity={i.quantity}
                            busy={changingLine === i.id}
                            disabled={changingLine !== null}
                            onChange={(quantity) => void changeQuantity(i, quantity)}
                          />
                          {/* At 1 the stepper's bin already removes the line. */}
                          {i.quantity > 1 && (
                            <button
                              type="button"
                              className="cart-remove"
                              aria-label={`Remove ${i.title}`}
                              disabled={changingLine !== null}
                              onClick={() => void changeQuantity(i, 0)}
                            >
                              Remove
                            </button>
                          )}
                        </div>
                      </div>
                    </div>
                  ))}
                  <button
                    type="button"
                    className="checkout"
                    disabled={opening || changingLine !== null}
                    onClick={() => void checkout()}
                  >
                    {text.checkout ?? `Check out on ${config.name}`}
                  </button>
                </>
              )}
              {/* Outside the list: removing the last line must not take the explanation with it. */}
              {cartNotice && (
                <p className="cart-notice" role="status">
                  {cartNotice}
                </p>
              )}
            </aside>
          )
        }
      />
    </ProductCardContext.Provider>
  );
}
