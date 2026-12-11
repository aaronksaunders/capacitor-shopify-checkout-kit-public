/**
 * Render tests for `AssistantChat`, the shell around the chat thread: the branded header and its
 * theming, the greeting, welcome shelf and starter chips, the composer with Stop, the error bubble, the
 * footer line, the cart pill and drawer and its quantity controls, checkout, what the cards' adds do to
 * the cart, scrolling to new messages, product links, and the replaceable parts and wording. The thread
 * and cards have tests of their own.
 *
 * The assistant is a fake whose chat options have an in-memory connection, used by the real `useChat`
 * (the tests of failed replies use the real server-sent events connection over a fake `fetch`, so the
 * errors are the library's own); its cart keeps lines like Shopify's. The server calls (react/api.ts)
 * are mocked. The product, picker and bundle data are the thread's fixtures.
 *
 * Run: npx vitest run src/__tests__/react/AssistantChat.test.tsx (in packages/assistant).
 */
import { clientTools, createChatClientOptions, fetchServerSentEvents, stream } from '@tanstack/ai-client';
import type { UIMessage } from '@tanstack/ai-client';
import { SessionTokenError, StorefrontError } from '../../index.js';
import type { Assistant, AssistantCheckoutEvent, Cart, CartLine } from '../../index.js';
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The assistant the chat is given; set by `fakeAssistant`. */
const holder: { assistant: Assistant | null } = { assistant: null };
/** The store's currency as the app's `loadCurrency` reports it; each test may change the answer. */
const shop = { fetchShopCurrency: vi.fn<() => Promise<string>>() };
/** The mocked server calls. */
const api = vi.hoisted(() => ({ loadStore: vi.fn(), loadStarter: vi.fn(), loadOptionsCard: vi.fn() }));
vi.mock('../../react/api.js', () => api);
/** The app's `onOpenProduct`. */
const onOpenProduct = vi.fn<NonNullable<AssistantChatProps['onOpenProduct']>>();

import bundleJson from './__fixtures__/bundle-harness.json';
import optionsJson from './__fixtures__/options-harness.json';
import threadJson from './__fixtures__/thread-harness.json';
import type { PublicStoreConfig, Starter } from '../../react/api.js';
import compareJson from './__fixtures__/compare-harnesses.json';
import { comparisonOutput, optionsCard, searchProductsOutput, suggestBundleOutput } from '../../react/shared/tools.js';
import { AssistantChat } from '../../react/AssistantChat.js';
import type { AssistantChatProps } from '../../react/AssistantChat.js';

/** Three harnesses, as `search_products` sends them. */
const SEARCH = searchProductsOutput.parse(threadJson.search);
/** The picker of the first of them. */
const OPTIONS = optionsCard.parse(optionsJson);
/** A bundle of four lines whose main item is that harness, in a variant the picker does not select. */
const BUNDLE = suggestBundleOutput.parse(bundleJson);

/** A store with a wordmark logo and a colour of its own. */
const CONFIG: PublicStoreConfig = {
  domain: 'pawpine.example',
  name: 'Paw Pine',
  assistantName: 'Trail Guide',
  greeting: 'Welcome to **Paw Pine**!',
  logoUrl: 'https://cdn.example/logo.png',
  logoIsIcon: false,
  brandColor: '#1f6f5c',
  brandText: '#ffffff',
  currency: 'USD',
  suggestions: ['Show me leashes', 'What is your return policy?'],
  autoSuggestions: true,
};

/** A welcome shelf with chips of its own. */
const STARTER: Starter = {
  label: 'Best sellers',
  products: SEARCH.products,
  productCount: 30,
  productCountCapped: true,
  categoryCount: 5,
  suggestions: ['Show me harnesses', 'What is on sale?'],
};

/** A cart line of `quantity` units of a variant. */
function line(variantId: number, quantity: number, title = `Item ${variantId}`): CartLine {
  return { id: `line-${variantId}`, variantId, title, quantity, price: '49.00', image: null };
}

/** A cart with `totalQuantity` items, in one line. */
function cartOf(totalQuantity: number): Cart {
  return {
    id: 'gid://shopify/Cart/1',
    checkoutUrl: 'https://shop.example/cart/c/1',
    totalQuantity,
    subtotal: '49.00',
    currencyCode: 'USD',
    lines: totalQuantity ? [line(1, totalQuantity)] : [],
  };
}

/**
 * A fake assistant with a settable cart and a chat connection that records what it is sent. `reply`
 * chooses what the connection does: answer, fail with the server's message, or never finish. With
 * `fetch` the connection is the real one for server-sent events, sending through that function.
 */
