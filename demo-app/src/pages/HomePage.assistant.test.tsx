/**
 * The home screen's way into the assistant: a header button to `/assistant`, only when the assistant is
 * set up. Ionic, the app's services and the product components are stubs.
 *
 * Run: npx vitest run src/pages/HomePage.assistant.test.tsx (in demo-app).
 */
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** Whether the assistant is set up; each test chooses. */
const state = vi.hoisted(() => ({ available: false }));
vi.mock('../assistant/setup', () => ({
  get assistantAvailable() {
    return state.available;
  },
  assistant: null,
}));
vi.mock('../services', () => ({
  loadProducts: () => Promise.resolve([]),
  settings: {
    get: () => SETTINGS,
    subscribe: () => () => {},
  },
}));
vi.mock('../components/CartButton', () => ({ CartButton: () => null }));
vi.mock('../components/BrandMark', () => ({ BrandMark: () => null }));
vi.mock('../components/ProductCard', () => ({ ProductCard: () => null, ProductCardSkeleton: () => null }));
vi.mock('../components/StateMessage', () => ({ StateMessage: () => null }));

/** Ionic components as plain elements; a button keeps its `routerLink` and label. */
vi.mock('@ionic/react', () => {
  /** A stand-in Ionic component: a div around its children. */
  const plain = ({ children }: { children?: ReactNode }) => createElement('div', null, children);
  return {
    ...Object.fromEntries(
      [
        'IonButtons',
        'IonContent',
        'IonHeader',
        'IonIcon',
        'IonPage',
        'IonRefresher',
        'IonRefresherContent',
        'IonTitle',
        'IonToolbar',
      ].map((name) => [name, plain]),
    ),
    IonButton: ({ children, routerLink, ...rest }: Record<string, unknown>) =>
      createElement('a', { href: routerLink, 'aria-label': rest['aria-label'] }, children as ReactNode),
  };
});

import { HomePage } from './HomePage';

/** The settings the screen reads; one object, so the store snapshot is stable. */
const SETTINGS = { fullCatalog: false };

/** The element the screen is rendered into; rebuilt for every test. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Renders the home screen and lets pending promises settle. */
async function show(): Promise<void> {
  await act(async () => root.render(createElement(HomePage)));
  await act(async () => {});
}

beforeEach(() => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('HomePage assistant button', () => {
  it('opens the assistant, and has a label for screen readers', async () => {
    state.available = true;
    await show();

    const link = container.querySelector('a[href="/assistant"]');
    expect(link).not.toBeNull();
    expect(link!.getAttribute('aria-label')).toMatch(/assistant/i);
  });

  it('is not shown when the assistant is not set up', async () => {
    state.available = false;
    await show();

    expect(container.querySelector('a[href="/assistant"]')).toBeNull();
    expect(container.querySelector('a[href="/settings"]')).not.toBeNull();
  });
});
