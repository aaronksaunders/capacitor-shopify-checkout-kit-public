/**
 * Render tests for the variant picker, the automatic picker and quick add. The expectations come from
 * the web demo's e2e flow 8 (swatch changes the photo, price and legends follow the selection, add to
 * cart uses that exact variant) and its demo video (inline picker, quick add). The page is a fake
 * `OptionsContext` and the server calls are mocked. The cards are real products, built from the
 * server's recorded catalog responses.
 *
 * Run: npx vitest run src/assistant/ui/components/OptionsCard.test.tsx (in demo-app).
 */
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { formatMoney } from '../../../react/money.js';
import harnessJson from '../__fixtures__/options-harness.json';
import snowboardJson from '../__fixtures__/options-snowboard.json';
import { OptionsContext } from '../../../react/context.js';
import type { AddResult, CartAdd, OptionsContextValue } from '../../../react/context.js';
import { optionsCard } from '../../../react/shared/tools.js';
import type { OptionsCard as OptionsCardData } from '../../../react/shared/tools.js';
import {
  AutoOptionsCard,
  OptionsCard,
  asOptionsCard,
  useAddItem,
  useQuickAdd,
} from '../../../react/components/OptionsCard.js';
import type { QuickAddResult } from '../../../react/components/OptionsCard.js';

/** The mocked server call. */
const api = vi.hoisted(() => ({ loadOptionsCard: vi.fn() }));
vi.mock('../../../react/api.js', () => api);

/** A dog harness with two options, colour swatches and a sold-out size (Oxford / XS). */
const harness = optionsCard.parse(harnessJson);
/** A snowboard with a single variant and nothing to choose. */
const snowboard = optionsCard.parse(snowboardJson);
/** The snowboard with a second product offered as another colour. */
const withSibling: OptionsCardData = {
  ...snowboard,
  siblings: {
    label: 'Color/Style',
    items: [
      { productId: snowboard.productId, handle: snowboard.handle, label: 'Hidden', image: null, available: true },
      { productId: 2, handle: 'red-snowboard', label: 'Red', image: null, available: true },
    ],
  },
};

/** The page's cart add function; each test may change its answer. */
const addItem = vi.fn<(item: CartAdd) => Promise<AddResult>>();
/** Where the current test renders. */
let container: HTMLDivElement;
/** The React root of the current test. */
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  addItem.mockReset().mockResolvedValue({ added: true, cartItemCount: 1 });
  api.loadOptionsCard.mockReset();
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});

afterEach(() => {
  act(() => root.unmount());
  container.remove();
  vi.useRealTimers();
});

/** Where the cards load from; the loader is mocked, so it is never contacted. */
const SERVER = {
  endpoint: 'https://chat.example/api/chat',
  storeDomain: 'shop.example.com',
  getSessionToken: async () => 't',
};

/** Renders `node` inside the page's context; `context` overrides parts of it. */
async function render(node: ReactNode, context: Partial<OptionsContextValue> = {}) {
  const value: OptionsContextValue = {
    store: 'shop.example.com',
    server: SERVER,
    currency: 'USD',
    addItem,
    ...context,
  };
  await act(async () => root.render(createElement(OptionsContext.Provider, { value }, node)));
}

/** The first element matching `selector`; fails the test when there is none. */
function find<T extends Element = HTMLElement>(selector: string): T {
  const element = container.querySelector<T>(selector);
  if (!element) throw new Error(`nothing matches ${selector}`);
  return element;
}

/** The option or sibling button whose title is `title`. */
const option = (title: string) => find<HTMLButtonElement>(`.opt-btn[title="${title}"]`);
/** The Add to cart button. */
const addButton = () => find<HTMLButtonElement>('.opt-add');
/** The selected values as the legends show them. */
const legends = () => [...container.querySelectorAll('.opt-group legend strong')].map((e) => e.textContent);
/** The error lines under the card. */
const errors = () => [...container.querySelectorAll('.opt-error')].map((e) => e.textContent);
/** Clicks `element` and lets what follows settle. */
const click = (element: HTMLElement) => act(async () => element.click());
/** US dollars in the device locale, as the app formats them. */
const usd = (amount: string) => formatMoney({ amount, currencyCode: 'USD' });

describe('asOptionsCard', () => {
  it('accepts a card and rejects anything else', () => {
    expect(asOptionsCard(harnessJson)).toEqual(harness);
    expect(asOptionsCard({ title: 'no' })).toBeUndefined();
  });
});