function fakeAssistant(
  options: {
    cart?: Cart | null;
    messages?: UIMessage[];
    reply?: 'text' | { error: string } | 'never';
    fetch?: typeof fetch;
  } = {},
) {
  let current = options.cart ?? null;
  const subscribers = new Set<() => void>();
  /** The messages of every request the connection received. */
  const requests: unknown[][] = [];
  const reply = options.reply ?? 'text';
  const connection = stream(async function* (messages) {
    requests.push(messages);
    const ids = { threadId: 'test', runId: `run-${requests.length}` };
    yield { type: 'RUN_STARTED', ...ids, timestamp: 0 } as never;
    if (reply === 'never') await new Promise(() => {});
    if (typeof reply === 'object') {
      yield { type: 'RUN_ERROR', ...ids, message: reply.error, error: { message: reply.error }, timestamp: 0 } as never;
      return;
    }
    yield { type: 'TEXT_MESSAGE_START', messageId: 'reply', role: 'assistant', timestamp: 0 } as never;
    yield { type: 'TEXT_MESSAGE_CONTENT', messageId: 'reply', delta: 'We have two harnesses.', timestamp: 0 } as never;
    yield { type: 'TEXT_MESSAGE_END', messageId: 'reply', timestamp: 0 } as never;
    yield { type: 'RUN_FINISHED', ...ids, finishReason: 'stop', timestamp: 0 } as never;
  });
  /** Changes the cart and tells the subscribers, as the real controller does. */
  function setCart(next: Cart | null) {
    current = next;
    for (const fn of subscribers) (fn as (cart: Cart | null) => void)(next);
  }
  const cart = {
    get: () => current,
    subscribe: vi.fn((fn: () => void) => {
      subscribers.add(fn);
      return () => void subscribers.delete(fn);
    }),
    add: vi.fn(async (variantId: number, quantity: number): Promise<Cart> => {
      const lines = [...(current?.lines ?? [])];
      const at = lines.findIndex((l) => l.variantId === variantId);
      if (at < 0) lines.push(line(variantId, quantity));
      else lines[at] = { ...lines[at], quantity: lines[at].quantity + quantity };
      const next = { ...cartOf(0), lines, totalQuantity: lines.reduce((n, l) => n + l.quantity, 0) };
      setCart(next);
      return next;
    }),
    setQuantity: vi.fn(async (lineId: string, quantity: number): Promise<Cart> => {
      const lines = (current?.lines ?? [])
        .map((l) => (l.id === lineId ? { ...l, quantity } : l))
        .filter((l) => l.quantity > 0);
      const next = { ...cartOf(0), lines, totalQuantity: lines.reduce((n, l) => n + l.quantity, 0) };
      setCart(next);
      return next;
    }),
    refresh: vi.fn(async () => current),
    savedCartId: vi.fn(async (): Promise<string | null> => current?.id ?? null),
  };
  const checkout = vi.fn<Assistant['checkout']>(async () => ({ opened: true }));
  /** Functions given to `onCheckout` and not yet unsubscribed. */
  const checkoutListeners = new Set<(event: AssistantCheckoutEvent) => void>();
  const assistant = {
    server: {
      endpoint: 'https://chat.example/api/chat',
      storeDomain: 'shop.example',
      getSessionToken: async () => 't',
    },
    cart,
    checkout,
    chatOptions: createChatClientOptions({
      connection: options.fetch
        ? fetchServerSentEvents('https://chat.example/api/chat', { fetchClient: options.fetch })
        : connection,
      threadId: 'test',
      tools: clientTools(),
      initialMessages: options.messages ?? [],
    }),
    start: vi.fn(async () => {}),
    stop: vi.fn(async () => {}),
    onCheckout: vi.fn((fn: (event: AssistantCheckoutEvent) => void) => {
      checkoutListeners.add(fn);
      return () => void checkoutListeners.delete(fn);
    }),
  };
  holder.assistant = assistant as unknown as Assistant;
  return {
    cart,
    checkout,
    requests,
    subscribers,
    checkoutListeners,
    setCart,
    /** Reports something that happened to a checkout, as the real assistant does. */
    emitCheckout(event: AssistantCheckoutEvent) {
      for (const fn of checkoutListeners) fn(event);
    },
  };
}

/** An assistant message holding one finished tool call. */
function toolMessage(name: string, output: unknown): UIMessage {
  return {
    id: `m-${name}`,
    role: 'assistant',
    parts: [{ type: 'tool-call', id: `c-${name}`, name, arguments: '{}', state: 'input-complete', output }],
  } as UIMessage;
}

/** The element the screen is rendered into; rebuilt for every test. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Renders the chat, with `props` over the usual ones, and lets pending promises settle. */
async function show(props: Partial<AssistantChatProps> = {}): Promise<void> {
  const all = {
    assistant: holder.assistant!,
    loadCurrency: shop.fetchShopCurrency,
    fallback: { name: 'Ridgeline' },
    onOpenProduct,
    ...props,
  };
  await act(async () => root.render(createElement(AssistantChat, all)));
  await act(async () => {});
}

/** The button whose label (`aria-label`, else text) matches. Fails the test when there is none. */
function button(label: RegExp): HTMLButtonElement {
  const found = [...container.querySelectorAll('button')].find((element) =>
    label.test(element.getAttribute('aria-label') ?? element.textContent?.trim() ?? ''),
  );
  expect(found, `a button matching ${label}`).toBeDefined();
  return found!;
}

/** Clicks it and lets pending promises settle. */
async function click(element: HTMLElement): Promise<void> {
  await act(async () => element.click());
  await act(async () => {});
}

/** The composer's text box. */
function textBox(): HTMLInputElement | HTMLTextAreaElement {
  const found = container.querySelector<HTMLInputElement | HTMLTextAreaElement>('input, textarea');
  expect(found, 'a text box').not.toBeNull();
  return found!;
}

/** Types into the composer. */
async function type(value: string): Promise<void> {
  const box = textBox();
  await act(async () => {
    Object.getOwnPropertyDescriptor(Object.getPrototypeOf(box), 'value')!.set!.call(box, value);
    box.dispatchEvent(new Event('input', { bubbles: true }));
  });
}

/** The cart count on the Cart pill, or undefined when it shows no badge. */
function count(): string | undefined {
  return container.querySelector('[data-testid="assistant-cart-count"]')?.textContent?.trim();
}

/** The element matching `selector`. Fails the test when there is none. */
function one<T extends Element = HTMLElement>(selector: string): T {
  const found = container.querySelector<T>(selector);
  expect(found, selector).not.toBeNull();
  return found!;
}

/** The starter chips' labels. */
function chips(): string[] {
  return [...container.querySelectorAll('.suggestions button')].map((b) => b.textContent ?? '');
}

/** The cart drawer, or null while it is closed. */
function drawer(): HTMLElement | null {
  return container.querySelector('aside.cart');
}

/** The Cart pill in the header. */
function pill(): HTMLButtonElement {
  return one<HTMLButtonElement>('button.cart-btn');
}

