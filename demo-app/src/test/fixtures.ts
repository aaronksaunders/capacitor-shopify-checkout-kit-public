/** Shared test data: carts, variants and a fake key-value storage. Used by the unit tests only. */
import type { KeyValueStorage } from '../lib/settings';
import type { Cart, ProductVariant } from '../lib/storefront';

/** A USD amount. */
export const usd = (amount: string) => ({ amount, currencyCode: 'USD' });

/** A cart with one line per `[lineId, quantity]` pair, each costing $10 a unit. */
export function makeCart(id: string, lines: [string, number][] = [['line-1', 1]]): Cart {
  const totalQuantity = lines.reduce((sum, [, quantity]) => sum + quantity, 0);
  return {
    id,
    checkoutUrl: `https://shop.example/cart/c/${id}?key=k`,
    totalQuantity,
    subtotal: usd(String(totalQuantity * 10)),
    lines: lines.map(([lineId, quantity]) => ({
      id: lineId,
      quantity,
      total: usd(String(quantity * 10)),
      merchandise: {
        id: `variant-${lineId}`,
        title: 'Default Title',
        image: null,
        price: usd('10'),
        product: { title: 'Board', handle: 'board' },
      },
    })),
  };
}

/** A variant selected by `options`. */
export function makeVariant(id: string, options: Record<string, string>, availableForSale = true): ProductVariant {
  return {
    id,
    title: Object.values(options).join(' / '),
    availableForSale,
    price: usd('10'),
    compareAtPrice: null,
    image: null,
    selectedOptions: Object.entries(options).map(([name, value]) => ({ name, value })),
  };
}

/** An in-memory `KeyValueStorage`; `data` is exposed for assertions. */
export function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & { data: Map<string, string> } {
  const data = new Map(Object.entries(initial));
  return {
    data,
    get: async (key) => data.get(key) ?? null,
    set: async (key, value) => {
      data.set(key, value);
    },
    remove: async (key) => {
      data.delete(key);
    },
  };
}
