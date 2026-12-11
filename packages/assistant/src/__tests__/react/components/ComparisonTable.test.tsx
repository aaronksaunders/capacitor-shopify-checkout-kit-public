/**
 * Render tests for the comparison table, from the web demo's `e2e/comparison.spec.ts`. The fixtures
 * are `compare_products` outputs built by the server's `buildComparison` from its recorded UCP
 * searches: three harnesses on sale (one recommended), and three snowboards at full price.
 *
 * Run: npx vitest run src/assistant/ui/components/ComparisonTable.test.tsx (in demo-app).
 */
import { act } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { formatMoney } from '../../../react/money.js';
import harnessesJson from '../__fixtures__/compare-harnesses.json';
import snowboardsJson from '../__fixtures__/compare-snowboards.json';
import { comparisonOutput, type ComparisonOutput } from '../../../react/shared/tools.js';
import { ComparisonTable } from '../../../react/components/ComparisonTable.js';

Object.assign(globalThis, { IS_REACT_ACT_ENVIRONMENT: true });

/** Three harnesses, all on sale; the second is the assistant's pick. */
const harnesses = comparisonOutput.parse(harnessesJson);
/** Three snowboards, none on sale, no pick, no "best for" lines, one without a photo. */
const snowboards = comparisonOutput.parse(snowboardsJson);

/** Where the current test renders. */
let container: HTMLDivElement;
/** The current test's React root. */
let root: Root;

beforeEach(() => {
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
});
afterEach(() => {
  act(() => root.unmount());
  container.remove();
});

/** Renders the table; pass `currency: undefined` for a store whose currency isn't known yet. */
function render(data: ComparisonOutput, props: { currency: string | undefined } = { currency: 'USD' }) {
  act(() => root.render(<ComparisonTable data={data} currency={props.currency} />));
}

/** Every element matching `selector`. */
const all = (selector: string) => [...container.querySelectorAll(selector)];
/** The column headers that stand for a product. */
const columns = () => all('thead th[data-handle]');
/** The body row whose header reads `label`. */
const row = (label: string) => all('tbody tr').find((tr) => tr.querySelector('th')?.textContent === label);
/** The cells of the body row whose header reads `label`. */
const cells = (label: string) => [...(row(label)?.querySelectorAll('td') ?? [])];
/** A copy of the harness comparison with one change applied. */
function harnessesWith(change: (data: ComparisonOutput) => void): ComparisonOutput {
  const data = structuredClone(harnesses);
  change(data);
  return comparisonOutput.parse(data);
}

describe('ComparisonTable', () => {
  it('has one column per product, in order', () => {
    render(harnesses);
    expect(columns().map((th) => th.getAttribute('data-handle'))).toEqual(harnesses.products.map((p) => p.handle));
    expect(container.querySelector('.compare')?.getAttribute('data-compare-count')).toBe('3');
  });

  it('shows a row for each fixture row, including Availability', () => {
    render(harnesses);
    for (const { label } of harnesses.rows) expect(row(label), label).toBeDefined();
    expect(cells('Availability').map((td) => td.textContent)).toEqual(['In stock', 'In stock', 'In stock']);
    expect(cells('Availability')[0].querySelector('.c-text')?.classList.contains('good')).toBe(true);
  });

  it('links every column to its product, outside the app', () => {
    render(harnesses);
    columns().forEach((th, i) => {
      const link = th.querySelector('a.c-product');
      expect(link?.getAttribute('href')).toBe(harnesses.products[i].url);
      expect(link?.getAttribute('target')).toBe('_blank');
    });
    const viewLinks = all('.c-links a');
    expect(viewLinks.map((a) => a.getAttribute('href'))).toEqual(harnesses.products.map((p) => p.url));
    expect(viewLinks.map((a) => a.textContent)).toEqual(Array(3).fill('View product'));
  });

  it("carries each product's lowest price, formatted in the store's currency", () => {
    render(harnesses);
    columns().forEach((th, i) => {
      const price = th.querySelector('.p-price');
      expect(price?.getAttribute('data-price')).toBe(harnesses.products[i].price);
      expect(price?.textContent).toContain(formatMoney({ amount: harnesses.products[i].price, currencyCode: 'USD' }));
    });
  });

  it('shows bare amounts when the currency is not known', () => {
    render(harnesses, { currency: undefined });
    expect(columns()[0].querySelector('.p-price')?.textContent).toBe('38.4048.00');
  });

  it('strikes through the compare-at price only for a product on sale', () => {
    render(harnesses);
    expect(columns()[0].querySelector('.p-price s')?.textContent).toBe(
      formatMoney({ amount: '48.00', currencyCode: 'USD' }),
    );
    render(snowboards);
    expect(all('.p-price s')).toHaveLength(0);
  });

  it('marks the recommended column "Our pick" and highlights it', () => {
    render(harnesses);
    expect(all('.pick-badge').map((b) => b.closest('th')?.getAttribute('data-handle'))).toEqual([
      'step-in-dog-harness',
    ]);
    expect(container.querySelector('.pick-badge')?.textContent).toBe('Our pick');
    for (const tr of all('tbody tr')) {
      expect([...tr.querySelectorAll('td')].map((td) => td.classList.contains('pick'))).toEqual([false, true, false]);
    }
  });

  it('has no pick and no "Best for" row when the assistant gave neither', () => {
    render(snowboards);
    expect(all('.pick, .pick-badge')).toHaveLength(0);
    expect(row('Best for')).toBeUndefined();
  });

  it('shows the "Best for" lines, with a dash for a product without one', () => {
    render(harnesses);
    expect(cells('Best for').map((td) => td.textContent)).toEqual([
      'Dogs that pull and need padding',
      'Dogs that dislike things over their head',
      '—',
    ]);
  });

  it('says "From" only when a product\'s prices vary', () => {
    render(harnesses);
    expect(all('.p-price small')).toHaveLength(0);
    render(harnessesWith((d) => (d.products[0].priceVaries = true)));
    expect(columns().map((th) => th.querySelector('.p-price small')?.textContent)).toEqual([
      'From',
      undefined,
      undefined,
    ]);
  });

  it('lists option values as pills, and a dash for an option a product does not have', () => {
    render(harnesses);
    const [first, , cat] = cells('Harness Size');
    expect([...first.querySelectorAll('.c-values li')].map((li) => li.textContent)).toEqual(['XS', 'S', 'M', 'L']);
    expect(cat.querySelector('.c-none')?.textContent).toBe('—');
  });

  it('lists ten values at most, then "+N more"', () => {
    const colors = Array.from({ length: 13 }, (_, i) => `Colour ${i + 1}`);
    render(harnessesWith((d) => (d.rows[0].cells[0].values = colors)));
    const items = [...cells('Color')[0].querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([...colors.slice(0, 10), '+3 more']);
    expect(cells('Color')[1].querySelector('.more')).toBeNull();
  });

  it('shows "Check options" as plain text, neither good nor bad', () => {
    render(
      harnessesWith((d) => {
        d.rows.find((r) => r.key === 'stock')!.cells[0] = { values: ['Check options'] };
      }),
    );
    const text = cells('Availability')[0].querySelector('.c-text');
    expect(text?.textContent).toBe('Check options');
    expect(text?.className.trim()).toBe('c-text');
  });

  it('asks the image CDN for a small photo, and leaves out a missing one', () => {
    render(harnesses);
    expect(columns()[0].querySelector('img')?.getAttribute('src')).toBe(`${harnesses.products[0].image}&width=300`);
    render(snowboards);
    expect(columns()[1].querySelector('img')).toBeNull();
  });
});