/** `scrollIntoView`, which jsdom does not have. */
const scrollIntoView = vi.fn();

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockReset();
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  holder.assistant = null;
  onOpenProduct.mockReset();
  shop.fetchShopCurrency.mockReset().mockResolvedValue('USD');
  api.loadStore.mockReset().mockResolvedValue({ config: CONFIG });
  api.loadStarter.mockReset().mockResolvedValue({ error: 'unavailable' });
  api.loadOptionsCard.mockReset().mockResolvedValue({ card: OPTIONS });
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('AssistantChat chat', () => {
  it('sends what was typed, shows it and the reply, and empties the box', async () => {
    const fake = fakeAssistant();
    await show();

    await type('Show me harnesses');
    await click(button(/^send/i));

    await vi.waitFor(() => expect(container.textContent).toContain('We have two harnesses.'));
    expect(fake.requests).toHaveLength(1);
    expect(JSON.stringify(fake.requests[0])).toContain('Show me harnesses');
    expect(container.textContent).toContain('Show me harnesses');
    expect(textBox().value).toBe('');
  });

  it('sends nothing for a blank message', async () => {
    const fake = fakeAssistant();
    await show();

    await type('   ');
    await click(button(/^send/i));

    expect(fake.requests).toHaveLength(0);
  });

  it('shows the thread: product cards and activity chips', async () => {
    fakeAssistant({
      messages: [toolMessage('search_products', SEARCH), toolMessage('checkout', { opened: true })],
    });
    await show();

    expect(container.querySelectorAll('.thread .product-card')).toHaveLength(SEARCH.products.length);
    expect(container.textContent).toContain('Checkout opened');
  });

  it('scrolls to the newest message', async () => {
    fakeAssistant();
    await show();
    scrollIntoView.mockClear();

    await type('Show me harnesses');
    await click(button(/^send/i));

    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth' });
  });
});

describe('AssistantChat formatting', () => {
  const LEASH = toolMessage('search_products', {
    products: [{ ...SEARCH.products[0], price: '24.00', compareAtPrice: null }],
  });
  /** `amount` as the screen should show it in `currency`, in this machine's locale. */
  const money = (amount: number, currency: string) =>
    new Intl.NumberFormat(undefined, { style: 'currency', currency }).format(amount);
  /** The price on the product card. */
  const price = () => container.querySelector('.thread .p-price')?.textContent;

  it("shows prices in the store's currency", async () => {
    shop.fetchShopCurrency.mockResolvedValue('GBP');
    fakeAssistant({ messages: [LEASH] });
    await show();

    expect(price()).toBe(money(24, 'GBP'));
  });

  it("uses the cart's currency when the store's cannot be fetched", async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    shop.fetchShopCurrency.mockRejectedValue(new Error('offline'));
    fakeAssistant({ messages: [LEASH], cart: { ...cartOf(1), currencyCode: 'EUR' } });
    await show();

    expect(price()).toBe(money(24, 'EUR'));
  });

  it('shows the bare amount, not a guessed currency, when neither is known', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    shop.fetchShopCurrency.mockRejectedValue(new Error('offline'));
    fakeAssistant({ messages: [LEASH] });
    await show();

    expect(price()).toBe('24.00');
  });

  it('renders the Markdown of a reply instead of showing its marks', async () => {
    fakeAssistant({
      messages: [
        { id: 'a', role: 'assistant', parts: [{ type: 'text', content: 'Try the **Ice** one, it is *light*.' }] },
      ] as UIMessage[],
    });
    await show();

    const reply = container.querySelectorAll('.thread .msg')[1];
    expect(reply.querySelector('strong')?.textContent).toBe('Ice');
    expect(reply.querySelector('em')?.textContent).toBe('light');
    expect(container.textContent).not.toContain('*');
  });
});

describe('AssistantChat header and branding', () => {
  /** The header's brand block. */
  const brandBlock = () => one('.brand');

  it("is the chat root and asks for the branding of the build's store", async () => {
    fakeAssistant();
    await show();

    expect(one('.sa-chat').classList.contains('sa-chat')).toBe(true);
    expect(api.loadStore).toHaveBeenCalledWith({ data: { store: 'shop.example' } }, expect.anything());
  });

  it('shows a wordmark logo, keeps the name for screen readers, and names the assistant', async () => {
    fakeAssistant();
    await show();

    expect(one<HTMLImageElement>('img.brand-logo').alt).toBe('Paw Pine');
    expect(one('.brand strong').className).toBe('sr-only');
    expect(brandBlock().textContent).toContain('Trail Guide');
  });

  it('shows a square icon beside the store name', async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, logoIsIcon: true } });
    fakeAssistant();
    await show();

    expect(one<HTMLImageElement>('img.brand-icon').getAttribute('src')).toBe(CONFIG.logoUrl);
    expect(one('.brand strong').className).toBe('');
    expect(one('.brand strong').textContent).toBe('Paw Pine');
  });

  it('shows a monogram for a store without a logo', async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, logoUrl: undefined } });
    fakeAssistant();
    await show();

    expect(one('.monogram').textContent).toBe('P');
    expect(container.querySelector('.brand img')).toBeNull();
  });

  it("sets the store's colours on the chat root", async () => {
    fakeAssistant();
    await show();

    expect(one('.sa-chat').style.getPropertyValue('--sa-store-accent')).toBe('#1f6f5c');
    expect(one('.sa-chat').style.getPropertyValue('--sa-store-accent-text')).toBe('#ffffff');
  });

  it("keeps the app's colours for a store without one of its own", async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, brandColor: null } });
    fakeAssistant();
    await show();

    expect(one('.sa-chat').getAttribute('style') ?? '').not.toContain('--sa-store-accent');
  });

  it.each([
    ['while the branding loads', () => new Promise(() => {})],
    ['when the branding cannot be loaded', () => Promise.resolve({ error: 'unavailable' })],
  ])("shows the app's own branding %s", async (_name, answer) => {
    api.loadStore.mockImplementation(answer);
    fakeAssistant();
    await show();

    expect(one('.monogram').textContent).toBe('R');
    expect(brandBlock().textContent).toContain('Ridgeline');
    expect(brandBlock().textContent).toContain('Shopping Assistant');
    expect(one('.thread .msg.assistant').textContent).toContain('Hi! I can help you find the right product');
    expect(chips()).toContain('What are your best sellers?');
    expect(textBox().placeholder).toBe('Ask Ridgeline anything…');
    expect(one('.sa-footer').textContent).toContain('shop.example');
    expect(one('.sa-chat').getAttribute('style') ?? '').not.toContain('--sa-store-accent');
  });
});

