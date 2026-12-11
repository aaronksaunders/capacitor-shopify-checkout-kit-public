/**
 * Render tests for the chat thread: message bubbles, the cards each tool result becomes, the activity
 * chips and placeholders, the welcome shelf and the product grid. The expectations come from the web
 * demo's e2e flows 1, 2, 3, 5 and 6 and its demo video, plus what the app adds: the cart is Shopify's,
 * so an add takes time and can fail, and a chip never claims what did not happen.
 *
 * `__fixtures__/thread-harness.json` holds a search, a product lookup and a variant card, built offline
 * by the server's own mappers from its recorded catalog response (docs/gates/phase-5-U5.md). The server
 * calls are mocked; the page is a fake `OptionsContext`.
 *
 * Run: npx vitest run src/assistant/ui/ChatThread.test.tsx (in demo-app).
 */
import type { UIMessage } from '@tanstack/ai-react';
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatMoney } from '../../react/money.js';
import bundleJson from './__fixtures__/bundle-harness.json';
import compareJson from './__fixtures__/compare-harnesses.json';
import optionsJson from './__fixtures__/options-harness.json';
import singleJson from './__fixtures__/options-snowboard.json';
import threadJson from './__fixtures__/thread-harness.json';
import type { Starter } from '../../react/api.js';
import { ChatThread, Welcome } from '../../react/ChatThread.js';
import type { BundleCartApi } from '../../react/components/BundleCard.js';
import { OptionsContext } from '../../react/context.js';
import type { AddResult, CartAdd } from '../../react/context.js';
import {
  comparisonOutput,
  optionsCard,
  searchProductsOutput,
  suggestBundleOutput,
  variantCard,
} from '../../react/shared/tools.js';

/** The mocked server call. */
const api = vi.hoisted(() => ({ loadOptionsCard: vi.fn() }));
vi.mock('../../react/api.js', () => api);

/** Three harnesses, as `search_products` sends them. */
const SEARCH = searchProductsOutput.parse(threadJson.search);
/** The first of them in Oxford / S, as `show_variant` sends it. */
const VARIANT = variantCard.parse(threadJson.variant);
/** The first of them, as `get_product_details` sends it. */
const DETAILS = threadJson.details;
/** The picker of that harness. */
const OPTIONS = optionsCard.parse(optionsJson);
/** A picker with a single variant and nothing to choose. */
const SINGLE = optionsCard.parse(singleJson);
/** A comparison of three harnesses. */
const COMPARISON = comparisonOutput.parse(compareJson);
/** A bundle of four lines. */
const BUNDLE = suggestBundleOutput.parse(bundleJson);
/** The three harnesses. */
const [FIRST, SECOND, THIRD] = SEARCH.products;

/** The welcome shelf's data. */
const STARTER: Starter = {
  label: 'Best sellers',
  products: SEARCH.products,
  productCount: 30,
  productCountCapped: true,
  categoryCount: 5,
  suggestions: [],
};

/** A part of a message. */
type Part = UIMessage['parts'][number];

/** Makes every message and tool call id unique. */
let nextId = 0;

/** An assistant message with the given parts. */
const assistant = (...parts: Part[]): UIMessage => ({ id: `m${nextId++}`, role: 'assistant', parts });
/** A user message. */
const user = (content = 'hi'): UIMessage => ({ id: `m${nextId++}`, role: 'user', parts: [{ type: 'text', content }] });
/** A text part. */
const text = (content: string): Part => ({ type: 'text', content });
/** A tool call part; `over` adds the output, input or state. */
const call = (name: string, over: Record<string, unknown> = {}): Part =>
  ({ type: 'tool-call', id: `call-${nextId++}`, name, arguments: '{}', state: 'input-complete', ...over }) as Part;
/** A finished tool call with its output on the call part. */
const done = (name: string, output: unknown, input?: unknown): Part => call(name, { output, input });
/** The result part of the call with id `toolCallId`. */
const result = (toolCallId: string, content: string, state: 'complete' | 'error' = 'complete'): Part => ({
  type: 'tool-result',
  toolCallId,
  content,
  state,
});