describe('OptionsCard', () => {
  it('renders nothing outside the page context', async () => {
    await act(async () => root.render(createElement(OptionsCard, { initial: harness })));
    expect(container.innerHTML).toBe('');
  });

  it('shows the product with its selection, price, compare-at price and stock', async () => {
    await render(createElement(OptionsCard, { initial: harness }));
    expect(find('.options-card').getAttribute('data-handle')).toBe(harness.handle);
    expect(find<HTMLAnchorElement>('a.opt-title').href).toBe(harness.url);
    expect(legends()).toEqual(['Oxford', 'S']);
    expect(find('.opt-price-now').textContent).toBe(usd('38.40'));
    expect(find('.opt-price s').textContent).toBe(usd('48.00'));
    expect(find('.opt-stock').textContent).toBe('In stock');
  });

  it('shows bare amounts when the currency is not known', async () => {
    await render(createElement(OptionsCard, { initial: harness }), { currency: undefined });
    expect(find('.opt-price-now').textContent).toBe('38.40');
    expect(find('.opt-price s').textContent).toBe('48.00');
  });

  it('changes the photo and the selection when another swatch is clicked', async () => {
    await render(createElement(OptionsCard, { initial: harness }));
    const before = find<HTMLImageElement>('.opt-img').src;
    await click(option('Cocoa'));
    expect(find<HTMLImageElement>('.opt-img').src).not.toBe(before);
    expect(find<HTMLImageElement>('.opt-img').src).toContain('Cocoa');
    expect(find<HTMLImageElement>('.opt-img').src).toContain('width=480');
    expect(legends()).toEqual(['Cocoa', 'S']);
  });

  it('shows the price of the selected variant', async () => {
    const dearer = {
      ...harness,
      variants: harness.variants.map((v) => (v.options[1] === 'M' ? { ...v, price: '41.00' } : v)),
    };
    await render(createElement(OptionsCard, { initial: dearer }));
    await click(option('M'));
    expect(find('.opt-price-now').textContent).toBe(usd('41.00'));
  });

  it('disables a sold-out value', async () => {
    await render(createElement(OptionsCard, { initial: harness }));
    expect(option('XS (sold out)').disabled).toBe(true);
    expect(option('M').disabled).toBe(false);
  });

  it('says how few are left', async () => {
    const low = { ...harness, variants: harness.variants.map((v) => ({ ...v, lowStock: 3 })) };
    await render(createElement(OptionsCard, { initial: low }));
    expect(find('.opt-stock').textContent).toBe('Only 3 left');
  });

  it('adds the selected variant with its name, price, photo and handle', async () => {
    await render(createElement(OptionsCard, { initial: harness }));
    await click(option('Cocoa'));
    await click(addButton());
    const cocoa = harness.variants.find((v) => v.options.join() === 'Cocoa,S')!;
    expect(addItem).toHaveBeenCalledExactlyOnceWith({
      variantId: cocoa.id,
      quantity: 1,
      title: 'Cushioned Dog Harness - Cocoa / S',
      price: '38.40',
      image: cocoa.image,
      handle: 'cushioned-dog-harness',
    });
  });

  it('says Adding… until the cart answers, then Added ✓ for 1.5 seconds', async () => {
    vi.useFakeTimers();
    /** Resolves the pending add. */
    let answer: (result: AddResult) => void = () => {};
    addItem.mockReturnValue(new Promise<AddResult>((resolve) => (answer = resolve)));
    await render(createElement(OptionsCard, { initial: harness }));
    await click(addButton());
    expect(addButton().textContent).toBe('Adding…');
    expect(addButton().disabled).toBe(true);
    await click(addButton());
    expect(addItem).toHaveBeenCalledTimes(1);
    await act(async () => answer({ added: true, cartItemCount: 1 }));
    expect(addButton().textContent).toBe('Added ✓');
    await act(async () => vi.advanceTimersByTime(1500));
    expect(addButton().textContent).toBe('Add to cart');
  });

  it.each([
    ['soldout', 'Sold out'],
    ['error', "Couldn't add that item"],
  ] as const)('says why when the add result is %s, and never that it was added', async (reason, text) => {
    addItem.mockResolvedValue({ added: false, reason });
    await render(createElement(OptionsCard, { initial: harness }));
    await click(addButton());
    expect(errors()).toEqual([text]);
    expect(addButton().textContent).toBe('Add to cart');
    expect(addButton().disabled).toBe(false);
  });

  it('treats a rejected add as an error', async () => {
    addItem.mockRejectedValue(new Error('boom'));
    await render(createElement(OptionsCard, { initial: harness }));
    await click(addButton());
    expect(errors()).toEqual(["Couldn't add that item"]);
    expect(addButton().textContent).toBe('Add to cart');
  });

  it('drops the add error when the shopper picks something else', async () => {
    addItem.mockResolvedValue({ added: false, reason: 'soldout' });
    await render(createElement(OptionsCard, { initial: harness }));
    await click(addButton());
    await click(option('M'));
    expect(errors()).toEqual([]);
  });

  it("loads a sibling's card when it is chosen", async () => {
    api.loadOptionsCard.mockResolvedValue({ card: { ...harness, handle: 'red-snowboard' } });
    await render(createElement(OptionsCard, { initial: withSibling }));
    await click(option('Red'));
    expect(api.loadOptionsCard).toHaveBeenCalledWith(
      { data: { store: 'shop.example.com', handle: 'red-snowboard' } },
      SERVER,
    );
    expect(find('.options-card').getAttribute('data-handle')).toBe('red-snowboard');
    expect(legends()).toEqual(['Oxford', 'S']);
  });

  it("shows the server's message when a sibling cannot be loaded", async () => {
    api.loadOptionsCard.mockResolvedValue({ error: 'The store took too long to answer.' });
    await render(createElement(OptionsCard, { initial: withSibling }));
    await click(option('Red'));
    expect(errors()).toEqual(['The store took too long to answer.']);
    expect(find('.options-card').getAttribute('data-handle')).toBe(snowboard.handle);
  });

  it("shows plain words, not the code 'unavailable', when there is no usable answer", async () => {
    api.loadOptionsCard.mockResolvedValue({ error: 'unavailable' });
    await render(createElement(OptionsCard, { initial: withSibling }));
    await click(option('Red'));
    expect(errors()).toEqual(["Couldn't load that option. Try again."]);
  });
});

