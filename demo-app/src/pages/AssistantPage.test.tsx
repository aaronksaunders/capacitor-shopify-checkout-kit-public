/**
 * Tests for what the assistant screen adds around the package's `AssistantChat` (which has its own
 * tests in packages/assistant): the Ionic frame, the app's quantity stepper and wording, product links
 * opening the app's product screen, Android's back button, and the screen without an assistant.
 *
 * The assistant is a fake; the server cannot be reached, so the chat keeps its fallback branding.
 * Ionic is stubbed with plain elements.
 *
 * Run: npx vitest run src/pages/AssistantPage.test.tsx (in demo-app, after `npm run plugin:refresh`).
 */
import { clientTools, createChatClientOptions, stream } from '@tanstack/ai-client';
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The assistant the screen sees; each test sets it before rendering. */
const holder = vi.hoisted(() => ({ assistant: null as unknown }));
vi.mock('../assistant/setup', () => ({
  get assistant() {
    return holder.assistant;
  },
}));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock('../services', () => ({ storefront: { fetchShopCurrency: async () => 'USD' } }));
/** Ionic's router, which the screen pushes the product screen onto. */
const router = vi.hoisted(() => ({ push: vi.fn<(path: string) => void>() }));

/** Ionic components as plain elements; `IonPage` keeps its class, which carries the theme. */
vi.mock('@ionic/react', () => {
  /** A stand-in Ionic component: a div around its children. */
  const plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const names = 'Header Footer Toolbar Buttons BackButton Title Content Icon Spinner'.split(' ');
  return {
    ...Object.fromEntries(names.map((name) => [`Ion${name}`, plain])),
    useIonRouter: () => router,
    IonPage: ({ children, className }: Record<string, unknown>) =>
      createElement('div', { className, 'data-page': true }, children as ReactNode),
  };
});

import { AssistantPage } from './AssistantPage';

/** A fake assistant with one item in its cart and one product link in its conversation. */
function fakeAssistant() {
  const cart = {
    id: 'gid://shopify/Cart/1',
    checkoutUrl: 'https://shop.example/cart/c/1',
    totalQuantity: 1,
    subtotal: '49.00',
    currencyCode: 'USD',
    lines: [{ id: 'line-1', variantId: 1, title: 'Rope Leash', quantity: 1, price: '49.00', image: null }],
  };
  return {
    server: {
      endpoint: 'https://chat.example/api/chat',
      storeDomain: 'shop.example',
      getSessionToken: () => Promise.reject(new Error('offline')),
    },
    cart: { get: () => cart, subscribe: () => () => {}, refresh: async () => cart },
    onCheckout: () => () => {},
    chatOptions: createChatClientOptions({
      connection: stream(async function* () {}),
      threadId: 'test',
      tools: clientTools(),
      initialMessages: [
        {
          id: 'm',
          role: 'assistant',
          parts: [{ type: 'text', content: 'Try [this](https://shop.example/products/the-board?variant=42).' }],
        },
      ],
    }),
  };
}

/** The element the screen is rendered into; rebuilt for every test. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Renders the screen and lets pending promises settle. */
async function show(): Promise<void> {
  await act(async () => root.render(createElement(AssistantPage)));
  await act(async () => {});
}

/** The element matching `selector`. Fails the test when there is none. */
function one(selector: string): HTMLElement {
  const found = container.querySelector<HTMLElement>(selector);
  expect(found, selector).not.toBeNull();
  return found!;
}

/**
 * Presses Android's back button as Ionic reports it, and runs the handler the screen registered.
 * Returns true when the press was left to others (the router).
 */
async function pressBack(): Promise<boolean> {
  const handlers: ((next: () => void) => void)[] = [];
  /** Ionic's `register`: keeps what the screen asks for. */
  const register = (priority: number, run: (next: () => void) => void) => {
    // The router is priority 0.
    expect(priority).toBeGreaterThan(0);
    handlers.push(run);
  };
  document.dispatchEvent(new CustomEvent('ionBackButton', { detail: { register } }));
  if (!handlers[0]) return true;
  let passedOn = false;
  await act(async () => handlers[0](() => (passedOn = true)));
  return passedOn;
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  Element.prototype.scrollIntoView = () => {};
  container = document.body.appendChild(document.createElement('div'));
  root = createRoot(container);
  holder.assistant = fakeAssistant();
  router.push.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('AssistantPage', () => {
  it('shows the chat in the Ionic page, under the app name until the server answers', async () => {
    await show();

    expect(one('[data-page]').classList.contains('sa-chat')).toBe(true);
    expect(one('.brand').textContent).toContain('Ridgeline');
  });

  it("uses the app's quantity stepper in the cart drawer", async () => {
    await show();
    await act(async () => one('button.cart-btn').click());

    expect(one('aside.cart .rl-stepper')).toBeDefined();
  });

  it("opens a product link on the app's product screen", async () => {
    await show();
    await act(async () => one('.msg a[href*="/products/"]').click());

    expect(router.push).toHaveBeenCalledExactlyOnceWith('/product/the-board?variant=42&from=assistant');
  });

  it("closes the drawer on Android's back button instead of leaving the screen", async () => {
    await show();
    await act(async () => one('button.cart-btn').click());

    expect(await pressBack()).toBe(false);
    expect(container.querySelector('aside.cart')).toBeNull();
    // With the drawer closed, back is the router's again.
    expect(await pressBack()).toBe(true);
  });

  it('leaves back alone while another screen covers this one', async () => {
    await show();
    await act(async () => one('button.cart-btn').click());
    one('[data-page]').classList.add('ion-page-hidden');

    expect(await pressBack()).toBe(true);
    expect(container.querySelector('aside.cart')).not.toBeNull();
  });

  it('says the assistant is not set up, for someone who opens the route directly', async () => {
    holder.assistant = null;
    await show();

    expect(container.textContent).toContain('Assistant not set up');
  });
});
