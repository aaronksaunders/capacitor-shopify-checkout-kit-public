// Test doubles for the Storefront side of the package: a recording `fetch` that serves the synthetic
// responses in fixtures/storefront/, a `StorefrontCartApi` made of mocks, an in-memory
// `KeyValueStorage`, and builders for carts and deferred promises. Used by storefront.test.ts,
// cart.test.ts and storage.test.ts; not a test file itself.
import { readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { vi } from 'vitest';

import type { Cart } from '../cart.js';
import type { KeyValueStorage } from '../storage.js';
import type { StorefrontCartApi } from '../storefront.js';

/** A recognisable access token, so tests can search errors and logs for it. */
export const TOKEN = 'storefront-token-that-must-not-leak';

/** The parsed JSON of `fixtures/storefront/<name>.json`. A new object on every call. */
export function fixture<T = unknown>(name: string): T {
  const path = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'storefront', `${name}.json`);
  return JSON.parse(readFileSync(path, 'utf8')) as T;
}

/** A response with a JSON body. */
export function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });
}

/** What the fake `fetch` saw. */
export interface RecordedRequest {
  /** The requested URL. */
  url: string;
  /** HTTP method. */
  method: string | undefined;
  /** Request headers; lookups ignore case. */
  headers: Headers;
  /** The GraphQL document. */
  query: string;
  /** The GraphQL variables. */
  variables: Record<string, unknown>;
}

/**
 * A `fetch` that answers the nth request with the nth reply (an `Error` makes it reject) and records
 * every request. A request beyond the last reply rejects.
 */
export function fakeFetch(...replies: Array<Response | Error>): { fetch: typeof fetch; requests: RecordedRequest[] } {
  const requests: RecordedRequest[] = [];
  /** The recording implementation. */
  const impl = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const body = JSON.parse(String(init?.body)) as { query: string; variables?: Record<string, unknown> };
    requests.push({
      url: String(input),
      method: init?.method,
      headers: new Headers(init?.headers),
      query: body.query,
      variables: body.variables ?? {},
    });
    const reply = replies[requests.length - 1];
    if (!reply) throw new Error(`Unexpected request number ${requests.length}`);
    if (reply instanceof Error) throw reply;
    return reply;
  };
  return { fetch: impl as typeof fetch, requests };
}

/** A cart with one line; `overrides` replaces whole fields. */
export function makeCart(overrides: Partial<Cart> = {}): Cart {
  return {
    id: 'gid://shopify/Cart/one',
    checkoutUrl: 'https://example.myshopify.com/cart/c/one',
    totalQuantity: 1,
    subtotal: '49.0',
    currencyCode: 'USD',
    lines: [
      {
        id: 'gid://shopify/CartLine/1',
        variantId: 44713213985049,
        title: 'Trail Harness - Medium / Blue',
        quantity: 1,
        price: '49.0',
        image: null,
      },
    ],
    ...overrides,
  };
}

/**
 * A `StorefrontCartApi` whose methods are mocks. Each rejects until a test gives it a result, so a
 * request the test did not expect cannot pass unnoticed.
 */
export function fakeCartApi() {
  /** A mock body that rejects, naming the method. */
  const unexpected = (method: string) => async (): Promise<never> => {
    throw new Error(`Unexpected ${method} call`);
  };
  return {
    fetchCart: vi.fn<StorefrontCartApi['fetchCart']>(unexpected('fetchCart')),
    createCart: vi.fn<StorefrontCartApi['createCart']>(unexpected('createCart')),
    addLines: vi.fn<StorefrontCartApi['addLines']>(unexpected('addLines')),
    updateLine: vi.fn<StorefrontCartApi['updateLine']>(unexpected('updateLine')),
    removeLines: vi.fn<StorefrontCartApi['removeLines']>(unexpected('removeLines')),
  };
}

/** A `KeyValueStorage` in memory. Passing one instance to two controllers imitates an app restart. */
export function memoryStorage(initial: Record<string, string> = {}): KeyValueStorage & {
  /** Everything currently stored. */
  entries(): Record<string, string>;
} {
  const values = new Map(Object.entries(initial));
  return {
    /** See `KeyValueStorage`. */
    get: async (key) => values.get(key) ?? null,
    /** See `KeyValueStorage`. */
    set: async (key, value) => {
      if (value === null) values.delete(key);
      else values.set(key, value);
    },
    entries: () => Object.fromEntries(values),
  };
}

/** A promise that the test settles when it chooses. */
export function deferred<T>() {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

/** Lets every already-settled promise chain run. */
export const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));
