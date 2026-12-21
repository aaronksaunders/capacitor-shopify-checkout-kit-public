# capacitor-shopify-assistant

> **Preview.** The API may change between preview releases.

The client side of an AI shopping assistant for Capacitor apps: chat, a real Shopify Storefront
cart, and native checkout through `capacitor-shopify-checkout-kit`.

**Testing:** its own tests use fakes: synthetic Storefront responses, a
fake plugin and a scripted model. It has also been tested inside [the sample app](../../demo-app/README.md#ai-assistant-preview),
with the checkout kit plugin, on iOS and Android, against a development store. The models used were
Claude (`claude-sonnet-5-5`) and a local Qwen model (`qwen3:14b` on Ollama).

- **iOS simulator and Android emulator (API 33):** the chat features.
- **Physical iPhone 15 Pro Max:** chat with Claude, product links that open in the app, native
  checkout, placing an order and clearing the cart afterwards.
- **Physical Samsung Galaxy Z Fold5:** search, opening a product link and going back, changing the cart
  quantity, checkout, and folding and unfolding the phone.

Placing an order on Android, signed-in customer checkout and recovering an order after the app is
killed have been tested on iOS and Android. Apple Pay and Google Pay are not implemented.

It has two layers. The main entry, with no React in it, gives you a cart, the two tools the model can
run on the device, and the options for a [TanStack AI](https://tanstack.com/ai) chat client.
`capacitor-shopify-assistant/react` is a **reference chat UI** on top of it, which you can use,
restyle, change piece by piece, or replace entirely. You supply the chat server, in any language: [Build your own server](BUILD-YOUR-OWN-SERVER.md) is the contract, and [shopify-ai-assistant-demo](https://github.com/aaronksaunders/shopify-ai-assistant-demo) has two reference servers you can run or copy: a full one (TanStack Start and TanStack AI) and a smaller one ([Express and the Vercel AI SDK](https://github.com/aaronksaunders/shopify-ai-assistant-demo/tree/main/examples/express)).

## The chat UI

```tsx
import type { Assistant } from 'capacitor-shopify-assistant';
import { AssistantChat } from 'capacitor-shopify-assistant/react';
import 'capacitor-shopify-assistant/react/styles.css';

export function Screen({ assistant }: { assistant: Assistant }) {
  return <AssistantChat assistant={assistant} fallback={{ name: 'My Store' }} />;
}
```

It needs `react` (18 or later) and `@tanstack/ai-react`, both optional peer dependencies. It has no
page chrome or navigation of its own and does not use Ionic; [the sample app](../../demo-app/src/pages/AssistantPage.tsx)
shows how to put it in an Ionic page.

| To change | Use |
| --- | --- |
| Colours, font, corners | CSS variables: `--sa-accent`, `--sa-font`, `--sa-radius`, … |
| Wording | the `text` prop |
| The page around it, a product card, the quantity control | the `components` prop |
| Where product links go | the `onOpenProduct` prop |
| Everything | your own UI on the main entry |

**[Replace the chat UI](REPLACING-THE-UI.md)** documents all of these, and is complete enough to build
a UI of your own from the installed package alone: the server contract, every tool result, the cart,
checkout, errors, native setup and a working example.

## Install

```sh
npm install capacitor-shopify-checkout-kit capacitor-shopify-assistant@beta
```

It is ESM only. `capacitor-shopify-checkout-kit` (0.2.0 or later) is an optional peer used for types
only: you pass the plugin object in, so there is never a second instance of it.

To work on the package inside this repository:

```sh
npm ci                                   # at the repository root: the plugin's types are built from here
cd packages/assistant
npm ci
npm run build
```

## Configuration

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import { createAssistant, createSessionTokenSource } from 'capacitor-shopify-assistant';

export const assistant = createAssistant({
  plugin: ShopifyCheckoutKit,
  storefront: {
    storeDomain: 'your-store.myshopify.com',
    storefrontAccessToken: 'your public Storefront API token',
  },
  endpoint: 'https://your-server.example/api/chat',
  getSessionToken: createSessionTokenSource({ url: 'https://your-server.example/api/session' }),
  forwardedProps: { store: 'your-store.myshopify.com' },
});
```

| Option | Required | Meaning |
| --- | --- | --- |
| `plugin` | yes | `ShopifyCheckoutKit`. |
| `storefront` | yes | `storeDomain` (the `<store>.myshopify.com` domain: the plugin's checkout settings accept no other), `storefrontAccessToken` (the public one) and optionally `apiVersion` (default `2026-10`). |
| `endpoint` | yes | Absolute `http(s)` URL of the chat endpoint (POST, server-sent events). |
| `getSessionToken` | yes | Returns the bearer token for the chat endpoint. It is called with `{ refresh: true }` after a 401, and the request is retried once. |
| `storage` | no | Where the cart id is saved. Default `localStorage`. |
| `storageKeyPrefix` | no | Default `shopify-assistant`. |
| `forwardedProps` | no | Sent with every chat request. `clientTools` is set by the package and cannot be overridden. |
| `threadId` | no | Default `assistant-<timestamp>`. |
| `transformCheckoutUrl` | no | Changes the checkout URL just before it is presented. If it throws, the original URL is used. |
| `fetch` | no | Used for Storefront and chat requests. |

`createAssistant` throws `TypeError` for an endpoint that is not an absolute `http(s)` URL, or a blank
store domain or token. It makes no request and adds no listener.

`createSessionTokenSource({ url })` expects the endpoint to answer a POST with
`{ "token": "...", "expiresInSeconds": 900 }`, and caches the token until 60 seconds before it
expires. It uses the global `fetch` unless you give it another.

In a Capacitor app, back `storage` with `@capacitor/preferences`, because a WebView's `localStorage`
can be cleared by the system. Pass it as the `storage` option:

```ts
import { Preferences } from '@capacitor/preferences';
import type { KeyValueStorage } from 'capacitor-shopify-assistant';

export const storage: KeyValueStorage = {
  get: async (key) => (await Preferences.get({ key })).value,
  set: async (key, value) => {
    if (value === null) await Preferences.remove({ key });
    else await Preferences.set({ key, value });
  },
};
```

## Starting the assistant

Subscribe to checkout events, then call `start()` once when the app starts, before anything else
touches the cart:

```ts
import type { Assistant } from 'capacitor-shopify-assistant';

export async function startAssistant(assistant: Assistant): Promise<void> {
  assistant.onCheckout((event) => {
    if (event.type === 'completed' || event.type === 'recovered') {
      console.log('Order placed for cart', event.cartId);
    }
  });
  await assistant.start();
}
```

`start()` waits for the page to load, gives the plugin the Storefront settings, adds its listeners,
restores the saved cart and checks for an order placed while the app was not running. It is
idempotent; `stop()` removes the listeners and cancels any scheduled order check. It does not call
the plugin's `configure()` or `configureCustomerAccounts()`: appearance and customer sign-in remain
the app's.

If your app has customer sign-in, call `configureCustomerAccounts()` **before** `start()`. At start,
a cart that may carry a customer's details is forgotten unless the plugin says someone is signed in,
and before that call it cannot say so.

## Signing out

The package does not sign customers out. Call the plugin yourself, and pass the cart id so that the
customer's details are removed from the cart at Shopify:

```ts
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { Assistant } from 'capacitor-shopify-assistant';

export async function signOut(assistant: Assistant): Promise<void> {
  const cartId = (await assistant.cart.savedCartId()) ?? undefined;
  await ShopifyCheckoutKit.signOutCustomer({ cartId });
}
```

Read the id before signing out: the assistant forgets an attached cart as soon as the session ends.

Then give `chatOptions` to a chat client:

```ts
import { ChatClient } from '@tanstack/ai-client';
import type { Assistant } from 'capacitor-shopify-assistant';

export async function ask(assistant: Assistant, text: string): Promise<void> {
  const client = new ChatClient(assistant.chatOptions);
  await client.sendMessage(text);
}
```

With React, pass the same object to `useChat` from `@tanstack/ai-react`.

## Tools

The model can run two tools on the device. The server declares them (`addToCartDef` and
`checkoutDef` are exported for that) and should declare only the ones listed in
`forwardedProps.clientTools`.

| Tool | Does | Answers |
| --- | --- | --- |
| `add_to_cart` | Adds a variant (numeric id) to the cart, one unit unless a quantity is given. | `{ added, cartItemCount }`. A failure is `added: false`, without error text. See below. |
| `checkout` | Opens Shopify checkout for the cart, attaching the signed-in customer if there is one. | `{ opened, reason? }`, where `reason` is `empty_cart`, `already_open`, `busy` or `failed`. |

`opened: true` means the checkout screen is showing, **not** that an order was placed. Tell the model
so in the server's prompt, and learn about orders from `onCheckout`.

Shopify does not refuse an add for lack of stock; it adds what it can and sends a warning. A
sold-out item is answered with `added: false`. When only some of the units fit, the answer is
`added: true` and `cartItemCount` is the real count, but the result has no field that says the
quantity was cut. To tell the shopper, show `assistant.cart.get()?.warnings` in your UI:

```ts
import type { Assistant } from 'capacitor-shopify-assistant';

export function watchStock(assistant: Assistant): void {
  assistant.cart.subscribe((cart) => {
    for (const warning of cart?.warnings ?? []) console.log(warning.message);
  });
}
```

When the connection drops or times out during an add, Shopify may have applied it. The package
fetches the cart and answers with what it finds. If it cannot find out, it answers `added: false`
although the item may be in the cart, so show the cart before adding again.

The result of a client tool arrives as the resumption of the run that asked for it, so the server
built on TanStack AI must pass `messages`, `threadId`, `runId`, `parentRunId` and `resume` from the request to `chat()` (other servers: see [Build your own server](BUILD-YOUR-OWN-SERVER.md#6-client-tools-and-the-tool-loop)).
**Do not leave out `runId`:** without it the loop stalls after the tool runs, with no error.

A UI button can call `assistant.checkout()`, which is the same as the `checkout` tool.

## Cart lifecycle

`assistant.cart` is the cart the tools use. `get()` returns it, `subscribe()` reports changes, and
`add(variantId, quantity)`, `setQuantity(lineId, quantity)`, `refresh()` and `clear()` change or
fetch it. `setQuantity` can end up with less than you asked for when stock is short: read the
quantity from the returned cart. Lines with no units are never listed. Only the cart id and a "customer attached" flag are saved on the device. A custom
`storage` must reject from `set` when it cannot save: if the flag cannot be saved, checkout does not
open and the cart is forgotten, because after a restart it would look anonymous.

| When | The cart | `onCheckout` event |
| --- | --- | --- |
| Checkout opens | kept | `opened` |
| The order completes | forgotten | `completed` |
| Checkout fails because the cart is completed, expired or invalid | forgotten | `failed` |
| Checkout fails for another reason | kept | `failed` |
| Checkout is closed | kept; checked for an order 5 seconds later | `dismissed` |
| An order is found at start, on return to the foreground, or after closing | the ordered cart is forgotten; a newer one is kept | `recovered` |
| Shopify no longer has the cart (start, return to the foreground, checkout after an offline start, or an add) | forgotten; the next add starts a new one | none |
| The customer signs out or the session expires, and the cart may carry their details | forgotten | none |
| At start or at checkout, the cart may carry a customer's details and nobody is signed in, or customer accounts are not configured or not available | forgotten; checkout does not open | none |
| At checkout, the "customer attached" flag cannot be saved | forgotten; checkout does not open | none |

An order placed while the app was not running is reported as `recovered` at the next `start()`. It
is missed if the app calls `cart.restore()`, `cart.refresh()` or `cart.add()` before `start()` and
that call finds the cart gone.

## Web

On the web, checkout navigates away from the app, so the chat on screen is lost, and the customer is
not attached. Treat the web as a development path.

## Not done yet

Order tools, a server handler and a sign-out method are not part of this package yet.
