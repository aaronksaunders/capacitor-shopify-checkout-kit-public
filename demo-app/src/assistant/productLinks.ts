/**
 * The app's routes for products tapped in the assistant chat: the product screen, marked so that it
 * adds to the assistant's cart. Which links are products is the chat's job (`onOpenProduct`).
 */

/** The query parameter that says a product screen was opened from the chat. */
const FROM = 'from=assistant';

/** The route of the product screen for a product opened from the chat, on a variant if one is named. */
export function chatProductRoute(handle: string, variantId?: string): string {
  const variant = variantId ? `variant=${variantId}&` : '';
  return `/product/${encodeURIComponent(handle)}?${variant}${FROM}`;
}

/** Whether a route's query string carries the mark of `chatProductRoute`. */
export function isFromChat(search: string): boolean {
  return new URLSearchParams(search).get('from') === 'assistant';
}