describe('AssistantChat empty chat', () => {
  it("greets with the store's greeting, first in the thread", async () => {
    fakeAssistant();
    await show();

    const first = one('.thread').firstElementChild!;
    expect(first.className).toBe('msg assistant');
    expect(first.querySelector('strong')?.textContent).toBe('Paw Pine');
  });

  it('shows the welcome shelf until the chat starts', async () => {
    api.loadStarter.mockResolvedValue({ starter: STARTER });
    fakeAssistant();
    await show();

    expect(api.loadStarter).toHaveBeenCalledWith({ data: { store: 'shop.example' } }, expect.anything());
    expect(one('[data-testid="welcome-shelf"]').textContent).toContain('from pawpine.example');

    await type('hi');
    await click(button(/^send/i));

    expect(container.querySelector('[data-testid="welcome-shelf"]')).toBeNull();
  });

  it('shows the shelf loading, and nothing when there is none', async () => {
    let finish!: (value: unknown) => void;
    api.loadStarter.mockReturnValue(new Promise((resolve) => (finish = resolve)));
    fakeAssistant();
    await show();
    expect(container.querySelector('.welcome.loading')).not.toBeNull();

    await act(async () => finish({ error: 'unavailable' }));

    expect(container.querySelector('.welcome')).toBeNull();
  });

  it('offers chips from the catalog in place of generic ones', async () => {
    api.loadStarter.mockResolvedValue({ starter: STARTER });
    fakeAssistant();
    await show();

    expect(chips()).toEqual(STARTER.suggestions);
  });

  it("keeps the store's own chips", async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, autoSuggestions: false } });
    api.loadStarter.mockResolvedValue({ starter: STARTER });
    fakeAssistant();
    await show();

    expect(chips()).toEqual(CONFIG.suggestions);
  });

  it('sends a tapped chip, and the chips go away', async () => {
    const fake = fakeAssistant();
    await show();

    await click(button(/^Show me leashes$/));

    expect(JSON.stringify(fake.requests[0])).toContain('Show me leashes');
    expect(container.querySelector('.suggestions')).toBeNull();
  });

  it('names the store in the footer line', async () => {
    fakeAssistant();
    await show();

    expect(one('.sa-footer').textContent).toBe("AI demo built on pawpine.example's live catalog");
  });
});

describe('AssistantChat composer', () => {
  it('asks by store name, and cannot send an empty box', async () => {
    fakeAssistant();
    await show();

    expect(textBox().placeholder).toBe('Ask Paw Pine anything…');
    expect(textBox().getAttribute('aria-label')).toBe('Message');
    expect(textBox().getAttribute('enterkeyhint')).toBe('send');
    expect(button(/^send$/i).disabled).toBe(true);

    await type('hi');

    expect(button(/^send$/i).disabled).toBe(false);
  });

  it('offers Stop while a reply is being written, which ends it', async () => {
    const fake = fakeAssistant({ reply: 'never' });
    await show();

    await type('hi');
    await click(button(/^send$/i));
    expect(container.querySelector('[aria-label="The assistant is replying"]')).not.toBeNull();

    // Something typed meanwhile must stay in the box, not be sent by the tap on Stop.
    await type('and another thing');
    await click(button(/^stop$/i));

    expect(container.querySelector('[aria-label="The assistant is replying"]')).toBeNull();
    expect(button(/^send$/i).disabled).toBe(false);
    expect(textBox().value).toBe('and another thing');
    expect(fake.requests).toHaveLength(1);
  });

  it("ends the thread with the server's message when a reply fails", async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeAssistant({ reply: { error: 'Too many requests. Try again in a minute.' } });
    await show();

    await type('hi');
    await click(button(/^send$/i));

    await vi.waitFor(() =>
      expect(one('.thread .msg.error').textContent).toBe(
        'Something went wrong: Too many requests. Try again in a minute.',
      ),
    );
    expect(one('.msg.error').getAttribute('role')).toBe('alert');
  });
});

describe('AssistantChat failed reply', () => {
  const RATE_LIMITED = 'Too many requests. Please wait a moment and try again.';
  const UNAVAILABLE = 'The assistant is unavailable right now. Please try again later.';
  const REFUSED = "The assistant isn't available to this app right now. Please try again later.";
  const NO_ANSWER = "The assistant couldn't answer. Check your connection and try again.";

  /** A `fetch` that answers every request with this status. */
  const status = (code: number) => async () => new Response('plain text for developers', { status: code });
  /** A `fetch` that sends one RUN_ERROR event, as the server does for a failure it explains. */
  const runError = (message: string) => async () =>
    new Response(`data: ${JSON.stringify({ type: 'RUN_ERROR', timestamp: 0, message })}\n\n`);

  /** Sends a message over `fetch` and returns the text of the error bubble. */
  async function failWith(send: typeof fetch): Promise<string | null> {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    fakeAssistant({ fetch: send });
    await show();
    await type('hi');
    await click(button(/^send$/i));
    await vi.waitFor(() => one('.thread .msg.error'));
    // The library reports a failed request twice; the second report must not change the text.
    await act(() => new Promise((resolve) => setTimeout(resolve, 20)));
    return one('.thread .msg.error').textContent;
  }

  it.each([
    [429, RATE_LIMITED],
    [503, UNAVAILABLE],
    [401, REFUSED],
    [403, REFUSED],
    [500, NO_ANSWER],
  ])('says what HTTP %i means, without the library text', async (code, message) => {
    expect(await failWith(status(code))).toBe(message);
  });

  it('asks to check the connection when the request cannot be sent', async () => {
    expect(
      await failWith(async () => {
        throw new TypeError('Load failed');
      }),
    ).toBe(NO_ANSWER);
  });

  it.each([
    [429, RATE_LIMITED],
    [503, UNAVAILABLE],
    [403, REFUSED],
  ])('says what HTTP %i from the session endpoint means', async (code, message) => {
    expect(
      await failWith(async () => {
        throw new SessionTokenError('http', `The session endpoint answered ${code}.`, { status: code });
      }),
    ).toBe(message);
  });

  it('does not show the parser error of a garbled reply', async () => {
    expect(await failWith(async () => new Response('data: {garbled\n\n'))).toBe(NO_ANSWER);
  });

  it("shows the server's own message", async () => {
    expect(await failWith(runError('The chat has reached its daily limit.'))).toBe(
      'Something went wrong: The chat has reached its daily limit.',
    );
  });

  it('judges each reply by its own failure', async () => {
    let answer: typeof fetch = runError('The model is not ready.');
    expect(await failWith((...args) => answer(...args))).toBe('Something went wrong: The model is not ready.');

    answer = status(429);
    await type('again');
    await click(button(/^send$/i));
    await vi.waitFor(() => expect(one('.msg.error').textContent).toBe(RATE_LIMITED));

    answer = runError('The model is not ready.');
    await type('once more');
    await click(button(/^send$/i));
    await vi.waitFor(() => expect(one('.msg.error').textContent).toBe('Something went wrong: The model is not ready.'));
  });
});

