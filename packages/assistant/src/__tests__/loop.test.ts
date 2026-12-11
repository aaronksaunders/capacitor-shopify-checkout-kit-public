// End to end in one process: "add it and check out" goes from a `ChatClient` built from
// `assistant.chatOptions`, over the real server-sent events protocol, to a real `chat()` run on a
// server, and back for the two client tools. Fakes: the model (a scripted text adapter), the network
// (`fetch` calls the server function directly), the Storefront API (fake-shop.ts) and the plugin
// (fake-plugin.ts). The first chat request is answered 401, so the session token is refreshed.
//
//   npx vitest run src/__tests__/loop.test.ts   (in packages/assistant)
import { chat, chatParamsFromRequestBody, toServerSentEventsResponse } from '@tanstack/ai';
import type { AnyTextAdapter } from '@tanstack/ai/adapters';
import { ChatClient } from '@tanstack/ai-client';
import { afterEach, describe, expect, it, vi } from 'vitest';

import { createAssistant } from '../assistant.js';
import { addToCartDef, checkoutDef } from '../contracts.js';
import { createSessionTokenSource } from '../session.js';
import { createFakePlugin } from './fake-plugin.js';
import { SHOP_SETTINGS, cartId, checkoutUrl, createFakeShop } from './fake-shop.js';
import { memoryStorage } from './fake-storefront.js';

/** The chat endpoint. */
const CHAT_URL = 'https://chat.example/api/chat';
/** The session endpoint. */
const SESSION_URL = 'https://chat.example/api/session';
/** The variant the model adds. */
const VARIANT = 44713213985049;
/** What the model says at the end. */
const FINAL_TEXT = 'Checkout is open';

/** What the scripted model does in each of its turns. */
const SCRIPT = [
  {
    tool: 'add_to_cart',
    callId: 'call-add',
    args: { variantId: VARIANT, quantity: 1, title: 'Trail Harness - Medium / Blue', price: '49.0' },
  },
  { tool: 'checkout', callId: 'call-checkout', args: {} },
  { text: FINAL_TEXT },
] as const;

