// Moved from shopify-ai-assistant-demo app/src/components/Demo.tsx (main 0d8a3df)
// The pure helpers behind the chat thread: they read tool outputs and decide what one reply shows, so
// that nothing appears twice. One reply can span several assistant messages (one per tool round) and
// ends at the next user message. No rendering here.
import type { UIMessage } from '@tanstack/ai-react';
import {
  addToCartInput,
  browseCategoryOutput,
  searchProductsOutput,
  suggestBundleOutput,
  variantCard,
  type BrowseCategoryOutput,
  type ProductSummary,
  type SuggestBundleOutput,
  type VariantCard,
} from './shared/tools.js';

/**
 * The last item that `match` accepts, or undefined. Stands in for `Array.prototype.findLast`, which is
 * ES2023: this app targets ES2022, and an older Android WebView may not have it.
 */
export function lastWhere<T>(items: ReadonlyArray<T>, match: (item: T) => boolean): T | undefined {
  for (let i = items.length - 1; i >= 0; i--) if (match(items[i])) return items[i];
  return undefined;
}

/** Narrows a tool output to a variant card, or undefined if it isn't one. */
export function asVariantCard(output: unknown): VariantCard | undefined {
  const parsed = variantCard.safeParse(output);
  return parsed.success ? parsed.data : undefined;
}

/** Narrows a tool output to a list of product cards, or undefined if it isn't one. */
export function asProducts(output: unknown): ProductSummary[] | undefined {
  const parsed = searchProductsOutput.safeParse(output);
  return parsed.success ? parsed.data.products : undefined;
}

/** Narrows a `browse_category` output, or undefined if it isn't one. */
export function asCategory(output: unknown): BrowseCategoryOutput | undefined {
  const parsed = browseCategoryOutput.safeParse(output);
  return parsed.success ? parsed.data : undefined;
}

/** Narrows a `suggest_bundle` output, or undefined if it isn't one. */
export function asBundle(output: unknown): SuggestBundleOutput | undefined {
  const parsed = suggestBundleOutput.safeParse(output);
  return parsed.success ? parsed.data : undefined;
}

/** Reads the item title from (possibly partial) `add_to_cart` arguments. */
export function cartItemTitle(input: unknown): string | undefined {
  const parsed = addToCartInput.pick({ title: true }).safeParse(input);
  return parsed.success ? parsed.data.title : undefined;
}

/** True once the assistant's reply text has started streaming; until then we show "Thinking…". */
export function isStreamingText(message?: UIMessage) {
  const last = message?.parts.at(-1);
  return message?.role === 'assistant' && last?.type === 'text' && last.content.trim().length > 0;
}

/**
 * One reply can span several assistant messages (one per tool round). If any of them shows a
 * specific color/option, the reply's search cards (default color only) would contradict it.
 */
export function replyShowsVariant(messages: ReadonlyArray<UIMessage>, index: number) {
  for (let j = index; j < messages.length && messages[j].role !== 'user'; j++) {
    if (messages[j].parts.some((p) => p.type === 'tool-call' && p.name === 'show_variant')) return true;
  }
  return false;
}

/** The product handle from a `get_product_details` result, or undefined while it is still running. */
export function lookupHandle(output: unknown): string | undefined {
  if (typeof output !== 'object' || output === null || !('handle' in output)) return undefined;
  return typeof output.handle === 'string' ? output.handle : undefined;
}

/** The output of a tool call: on the call part itself, or in a matching tool-result part of the reply. */
export function toolOutput(
  reply: ReadonlyArray<UIMessage>,
  part: Extract<UIMessage['parts'][number], { type: 'tool-call' }>,
): unknown {
  if (part.output != null) return part.output;
  for (const m of reply) {
    for (const r of m.parts) {
      if (r.type === 'tool-result' && r.toolCallId === part.id) {
        try {
          return typeof r.content === 'string' ? JSON.parse(r.content) : r.content;
        } catch {
          return undefined;
        }
      }
    }
  }
  return undefined;
}