/** The page's cart add function; each test may change its answer. */
const addItem = vi.fn<(item: CartAdd) => Promise<AddResult>>();
/** `scrollIntoView`, which jsdom does not have. */
const scrollIntoView = vi.fn();
/** Where the current test renders. */
let container: HTMLDivElement;
/** The React root of the current test. */
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = scrollIntoView;
  scrollIntoView.mockReset();
  addItem.mockReset().mockResolvedValue({ added: true, cartItemCount: 1 });
  api.loadOptionsCard.mockReset().mockResolvedValue({ card: OPTIONS });
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** A cart with nothing in it whose adds all succeed. */
const emptyCart = (): BundleCartApi => ({
  inCart: new Set(),
  productsInCart: new Set(),
  addItems: vi.fn(async () => ({ failed: [] })),
});

/** Renders `node` inside the page's context. */
async function mount(node: ReactNode, currency: string | undefined = 'USD') {
  const server = {
    endpoint: 'https://chat.example/api/chat',
    storeDomain: 'pawpine.example.com',
    getSessionToken: async () => 't',
  };
  const value = { store: 'pawpine.example.com', server, currency, addItem };
  await act(async () => root.render(createElement(OptionsContext.Provider, { value }, node)));
}

/** What a test may set on the thread. */
interface ThreadOptions {
  /** A reply is being written. */
  isLoading?: boolean;
  /** The store's currency. */
  currency?: string;
  /** The bundle card's cart. */
  bundleCart?: BundleCartApi;
  /** The welcome shelf's data. */
  starter?: Starter | null;
}

/** Renders the thread with `messages`. */
async function thread(messages: UIMessage[], options: ThreadOptions = {}) {
  const currency = 'currency' in options ? options.currency : 'USD';
  await mount(
    createElement(ChatThread, {
      messages,
      isLoading: options.isLoading ?? false,
      currency,
      bundleCart: options.bundleCart ?? emptyCart(),
      domain: 'pawpine.example.com',
      starter: options.starter,
    }),
    currency,
  );
}

/** Every element matching `selector`. */
const all = <T extends Element = HTMLElement>(selector: string) => [...container.querySelectorAll<T>(selector)];
/** The first element matching `selector`; fails the test when there is none. */
function find<T extends Element = HTMLElement>(selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
}
/** The text of an element, with runs of white space as one space. */
const textOf = (element: Element) => (element.textContent ?? '').replace(/\s+/g, ' ').trim();
/** The chips as the shopper reads them, without their icons. */
const chips = () => all('.chip').map((c) => textOf(c).replace(/^[✓•] /, ''));
/** The titles of the product cards, in order. */
const cardTitles = () => all('.product-card .p-title').map(textOf);
/** The Add button of the `n`th product card. */
const addButton = (n = 0) => all<HTMLButtonElement>('.p-add')[n];
/** Clicks `element` and lets what follows settle. */
const click = (element: HTMLElement) => act(async () => element.click());
/** The typing indicator, if shown. */
const typing = () => container.querySelector('[aria-label="The assistant is replying"]');
/** US dollars in the device locale, as the app formats them. */
const usd = (amount: string) => formatMoney({ amount, currencyCode: 'USD' });

describe('messages', () => {
  it('shows user and assistant bubbles, with Markdown', async () => {
    await thread([user('Show me **harnesses**'), assistant(text('We have **two**.'))]);
    expect(textOf(find('.msg.user'))).toBe('Show me harnesses');
    expect(find('.msg.assistant strong').textContent).toBe('two');
  });

  it('draws no bubble for blank text', async () => {
    await thread([assistant(text('  \n'))]);
    expect(all('.msg')).toHaveLength(0);
  });

  it('leaves out reply text that only lists the products shown as cards', async () => {
    const listing = `Here are some harnesses:\n- **${FIRST.title}** - soft\n- **${SECOND.title}** - light`;
    await thread([user(), assistant(done('search_products', SEARCH)), assistant(text(listing))]);
    expect(textOf(find('.msg.assistant'))).toBe('Here are some harnesses.');
  });

  it("keeps the shopper's own list", async () => {
    await thread([user(`- ${FIRST.title}`), assistant(done('search_products', SEARCH))]);
    expect(textOf(find('.msg.user'))).toBe(FIRST.title);
  });
});

