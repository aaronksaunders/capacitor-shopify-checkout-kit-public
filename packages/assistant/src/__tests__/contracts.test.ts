// @vitest-environment node
//
// The client-tool contracts (src/contracts.ts): they must equal the committed snapshot
// contracts/client-tools.json, which the demo repository's server contracts are compared with too.
//
//   npx vitest run src/__tests__/contracts.test.ts   (in packages/assistant)
//   npm run contracts:update                         rewrites the snapshot after an intended change
import { readFileSync, writeFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';

import {
  CLIENT_TOOL_NAMES,
  addToCartDef,
  addToCartInput,
  checkoutDef,
  checkoutOutput,
  contractJson,
} from '../contracts.js';

/** The committed snapshot. */
const SNAPSHOT = fileURLToPath(new URL('../../contracts/client-tools.json', import.meta.url));

/** A contract as it reads from a JSON file: without `undefined` values or hidden properties. */
const asJson = (def: Parameters<typeof contractJson>[0]): unknown => JSON.parse(JSON.stringify(contractJson(def)));

describe('contract snapshot', () => {
  it('matches add_to_cart and checkout, and holds nothing else', () => {
    if (process.env.UPDATE_CONTRACTS === '1') {
      const current = { add_to_cart: contractJson(addToCartDef), checkout: contractJson(checkoutDef) };
      writeFileSync(SNAPSHOT, `${JSON.stringify(current, null, 2)}\n`);
      return;
    }
    const snapshot = JSON.parse(readFileSync(SNAPSHOT, 'utf8')) as Record<string, unknown>;
    expect(Object.keys(snapshot)).toEqual(['add_to_cart', 'checkout']);
    expect(asJson(addToCartDef)).toEqual(snapshot.add_to_cart);
    expect(asJson(checkoutDef)).toEqual(snapshot.checkout);
  });
});

describe('add_to_cart', () => {
  it('defaults the quantity to 1', () => {
    expect(addToCartInput.parse({ variantId: 1, title: 't', price: '1.00' }).quantity).toBe(1);
  });
});

describe('checkout', () => {
  it('rejects a reason it does not define', () => {
    expect(checkoutOutput.safeParse({ opened: false, reason: 'out_of_stock' }).success).toBe(false);
  });

  it.each(['empty_cart', 'already_open', 'busy', 'failed'])('accepts the reason %s', (reason) => {
    expect(checkoutOutput.safeParse({ opened: false, reason }).success).toBe(true);
  });

  it('tells the model that an opened checkout is not an order', () => {
    expect(checkoutDef.description).toContain('NOT that an order was placed');
  });
});

describe('CLIENT_TOOL_NAMES', () => {
  it('lists both client tools', () => {
    expect(CLIENT_TOOL_NAMES).toEqual(['add_to_cart', 'checkout']);
  });
});
