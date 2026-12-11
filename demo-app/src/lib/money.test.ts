// Unit tests for money formatting and sale detection. Run: npm test
import { describe, expect, it } from 'vitest';

import { formatMoney, isDiscounted } from './money';

describe('formatMoney', () => {
  it('formats in the given locale with cents', () => {
    expect(formatMoney({ amount: '949.95', currencyCode: 'USD' }, 'en-US')).toBe('$949.95');
    expect(formatMoney({ amount: '600.0', currencyCode: 'USD' }, 'en-US')).toBe('$600.00');
    // Intl puts a no-break space before the euro sign.
    expect(formatMoney({ amount: '10', currencyCode: 'EUR' }, 'de-DE').replace(/\s/g, ' ')).toBe('10,00 €');
  });

  it('falls back to the raw values for bad input', () => {
    expect(formatMoney({ amount: 'n/a', currencyCode: 'USD' }, 'en-US')).toBe('n/a USD');
    expect(formatMoney({ amount: '5', currencyCode: 'NOT-A-CODE' }, 'en-US')).toBe('5.00 NOT-A-CODE');
  });
});

describe('isDiscounted', () => {
  const price = { amount: '785.95', currencyCode: 'USD' };
  it('needs a higher compare-at price in the same currency', () => {
    expect(isDiscounted(price, { amount: '885.95', currencyCode: 'USD' })).toBe(true);
    expect(isDiscounted(price, { amount: '785.95', currencyCode: 'USD' })).toBe(false);
    expect(isDiscounted(price, { amount: '0.0', currencyCode: 'USD' })).toBe(false);
    expect(isDiscounted(price, { amount: '999', currencyCode: 'CAD' })).toBe(false);
    expect(isDiscounted(price, null)).toBe(false);
  });
});
