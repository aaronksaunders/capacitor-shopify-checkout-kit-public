---
title: Replace the Chat UI
description: Restyle the assistant's reference chat UI, swap parts of it, or build your own on the same cart, tools and native checkout.
editUrl: false
---

<!-- Copied from packages/assistant/REPLACING-THE-UI.md; change that file and copy it again. -->
`capacitor-shopify-assistant` ships a chat screen, `AssistantChat`, as a **reference UI**. You can use
it as it is, restyle it, replace parts of it, or throw it away and build your own on the same
assistant. This guide is all you need for any of the four; the complete custom UI is in
[section 12](#12-a-complete-custom-ui).

1. [Choose how much to replace](#1-choose-how-much-to-replace)
2. [Install](#2-install)
3. [What the server must provide](#3-what-the-server-must-provide)
4. [Create and start the assistant](#4-create-and-start-the-assistant)
5. [The chat connection](#5-the-chat-connection)
6. [Client tools: what runs on the device](#6-client-tools-what-runs-on-the-device)
7. [Server tools: what to draw](#7-server-tools-what-to-draw)
8. [Store branding, welcome shelf and option picker](#8-store-branding-welcome-shelf-and-option-picker)
9. [Cart](#9-cart)
10. [Checkout](#10-checkout)
11. [Errors](#11-errors)
12. [A complete custom UI](#12-a-complete-custom-ui)
13. [Native setup](#13-native-setup)
14. [Checklist](#14-checklist)

## 1. Choose how much to replace

### Use the reference UI

```tsx
import type { Assistant } from 'capacitor-shopify-assistant';
import { AssistantChat } from 'capacitor-shopify-assistant/react';
import 'capacitor-shopify-assistant/react/styles.css';

export function Screen({ assistant }: { assistant: Assistant }) {
  return <AssistantChat assistant={assistant} fallback={{ name: 'My Store' }} />;
}
```

It fills its parent, so give the parent a height (and safe-area padding on a phone).

| Prop | Meaning |
| --- | --- |
| `assistant` | Required. From `createAssistant`. |
| `components` | `Layout`, `ProductCard`, `QuantityStepper` replacements. |
| `text` | `placeholder`, `send`, `stop`, `cart`, `cartTitle`, `emptyCart`, `checkout`, `footer` (`''` hides it), `checkoutFailed(code)`. Set `footer`: the default says "AI demo built on …". |
| `fallback` | Shown until the server's branding arrives: `name`, `assistantName`, `greeting`, `suggestions`, `logoUrl`, `brandColor`, … |
| `loadCurrency` | `() => Promise<string>`, the store's ISO 4217 code. Without it prices show as bare amounts until there is a cart. |
| `onOpenProduct` | `(handle, { handle, variantId? }) => void`. Called instead of following a product link. |

### Restyle it with CSS variables

Set any of these on `.sa-chat` or an ancestor:

```css
:root {
  --sa-accent: #0a7d55; /* buttons, links, the shopper's bubbles; wins over the store's colour */
  --sa-accent-text: #ffffff; /* text on the accent */
  --sa-font: 'Inter', sans-serif;
  --sa-radius: 6px; /* card corners */
  --sa-bg: #fafafa;
  --sa-panel: #ffffff;
  --sa-text: #111111;
  --sa-muted: #666666;
  --sa-line: #e5e5e5;
  --sa-cart-top: 64px; /* where the cart drawer starts */
}
```

Setting `--sa-bg`, `--sa-panel`, `--sa-text`, `--sa-muted` or `--sa-line` also replaces its dark-mode
value, so set them inside your own `prefers-color-scheme` blocks if you support both.

### Replace parts of it

Define replacements outside your render function, or they remount on every render.

```tsx
import type { Assistant } from 'capacitor-shopify-assistant';
import { AssistantChat } from 'capacitor-shopify-assistant/react';
import type { ChatLayoutProps, ProductCardProps, QuantityStepperProps } from 'capacitor-shopify-assistant/react';

/** Your page chrome. Render every node, and put className and style on an element around them. */
function Layout({ className, style, brand, cartButton, thread, footer, drawer }: ChatLayoutProps) {
  return (
    <div className={className} style={style}>
      <header>
        {brand}
        {cartButton}
      </header>
      <main>{thread}</main>
      <footer>{footer}</footer>
      {drawer}
    </div>
  );
}

/** One product. `onAdd` adds it or opens the option picker; `onToggleOptions` toggles the picker. */
function Card({ product, price, addLabel, addState, onAdd, onToggleOptions }: ProductCardProps) {
  return (
    <div>
      <button onClick={onToggleOptions}>
        {product.title} {price}
      </button>
      <button disabled={!product.available || addState === 'busy' || addState === 'soldout'} onClick={onAdd}>
        {addLabel}
      </button>
    </div>
  );
}

/** The quantity control in the cart drawer; `onChange(0)` removes the line. */
function Stepper({ name, quantity, busy, disabled, onChange }: QuantityStepperProps) {
  return (
    <input
      type="number"
      min={0}
      aria-label={`Quantity of ${name}`}
      value={quantity}
      disabled={busy || disabled}
      onChange={(e) => onChange(Number(e.target.value))}
    />
  );
}

const COMPONENTS = { Layout, ProductCard: Card, QuantityStepper: Stepper };

export function Screen({ assistant }: { assistant: Assistant }) {
  return <AssistantChat assistant={assistant} components={COMPONENTS} text={{ placeholder: 'Ask us' }} />;
}
```

`ChatLayoutProps` also has `cartOpen` and `closeCart()`, for closing the drawer with Android's back
button. The default parts are exported as `DefaultLayout`, `ProductCard` and `QuantityStepper`.

### Replace all of it

The rest of this guide. You need only the package's main entry, `capacitor-shopify-assistant`, which
has no React in it, so any framework works.

## 2. Install

```sh
npm install capacitor-shopify-checkout-kit@beta capacitor-shopify-assistant@beta
```

The package is ESM only.

| Dependency | Needed |
| --- | --- |
| `capacitor-shopify-checkout-kit` 0.2.0+ and `@capacitor/core` | For checkout. |
| `@capacitor/preferences` | Recommended, to keep the cart id. |
| `react` 18+ and `@tanstack/ai-react` `~1.1.1` | For `useChat`, and for `capacitor-shopify-assistant/react`. Both are optional peers. |
| `@tanstack/ai-client` `~1.2.1` | Only if you use `ChatClient` without React. It is installed with the package. |

## 3. What the server must provide

The package is the client only; **you need a chat server**, which is not part of it. [Build your own server](../build-your-own-server/) is the full contract, for any language; there are also two [reference servers](https://github.com/aaronksaunders/shopify-ai-assistant-demo) you can run or copy: a full one, and a smaller one on [Express and the Vercel AI SDK](https://github.com/aaronksaunders/shopify-ai-assistant-demo/tree/main/examples/express). All endpoints
are `POST`, on one host. The app calls them from the origins `capacitor://localhost` (iOS) and
`https://localhost` (Android), so allow those by CORS, including the preflight, with the headers
`authorization, content-type, x-run-id, last-event-id`.

| Endpoint | Request | Response | Required |
| --- | --- | --- | --- |
| session (any path; you pass its URL) | no body | `{ "token": "…", "expiresInSeconds": 900 }` | yes |
| chat (any path; you pass its URL) | `Authorization: Bearer <token>`, a TanStack AI (AG-UI) chat request | server-sent events | yes |
| `/api/store` | `{ store }` | `{ config }` or `{ error }` | no |
| `/api/starter` | `{ store }` | `{ starter }` or `{ error }` | no |
| `/api/options-card` | `{ store, handle }` | `{ card }` or `{ error }` | no, but without it there is no option picker |

The last three are resolved against the chat endpoint's origin, carry the same bearer token, and their
shapes are in [section 8](#8-store-branding-welcome-shelf-and-option-picker). Answer 401 for an
expired token: the client fetches a new one and retries once.

The chat endpoint receives `forwardedProps`: whatever you gave `createAssistant` (for example
`store`) plus `clientTools: ["add_to_cart", "checkout"]`. The core of a handler:

```ts
import { chat, chatParamsFromRequestBody, maxIterations, toServerSentEventsResponse } from '@tanstack/ai';
import { addToCartDef, checkoutDef } from 'capacitor-shopify-assistant';

export async function handle(request: Request) {
  // Check the bearer token and rate limits first: every request costs model tokens.
  const params = await chatParamsFromRequestBody(await request.json());
  const stream = chat({
    adapter: yourModelAdapter,
    messages: params.messages,
    threadId: params.threadId,
    runId: params.runId, // required: without it the loop stalls after a client tool, with no error
    parentRunId: params.parentRunId,
    ...(params.resume ? { resume: params.resume } : {}),
    agentLoopStrategy: maxIterations(8),
    // Definitions without an implementation are run by the client. Add your server tools too.
    tools: [addToCartDef, checkoutDef, ...yourServerTools],
  });
  return toServerSentEventsResponse(stream);
}
```

To show the shopper an error message, send it as a `RUN_ERROR` event in the stream (throw from the
generator you stream); the body of a non-2xx response is discarded by the chat client.

## 4. Create and start the assistant

```ts
import { Preferences } from '@capacitor/preferences';
import { createAssistant, createSessionTokenSource } from 'capacitor-shopify-assistant';
import type { KeyValueStorage } from 'capacitor-shopify-assistant';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

const storage: KeyValueStorage = {
  get: async (key) => (await Preferences.get({ key })).value,
  // Must reject when it cannot save.
  set: async (key, value) => {
    if (value === null) await Preferences.remove({ key });
    else await Preferences.set({ key, value });
  },
};

const storeDomain = 'your-store.myshopify.com';

export const assistant = createAssistant({
  plugin: ShopifyCheckoutKit,
  storefront: { storeDomain, storefrontAccessToken: 'your PUBLIC Storefront API token' },
  endpoint: 'https://your-server.example/api/chat',
  getSessionToken: createSessionTokenSource({ url: 'https://your-server.example/api/session' }),
  storage,
  forwardedProps: { store: storeDomain },
});

// Once, at app start, before anything touches the cart.
// If the app has customer sign-in, call ShopifyCheckoutKit.configureCustomerAccounts() before this.
void assistant.start();
```

Never put a private (admin or private Storefront) token or a model key in the app.

Other options: `storageKeyPrefix`, `threadId`, `transformCheckoutUrl(url)`, `fetch`, and
`storefront.apiVersion`. `createAssistant` throws `TypeError` for a bad endpoint or a blank domain or
token.

**Session tokens.** `createSessionTokenSource` POSTs to the URL, caches the token until 60 seconds
before it expires, and throws `SessionTokenError`. To authenticate differently, pass your own
`getSessionToken: ({ refresh }) => Promise<string>`; `refresh: true` means the last token got a 401.

## 5. The chat connection

`assistant.chatOptions` holds the connection (bearer token, one retry after a 401), the thread id, the
client tools with their implementations, and the forwarded props.

- React: `const { messages, sendMessage, isLoading, error, stop } = useChat(assistant.chatOptions);`
- Anything else: `new ChatClient(assistant.chatOptions)` from `@tanstack/ai-client`.

**The client-tool loop needs nothing from your UI.** When the model calls `add_to_cart` or `checkout`,
the library runs the implementation, sends the result back, and the reply continues. Keep the tools
from `chatOptions`; if you build your own options, pass `assistant.tools`. The server's side of the
loop is the `runId`/`resume` handling in section 3.

A message is `{ id, role: 'user' | 'assistant', parts }`. Handle these parts:

| `part.type` | Fields | Draw |
| --- | --- | --- |
| `text` | `content` (Markdown) | A bubble. Only turn `http(s)` links into links; never use `innerHTML`. |
| `tool-call` | `id`, `name`, `input`, `state`, `output?` | A status line while it runs; a card when its output is known. |
| `tool-result` | `toolCallId`, `content` (usually a JSON string), `state?` (`'error'`) | Nothing itself: it is the output of the call with that id. |

So the output of a call is `part.output ?? JSON.parse(the matching tool-result's content)`. Wrap the
parse in `try`: a result can be plain text. A call or result with `state: 'error'` failed; its text is
for the model, not the shopper. One reply can span several assistant messages.

## 6. Client tools: what runs on the device

The package implements both. This is what they take and return, which is what you draw. If you
implement your own instead, return exactly these shapes.

| Tool | Input | Output |
| --- | --- | --- |
| `add_to_cart` | `{ variantId: number, quantity?: number, title: string, price: string, image?: string \| null }` | `{ added: boolean, cartItemCount: number }` |
| `checkout` | `{}` | `{ opened: boolean, reason?: 'empty_cart' \| 'already_open' \| 'busy' \| 'failed' }` |

- A finished call is **not** necessarily a success: read `added` and `opened`.
- `added: false` can also mean the outcome is unknown (the reply was lost). Show the cart.
- `opened: true` means the checkout screen is showing, **not** that an order was placed.

Schemas: `addToCartDef`, `checkoutDef`, `addToCartInput`, `addToCartOutput`, `checkoutOutput`.

## 7. Server tools: what to draw

These are the tools of the reference server. Each output has a zod schema exported by the package;
use `schema.safeParse(output)` and ignore what does not parse. Prices are decimal strings **without a
currency**. Ids are numbers.

| Tool name | Schema | Type | Shape, and what the reference UI shows |
| --- | --- | --- | --- |
| `search_products` | `searchProductsOutput` | `SearchProductsOutput` | `{ products: ProductSummary[] }`: product cards |
| `browse_category` | `browseCategoryOutput` | `BrowseCategoryOutput` | `{ name, handle, products: ProductSummary[] }`: heading and cards |
| `show_variant` | `variantCard` | `VariantCard` | `ProductSummary & { variantId, variantTitle }`: one card, addable directly |
| `show_options` | `optionsCard` | `OptionsCard` | the option picker, below |
| `get_product_details` | `getProductDetailsOutput` | `GetProductDetailsOutput` | `{ productId, title, handle, url, description, options: { name, values: string[] }[], variants: { id, title, price, available }[], variantsComplete, note, image }`: load a picker for `handle` |
| `compare_products` | `comparisonOutput` | `ComparisonOutput` | `{ products, rows, recommended: handle \| null, bestFor: { [handle]: string } }`: a table |
| `suggest_bundle` | `suggestBundleOutput` | `SuggestBundleOutput` | `{ main: BundleLine \| null, items: BundleLine[], source }`: "complete the order"; nothing when `items` is empty |
| `list_categories` | none | | `{ categories: { name, handle, productCount: number \| null }[] }`: a status line only |
| `ask_business` | none | | `{ answer, links: { title, url }[] }`: a status line only; the model words the answer |

```ts
type ProductSummary = {
  productId: number; title: string; handle: string; price: string; compareAtPrice: string | null;
  available: boolean; image: string | null; url: string; productType: string; tags: string[]; snippet: string;
};

type OptionsCard = {
  productId: number; title: string; handle: string; url: string; productType: string; image: string | null;
  options: { name: string; values: { value: string; swatch: string | null }[] }[];
  variants: {
    id: number; options: string[]; // one value per option, same order
    price: string; compareAtPrice: string | null; available: boolean; image: string | null; lowStock: number | null;
  }[];
  selected: string[]; // preselected value of each option
  siblings: {
    label: string;
    items: { productId: number; handle: string; label: string; image: string | null; available: boolean }[];
  } | null; // the same item in other colours, as separate products
};

// compare_products
type ComparisonProduct = {
  productId: number; handle: string; title: string; url: string; image: string | null;
  price: string; priceVaries: boolean; compareAtPrice: string | null; available: boolean;
};
type ComparisonRow = { key: string; label: string; cells: { values: string[]; tone?: 'good' | 'warn' | 'bad' }[] };
// `cells[i]` belongs to `products[i]`.

type BundleLine = {
  productId: number; title: string; handle: string; variantId: number; variantTitle: string;
  price: string; compareAtPrice: string | null; available: boolean; image: string | null; url: string;
};
```

For the picker, `findVariant(card, selected)` returns the chosen variant (add its `id` to the cart),
`optionState(card, selected, optionIndex, value)` says `'ok' | 'soldout' | 'missing'`, and
`selectValue(card, selected, optionIndex, value)` returns the new selection after a tap.

## 8. Store branding, welcome shelf and option picker

```ts
import { loadOptionsCard, loadStarter, loadStore } from 'capacitor-shopify-assistant';
import type { Assistant } from 'capacitor-shopify-assistant';

export async function load(assistant: Assistant, handle: string) {
  const store = assistant.server.storeDomain;
  const branding = await loadStore({ data: { store } }, assistant.server);
  if ('config' in branding) console.log(branding.config.name, branding.config.greeting);
  const shelf = await loadStarter({ data: { store } }, assistant.server);
  if ('starter' in shelf) console.log(shelf.starter.label, shelf.starter.products);
  const picker = await loadOptionsCard({ data: { store, handle } }, assistant.server);
  if ('card' in picker) console.log(picker.card.options);
}
```

None of them rejects; a failure is `{ error }`.

- `config` (`PublicStoreConfig`): `{ domain, name, assistantName, greeting, logoUrl?, logoIsIcon,
  brandColor: string | null, brandText, currency, suggestions: string[], autoSuggestions }`
- `starter` (`Starter`): `{ label, products: ProductSummary[], productCount, productCountCapped,
  categoryCount, suggestions: string[] }`
- `card`: an `OptionsCard`.

## 9. Cart

`assistant.cart` is the real Shopify cart that the tools also use.

| Call | Does |
| --- | --- |
| `get()` | `Cart \| null`, the same object until it changes. |
| `subscribe(fn)` | Calls `fn(cart)` on every change; returns unsubscribe. Works with `useSyncExternalStore`. |
| `add(variantId, quantity)` | Resolves to the new `Cart`. Rejects with `StorefrontError`. |
| `setQuantity(lineId, quantity)` | Same; `0` removes the line. |
| `refresh()` | Fetches the cart; resolves `null` on failure, never rejects. Call it when your screen opens. |
| `clear()` | Forgets the cart. |

```ts
type Cart = {
  id: string; checkoutUrl: string; totalQuantity: number; subtotal: string; currencyCode: string;
  lines: { id: string; variantId: number; title: string; quantity: number; price: string; image: string | null }[];
  warnings?: { code: string; message: string }[]; // only on the cart a change returned
};
```

Stock:

- Sold out: `add` rejects with `error.code === 'out_of_stock'`.
- Not enough stock is **not** an error: you get fewer units and a warning
  (`MERCHANDISE_NOT_ENOUGH_STOCK`). Compare the returned quantity with what you asked for.
- After a `timeout`, `network` or `bad_response` error the change may have been applied. `refresh()`
  before letting the shopper try again.

## 10. Checkout

`await assistant.checkout()` opens Shopify's native checkout sheet for the cart and resolves to
`{ opened, reason? }`. It never rejects. Learn what happened next from `onCheckout`, subscribed
**before** `start()`:

| Event | Meaning | The cart |
| --- | --- | --- |
| `{ type: 'opened', cartId, customerAttached }` | The sheet is showing. | kept |
| `{ type: 'completed', cartId, orderLabel }` | The order was placed. | forgotten |
| `{ type: 'failed', cartId, code, cartCleared }` | Checkout failed. Tell the shopper: `describeCheckoutFailure(code)`. | forgotten if `cartCleared` |
| `{ type: 'dismissed', cartId }` | Closed. An order is looked for 5 seconds later. | kept |
| `{ type: 'recovered', cartId }` | An order was found that the app did not see complete. | forgotten |

**Pending order recovery** is automatic: `start()` and each return to the foreground ask the plugin
whether a checkout ended in an order while the app was away or killed, and emit `recovered`. You only
need to call `start()` early and handle the event like `completed`. Do not call
`ShopifyCheckoutKit.checkPendingCheckout()` yourself without sharing the result: the plugin reports
each order once. `stop()` removes the listeners.

If your app has customer sign-in, the signed-in customer is attached to the cart at checkout. To sign
out, pass the cart id: `ShopifyCheckoutKit.signOutCustomer({ cartId: (await assistant.cart.savedCartId()) ?? undefined })`.

## 11. Errors

| Where | What you get |
| --- | --- |
| A chat reply | `useChat`'s `onError(error)` / `error`. A server's own message arrives first in `onChunk` as `{ type: 'RUN_ERROR', message }`. `describeChatFailure(error, serverMessageOrNull)` turns both into a line for the shopper; `CHAT_NO_ANSWER` is the generic one. |
| Cart | `StorefrontError`, `code`: `not_configured`, `network`, `timeout`, `http`, `graphql`, `user_error`, `bad_response`, `out_of_stock`. |
| Session token | `SessionTokenError`, `code`: `network`, `http` (with `status`), `bad_response`. |
| Checkout | The `reason` of `checkout()`, and the `failed` event's `code`. |
| Store, shelf, picker | `{ error }`, never an exception. |

## 12. A complete custom UI

A chat with text, product cards, add to cart, cart summary and checkout, using only public exports.
Save it as `Chat.tsx`, import `assistant` from the file of section 4, and render `<Chat />`.

```tsx
import { useChat } from '@tanstack/ai-react';
import {
  CHAT_NO_ANSWER,
  StorefrontError,
  browseCategoryOutput,
  describeChatFailure,
  describeCheckoutFailure,
  findVariant,
  loadOptionsCard,
  optionState,
  optionsCard,
  searchProductsOutput,
  selectValue,
  suggestBundleOutput,
  variantCard,
} from 'capacitor-shopify-assistant';
import type { Assistant, OptionsCard, ProductSummary } from 'capacitor-shopify-assistant';
import { useEffect, useRef, useState, useSyncExternalStore } from 'react';

/** The whole screen. */
export function Chat({ assistant }: { assistant: Assistant }) {
  const cart = useSyncExternalStore(assistant.cart.subscribe, assistant.cart.get);
  const [input, setInput] = useState('');
  const [notice, setNotice] = useState('');
  const serverError = useRef<string | null>(null);
  const { messages, sendMessage, isLoading, stop } = useChat({
    ...assistant.chatOptions,
    onChunk: (chunk) => {
      if (chunk.type === 'RUN_ERROR') serverError.current = chunk.message;
    },
    onError: (error) => setNotice(describeChatFailure(error, serverError.current) || CHAT_NO_ANSWER),
  });

  useEffect(() => {
    void assistant.cart.refresh();
    return assistant.onCheckout((event) => {
      if (event.type === 'failed') setNotice(describeCheckoutFailure(event.code));
      if (event.type === 'completed' || event.type === 'recovered') setNotice('Thanks for your order!');
    });
  }, [assistant]);

  /** Adds one unit and says what happened. */
  async function add(variantId: number) {
    try {
      await assistant.cart.add(variantId, 1);
      setNotice(assistant.cart.get()?.warnings?.[0]?.message ?? 'Added to cart');
    } catch (error) {
      const soldOut = error instanceof StorefrontError && error.code === 'out_of_stock';
      setNotice(soldOut ? 'Sold out' : "Couldn't add that item. Check your cart before trying again.");
      await assistant.cart.refresh();
    }
  }

  function send() {
    if (!input.trim() || isLoading) return;
    setNotice('');
    serverError.current = null;
    void sendMessage(input.trim());
    setInput('');
  }

  async function checkout() {
    const result = await assistant.checkout();
    if (!result.opened) setNotice(`Couldn't open checkout (${result.reason ?? 'failed'})`);
  }

  return (
    <div>
      {messages.map((message) => (
        <div key={message.id}>
          {message.parts.map((part, i) => {
            if (part.type === 'text') {
              return (
                <p key={i}>
                  <b>{message.role === 'user' ? 'You' : 'Assistant'}:</b> {part.content}
                </p>
              );
            }
            if (part.type !== 'tool-call') return null;
            // The result of a server tool arrives as a separate part.
            let output: unknown = part.output;
            const result = message.parts.find((p) => p.type === 'tool-result' && p.toolCallId === part.id);
            if (output === undefined && result?.type === 'tool-result' && typeof result.content === 'string') {
              try {
                output = JSON.parse(result.content);
              } catch {
                // Plain text: nothing to draw.
              }
            }
            return <ToolView key={part.id} assistant={assistant} name={part.name} output={output} add={add} />;
          })}
        </div>
      ))}
      {isLoading && <p>Thinking…</p>}
      {notice && <p role="status">{notice}</p>}

      <form
        onSubmit={(e) => {
          e.preventDefault();
          send();
        }}
      >
        <input aria-label="Message" value={input} onChange={(e) => setInput(e.target.value)} />
        {isLoading ? (
          <button key="stop" type="button" onClick={stop}>
            Stop
          </button>
        ) : (
          <button key="send" type="submit">
            Send
          </button>
        )}
      </form>

      {cart && cart.lines.length > 0 && (
        <section aria-label="Cart">
          {cart.lines.map((line) => (
            <div key={line.id}>
              {line.quantity} × {line.title} ({line.price} {cart.currencyCode}){' '}
              <button onClick={() => void assistant.cart.setQuantity(line.id, 0).catch(() => setNotice('Try again'))}>
                Remove
              </button>
            </div>
          ))}
          <button onClick={() => void checkout()}>
            Check out: {cart.subtotal} {cart.currencyCode}
          </button>
        </section>
      )}
    </div>
  );
}

/** What one tool call shows. Add cases for the tools you want to draw. */
function ToolView({
  assistant,
  name,
  output,
  add,
}: {
  assistant: Assistant;
  name: string;
  output: unknown;
  add: (variantId: number) => Promise<void>;
}) {
  if (output === undefined) return <small>Working…</small>;
  /** Cards for a list of products; "Choose" opens the picker. */
  const cards = (products: ProductSummary[]) =>
    products.map((p) => <Product key={p.handle} assistant={assistant} product={p} add={add} />);

  if (name === 'search_products' || name === 'browse_category') {
    const parsed = (name === 'search_products' ? searchProductsOutput : browseCategoryOutput).safeParse(output);
    return parsed.success ? <>{cards(parsed.data.products)}</> : null;
  }
  if (name === 'show_variant') {
    const parsed = variantCard.safeParse(output);
    if (!parsed.success) return null;
    const v = parsed.data;
    return (
      <button disabled={!v.available} onClick={() => void add(v.variantId)}>
        Add {v.title} ({v.variantTitle}) {v.price}
      </button>
    );
  }
  if (name === 'show_options') {
    const parsed = optionsCard.safeParse(output);
    return parsed.success ? <Picker card={parsed.data} add={add} /> : null;
  }
  if (name === 'suggest_bundle') {
    const parsed = suggestBundleOutput.safeParse(output);
    if (!parsed.success) return null;
    return (
      <>
        {parsed.data.items.map((item) => (
          <button key={item.variantId} disabled={!item.available} onClick={() => void add(item.variantId)}>
            Add {item.title} {item.price}
          </button>
        ))}
      </>
    );
  }
  if (name === 'add_to_cart') {
    const added = (output as { added?: boolean }).added === true;
    return <small>{added ? 'Added to cart' : "Couldn't add that item"}</small>;
  }
  if (name === 'checkout') {
    const opened = (output as { opened?: boolean }).opened === true;
    return <small>{opened ? 'Checkout opened' : "Couldn't open checkout"}</small>;
  }
  return null;
}

/** One product, with its picker once asked for. */
function Product({
  assistant,
  product,
  add,
}: {
  assistant: Assistant;
  product: ProductSummary;
  add: (variantId: number) => Promise<void>;
}) {
  const [card, setCard] = useState<OptionsCard | null>(null);
  const [failed, setFailed] = useState(false);

  async function choose() {
    const data = { store: assistant.server.storeDomain, handle: product.handle };
    const result = await loadOptionsCard({ data }, assistant.server);
    if ('card' in result) setCard(result.card);
    else setFailed(true);
  }

  return (
    <div>
      {product.image && <img src={product.image} alt="" width={80} />}
      {product.title} {product.price}{' '}
      <button disabled={!product.available} onClick={() => void choose()}>
        {product.available ? 'Choose' : 'Sold out'}
      </button>
      {failed && <small>Couldn't load the options.</small>}
      {card && <Picker card={card} add={add} />}
    </div>
  );
}

/** Option buttons and "Add to cart" for the chosen variant. */
function Picker({ card, add }: { card: OptionsCard; add: (variantId: number) => Promise<void> }) {
  const [selected, setSelected] = useState(card.selected);
  const variant = findVariant(card, selected);
  return (
    <div>
      {card.options.map((option, index) => (
        <fieldset key={option.name}>
          <legend>{option.name}</legend>
          {option.values.map(({ value }) => (
            <button
              key={value}
              aria-pressed={selected[index] === value}
              disabled={optionState(card, selected, index, value) === 'soldout'}
              onClick={() => setSelected(selectValue(card, selected, index, value))}
            >
              {value}
            </button>
          ))}
        </fieldset>
      ))}
      <button disabled={!variant?.available} onClick={() => variant && void add(variant.id)}>
        {variant?.available ? `Add to cart: ${variant.price}` : 'Sold out'}
      </button>
    </div>
  );
}
```

Not in this example, but in the reference UI: the comparison table, the welcome shelf, product links,
Markdown, and styling.

## 13. Native setup

Build the web app, then `npx cap sync`.

- **iOS:** deployment target 16.0 or later. Nothing else for checkout.
- **Android:** `minSdkVersion = 26` in `android/variables.gradle`.
- Customer sign-in, geolocation and other checkout features are the plugin's: see its README.

Reaching a development server:

| Where the app runs | Server URL |
| --- | --- |
| iOS simulator | `http://localhost:<port>` works. |
| Physical phone | An `https` address, for example a tunnel to your server. `localhost` is the phone itself, and plain `http` is blocked. |
| Android emulator | An `https` address is simplest. For plain `http`, development only (not verified here): `adb reverse tcp:<port> tcp:<port>`, and `server: { androidScheme: 'http', cleartext: true }` in `capacitor.config.ts`, which also changes the app's origin to `http://localhost` (allow it by CORS). |

Do not ship cleartext settings. On the web, checkout navigates away from the page, so treat the web as
a development path only.

On a password-protected development store, Shopify's checkout shows the password page; see the
plugin's guide.

## 14. Checklist

- [ ] `assistant.start()` runs once at app start, after `configureCustomerAccounts()` if you use it.
- [ ] The server passes `runId`, `parentRunId` and `resume` to `chat()`.
- [ ] CORS allows `capacitor://localhost` and `https://localhost`.
- [ ] A reply with `add_to_cart` continues after the tool runs.
- [ ] A sold-out add and a stock-limited add are both reported.
- [ ] `completed` and `recovered` are handled the same way.
- [ ] No private token or model key is in the app bundle.
