// The pure helpers that decide what a reply shows: which cards would repeat each other, which
// products the text may leave out, and whether a lookup needs an automatic picker. One reply can
// span several assistant messages (one per tool round) and ends at the next user message.
//
//   npx vitest run src/assistant/ui/reply.test.ts   (in demo-app)
import type { UIMessage } from '@tanstack/ai-react';
import { describe, expect, it } from 'vitest';

import {
  CARD_TOOLS,
  VISUAL_TOOLS,
  asBundle,
  asCategory,
  asProducts,
  asVariantCard,
  cartItemTitle,
  collectTitles,
  isStreamingText,
  lastWhere,
  lookupHandle,
  replyHasCard,
  replyPickerHandles,
  replyShownTitles,
  replyShowsVariant,
  toolOutput,
} from '../../react/reply.js';

/** A part of a message. */
type Part = UIMessage['parts'][number];

/** A tool call part. */
type ToolCall = Extract<Part, { type: 'tool-call' }>;

/** Makes every message and tool call id unique. */
let nextId = 0;

/** An assistant message with the given parts. */
const assistant = (...parts: Part[]): UIMessage => ({ id: `m${nextId++}`, role: 'assistant', parts });

/** A user message. */
const user = (content = 'hi'): UIMessage => ({ id: `m${nextId++}`, role: 'user', parts: [{ type: 'text', content }] });

/** A text part. */
const text = (content: string): Part => ({ type: 'text', content });

/** A tool call, with its output on the call part when given. */
const call = (name: string, output?: unknown, id = `call-${nextId++}`): ToolCall =>
  ({ type: 'tool-call', id, name, arguments: '{}', state: 'input-complete', output }) as ToolCall;

/** The result part of a server tool: the output as a string. */
const result = (toolCallId: string, content: string): Part => ({
  type: 'tool-result',
  toolCallId,
  content,
  state: 'complete',
});

/** A product card that satisfies the tool contract. */
const PRODUCT = {
  productId: 1,
  title: 'Trail Harness',
  handle: 'trail-harness',
  price: '49.00',
  compareAtPrice: null,
  available: true,
  image: null,
  url: 'https://x.com/products/trail-harness',
  productType: 'Harness',
  tags: [],
  snippet: '',
};

describe('narrowing tool outputs', () => {
  it('reads a variant card, and nothing else as one', () => {
    const card = { ...PRODUCT, variantId: 11, variantTitle: 'Blue / S' };
    expect(asVariantCard(card)).toEqual(card);
    expect(asVariantCard(PRODUCT)).toBeUndefined();
  });

  it('reads product lists, categories and bundles', () => {
    expect(asProducts({ products: [PRODUCT] })).toEqual([PRODUCT]);
    expect(asProducts({ products: [{ title: 'x' }] })).toBeUndefined();
    const category = { name: 'Walking', handle: 'walking', products: [PRODUCT] };
    expect(asCategory(category)).toEqual(category);
    expect(asCategory({ products: [PRODUCT] })).toBeUndefined();
    const bundle = { main: null, items: [], source: 'none' };
    expect(asBundle(bundle)).toEqual(bundle);
    expect(asBundle({ items: [] })).toBeUndefined();
  });

  it('reads the item title from add_to_cart arguments, even partial ones', () => {
    expect(cartItemTitle({ title: 'Harness - M' })).toBe('Harness - M');
    expect(cartItemTitle({ variantId: 1 })).toBeUndefined();
    expect(cartItemTitle(undefined)).toBeUndefined();
  });

  it('reads the handle of a finished product lookup', () => {
    expect(lookupHandle({ handle: 'trail-harness' })).toBe('trail-harness');
    expect(lookupHandle({ handle: 7 })).toBeUndefined();
    expect(lookupHandle(undefined)).toBeUndefined();
    expect(lookupHandle(null)).toBeUndefined();
  });
});

describe('lastWhere', () => {
  it('returns the last item that matches', () => {
    expect(lastWhere([1, 2, 3, 4, 5], (n) => n % 2 === 0)).toBe(4);
  });

  it('returns undefined when nothing matches, also for an empty list', () => {
    expect(lastWhere([1, 3], (n) => n % 2 === 0)).toBeUndefined();
    expect(lastWhere([], () => true)).toBeUndefined();
  });
});

describe('isStreamingText', () => {
  it('is true once the reply ends in text that is not blank', () => {
    expect(isStreamingText(assistant(text('Here')))).toBe(true);
  });

  it('is false before that', () => {
    expect(isStreamingText(undefined)).toBe(false);
    expect(isStreamingText(assistant())).toBe(false);
    expect(isStreamingText(assistant(text('  \n')))).toBe(false);
    expect(isStreamingText(assistant(text('Let me look.'), call('search_products')))).toBe(false);
    expect(isStreamingText(user('hello'))).toBe(false);
  });
});

