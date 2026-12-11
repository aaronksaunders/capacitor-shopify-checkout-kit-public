/**
 * Render tests for the "Complete the order" card, taken from the web demo's `e2e/bundle.spec.ts`, plus
 * what the app adds: adding is asynchronous against a real cart, so the card must not say "Added" until
 * it was, and must offer a retry when a line fails.
 *
 * `../__fixtures__/bundle-harness.json` was built offline by the server's `suggestBundle`
 * (docs/gates/phase-5-U4b.md).
 *
 * Run: npx vitest run src/assistant/ui/components/BundleCard.test.tsx (in demo-app).
 */
import { act, createElement } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import fixture from '../__fixtures__/bundle-harness.json';
import { suggestBundleOutput } from '../../../react/shared/tools.js';
import type { BundleLine, SuggestBundleOutput } from '../../../react/shared/tools.js';

import { BundleCard } from '../../../react/components/BundleCard.js';
import type { BundleAddResult, BundleCartApi } from '../../../react/components/BundleCard.js';

/** Four lines, all in stock: the harness (36.00), a leash (36.00), a carrier (6.75) and a tag (12.50). */
const BUNDLE = suggestBundleOutput.parse(fixture);
/** The harness's line. */
const MAIN = BUNDLE.main as BundleLine;
/** The related lines. */
const [LEASH, CARRIER, TAG] = BUNDLE.items;

/** The element the card is rendered into. */
let host: HTMLDivElement;
/** The React root on `host`. */
let root: Root;

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  host = document.body.appendChild(document.createElement('div'));
  root = createRoot(host);
});

afterEach(async () => {
  await act(async () => root.unmount());
  host.remove();
});

/** A cart with nothing in it whose adds all succeed, with `over` on top. */
function cartApi(over: Partial<BundleCartApi> = {}): BundleCartApi {
  return {
    inCart: new Set(),
    productsInCart: new Set(),
    addItems: vi.fn(async () => ({ failed: [] })),
    ...over,
  };
}

/** An `addItems` that answers that these lines did not go in, and why. */
function failing(...lines: [BundleLine, BundleAddResult['failed'][number]['reason']][]) {
  return vi.fn(async () => ({ failed: lines.map(([l, reason]) => ({ variantId: l.variantId, reason })) }));
}

/** Renders (or re-renders, keeping the card's state) the card. */
async function render(cart = cartApi(), bundle: SuggestBundleOutput = BUNDLE, currency: string | undefined = 'USD') {
  await act(async () => root.render(createElement(BundleCard, { bundle, currency, cart })));
}

/** The checkboxes, in line order. */
const boxes = () => [...host.querySelectorAll<HTMLInputElement>('input[type="checkbox"]')];
/** The card's one button. */
const addButton = () => host.querySelector<HTMLButtonElement>('button.b-add') as HTMLButtonElement;
/** The text of the running total. */
const total = () => host.querySelector('[data-testid="bundle-total"]')?.textContent;
/** The `n`th line of the card. */
const line = (n: number) => host.querySelectorAll('li')[n];
/** Clicks an element and lets what follows settle. */
const click = (element: HTMLElement) => act(async () => element.click());
/** `amount` in US dollars, in this machine's locale. */
const usd = (amount: number) => new Intl.NumberFormat(undefined, { style: 'currency', currency: 'USD' }).format(amount);

