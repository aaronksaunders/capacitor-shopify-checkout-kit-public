// Moved from the top of shopify-ai-assistant-demo app/src/components/OptionsCard.tsx (main 0d8a3df)
// What the chat's cards need from the page, and how the page hands it to them. Here the cart is
// Shopify's, so adding is asynchronous and can fail.
import { createContext } from 'react';

import type { AssistantServer } from '../assistant.js';
import type { AddToCartArgs } from './shared/tools.js';

/**
 * One line a card puts in the cart: the `add_to_cart` arguments (`quantity` defaults to 1), plus the
 * product's handle so the page can tell which products are already in the cart.
 */
export type CartAdd = AddToCartArgs & {
  /** The product's handle. */
  handle?: string;
};

/**
 * What came of an add: in the cart, with the cart's new item count, or not in the cart because the
 * item is sold out (`soldout`) or anything else went wrong (`error`).
 */
export type AddResult = { added: true; cartItemCount: number } | { added: false; reason: 'soldout' | 'error' };

/** What the card needs from the page: the store and its server, its currency, and the cart's add function. */
export interface OptionsContextValue {
  /** The store's domain, sent when a card is loaded. */
  store: string;
  /** Where cards are loaded from. */
  server: AssistantServer;
  /** ISO 4217 code of the store's prices; while it is not known, prices show as bare amounts. */
  currency: string | undefined;
  /** Adds to the assistant's cart (the one the `add_to_cart` tool updates). Reports failure in its result. */
  addItem: (item: CartAdd) => Promise<AddResult>;
}

/** Provided by `AssistantChat`. Without it the cards render nothing and quick add answers `error`. */
export const OptionsContext = createContext<OptionsContextValue | null>(null);