describe('product cards from tool results', () => {
  it('shows a search as cards that link to the products', async () => {
    await thread([user(), assistant(done('search_products', SEARCH))]);
    expect(all<HTMLAnchorElement>('a.product').map((a) => a.getAttribute('href'))).toEqual(
      SEARCH.products.map((p) => p.url),
    );
    expect(find('a.product img').getAttribute('src')).toBe(`${FIRST.image}&width=300`);
    expect(textOf(find('.p-price'))).toBe(`${usd(FIRST.price)}${usd(FIRST.compareAtPrice as string)}`);
    expect(find('.p-price s').textContent).toBe(usd(FIRST.compareAtPrice as string));
    expect(find('.p-store').getAttribute('target')).toBe('_blank');
    expect(find('.p-store').getAttribute('aria-label')).toBe(`View ${FIRST.title}`);
  });

  it('reads the result from its tool-result part', async () => {
    const search = call('search_products', { id: 'c1' });
    await thread([user(), assistant(search, result('c1', JSON.stringify(SEARCH)))]);
    expect(cardTitles()).toHaveLength(3);
  });

  it('shows bare amounts while the currency is unknown', async () => {
    await thread([user(), assistant(done('search_products', SEARCH))], { currency: undefined });
    expect(find('.p-price').textContent).toBe(`${FIRST.price}${FIRST.compareAtPrice}`);
  });

  it('marks a sold-out card and disables its button', async () => {
    await thread([user(), assistant(done('search_products', { products: [{ ...FIRST, available: false }] }))]);
    expect(textOf(find('a.product .muted'))).toBe('Sold out');
    expect(addButton().textContent).toBe('Sold out');
    expect(addButton().disabled).toBe(true);
  });

  it('says so when nothing matched', async () => {
    await thread([user(), assistant(done('search_products', { products: [] }))]);
    expect(chips()).toEqual(['No matching products found']);
  });

  it('shows only the asked-for variant when the reply has one', async () => {
    await thread([user(), assistant(done('search_products', SEARCH)), assistant(done('show_variant', VARIANT))]);
    expect(all('.product-card')).toHaveLength(1);
    expect(find('.p-variant').textContent).toBe('Oxford / S');
    expect(find('a.product').getAttribute('href')).toBe(VARIANT.url);
  });

  it('heads a category with its name', async () => {
    const category = { name: 'Walk', handle: 'walk', products: SEARCH.products };
    await thread([user(), assistant(done('browse_category', category))]);
    expect(find('.category-result').getAttribute('data-category')).toBe('walk');
    expect(textOf(find('.category-result .chip.done'))).toBe('✓ Showing Walk');
    expect(all('.category-result .product-card')).toHaveLength(3);
  });

  it('leaves out the search card of a product the reply shows in a picker', async () => {
    await thread([user(), assistant(done('search_products', SEARCH)), assistant(done('show_options', OPTIONS))]);
    expect(find('.options-card').getAttribute('data-handle')).toBe(OPTIONS.handle);
    expect(cardTitles()).toEqual([SECOND.title, THIRD.title]);
  });

  it('draws no grid at all when the picker covers every result', async () => {
    await thread([user(), assistant(done('search_products', { products: [FIRST] }), done('show_options', OPTIONS))]);
    expect(all('.product-grid')).toHaveLength(0);
    expect(chips()).toEqual([]);
  });

  it('shows a comparison table', async () => {
    await thread([user(), assistant(done('compare_products', COMPARISON))]);
    expect(find('.compare').getAttribute('data-compare-count')).toBe('3');
  });

  it('gives the bundle card the page cart', async () => {
    const failed = [{ variantId: BUNDLE.items[0].variantId, reason: 'error' as const }];
    const cart: BundleCartApi = { ...emptyCart(), addItems: vi.fn(async () => ({ failed })) };
    await thread([user(), assistant(done('suggest_bundle', BUNDLE))], { bundleCart: cart });
    await click(find('.b-add'));
    expect(cart.addItems).toHaveBeenCalledWith([BUNDLE.main, ...BUNDLE.items]);
    expect(find('.b-add').textContent).toBe('Try again');
  });
});