describe('BundleCard', () => {
  it('shows the main item and the related items, all checked', async () => {
    await render();
    const card = host.querySelector('section[aria-label="Complete the order"]');
    expect(card?.getAttribute('data-bundle-source')).toBe('recommendations');
    expect(card?.querySelector('h3')?.textContent).toBe('Complete the order');
    expect(boxes().map((b) => Number(b.dataset.variantId))).toEqual(
      [MAIN, LEASH, CARRIER, TAG].map((l) => l.variantId),
    );
    expect(boxes().every((b) => b.checked && !b.disabled)).toBe(true);
    expect(line(0).querySelector('.b-tag')?.textContent).toBe('This item');
    expect(line(1).querySelector('.b-price s')?.textContent).toBe(usd(48));
    expect(line(1).querySelector('img')?.getAttribute('src')).toBe(`${LEASH.image}?width=160`);
    expect(total()).toBe(usd(91.25));
  });

  it('starts a sold-out item unchecked and locked, and leaves it out of the total', async () => {
    await render(cartApi(), { ...BUNDLE, items: [LEASH, { ...CARRIER, available: false }, TAG] });
    expect(boxes().map((b) => [b.checked, b.disabled])).toEqual([
      [true, false],
      [true, false],
      [false, true],
      [true, false],
    ]);
    expect(line(2).textContent).toContain('Sold out');
    expect(total()).toBe(usd(84.5));
  });

  it('drops the total by the price of an unchecked line and does not add it', async () => {
    const cart = cartApi();
    await render(cart);
    await click(boxes()[3]);
    expect(total()).toBe(usd(78.75));
    await click(addButton());
    expect(cart.addItems).toHaveBeenCalledExactlyOnceWith([MAIN, LEASH, CARRIER]);
  });

  it('adds only the checked lines that are not already in the cart', async () => {
    const cart = cartApi({ inCart: new Set([LEASH.variantId]) });
    await render(cart);
    await click(boxes()[2]);
    await click(addButton());
    expect(cart.addItems).toHaveBeenCalledExactlyOnceWith([MAIN, TAG]);
  });

  it('treats the main item as owned in another variant, and hides this variant title', async () => {
    const cart = cartApi({ productsInCart: new Set([MAIN.handle]) });
    await render(cart);
    expect(line(0).querySelector('.b-tag')?.textContent).toBe('In your cart');
    expect(line(0).querySelector('.b-variant')).toBeNull();
    await click(addButton());
    expect(cart.addItems).toHaveBeenCalledExactlyOnceWith([LEASH, CARRIER, TAG]);
  });

  it('keeps the variant title when that exact variant is in the cart', async () => {
    await render(cartApi({ inCart: new Set([MAIN.variantId]), productsInCart: new Set([MAIN.handle]) }));
    expect(line(0).querySelector('.b-tag')?.textContent).toBe('In your cart');
    expect(line(0).querySelector('.b-variant')?.textContent).toBe('Bubblegum / M');
  });

  it('disables the button when every checked line is already in the cart', async () => {
    await render(cartApi({ inCart: new Set([MAIN, LEASH, CARRIER, TAG].map((l) => l.variantId)) }));
    expect(addButton().disabled).toBe(true);
    expect(addButton().textContent).toBe('Add all to cart');
  });

  it('renders nothing without related items or a main item', async () => {
    await render(cartApi(), { ...BUNDLE, items: [] });
    expect(host.innerHTML).toBe('');
    await render(cartApi(), { ...BUNDLE, main: null });
    expect(host.innerHTML).toBe('');
  });

  it('is headed "You might also like" for items from the same category', async () => {
    await render(cartApi(), { ...BUNDLE, source: 'category' });
    expect(host.querySelector('h3')?.textContent).toBe('You might also like');
  });

  it("shows bare amounts when the store's currency is not known", async () => {
    await act(async () =>
      root.render(createElement(BundleCard, { bundle: BUNDLE, currency: undefined, cart: cartApi() })),
    );
    expect(line(0).querySelector('.b-price')?.textContent).toBe('36.00');
    expect(total()).toBe('91.25');
  });

  it('says "Adding…", not "Added", until the cart has answered', async () => {
    /** Resolves the pending add. */
    let answer: (result: BundleAddResult) => void = () => {};
    const addItems = vi.fn(() => new Promise<BundleAddResult>((resolve) => (answer = resolve)));
    await render(cartApi({ addItems }));
    await click(addButton());
    expect(addButton().textContent).toBe('Adding…');
    expect(addButton().disabled).toBe(true);
    expect(boxes().every((b) => b.disabled)).toBe(true);
    await click(addButton());
    expect(addItems).toHaveBeenCalledOnce();

    await act(async () => answer({ failed: [] }));
    expect(addButton().textContent).toBe('Added to cart ✓');
    expect(addButton().disabled).toBe(true);
    expect(boxes().every((b) => b.disabled)).toBe(true);
  });

  it('offers "Try again" when a line fails, and retries only what is not in the cart', async () => {
    const first = cartApi({ addItems: failing([CARRIER, 'error']) });
    await render(first);
    await click(addButton());
    expect(addButton().textContent).toBe('Try again');
    expect(addButton().disabled).toBe(false);
    expect(boxes().every((b) => !b.disabled)).toBe(true);
    expect(host.textContent).not.toContain('Added');

    // The page's cart now holds the lines that did go in.
    const second = cartApi({ inCart: new Set([MAIN, LEASH, TAG].map((l) => l.variantId)) });
    await render(second);
    expect(line(0).querySelector('.b-tag')?.textContent).toBe('In your cart');
    await click(addButton());
    expect(second.addItems).toHaveBeenCalledExactlyOnceWith([CARRIER]);
    expect(addButton().textContent).toBe('Added to cart ✓');
  });

  it('unchecks and locks a line that turns out to be sold out, and retries without it', async () => {
    const addItems = failing([CARRIER, 'soldout'], [TAG, 'error']);
    await render(cartApi({ addItems }));
    await click(addButton());

    expect(boxes().map((b) => [b.checked, b.disabled])).toEqual([
      [true, false],
      [true, false],
      [false, true],
      [true, false],
    ]);
    expect(line(2).querySelector('.b-tag.soldout')?.textContent).toBe('Sold out');
    expect(line(2).className).toBe('off');
    expect(total()).toBe(usd(84.5));

    const next = cartApi({ inCart: new Set([MAIN, LEASH].map((l) => l.variantId)) });
    await render(next);
    expect(addButton().textContent).toBe('Try again');
    await click(addButton());
    expect(next.addItems).toHaveBeenCalledExactlyOnceWith([TAG]);
  });

  it('does not say "Added" or offer a retry when all that failed is sold out', async () => {
    await render(cartApi({ addItems: failing([TAG, 'soldout']) }));
    await click(addButton());
    await render(cartApi({ inCart: new Set([MAIN, LEASH, CARRIER].map((l) => l.variantId)) }));
    expect(addButton().textContent).toBe('Add all to cart');
    expect(addButton().disabled).toBe(true);
  });

  it('offers "Try again" when adding throws', async () => {
    await render(cartApi({ addItems: vi.fn(async () => Promise.reject(new Error('offline'))) }));
    await click(addButton());
    expect(addButton().textContent).toBe('Try again');
    expect(addButton().disabled).toBe(false);
    expect(host.textContent).not.toContain('offline');
  });

  it('does not offer a retry once nothing is left to add', async () => {
    await render(cartApi({ addItems: failing([TAG, 'unknown']) }));
    await click(addButton());
    await render(cartApi({ inCart: new Set([MAIN, LEASH, CARRIER].map((l) => l.variantId)) }));
    await click(boxes()[3]);
    expect(addButton().textContent).toBe('Add all to cart');
    expect(addButton().disabled).toBe(true);
  });
});