/**
 * Handles of the products the reply starting at `index` shows in a picker: from `show_options`,
 * and from product lookups when the automatic picker is on. Their search cards would repeat them.
 */
export function replyPickerHandles(
  messages: ReadonlyArray<UIMessage>,
  index: number,
  autoPicker: boolean,
): Set<string> {
  let start = index;
  while (start > 0 && messages[start - 1].role !== 'user') start--;
  let end = index;
  while (end + 1 < messages.length && messages[end + 1].role !== 'user') end++;
  const reply = messages.slice(start, end + 1);
  const handles = new Set<string>();
  for (const m of reply) {
    for (const p of m.parts) {
      if (p.type === 'tool-call' && p.name === 'show_options') {
        const handle = lookupHandle(toolOutput(reply, p));
        if (handle) handles.add(handle);
      }
    }
    // Same rule as `Message`: only a message's last lookup gets the automatic picker.
    const last = autoPicker
      ? lastWhere(m.parts, (p) => p.type === 'tool-call' && p.name === 'get_product_details')
      : undefined;
    if (last?.type === 'tool-call') {
      const handle = lookupHandle(toolOutput(reply, last));
      if (handle) handles.add(handle);
    }
  }
  return handles;
}

/** Tools whose results appear as product cards. */
export const CARD_TOOLS = new Set([
  'search_products',
  'browse_category',
  'show_variant',
  'show_options',
  'compare_products',
  'suggest_bundle',
]);

/** Every `title` string in a tool output, a few levels deep (product cards, bundle lines, table columns). */
export function collectTitles(value: unknown, out: string[], depth = 0) {
  if (depth > 3 || typeof value !== 'object' || value === null) return;
  if (Array.isArray(value)) {
    for (const v of value) collectTitles(v, out, depth + 1);
    return;
  }
  for (const [k, v] of Object.entries(value)) {
    if (k === 'title' && typeof v === 'string') out.push(v);
    else collectTitles(v, out, depth + 1);
  }
}

/**
 * Titles of the products the reply starting at `index` shows as cards, so its text can leave
 * out lists that only repeat them. Includes the automatic picker's product when it is shown.
 */
export function replyShownTitles(messages: ReadonlyArray<UIMessage>, index: number, autoPicker: boolean): string[] {
  let start = index;
  while (start > 0 && messages[start - 1].role !== 'user') start--;
  let end = index;
  while (end + 1 < messages.length && messages[end + 1].role !== 'user') end++;
  const reply = messages.slice(start, end + 1);
  const titles: string[] = [];
  for (const m of reply) {
    for (const p of m.parts) {
      if (p.type === 'tool-call' && CARD_TOOLS.has(p.name)) collectTitles(toolOutput(reply, p), titles);
    }
    const last = autoPicker
      ? lastWhere(m.parts, (p) => p.type === 'tool-call' && p.name === 'get_product_details')
      : undefined;
    if (last?.type === 'tool-call') {
      const out = toolOutput(reply, last);
      if (typeof out === 'object' && out !== null && 'title' in out && typeof out.title === 'string')
        titles.push(out.title);
    }
  }
  return titles;
}

/** Tools whose result already gives the shopper a card or completes the action. */
export const VISUAL_TOOLS = new Set([
  'show_options',
  'show_variant',
  'add_to_cart',
  'compare_products',
  'suggest_bundle',
]);

/**
 * True when the reply starting at `index` already shows a card (or added to the cart), so a
 * product lookup in it doesn't need an automatic picker.
 */
export function replyHasCard(messages: ReadonlyArray<UIMessage>, index: number) {
  let start = index;
  while (start > 0 && messages[start - 1].role !== 'user') start--;
  for (let j = start; j < messages.length && messages[j].role !== 'user'; j++) {
    if (messages[j].parts.some((p) => p.type === 'tool-call' && VISUAL_TOOLS.has(p.name))) return true;
  }
  return false;
}