describe('toolOutput', () => {
  it('reads the output on the call part first', () => {
    const part = call('search_products', { from: 'call' }, 'c1');
    expect(toolOutput([assistant(part, result('c1', '{"from":"result"}'))], part)).toEqual({ from: 'call' });
  });

  it('else reads the matching tool-result part, in any message of the reply', () => {
    const part = call('search_products', undefined, 'c1');
    const reply = [assistant(part, result('other', '{"n":1}')), assistant(result('c1', '{"n":2}'))];
    expect(toolOutput(reply, part)).toEqual({ n: 2 });
  });

  it('is undefined for a result that is not JSON, or no result at all', () => {
    const part = call('ask_business', undefined, 'c1');
    expect(toolOutput([assistant(part, result('c1', 'plain text'))], part)).toBeUndefined();
    expect(toolOutput([assistant(part)], part)).toBeUndefined();
  });
});

describe('replyShowsVariant', () => {
  const messages = [
    user(),
    assistant(call('search_products')),
    assistant(call('show_variant')),
    user(),
    assistant(call('search_products')),
  ];

  it('is true across the assistant messages of one reply', () => {
    expect(replyShowsVariant(messages, 1)).toBe(true);
    expect(replyShowsVariant(messages, 2)).toBe(true);
  });

  it('stops at the next user message', () => {
    expect(replyShowsVariant(messages, 4)).toBe(false);
    expect(replyShowsVariant([assistant(text('one')), user(), assistant(call('show_variant'))], 0)).toBe(false);
  });
});

describe('replyPickerHandles', () => {
  const messages = [
    user(),
    assistant(call('show_options', { handle: 'earlier-reply' })),
    user(),
    assistant(call('search_products'), call('show_options', undefined, 'o1'), result('o1', '{"handle":"from-result"}')),
    assistant(
      call('get_product_details', { handle: 'first-lookup' }),
      call('get_product_details', { handle: 'last-lookup' }),
    ),
    assistant(call('show_options', { handle: 'on-call' })),
    user(),
    assistant(call('show_options', { handle: 'later-reply' })),
  ];

  it('collects the show_options handles of the whole reply, from any of its messages', () => {
    for (const index of [3, 4, 5]) {
      expect([...replyPickerHandles(messages, index, false)].sort()).toEqual(['from-result', 'on-call']);
    }
  });

  it('adds only the last product lookup of a message, and only with the automatic picker on', () => {
    expect([...replyPickerHandles(messages, 3, true)].sort()).toEqual(['from-result', 'last-lookup', 'on-call']);
  });

  it('skips calls that have no result yet', () => {
    expect(replyPickerHandles([assistant(call('show_options'), call('get_product_details'))], 0, true).size).toBe(0);
  });
});

describe('replyShownTitles', () => {
  it('collects titles up to 3 levels deep', () => {
    const out: string[] = [];
    collectTitles({ title: 'zero', a: [{ title: 'two', b: { title: 'three', c: { title: 'four' } } }] }, out);
    expect(out).toEqual(['zero', 'two', 'three']);
  });

  it('collects the titles of every card tool in the reply, and of no other tool', () => {
    for (const name of CARD_TOOLS) {
      expect(replyShownTitles([assistant(call(name, { products: [{ title: name }] }))], 0, false)).toEqual([name]);
    }
    expect(replyShownTitles([assistant(call('get_product_details', { title: 'Looked up' }))], 0, false)).toEqual([]);
  });

  it('reads the whole reply and nothing outside it', () => {
    const messages = [
      assistant(call('search_products', { products: [{ title: 'Earlier' }] })),
      user(),
      assistant(call('search_products', undefined, 's1'), result('s1', '{"products":[{"title":"Harness"}]}')),
      assistant(call('suggest_bundle', { main: { title: 'Leash' }, items: [{ title: 'Bowl' }] })),
      user(),
      assistant(call('search_products', { products: [{ title: 'Later' }] })),
    ];
    expect(replyShownTitles(messages, 3, false)).toEqual(['Harness', 'Leash', 'Bowl']);
  });

  it("includes the automatic picker's product when the picker is shown", () => {
    const messages = [
      assistant(
        call('get_product_details', { title: 'First', handle: 'first' }),
        call('get_product_details', { title: 'Last', handle: 'last' }),
      ),
    ];
    expect(replyShownTitles(messages, 0, true)).toEqual(['Last']);
  });
});

describe('replyHasCard', () => {
  it('knows the tools that show a card or complete the action', () => {
    expect([...VISUAL_TOOLS].sort()).toEqual([
      'add_to_cart',
      'compare_products',
      'show_options',
      'show_variant',
      'suggest_bundle',
    ]);
  });

  it.each(['show_options', 'show_variant', 'add_to_cart', 'compare_products', 'suggest_bundle'])(
    'is true from any message of a reply that calls %s',
    (name) => {
      const messages = [user(), assistant(call('get_product_details')), assistant(call(name))];
      expect(replyHasCard(messages, 1)).toBe(true);
      expect(replyHasCard(messages, 2)).toBe(true);
    },
  );

  it('is false for lookups and search, and for cards in other replies', () => {
    const messages = [
      assistant(call('show_options')),
      user(),
      assistant(call('search_products'), call('get_product_details')),
      user(),
      assistant(call('show_options')),
    ];
    expect(replyHasCard(messages, 2)).toBe(false);
  });
});