describe('AutoOptionsCard', () => {
  it('loads the card for the handle', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: harness });
    await render(createElement(AutoOptionsCard, { handle: harness.handle }));
    expect(api.loadOptionsCard).toHaveBeenCalledWith(
      { data: { store: 'shop.example.com', handle: harness.handle } },
      SERVER,
    );
    expect(find('.options-card').getAttribute('data-handle')).toBe(harness.handle);
  });

  it('renders nothing for a product with nothing to choose', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: snowboard });
    await render(createElement(AutoOptionsCard, { handle: snowboard.handle }));
    expect(container.innerHTML).toBe('');
  });

  it('shows it anyway with `always`', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: snowboard });
    await render(createElement(AutoOptionsCard, { handle: snowboard.handle, always: true }));
    expect(find('.opt-price-now').textContent).toBe(usd('749.95'));
  });

  it('shows a product whose only choice is a sibling', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: withSibling });
    await render(createElement(AutoOptionsCard, { handle: snowboard.handle }));
    expect(option('Red')).toBeTruthy();
  });

  it('shows a card it is given without loading it again', async () => {
    await render(createElement(AutoOptionsCard, { handle: harness.handle, always: true, initial: harness }));
    expect(find('.options-card').getAttribute('data-handle')).toBe(harness.handle);
    expect(api.loadOptionsCard).not.toHaveBeenCalled();
  });

  it('renders nothing on an error', async () => {
    api.loadOptionsCard.mockResolvedValue({ error: 'unavailable' });
    await render(createElement(AutoOptionsCard, { handle: snowboard.handle, always: true }));
    expect(container.innerHTML).toBe('');
  });
});

describe('useQuickAdd', () => {
  /** Runs one quick add of `handle` inside the page context and returns its result. */
  async function quickAdd(handle: string): Promise<QuickAddResult> {
    let run: ReturnType<typeof useQuickAdd> | undefined;
    /** Hands the hook's function to the test. */
    function Probe() {
      run = useQuickAdd();
      return null;
    }
    await render(createElement(Probe));
    return run!(handle);
  }

  it('adds a single-variant product straight away', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: snowboard });
    expect(await quickAdd(snowboard.handle)).toBe('added');
    expect(addItem).toHaveBeenCalledExactlyOnceWith({
      variantId: snowboard.variants[0].id,
      quantity: 1,
      title: 'The Hidden Snowboard',
      price: '749.95',
      image: snowboard.image,
      handle: snowboard.handle,
    });
  });

  it('hands back the loaded card of a product with a choice to make, without adding', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: harness });
    expect(await quickAdd(harness.handle)).toEqual({ choose: harness });
    expect(addItem).not.toHaveBeenCalled();
  });

  it.each([
    ['soldout', { ...harness, variants: harness.variants.map((v) => ({ ...v, available: false })) }],
    ['soldout', { ...snowboard, variants: [{ ...snowboard.variants[0], available: false }] }],
  ] as const)('answers %s without adding', async (result, card) => {
    api.loadOptionsCard.mockResolvedValue({ card });
    expect(await quickAdd(card.handle)).toBe(result);
    expect(addItem).not.toHaveBeenCalled();
  });

  it('answers error when the card cannot be loaded', async () => {
    api.loadOptionsCard.mockResolvedValue({ error: 'unavailable' });
    expect(await quickAdd('x')).toBe('error');
    expect(addItem).not.toHaveBeenCalled();
  });

  it.each(['soldout', 'error'] as const)('answers %s when the cart says so', async (reason) => {
    api.loadOptionsCard.mockResolvedValue({ card: snowboard });
    addItem.mockResolvedValue({ added: false, reason });
    expect(await quickAdd(snowboard.handle)).toBe(reason);
  });

  it('answers error when the add rejects', async () => {
    api.loadOptionsCard.mockResolvedValue({ card: snowboard });
    addItem.mockRejectedValue(new Error('boom'));
    expect(await quickAdd(snowboard.handle)).toBe('error');
  });
});

describe('useAddItem', () => {
  it("is the page's add function", async () => {
    let add: unknown;
    /** Hands the hook's value to the test. */
    function Probe() {
      add = useAddItem();
      return null;
    }
    await render(createElement(Probe));
    expect(add).toBe(addItem);
  });
});