/** A text adapter that plays `SCRIPT`, one entry per call, and records the messages it was given. */
function scriptedModel() {
  const turns: any[][] = [];

  /** The chunks of the next turn. */
  async function* chatStream(options: { messages: any[]; threadId?: string; runId?: string }) {
    turns.push(options.messages);
    const step = SCRIPT[turns.length - 1];
    if (!step) throw new Error('The model was called more often than the script allows');
    const base = { model: 'scripted', timestamp: Date.now() };
    const ids = { threadId: options.threadId ?? 'thread', runId: options.runId ?? `run-${turns.length}` };
    yield { type: 'RUN_STARTED', ...ids, ...base };
    if ('tool' in step) {
      const call = { toolCallId: step.callId, toolCallName: step.tool, toolName: step.tool };
      yield { type: 'TOOL_CALL_START', ...call, ...base };
      yield { type: 'TOOL_CALL_ARGS', toolCallId: step.callId, delta: JSON.stringify(step.args), ...base };
      yield { type: 'TOOL_CALL_END', ...call, input: step.args, ...base };
      yield { type: 'RUN_FINISHED', ...ids, finishReason: 'tool_calls', ...base };
    } else {
      yield { type: 'TEXT_MESSAGE_START', messageId: 'answer', role: 'assistant', ...base };
      yield { type: 'TEXT_MESSAGE_CONTENT', messageId: 'answer', delta: step.text, ...base };
      yield { type: 'TEXT_MESSAGE_END', messageId: 'answer', ...base };
      yield { type: 'RUN_FINISHED', ...ids, finishReason: 'stop', ...base };
    }
  }

  const adapter = {
    kind: 'text',
    name: 'scripted',
    model: 'scripted',
    '~types': {},
    chatStream,
    /** Not used: nothing asks for structured output. */
    structuredOutput: async () => {
      throw new Error('not scripted');
    },
  } as unknown as AnyTextAdapter;

  return { adapter, turns };
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('chat to cart to checkout', () => {
  it('adds the variant, opens checkout and answers, refreshing the session token after a 401', async () => {
    const model = scriptedModel();
    const shop = createFakeShop();
    const fake = createFakePlugin();
    /** `Authorization` of every chat request, in order. */
    const authorizations: Array<string | null> = [];
    /** `forwardedProps` of every chat request the server accepted. */
    const forwarded: unknown[] = [];
    let issued = 0;

    /** The chat server and the session endpoint, with the Storefront API behind every other URL. */
    const network = (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const url = String(input);
      if (url === SESSION_URL) {
        issued += 1;
        return new Response(JSON.stringify({ token: `token-${issued}`, expiresInSeconds: 900 }));
      }
      if (url !== CHAT_URL) return shop.fetch(input, init);

      authorizations.push(new Headers(init?.headers).get('authorization'));
      // The first token is refused, as an expired one would be.
      if (authorizations.at(-1) !== 'Bearer token-2') return new Response('Expired', { status: 401 });
      const params = await chatParamsFromRequestBody(JSON.parse(String(init?.body)));
      forwarded.push(params.forwardedProps);
      return toServerSentEventsResponse(
        chat({
          adapter: model.adapter,
          tools: [addToCartDef, checkoutDef],
          messages: params.messages as never,
          threadId: params.threadId,
          runId: params.runId,
          // A client tool's result arrives as the resumption of the run that asked for it.
          parentRunId: params.parentRunId,
          ...(params.resume ? { resume: params.resume } : {}),
        }),
      );
    }) as typeof fetch;

    const assistant = createAssistant({
      plugin: fake.plugin,
      storefront: SHOP_SETTINGS,
      endpoint: CHAT_URL,
      getSessionToken: createSessionTokenSource({ url: SESSION_URL, fetch: network }),
      forwardedProps: { store: 'shop.example' },
      storage: memoryStorage(),
      fetch: network,
    });
    await assistant.start();
    const errors: Error[] = [];
    const client = new ChatClient({ ...assistant.chatOptions, onError: (error) => errors.push(error) });

    await client.sendMessage('Add the medium one and check out');

    /** The text of the assistant's messages. */
    const answer = (): string =>
      client
        .getMessages()
        .filter((message) => message.role === 'assistant')
        .flatMap((message) => message.parts)
        .map((part) => (part.type === 'text' ? part.content : ''))
        .join('');
    await vi.waitFor(() => expect(answer()).toBe(FINAL_TEXT), { timeout: 3000 });
    expect(errors).toEqual([]);

    // The cart.
    expect(shop.names()).toEqual(['cartCreate']);
    expect(shop.operations[0].variables.input.lines).toEqual([
      { merchandiseId: `gid://shopify/ProductVariant/${VARIANT}`, quantity: 1 },
    ]);
    // Checkout.
    expect(fake.present).toHaveBeenCalledExactlyOnceWith({ url: checkoutUrl(cartId(1)), cartId: cartId(1) });
    // What the model was told.
    expect(model.turns).toHaveLength(3);
    const results = model.turns[2]
      .filter((message) => message.role === 'tool')
      .map((message) => [message.toolCallId, JSON.parse(message.content)]);
    expect(Object.fromEntries(results)).toEqual({
      'call-add': { added: true, cartItemCount: 1 },
      'call-checkout': { opened: true },
    });
    // Authentication: one refused request, then the refreshed token on all of them.
    expect(authorizations).toEqual(['Bearer token-1', 'Bearer token-2', 'Bearer token-2', 'Bearer token-2']);
    expect(forwarded).toHaveLength(3);
    for (const props of forwarded) {
      expect(props).toMatchObject({ store: 'shop.example', clientTools: ['add_to_cart', 'checkout'] });
    }

    await assistant.stop();
  });
});