describe('automatic picker', () => {
  it('shows one for a product lookup that has no card of its own', async () => {
    const lookup = done('get_product_details', DETAILS, { handle: FIRST.handle });
    await thread([user(), assistant(lookup)]);
    expect(chips()).toEqual(['Checked product details: cushioned dog harness']);
    expect(find('.options-card').getAttribute('data-handle')).toBe(FIRST.handle);
    expect(api.loadOptionsCard).toHaveBeenCalledWith(
      { data: { store: 'pawpine.example.com', handle: FIRST.handle } },
      expect.anything(),
    );
  });

  it("shows it for the message's last lookup only", async () => {
    await thread([
      user(),
      assistant(done('get_product_details', { handle: SECOND.handle }), done('get_product_details', DETAILS)),
    ]);
    expect(api.loadOptionsCard).toHaveBeenCalledTimes(1);
    expect(all('.options-card')).toHaveLength(1);
  });

  it('shows none when the reply already has a card', async () => {
    await thread([user(), assistant(done('get_product_details', DETAILS)), assistant(done('show_options', OPTIONS))]);
    expect(all('.options-card')).toHaveLength(1);
    expect(api.loadOptionsCard).not.toHaveBeenCalled();
  });
});

describe('activity chips', () => {
  it('names the policy lookup', async () => {
    const ask = done('ask_business', { answer: '30 days', links: [] }, { query: 'What is the return policy?' });
    await thread([user(), assistant(ask)]);
    expect(chips()).toEqual(['Checked store policies: “What is the return policy?”']);
    expect(find('.chip').className).toBe('chip done');
  });

  it('counts the products of a comparison that has no table to show', async () => {
    const compare = call('compare_products', { state: 'complete', input: { products: [{}, {}] } });
    await thread([user(), assistant(compare)]);
    expect(chips()).toEqual(['Compared 2 products']);
  });

  it.each([
    ['search_products', '.skeleton.products'],
    ['show_options', '.skeleton.skeleton-card'],
  ])('holds the place of a running %s with a skeleton', async (name, skeleton) => {
    await thread([user(), assistant(call(name))], { isLoading: true });
    expect(find('.chip').className).toBe('chip running');
    expect(find(skeleton).getAttribute('aria-hidden')).toBe('true');
  });

  it('shows a dot, and no skeleton, for a step of a stopped reply', async () => {
    await thread([user(), assistant(call('search_products', { input: { query: 'harness' } }))]);
    expect(textOf(find('.chip'))).toBe('• Searching the catalog for “harness”…');
    expect(all('.skeleton')).toHaveLength(0);
  });

  it('does not restart an earlier unfinished step when the next reply runs', async () => {
    await thread([user(), assistant(call('search_products')), user()], { isLoading: true });
    expect(find('.chip').className.trim()).toBe('chip');
    expect(all('.skeleton')).toHaveLength(0);
  });

  it('says what was added', async () => {
    const add = done('add_to_cart', { added: true, cartItemCount: 1 }, { title: 'Trail Harness' });
    await thread([user(), assistant(add)]);
    expect(textOf(find('.chip.done'))).toBe('✓ Added to cart: Trail Harness');
  });

  it('shows a running add as running', async () => {
    await thread([user(), assistant(call('add_to_cart', { input: { title: 'Trail Harness' } }))], { isLoading: true });
    expect(find('.chip').className).toBe('chip running');
    expect(chips()).toEqual(['Adding to cart: Trail Harness…']);
  });

  it('never ticks off an item that was not added', async () => {
    const add = done('add_to_cart', { added: false, cartItemCount: 0 }, { title: 'Trail Harness' });
    await thread([user(), assistant(add)]);
    expect(textOf(find('.chip'))).toBe("• Couldn't add that item");
    expect(all('.chip.done')).toHaveLength(0);
  });

  it('says checkout opened, never anything about an order', async () => {
    await thread([user(), assistant(done('checkout', { opened: true }, {}))]);
    expect(textOf(find('.chip.done'))).toBe('✓ Checkout opened');
    expect(container.textContent).not.toMatch(/order/i);
  });

  it.each([
    [{ opened: false, reason: 'empty_cart' }, 'Your cart is empty'],
    [{ opened: false, reason: 'already_open' }, 'Checkout is already open'],
    [{ opened: false }, "Couldn't open checkout"],
  ])('does not tick off a checkout that answered %j', async (output, words) => {
    await thread([user(), assistant(done('checkout', output, {}))]);
    expect(textOf(find('.chip'))).toBe(`• ${words}`);
    expect(all('.chip.done')).toHaveLength(0);
  });

  it.each(['add_to_cart', 'checkout'])('reads an unreadable %s result as a failure', async (name) => {
    await thread([user(), assistant(call(name, { id: 'c1' }), result('c1', 'not json'))]);
    expect(all('.chip.done')).toHaveLength(0);
    expect(chips()[0]).toMatch(/^Couldn't/);
  });

  it.each([
    ['add_to_cart', "Couldn't add that item"],
    ['checkout', "Couldn't open checkout"],
    ['search_products', "Couldn't look that up"],
  ])('shows a failed %s call as failed, without its error text', async (name, words) => {
    const failed = call(name, { state: 'error', output: { error: 'boom 500' }, input: { title: 'X', query: 'x' } });
    await thread([user(), assistant(failed)], { isLoading: true });
    expect(textOf(find('.chip'))).toBe(`• ${words}`);
    expect(all('.skeleton, .chip.done, .chip.running')).toHaveLength(0);
    expect(container.textContent).not.toContain('boom');
  });

  it('takes the failure from the result part too', async () => {
    await thread([user(), assistant(call('checkout', { id: 'c1' }), result('c1', '{"opened":true}', 'error'))]);
    expect(chips()).toEqual(["Couldn't open checkout"]);
  });

  it('shows no card for a failed call, even with a card-shaped output', async () => {
    await thread([user(), assistant(call('search_products', { state: 'error', output: SEARCH }))]);
    expect(all('.product-card')).toHaveLength(0);
    expect(chips()).toEqual(["Couldn't look that up"]);
  });
});

describe('typing indicator', () => {
  it('shows "Thinking…" while nothing has been written yet', async () => {
    await thread([user()], { isLoading: true });
    expect(textOf(typing() as Element)).toBe('Thinking…');
    expect(typing()?.getAttribute('role')).toBe('status');
  });

  it('leaves once the reply text streams', async () => {
    await thread([user(), assistant(text('Sure'))], { isLoading: true });
    expect(typing()).toBeNull();
  });

  it('is not there when no reply is being written', async () => {
    await thread([user()]);
    expect(typing()).toBeNull();
  });
});

describe('Welcome', () => {
  /** Renders the shelf on its own. */
  const welcome = (starter: Starter | null | undefined) =>
    mount(createElement(Welcome, { domain: 'pawpine.example.com', starter, currency: 'USD' }));

  it('says what it is reading over four placeholder tiles', async () => {
    await welcome(undefined);
    expect(find('.welcome.loading').getAttribute('aria-busy')).toBe('true');
    expect(chips()).toEqual(['Reading pawpine.example.com’s catalog…']);
    expect(all('.sk-tile')).toHaveLength(4);
  });

  it('says what it read, then shows the shelf as one row', async () => {
    await welcome(STARTER);
    expect(find('[data-testid="welcome-shelf"]').getAttribute('aria-label')).toBe('Best sellers');
    expect(chips()).toEqual(['Read 30+ products · 5 categories from pawpine.example.com']);
    expect(find('.shelf-title').textContent).toBe('Best sellers');
    expect(all('.products.row .product-card')).toHaveLength(3);
  });

  it('leaves out the plus and the categories when there are none to mention', async () => {
    await welcome({ ...STARTER, productCount: 3, productCountCapped: false, categoryCount: 0 });
    expect(chips()).toEqual(['Read 3 products from pawpine.example.com']);
  });

  it.each([null, { ...STARTER, products: [] }])('shows nothing without products', async (starter) => {
    await welcome(starter);
    expect(container.innerHTML).toBe('');
  });

  it('belongs to the empty thread only', async () => {
    await thread([], { starter: STARTER });
    expect(all('[data-testid="welcome-shelf"]')).toHaveLength(1);
    await thread([user()], { starter: STARTER });
    expect(all('.welcome')).toHaveLength(0);
  });
});

describe('product grid', () => {
  /** A thread with one search result. */
  const search = () => thread([user(), assistant(done('search_products', SEARCH))]);
  /** A thread with the variant card. */
  const variant = () => thread([user(), assistant(done('show_variant', VARIANT))]);

  it('opens and closes the picker under the grid when a card is tapped', async () => {
    await search();
    await click(find('a.product'));
    expect(find('.inline-picker .options-card').getAttribute('data-handle')).toBe(FIRST.handle);
    expect(find('.product-card').className).toBe('product-card open');
    expect(scrollIntoView).toHaveBeenCalledWith({ behavior: 'smooth', block: 'nearest' });
    await click(find('a.product'));
    expect(all('.inline-picker')).toHaveLength(0);
  });

  it('scrolls to the picker again once its card has arrived', async () => {
    // On a phone the empty box is on screen and the card that fills it is not: seen on the simulator.
    let arrive!: (answer: unknown) => void;
    api.loadOptionsCard.mockReturnValue(new Promise((resolve) => (arrive = resolve)));
    /** For each scroll, whether the scrolled element already held the card. */
    const filled: boolean[] = [];
    scrollIntoView.mockImplementation(function (this: Element) {
      filled.push(this.querySelector('.options-card') !== null);
    });
    await search();
    await click(find('a.product'));
    expect(filled).not.toContain(true);
    await act(async () => arrive({ card: OPTIONS }));
    expect(filled.at(-1)).toBe(true);
  });

  it('opens a picker even for a product with nothing to choose', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: SINGLE });
    await search();
    await click(find('a.product'));
    expect(all('.inline-picker .options-card')).toHaveLength(1);
  });

  it('leaves a modified click to the link', async () => {
    await search();
    const event = new MouseEvent('click', { bubbles: true, cancelable: true, metaKey: true });
    await act(async () => void find('a.product').dispatchEvent(event));
    expect(event.defaultPrevented).toBe(false);
    expect(all('.inline-picker')).toHaveLength(0);
  });

  it('adds the exact variant of a variant card, and says so only once the cart has it', async () => {
    /** Settles the pending add. */
    let answer: (result: AddResult) => void = () => {};
    addItem.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    await variant();
    await click(addButton());
    expect(addItem).toHaveBeenCalledWith({
      variantId: VARIANT.variantId,
      quantity: 1,
      title: `${VARIANT.title} - Oxford / S`,
      price: VARIANT.price,
      image: VARIANT.image,
      handle: VARIANT.handle,
    });
    expect(addButton().textContent).toBe('Adding…');
    expect(addButton().disabled).toBe(true);
    await act(async () => answer({ added: true, cartItemCount: 1 }));
    expect(addButton().textContent).toBe('Added ✓');
    expect(api.loadOptionsCard).not.toHaveBeenCalled();
  });

  it.each([
    ['soldout', 'Sold out', true],
    ['error', 'Try again', false],
  ] as const)('does not say a variant was added when the cart answers %s', async (reason, label, disabled) => {
    addItem.mockResolvedValue({ added: false, reason });
    await variant();
    await click(addButton());
    expect(addButton().textContent).toBe(label);
    expect(addButton().disabled).toBe(disabled);
  });

  it('offers a retry when adding a variant throws', async () => {
    addItem.mockRejectedValue(new Error('offline'));
    await variant();
    await click(addButton());
    expect(addButton().textContent).toBe('Try again');
  });

  it('adds a product with a single variant straight from its card', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: SINGLE });
    await search();
    await click(addButton());
    expect(addItem).toHaveBeenCalledWith(expect.objectContaining({ variantId: SINGLE.variants[0].id }));
    expect(addButton().textContent).toBe('Added ✓');
    expect(all('.inline-picker')).toHaveLength(0);
  });

  it('opens the picker when there is something to choose first', async () => {
    await search();
    await click(addButton(1));
    expect(all('.inline-picker .options-card')).toHaveLength(1);
    expect(api.loadOptionsCard).toHaveBeenCalledOnce();
    expect(addItem).not.toHaveBeenCalled();
    expect(addButton(1).textContent).toBe('Add to cart');
  });

  it('offers a retry when the product cannot be loaded', async () => {
    api.loadOptionsCard.mockResolvedValue({ error: 'unavailable' });
    await search();
    await click(addButton());
    expect(addButton().textContent).toBe('Try again');
    expect(addButton().className).toBe('p-add error');
  });
});