describe('AssistantChat cart pill', () => {
  it('shows the count it opens with, and says it aloud', async () => {
    fakeAssistant({ cart: cartOf(3) });
    await show();

    expect(count()).toBe('3');
    expect(pill().textContent).toBe('Cart3');
    expect(pill().getAttribute('aria-label')).toBe("Items in the assistant's cart: 3");
  });

  it('fetches the cart when the screen opens, in case it could not be fetched at start', async () => {
    const fake = fakeAssistant();
    fake.cart.refresh.mockImplementation(async () => {
      fake.setCart(cartOf(2));
      return cartOf(2);
    });
    await show();

    expect(fake.cart.refresh).toHaveBeenCalledTimes(1);
    expect(count()).toBe('2');
  });

  it('follows the cart, with no badge when it is empty', async () => {
    const fake = fakeAssistant();
    await show();
    expect(count()).toBeUndefined();
    expect(pill().getAttribute('aria-label')).toBe("Items in the assistant's cart: 0");

    await act(async () => fake.setCart(cartOf(2)));
    expect(count()).toBe('2');

    await act(async () => fake.setCart(null));
    expect(count()).toBeUndefined();
  });

  it('unsubscribes when the screen goes away', async () => {
    const fake = fakeAssistant();
    await show();
    expect(fake.subscribers.size).toBeGreaterThan(0);

    await act(async () => root.render(null));

    expect(fake.subscribers.size).toBe(0);
  });
});

describe('AssistantChat cart drawer', () => {
  it('stays closed for the cart the screen opens with', async () => {
    const fake = fakeAssistant();
    fake.cart.refresh.mockImplementation(async () => {
      fake.setCart(cartOf(2));
      return cartOf(2);
    });
    await show();

    expect(drawer()).toBeNull();
  });

  it('opens when something is added, by a tool or a card', async () => {
    const fake = fakeAssistant({ cart: cartOf(1) });
    await show();

    await act(async () => fake.setCart(cartOf(2)));

    expect(drawer()).not.toBeNull();
  });

  it('does not reopen when the count only falls', async () => {
    const fake = fakeAssistant({ cart: cartOf(2) });
    await show();

    await act(async () => fake.setCart(cartOf(1)));

    expect(drawer()).toBeNull();
  });

  it('opens and closes from the pill, and closes with ×', async () => {
    fakeAssistant();
    await show();

    await click(pill());
    expect(drawer()!.textContent).toContain('Ask the assistant to add something.');
    await click(pill());
    expect(drawer()).toBeNull();
    await click(pill());
    await click(button(/^×$/));
    expect(drawer()).toBeNull();
  });

  it("lists the lines with quantity and price in the cart's currency", async () => {
    fakeAssistant({
      cart: {
        ...cartOf(3),
        currencyCode: 'EUR',
        lines: [{ ...line(1, 2, 'Trail Harness - S'), image: 'https://cdn.example/h.jpg' }, line(2, 1, 'Rope Leash')],
      },
    });
    await show();

    await click(pill());

    const price = new Intl.NumberFormat(undefined, { style: 'currency', currency: 'EUR' }).format(49);
    const items = [...drawer()!.querySelectorAll('.cart-item')];
    expect(items.map((item) => item.querySelector('.cart-title')?.textContent)).toEqual([
      'Trail Harness - S',
      'Rope Leash',
    ]);
    expect(items.map((item) => item.querySelector('.muted')?.textContent)).toEqual([`${price} each`, `${price} each`]);
    expect(items.map((item) => item.querySelector('output')?.textContent)).toEqual(['2', '1']);
    expect(items[0].querySelector('img')?.getAttribute('src')).toBe('https://cdn.example/h.jpg');
  });

  it("checks out in the app's checkout sheet, once at a time", async () => {
    const fake = fakeAssistant({ cart: cartOf(1) });
    let finish!: () => void;
    fake.checkout.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve({ opened: true }))));
    await show();
    await click(pill());

    await click(button(/^Check out on Paw Pine$/));
    expect(button(/^Check out on/).disabled).toBe(true);
    await click(button(/^Check out on/));
    expect(fake.checkout).toHaveBeenCalledTimes(1);

    await act(async () => finish());
    expect(button(/^Check out on/).disabled).toBe(false);
  });

  it.each([
    ['empty_cart', 'Your cart is empty'],
    ['already_open', 'Checkout is already open'],
    ['busy', 'Checkout is already opening'],
    ['failed', "Couldn't open checkout. Please try again."],
  ] as const)('says why checkout did not open (%s)', async (reason, message) => {
    const fake = fakeAssistant({ cart: cartOf(1) });
    fake.checkout.mockResolvedValueOnce({ opened: false, reason });
    await show();
    await click(pill());

    await click(button(/^Check out on/));

    expect(one('[role="status"]').textContent).toBe(message);
  });
});

