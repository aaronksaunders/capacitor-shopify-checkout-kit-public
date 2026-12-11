// Wires the sample app's controls to the plugin and logs every call result and event on screen.
// Element ids and `aria-label`s are in index.html; the Maestro flows in `.maestro/` match the labels
// and log headings, so change them together. The helpers live in `dom.ts`, the product list and cart in
// `products.ts` and the plugin event listeners in `listeners.ts`.
import { Capacitor } from '@capacitor/core';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CheckoutAppearance, ColorScheme } from 'capacitor-shopify-checkout-kit';

import { appearanceSelect, byId, checkoutUrl, colorSchemeSelect, onClick, run, urlInput } from './dom';
import { registerListeners } from './listeners';
import { clearLog, log, logError } from './log';
import { deleteLastAddress, listAddresses, makeSecondDefault } from './addresses';
import {
  customerProfile,
  ensureAccounts,
  firstOrderDetail,
  ordersPage,
  resetOrdersPage,
  sessionScoped,
  signInWithHint,
} from './orders';
import { currentCartId, renderProducts } from './products';
import { fetchProducts, hasAccessToken, STOREFRONT_API_VERSION, storeDomain } from './storefront';

/** Long enough for the sheet to be up before the app closes it. */
const DISMISS_DELAY_MS = 3000;

/**
 * "Present, then dismiss after 3 s". The sheet covers the app's buttons, so closing it from code has
 * to be scheduled up front. Calls `dismiss()` only when this `present` opened a checkout.
 */
async function presentThenDismiss(): Promise<void> {
  try {
    const result = await ShopifyCheckoutKit.present({ url: checkoutUrl() });
    log('present resolved', result);
    // Leave a checkout this tap did not open alone.
    if (!result.presented) return;
  } catch (error) {
    logError('present', error);
    return;
  }
  await new Promise((resolve) => setTimeout(resolve, DISMISS_DELAY_MS));
  await run('dismiss', () => ShopifyCheckoutKit.dismiss());
}

/**
 * "Present twice", like a double tap: the second call does not wait for the first. The second is
 * expected to resolve `presented: false`.
 */
function presentTwice(): void {
  const url = checkoutUrl();
  for (const call of [1, 2]) {
    // The call number is in the payload so the two results can be told apart.
    void run(`present #${call}`, async () => ({ call, ...(await ShopifyCheckoutKit.present({ url })) }));
  }
}

/** The `appearance` option matching the two pickers. */
function selectedAppearance(): CheckoutAppearance {
  if (appearanceSelect.value === 'app') {
    return { type: 'app', colorScheme: colorSchemeSelect.value as ColorScheme };
  }
  return { type: 'storefront' };
}

/** Attaches the handlers for every control. */
function bindControls(): void {
  // Enter closes the keyboard, which would otherwise cover the buttons.
  urlInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter') urlInput.blur();
  });

  onClick('load-products', async () => {
    try {
      const products = await fetchProducts();
      renderProducts(products);
      log('loadProducts resolved', { count: products.length });
    } catch (error) {
      logError('loadProducts', error);
    }
  });

  /** The color scheme only applies to the `app` appearance. */
  const syncColorScheme = (): void => {
    colorSchemeSelect.disabled = appearanceSelect.value !== 'app';
  };
  appearanceSelect.addEventListener('change', syncColorScheme);
  syncColorScheme();

  onClick('configure', () =>
    run('configure', () => ShopifyCheckoutKit.configure({ appearance: selectedAppearance() })),
  );
  onClick('preload', () => run('preload', () => ShopifyCheckoutKit.preload({ url: checkoutUrl() })));
  onClick('present', () => run('present', () => ShopifyCheckoutKit.present({ url: checkoutUrl() })));
  onClick('present-then-dismiss', presentThenDismiss);
  onClick('present-twice', presentTwice);
  // While the native sheet covers the app this button cannot be tapped, so it is
  // mostly useful for checking that dismissing with nothing open is harmless.
  onClick('dismiss', () => run('dismiss', () => ShopifyCheckoutKit.dismiss()));
  onClick('sign-in', () =>
    run('signInCustomer', () => signInWithHint(byId<HTMLInputElement>('sign-in-email').value, navigator.language)),
  );
  onClick('sign-out', () =>
    run('signOutCustomer', async () => {
      await ensureAccounts();
      await ShopifyCheckoutKit.signOutCustomer({ cartId: currentCartId() });
      // No `customerSessionChange` follows when nothing was signed in, so end the session's traces here too.
      resetOrdersPage();
      clearLog();
    }),
  );
  /** Search text of the Orders section. */
  const orderSearch = byId<HTMLInputElement>('order-search');
  onClick('load-orders', () => run('getCustomerOrders', () => ordersPage(orderSearch.value, false)));
  onClick('next-orders', () => run('getCustomerOrders (next page)', () => ordersPage(orderSearch.value, true)));
  onClick('load-profile', () => run('getCustomerProfile', () => sessionScoped(customerProfile)));
  onClick('list-addresses', () => run('getCustomerProfile (addresses)', () => sessionScoped(listAddresses)));
  onClick('second-default', () => run('setDefaultCustomerAddress (second)', () => sessionScoped(makeSecondDefault)));
  onClick('delete-last-address', () => run('deleteCustomerAddress (last)', () => sessionScoped(deleteLastAddress)));
  onClick('open-first-order', () => run('getCustomerOrder (newest)', () => sessionScoped(firstOrderDetail)));
  onClick('track-order', () =>
    run('getOrderTracking', () =>
      sessionScoped(async () => {
        await ensureAccounts();
        return ShopifyCheckoutKit.getOrderTracking({ orderNumber: byId<HTMLInputElement>('order-number').value });
      }),
    ),
  );
  onClick('clear-log', clearLog);
}

/** Shows which `.env` settings the build has, never the token itself. */
function showStoreStatus(): void {
  byId('store-domain-status').textContent = storeDomain ? `set (${storeDomain})` : 'not set';
  byId('store-token-status').textContent = hasAccessToken ? 'set' : 'not set';
  byId('api-version').textContent = STOREFRONT_API_VERSION;
}

/**
 * Entry point. "Ready on <platform>" appears once listeners and controls are set up; the Maestro
 * launch subflow waits for it.
 */
async function start(): Promise<void> {
  showStoreStatus();
  // Listen first, so no event from an early tap is missed.
  try {
    await registerListeners();
  } catch (error) {
    logError('addListener', error);
  }
  bindControls();
  byId('app-status').textContent = `Ready on ${Capacitor.getPlatform()}`;
}

// Capacitor's Android bridge drops every plugin listener when the page starts loading
// (`Bridge.reset()` from `onPageStarted`), and that callback can arrive after early scripts have
// already called `addListener`, which silently loses all events. Starting after the window `load`
// event keeps the listeners. See the "Known limitations" section of the plugin README.
if (document.readyState === 'complete') {
  void start();
} else {
  window.addEventListener('load', () => void start(), { once: true });
}
