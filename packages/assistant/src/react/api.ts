/**
 * The chat's calls to the assistant server for what its tools do not return: the store's branding
 * (`loadStore`), the welcome shelf (`loadStarter`) and a product's picker (`loadOptionsCard`).
 *
 * Moved from shopify-ai-assistant-demo, where they are server functions in app/src/server/
 * {store,starter,options}.functions.ts. Each one POSTs `data` as JSON to an endpoint next to the chat
 * endpoint (`server`, which is `Assistant.server`), with the assistant's session token (one new token
 * and one retry after a 401).
 *
 * None of them rejects. Each resolves to its value, to `{ error }` with the server's own message, or to
 * `{ error: 'unavailable' }` when there is no usable answer: no session token, no connection, a status
 * outside 2xx, or a body of another shape. Fields that are not in the schemas are dropped.
 */
import type { AssistantServer } from '../assistant.js';
import { createAuthorizedFetch } from '../session.js';
import { z } from 'zod';

import { optionsCard, productSummary } from './shared/tools.js';
import type { OptionsCard } from './shared/tools.js';

/**
 * A store's branding and chat texts, as `POST /api/store` sends them: the server's `StoreConfig`
 * without what the page does not show.
 */
export const publicStoreConfig = z.object({
  /** The store's host, for example `your-dev-store.myshopify.com`. */
  domain: z.string(),
  /** The store's name. */
  name: z.string(),
  /** What the assistant calls itself. */
  assistantName: z.string(),
  /** The first message of the thread. */
  greeting: z.string(),
  /** The store's logo; absent when it has none. */
  logoUrl: z.string().optional(),
  /** True when `logoUrl` is a square icon rather than a wordmark, so the store name is shown beside it. */
  logoIsIcon: z.boolean(),
  /** The store's colour, or `null` when it has none of its own and the app keeps its accent. */
  brandColor: z.string().nullable(),
  /** Text colour that stays readable on `brandColor`; of no use when that is `null`. */
  brandText: z.string(),
  /** ISO 4217 code of the store's prices. */
  currency: z.string(),
  /** Starter chips. */
  suggestions: z.array(z.string()),
  /** True when `suggestions` are generic, so chips built from the catalog may replace them. */
  autoSuggestions: z.boolean(),
});
/** A parsed `publicStoreConfig`. */
export type PublicStoreConfig = z.infer<typeof publicStoreConfig>;

/** The welcome shelf shown before the first message, as `POST /api/starter` sends it. */
export const starter = z.object({
  /** Shelf heading, for example "Best sellers" or "On sale now". */
  label: z.string(),
  /** The shelf's products; may be empty. */
  products: z.array(productSummary),
  /** Products the server read from the catalog's first page. */
  productCount: z.number(),
  /** True when that page was full, so the store has at least `productCount` products. */
  productCountCapped: z.boolean(),
  /** Number of the store's categories (collections). */
  categoryCount: z.number(),
  /** Chips that fit this store's catalog. */
  suggestions: z.array(z.string()),
});
/** A parsed `starter`. */
export type Starter = z.infer<typeof starter>;

/** The answer of an endpoint that could not do its job. */
const failure = z.object({ error: z.string() });
/** Why a loader has no value: the server's message, or `'unavailable'`. */
type Failure = z.infer<typeof failure>;

/**
 * POSTs `body` to `path` (such as `/api/starter`, which replaces the chat endpoint's whole path and
 * query) on the assistant server and returns the answer if it matches `success` or is a `{ error }`;
 * otherwise `{ error: 'unavailable' }`. Never rejects.
 */
async function post<T>(
  server: AssistantServer,
  path: string,
  body: object,
  success: z.ZodType<T>,
): Promise<T | Failure> {
  try {
    const url = new URL(path, server.endpoint).href;
    const response = await createAuthorizedFetch(server.getSessionToken, server.fetch)(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    if (response.ok) return z.union([success, failure]).parse(await response.json());
  } catch {
    // Every cause means the same to the screen, which carries on without the answer.
  }
  return { error: 'unavailable' };
}

/** The branding and chat texts of `data.store` (a store domain). */
export function loadStore(
  { data }: { data: { store: string } },
  server: AssistantServer,
): Promise<{ config: PublicStoreConfig } | Failure> {
  return post(server, '/api/store', data, z.object({ config: publicStoreConfig }));
}

/** The welcome shelf, catalog counts and starter chips of `data.store` (a store domain). */
export function loadStarter(
  { data }: { data: { store: string } },
  server: AssistantServer,
): Promise<{ starter: Starter } | Failure> {
  return post(server, '/api/starter', data, z.object({ starter }));
}

/** The picker card of the product with handle `data.handle` in `data.store`. */
export function loadOptionsCard(
  { data }: { data: { store: string; handle: string } },
  server: AssistantServer,
): Promise<{ card: OptionsCard } | Failure> {
  return post(server, '/api/options-card', data, z.object({ card: optionsCard }));
}