describe('AssistantChat cart drawer controls', () => {
  /** The drawer open on a cart holding `quantity` of a harness. */
  async function openWith(quantity: number) {
    const cart = { ...cartOf(quantity), lines: [line(1, quantity, 'Trail Harness')] };
    const fake = fakeAssistant({ cart });
    await show();
    await click(pill());
    return { fake, cart };
  }
  /** The quantity the drawer shows, or undefined when it lists no line. */
  const shown = () => drawer()!.querySelector('.cart-item output')?.textContent;
  /** The line under the cart that says what went wrong, or undefined. */
  const notice = () => drawer()!.querySelector('[role="status"]')?.textContent;

  it('raises and lowers the quantity', async () => {
    const { fake } = await openWith(2);

    await click(button(/^Increase quantity of Trail Harness$/));
    expect(fake.cart.setQuantity).toHaveBeenLastCalledWith('line-1', 3);
    expect(shown()).toBe('3');

    await click(button(/^Decrease quantity of Trail Harness$/));
    expect(fake.cart.setQuantity).toHaveBeenLastCalledWith('line-1', 2);
    expect(shown()).toBe('2');
    expect(count()).toBe('2');
    expect(notice()).toBeUndefined();
  });

  it.each([1, 3])('removes a line of %i with one control', async (quantity) => {
    const { fake } = await openWith(quantity);
    expect(drawer()!.querySelectorAll('[aria-label="Remove Trail Harness"]')).toHaveLength(1);

    await click(button(/^Remove Trail Harness$/));

    expect(fake.cart.setQuantity).toHaveBeenCalledExactlyOnceWith('line-1', 0);
    expect(drawer()!.textContent).toContain('Ask the assistant to add something.');
    expect(notice()).toBeUndefined();
  });

  it('takes one change at a time, and holds checkout back until it is done', async () => {
    const { fake, cart } = await openWith(2);
    let finish!: () => void;
    fake.cart.setQuantity.mockReturnValueOnce(new Promise((resolve) => (finish = () => resolve(cart))));

    await click(button(/^Increase quantity/));

    expect(button(/^Increase quantity/).disabled).toBe(true);
    expect(button(/^Decrease quantity/).disabled).toBe(true);
    expect(button(/^Remove Trail Harness$/).disabled).toBe(true);
    expect(button(/^Check out on/).disabled).toBe(true);

    await act(async () => finish());
    expect(button(/^Increase quantity/).disabled).toBe(false);
    expect(button(/^Check out on/).disabled).toBe(false);
  });

  /** A reply in which stock allowed only `quantity` units of the line. */
  const short = (quantity: number): Cart => ({
    ...cartOf(quantity),
    lines: quantity ? [line(1, quantity, 'Trail Harness')] : [],
    warnings: [{ code: 'MERCHANDISE_NOT_ENOUGH_STOCK', message: 'Not enough stock' }],
  });

  it.each([
    [2, 'Only 2 of Trail Harness available.'],
    [0, 'Trail Harness is out of stock, so it was removed from your cart.'],
  ])('says so when stock leaves %i', async (left, message) => {
    const { fake } = await openWith(2);
    fake.cart.setQuantity.mockImplementationOnce(async () => {
      fake.setCart(short(left));
      return short(left);
    });

    await click(button(/^Increase quantity/));

    expect(notice()).toBe(message);
  });

  it('says so when stock changed another line', async () => {
    const { fake } = await openWith(2);
    fake.cart.setQuantity.mockResolvedValueOnce(short(3));

    await click(button(/^Increase quantity/));

    expect(notice()).toBe('Some items changed because of stock. Check your cart.');
  });

  it.each([
    ['user_error', "Couldn't update Trail Harness. Please try again."],
    ['http', "Couldn't update Trail Harness. Please try again."],
    ['timeout', "Couldn't confirm the change to Trail Harness. Check the quantity before trying again."],
    ['network', "Couldn't confirm the change to Trail Harness. Check the quantity before trying again."],
  ] as const)('says a change failed (%s) and fetches the cart again', async (code, message) => {
    const { fake } = await openWith(2);
    fake.cart.setQuantity.mockRejectedValueOnce(new StorefrontError(code, 'no'));
    fake.cart.refresh.mockClear();

    await click(button(/^Increase quantity/));

    expect(notice()).toBe(message);
    expect(shown()).toBe('2');
    expect(fake.cart.refresh).toHaveBeenCalledOnce();
    expect(button(/^Increase quantity/).disabled).toBe(false);

    await click(button(/^Increase quantity/));
    expect(notice()).toBeUndefined();
  });
});

describe('AssistantChat failed checkout', () => {
  it('says why when checkout fails after it opened', async () => {
    const fake = fakeAssistant({ cart: cartOf(1) });
    await show();

    await act(async () =>
      fake.emitCheckout({
        type: 'failed',
        cartId: 'gid://shopify/Cart/1',
        code: 'storefront_password_required',
        cartCleared: false,
      }),
    );

    expect(container.querySelector('[role="status"]')?.textContent).toContain('the store has a password');
  });

  it('stops listening when the screen goes away', async () => {
    const fake = fakeAssistant();
    await show();
    expect(fake.checkoutListeners.size).toBe(1);

    await act(async () => root.render(null));

    expect(fake.checkoutListeners.size).toBe(0);
  });
});

