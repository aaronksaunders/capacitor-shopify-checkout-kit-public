/**
 * Render tests for the two screens that show a customer's data, the Orders screen and the order detail
 * screen: they must show nothing of customer A to customer B (or to nobody) after A signs out. Ionic keeps
 * earlier screens mounted under later ones, so these screens stay alive across a sign-out; the tests change
 * `customerSession` while the screen is mounted, as the plugin's `customerSessionChange` does. Ionic is stubbed
 * with plain elements and the plugin is a fake. Run: npm test (from demo-app).
 */
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Stands in for the plugin's order methods. */
const plugin = vi.hoisted(() => ({
  getCustomerOrders: vi.fn(),
  getCustomerOrder: vi.fn(),
  getOrderTracking: vi.fn(),
}));
vi.mock('capacitor-shopify-checkout-kit', () => ({ ShopifyCheckoutKit: plugin }));
/** Reads go straight through; the package's own guard is tested in packages/biometric-sign-in. */
vi.mock('../account/accounts', () => ({ accounts: { customerRead: (read: () => unknown) => read() } }));
vi.mock('@capacitor/core', () => ({ Capacitor: { isNativePlatform: () => false } }));
vi.mock('../checkout/checkout', () => ({ pageLoaded: () => Promise.resolve() }));
vi.mock('../services', () => ({ productPathForOrderLine: () => Promise.resolve(null) }));
vi.mock('react-router-dom', () => ({ useParams: () => ({ id: encodeURIComponent('gid://shopify/Order/1') }) }));

/** Ionic components as plain elements; a search bar is an input that reports typing as `onIonInput`. */
vi.mock('@ionic/react', () => {
  /** A stand-in Ionic component: a div around its children. */
  const plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  const parts = Object.fromEntries(
    [
      'IonPage',
      'IonHeader',
      'IonToolbar',
      'IonButtons',
      'IonBackButton',
      'IonTitle',
      'IonContent',
      'IonList',
      'IonListHeader',
      'IonItem',
      'IonLabel',
      'IonNote',
      'IonSelect',
      'IonSelectOption',
      'IonThumbnail',
      'IonSpinner',
      'IonIcon',
      'IonButton',
      'IonInfiniteScroll',
      'IonInfiniteScrollContent',
    ].map((name) => [name, plain]),
  );
  return {
    ...parts,
    IonSearchbar: ({ value, placeholder, onIonInput }: Record<string, unknown>) =>
      createElement('input', {
        placeholder,
        value: String(value ?? ''),
        onChange: (event: { target: { value: string } }) =>
          (onIonInput as (e: { detail: { value: string } }) => void)({ detail: { value: event.target.value } }),
      }),
    useIonRouter: () => ({ push: vi.fn() }),
  };
});

import { customerSession } from '../account/account';
import { OrderDetailPage } from './OrderDetailPage';
import { OrdersPage } from './OrdersPage';

/** An order of customer A, with text that must never reach B. */
const ORDER_A = {
  id: 'gid://shopify/Order/1',
  name: '#A-SECRET',
  status: 'fulfilled',
  processedAt: '2026-06-30T12:00:00Z',
  total: { amount: '10.00', currencyCode: 'USD' },
  statusPageUrl: 'https://shop.example/status',
  fulfillments: [],
  lineItems: [],
  shippingAddress: { name: 'Alice', address1: '1 Private Rd' },
  discounts: [],
  refunds: [],
};

/** A signed-in session of customer `id`. */
const signedIn = (id: string) => ({ signedIn: true as const, customer: { id: `gid://shopify/Customer/${id}` } });

/** The element the screen is rendered into; rebuilt for every test. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Renders `element` and lets pending promises settle. */
async function show(element: ReactNode): Promise<void> {
  await act(async () => root.render(element));
  await act(async () => {});
}

/** Changes the session, as a `customerSessionChange` event does. */
async function setSession(session: Parameters<typeof customerSession.set>[0]): Promise<void> {
  await act(async () => customerSession.set(session));
  await act(async () => {});
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  customerSession.set(signedIn('A'));
  plugin.getCustomerOrders.mockReset().mockResolvedValue({ orders: [], hasNextPage: false });
  plugin.getCustomerOrder.mockReset().mockResolvedValue(ORDER_A);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('OrderDetailPage', () => {
  it('shows the order while signed in, and the sign-in message instead after sign-out', async () => {
    await show(createElement(OrderDetailPage));
    expect(container.textContent).toContain('1 Private Rd');

    await setSession({ signedIn: false });

    expect(container.textContent).not.toContain('A-SECRET');
    expect(container.textContent).not.toContain('1 Private Rd');
    expect(container.textContent).toContain('Sign in to see this order');
  });
});

describe('OrdersPage', () => {
  it("sends none of customer A's search to customer B, and shows B blank boxes", async () => {
    await show(createElement(OrdersPage));
    const [numberBox, searchBox] = [...container.querySelectorAll('input')];
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(numberBox, '1042');
      numberBox.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await act(async () => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value')!.set!.call(searchBox, 'secret-gift');
      searchBox.dispatchEvent(new Event('input', { bubbles: true }));
    });
    expect(plugin.getCustomerOrders).toHaveBeenLastCalledWith(expect.objectContaining({ search: 'secret-gift' }));

    await setSession({ signedIn: false });
    plugin.getCustomerOrders.mockClear();
    await setSession(signedIn('B'));

    expect(plugin.getCustomerOrders).toHaveBeenCalled();
    for (const [options] of plugin.getCustomerOrders.mock.calls) expect(options.search).toBeUndefined();
    const boxes = [...container.querySelectorAll('input')];
    expect(boxes.map((box) => box.value)).toEqual(['', '']);
  });

  it('drops an orders answer that arrives after sign-out', async () => {
    let answer!: (page: unknown) => void;
    plugin.getCustomerOrders.mockReturnValueOnce(new Promise((resolve) => (answer = resolve)));
    await show(createElement(OrdersPage));
    await setSession({ signedIn: false });
    await act(async () => answer({ orders: [{ ...ORDER_A, lineItems: [] }], hasNextPage: false }));

    expect(container.textContent).not.toContain('A-SECRET');
  });
});
