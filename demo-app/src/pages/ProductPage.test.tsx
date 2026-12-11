/**
 * Render tests for which cart the product screen's "Add to cart" fills: opened from the assistant's
 * chat (`?from=assistant`) the assistant's, otherwise Ridgeline's own, and that it only reports
 * success when the item went in. Both carts are fakes and Ionic is stubbed with plain elements.
 *
 * Run: npx vitest run src/pages/ProductPage.test.tsx (in demo-app).
 */
import { StorefrontError } from 'capacitor-shopify-assistant';
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { makeVariant, usd } from '../test/fixtures';

/** The route's query string. */
const location = vi.hoisted(() => ({ search: '' }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ handle: 'board' }), useLocation: () => location }));

/** The assistant's cart, and whether this build has an assistant at all. */
const chat = vi.hoisted(() => ({ add: vi.fn<(variantId: number, quantity: number) => Promise<unknown>>(), on: true }));
vi.mock('../assistant/setup', () => ({
  get assistant() {
    return chat.on ? { cart: { add: chat.add } } : null;
  },
}));

/** Ridgeline's own cart, and the product the screen shows. */
const shop = vi.hoisted(() => ({
  add: vi.fn<(id: string, quantity: number) => Promise<unknown>>(),
  product: null as unknown,
}));
vi.mock('../services', () => {
  const state = { cart: null, addingVariantId: null };
  return {
    cart: { add: shop.add, get: () => state, subscribe: () => () => {} },
    cachedProduct: () => shop.product,
    loadProduct: async () => shop.product,
  };
});
vi.mock('../components/CartButton', () => ({
  CartButton: () => createElement('a', { 'data-testid': 'shop-cart' }),
}));

/** The toasts shown, and Ionic's router. */
const ui = vi.hoisted(() => ({
  toast: vi.fn<(options: Record<string, unknown>) => Promise<void>>(),
  router: { push: vi.fn(), goBack: vi.fn() },
}));
vi.mock('@ionic/react', () => {
  /** A stand-in Ionic component: a div around its children. */
  const plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const parts = Object.fromEntries(
    [
      'IonBackButton',
      'IonButtons',
      'IonContent',
      'IonFooter',
      'IonHeader',
      'IonIcon',
      'IonPage',
      'IonSkeletonText',
      'IonSpinner',
      'IonToolbar',
    ].map((name) => [name, plain]),
  );
  return {
    ...parts,
    IonButton: ({ children, disabled, onClick }: Record<string, unknown>) =>
      createElement('button', { type: 'button', disabled, onClick } as object, children as ReactNode),
    useIonToast: () => [ui.toast],
    useIonRouter: () => ui.router,
  };
});

import { ProductPage } from './ProductPage';

/** One board in two colours. */
const PRODUCT = {
  id: 'gid://shopify/Product/1',
  handle: 'board',
  title: 'Board',
  featuredImage: null,
  price: usd('10'),
  compareAtPrice: null,
  availableForSale: true,
  description: '',
  images: [],
  options: [{ name: 'Color', values: ['Ice', 'Dawn'] }],
  variants: [
    makeVariant('gid://shopify/ProductVariant/11', { Color: 'Ice' }),
    makeVariant('gid://shopify/ProductVariant/12', { Color: 'Dawn' }),
  ],
};

/** The element the screen is rendered into; rebuilt for every test. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Renders the screen as opened with the query string `search`. */
async function show(search: string): Promise<void> {
  location.search = search;
  await act(async () => root.render(createElement(ProductPage)));
}

/** The "Add to cart" bar's button. */
const addButton = () => [...container.querySelectorAll('button')].at(-1)!;

/** Taps it and lets pending promises settle. */
async function add(): Promise<void> {
  await act(async () => addButton().click());
}

/** Everything the toasts said. */
const said = () => ui.toast.mock.calls.map(([options]) => [options.header, options.message].filter(Boolean).join(': '));

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  chat.on = true;
  chat.add.mockReset().mockResolvedValue({});
  shop.add.mockReset().mockResolvedValue({});
  shop.product = PRODUCT;
  ui.toast.mockReset();
  ui.router.push.mockReset();
  ui.router.goBack.mockReset();
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('ProductPage opened from the shop', () => {
  it("adds to Ridgeline's cart and offers to view it", async () => {
    await show('');

    await add();

    expect(shop.add).toHaveBeenCalledExactlyOnceWith('gid://shopify/ProductVariant/11', 1);
    expect(chat.add).not.toHaveBeenCalled();
    expect(said()).toEqual(['Added to cart: Board']);
    expect(container.querySelector('[data-testid="shop-cart"]')).not.toBeNull();
  });
});

describe('ProductPage opened from the chat', () => {
  it("adds the selected variant to the assistant's cart", async () => {
    await show('?variant=12&from=assistant');

    await add();

    expect(chat.add).toHaveBeenCalledExactlyOnceWith(12, 1);
    expect(shop.add).not.toHaveBeenCalled();
    expect(said()).toEqual(["Added to the chat's cart: Board"]);
  });

  it('offers to go back to the chat, and no way into the other cart', async () => {
    await show('?from=assistant');

    await add();
    const [button] = ui.toast.mock.calls[0][0].buttons as { text: string; handler: () => void }[];
    button.handler();

    expect(button.text).toBe('Back to chat');
    expect(ui.router.goBack).toHaveBeenCalledOnce();
    expect(ui.router.push).not.toHaveBeenCalled();
    expect(container.querySelector('[data-testid="shop-cart"]')).toBeNull();
  });

  it.each([
    ['out_of_stock', "Sold out: There isn't enough stock, so it wasn't added."],
    ['timeout', "Couldn't confirm the add: Check the chat's cart before trying again."],
    ['network', "Couldn't confirm the add: Check the chat's cart before trying again."],
    ['bad_response', "Couldn't confirm the add: Check the chat's cart before trying again."],
    ['user_error', "Couldn't add to cart: Please try again."],
    ['http', "Couldn't add to cart: Please try again."],
  ] as const)('does not claim success after %s', async (code, message) => {
    chat.add.mockRejectedValue(new StorefrontError(code, 'no'));
    await show('?from=assistant');

    await add();

    expect(said()).toEqual([message]);
    expect(ui.toast.mock.calls[0][0].color).toBe('danger');
    expect(addButton().disabled).toBe(false);
  });

  it('adds once however often the button is tapped while adding', async () => {
    /** Lets the pending add succeed. */
    let finish = () => {};
    chat.add.mockReturnValue(new Promise<void>((resolve) => (finish = resolve)));
    await show('?from=assistant');

    await add();
    expect(addButton().disabled).toBe(true);
    expect(said()).toEqual([]);
    await add();
    await act(async () => finish());

    expect(chat.add).toHaveBeenCalledOnce();
    expect(said()).toHaveLength(1);
  });

  it("uses Ridgeline's cart in a build without an assistant", async () => {
    chat.on = false;
    await show('?from=assistant');

    await add();

    expect(shop.add).toHaveBeenCalledOnce();
    expect(container.querySelector('[data-testid="shop-cart"]')).not.toBeNull();
  });
});