describe('AssistantChat adds from cards', () => {
  const PICKER = toolMessage('show_options', OPTIONS);
  /** The variant the picker opens on. */
  const SELECTED = 90000000000005;

  it('adds the picked variant without asking the model, and opens the drawer', async () => {
    const fake = fakeAssistant({ messages: [PICKER] });
    await show();

    await click(one('.opt-add'));

    expect(fake.cart.add).toHaveBeenCalledExactlyOnceWith(SELECTED, 1);
    expect(fake.requests).toHaveLength(0);
    expect(one('.opt-add').textContent).toBe('Added ✓');
    expect(drawer()).not.toBeNull();
  });

  it.each([
    ['a sold-out item', new StorefrontError('out_of_stock', 'Nothing was added'), 'Sold out'],
    ['any other failure', new StorefrontError('network', 'offline'), "Couldn't add that item"],
  ])('says so for %s, without raw error text', async (_name, error, message) => {
    const fake = fakeAssistant({ messages: [PICKER] });
    fake.cart.add.mockRejectedValueOnce(error);
    await show();

    await click(one('.opt-add'));

    expect(one('.opt-error').textContent).toBe(message);
    expect(container.textContent).not.toContain(error.message);
    expect(drawer()).toBeNull();
  });

  it('adds every checked bundle line, and a retry adds only what failed', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    const wanted = [BUNDLE.main!, ...BUNDLE.items].filter((l) => l.available).map((l) => l.variantId);
    fake.cart.add.mockRejectedValueOnce(new StorefrontError('network', 'offline'));
    await show();

    await click(one('.b-add'));

    expect(fake.cart.add.mock.calls).toEqual(wanted.map((id) => [id, 1]));
    expect(one('.b-add').textContent).toBe('Try again');
    fake.cart.add.mockClear();

    await click(one('.b-add'));

    expect(fake.cart.add.mock.calls).toEqual([[wanted[0], 1]]);
    expect(one('.b-add').textContent).toBe('Added to cart ✓');
  });

  /** The bundle's variants that are in stock, main item first. */
  const WANTED = [BUNDLE.main!, ...BUNDLE.items].filter((l) => l.available).map((l) => l.variantId);
  /** The variant ids `cart.add` was called with. */
  const added = (fake: ReturnType<typeof fakeAssistant>) => fake.cart.add.mock.calls.map(([id]) => id);

  it('does not add a line again when its reply was lost but the cart turns out to have it', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    fake.cart.add.mockRejectedValueOnce(new StorefrontError('timeout', 'no reply'));
    await show();
    await click(one('.b-add'));
    expect(one('.b-add').textContent).toBe('Try again');
    fake.cart.add.mockClear();
    // Shopify had applied the add after all, which the next fetch of the cart shows.
    fake.cart.refresh.mockImplementationOnce(async () => {
      const cart = fake.cart.get()!;
      fake.setCart({ ...cart, lines: [...cart.lines, line(WANTED[0], 1)] });
      return fake.cart.get();
    });

    await click(one('.b-add'));

    expect(fake.cart.add).not.toHaveBeenCalled();
    expect(one('.b-add').textContent).toBe('Added to cart ✓');
  });

  it('skips a line whose outcome is unknown while the cart cannot be fetched, and retries the others', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    fake.cart.add
      .mockRejectedValueOnce(new StorefrontError('network', 'offline'))
      .mockRejectedValueOnce(new StorefrontError('http', 'HTTP 500'));
    await show();
    await click(one('.b-add'));
    fake.cart.add.mockClear();
    // As the real controller does when the request fails.
    fake.cart.refresh.mockResolvedValueOnce(null);

    await click(one('.b-add'));

    expect(added(fake)).toEqual([WANTED[1]]);
    expect(one('.b-add').textContent).toBe('Try again');
    fake.cart.add.mockClear();

    // Once the cart can be fetched and does not hold it, it is added.
    await click(one('.b-add'));

    expect(added(fake)).toEqual([WANTED[0]]);
    expect(one('.b-add').textContent).toBe('Added to cart ✓');
  });

  it('fetches the cart before a retry only', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    fake.cart.add.mockRejectedValueOnce(new StorefrontError('network', 'offline'));
    await show();
    fake.cart.refresh.mockClear();

    await click(one('.b-add'));
    expect(fake.cart.refresh).not.toHaveBeenCalled();

    await click(one('.b-add'));
    expect(fake.cart.refresh).toHaveBeenCalledOnce();
  });

  it('does not add a line that something else put in the cart while the bundle was being added', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    // `savedCartId` waits for the changes queued before it; here the model's add of the second line.
    fake.cart.savedCartId.mockImplementation(async () => {
      const cart = fake.cart.get();
      if (cart && !cart.lines.some((l) => l.variantId === WANTED[1])) {
        fake.setCart({ ...cart, lines: [...cart.lines, line(WANTED[1], 1)] });
      }
      return cart?.id ?? null;
    });
    await show();

    await click(one('.b-add'));

    expect(added(fake)).toEqual(WANTED.filter((id) => id !== WANTED[1]));
    expect(one('.b-add').textContent).toBe('Added to cart ✓');
  });

  it('unchecks a bundle line that turns out to be sold out, and says so', async () => {
    const fake = fakeAssistant({ messages: [toolMessage('suggest_bundle', BUNDLE)] });
    const normal = fake.cart.add.getMockImplementation()!;
    fake.cart.add.mockImplementation(async (id, quantity) => {
      if (id === WANTED[1]) throw new StorefrontError('out_of_stock', 'Nothing was added');
      return normal(id, quantity);
    });
    await show();

    await click(one('.b-add'));

    const box = one<HTMLInputElement>(`.bundle input[data-variant-id="${WANTED[1]}"]`);
    expect([box.checked, box.disabled]).toEqual([false, true]);
    expect(box.closest('li')!.textContent).toContain('Sold out');
  });

  it('knows the product is in the cart when a card added another variant of it', async () => {
    fakeAssistant({ messages: [PICKER, toolMessage('suggest_bundle', BUNDLE)] });
    expect(BUNDLE.main!.handle).toBe(OPTIONS.handle);
    expect(BUNDLE.main!.variantId).not.toBe(SELECTED);
    await show();
    expect(one('.bundle .b-tag').textContent).toBe('This item');

    await click(one('.opt-add'));

    expect(one('.bundle .b-tag').textContent).toBe('In your cart');
  });
});

describe('AssistantChat product links', () => {
  /** A comparison of three harnesses. */
  const COMPARISON = comparisonOutput.parse(compareJson);
  /** The first search result, on this build's store. */
  const FIRST = { ...SEARCH.products[0], url: `https://shop.example/products/${SEARCH.products[0].handle}` };

  /** Taps a link; true when the screen handled it, so the browser does not open it. */
  async function tap(link: Element): Promise<boolean> {
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, button: 0 });
    // jsdom cannot navigate: whatever the screen leaves alone is cancelled here, after React has seen it.
    let handled = false;
    /** Notes whether the screen cancelled the click, then cancels it. */
    const stop = (e: Event) => {
      handled = e.defaultPrevented;
      e.preventDefault();
    };
    window.addEventListener('click', stop);
    await act(async () => void link.dispatchEvent(event));
    window.removeEventListener('click', stop);
    return handled;
  }

  /** The screen with a conversation already holding `messages`. */
  async function conversation(...messages: UIMessage[]) {
    fakeAssistant({ messages });
    await show();
  }

  /** An assistant message of Markdown text. */
  const says = (content: string): UIMessage => ({
    id: 'm-text',
    role: 'assistant',
    parts: [{ type: 'text', content }],
  });

  it("opens a product card's arrow link in the app", async () => {
    await conversation(toolMessage('search_products', { products: [FIRST] }));

    expect(await tap(one('a.p-store'))).toBe(true);

    expect(onOpenProduct).toHaveBeenCalledExactlyOnceWith(FIRST.handle, { handle: FIRST.handle });
  });

  it('still opens the picker when the card itself is tapped', async () => {
    await conversation(toolMessage('search_products', { products: [FIRST] }));

    await tap(one('a.product'));

    expect(onOpenProduct).not.toHaveBeenCalled();
    expect(container.querySelector('.inline-picker')).not.toBeNull();
  });

  it("opens the picker's title in the app, on the store the branding names", async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, domain: new URL(OPTIONS.url).host } });
    await conversation(toolMessage('show_options', OPTIONS));

    expect(await tap(one('a.opt-title'))).toBe(true);

    expect(onOpenProduct).toHaveBeenCalledExactlyOnceWith(OPTIONS.handle, { handle: OPTIONS.handle });
  });

  it("opens both of the comparison table's links in the app, including a tap on the photo", async () => {
    api.loadStore.mockResolvedValue({ config: { ...CONFIG, domain: 'pawpine.example.com' } });
    await conversation(toolMessage('compare_products', COMPARISON));
    const [first, second] = COMPARISON.products;

    await tap(one(`th[data-handle="${first.handle}"] a.c-product img`));
    await tap(container.querySelectorAll('.c-links a')[1]);

    expect(onOpenProduct.mock.calls.map(([handle]) => handle)).toEqual([first.handle, second.handle]);
  });

  it("opens a product link in the assistant's text in the app", async () => {
    await conversation(says('Try [this one](https://shop.example/products/the-board?variant=42).'));

    expect(await tap(one('.msg a'))).toBe(true);

    expect(onOpenProduct).toHaveBeenCalledExactlyOnceWith('the-board', { handle: 'the-board', variantId: '42' });
  });

  it.each(['https://shop.example/', 'https://shop.example/policies/refund-policy', 'https://other.example/products/x'])(
    'leaves %s to the browser',
    async (url) => {
      await conversation(says(`[Read this](${url})`));

      expect(await tap(one('.msg a'))).toBe(false);

      expect(onOpenProduct).not.toHaveBeenCalled();
    },
  );

  it('keeps the conversation on the screen while the product screen is on top', async () => {
    await conversation(says('See [the board](https://shop.example/products/the-board).'));

    await tap(one('.msg a'));

    expect(container.textContent).toContain('See the board.');
  });
});

describe('AssistantChat customization', () => {
  it('leaves product links to the browser without onOpenProduct', async () => {
    fakeAssistant({
      messages: [
        { id: 'm', role: 'assistant', parts: [{ type: 'text', content: '[B](https://shop.example/products/b)' }] },
      ],
    });
    await show({ onOpenProduct: undefined });
    const event = new MouseEvent('click', { bubbles: true, cancelable: true });
    one('.msg a:not(.product)').dispatchEvent(event);

    expect(event.defaultPrevented).toBe(false);
  });

  it('uses the wording it is given', async () => {
    fakeAssistant();
    await show({ text: { placeholder: 'Type here', send: 'Go', cart: 'Bag', cartTitle: 'Your bag', footer: '' } });

    expect(textBox().placeholder).toBe('Type here');
    expect(button(/^go$/i)).toBeDefined();
    expect(pill().textContent).toBe('Bag');
    await click(pill());
    expect(drawer()!.textContent).toContain('Your bag');
    expect(container.querySelector('.sa-footer')).toBeNull();
  });

  it('draws products with the card it is given', async () => {
    fakeAssistant({ messages: [toolMessage('search_products', SEARCH)] });
    await show({
      components: {
        ProductCard: ({ product, price }) => createElement('p', { className: 'mine' }, product.title, price),
      },
    });

    expect(container.querySelectorAll('.mine')).toHaveLength(SEARCH.products.length);
    expect(container.querySelector('.product-card')).toBeNull();
  });

  it('lets the layout it is given close the drawer', async () => {
    fakeAssistant();
    await show({
      components: {
        Layout: ({ className, cartButton, drawer, cartOpen, closeCart }) =>
          createElement(
            'main',
            { className },
            cartButton,
            drawer,
            cartOpen && createElement('button', { onClick: closeCart }, 'Dismiss'),
          ),
      },
    });
    await click(pill());
    await click(button(/^dismiss$/i));

    expect(drawer()).toBeNull();
  });
});
