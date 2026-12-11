// The sample app's plugin event listeners: log every event, report analytics data, forget a completed cart
// forget the orders cursor and clear the log when the customer session changes, and decline Android geolocation requests.
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import { toAnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';

import { byId, run, urlInput } from './dom';
import { clearLog, log } from './log';
import { resetOrdersPage } from './orders';
import { forgetCart } from './products';

/**
 * Logs every plugin event. Also forgets a completed cart and its URL, forgets the orders cursor on every
 * `customerSessionChange` (sign-in, sign-out and expiry, so a cursor never outlives its session), clears the log
 * on that same event, and declines Android geolocation requests.
 */
export async function registerListeners(): Promise<void> {
  await ShopifyCheckoutKit.addListener('checkoutStart', (event) => {
    log('checkoutStart', event);
    // Vendor-neutral begin_checkout data; send it to Firebase, Segment, ... in a real app.
    const analytics = toAnalyticsEvent('checkoutStart', event);
    if (analytics) log('analytics', analytics);
  });
  await ShopifyCheckoutKit.addListener('checkoutUpdate', (event) => log('checkoutUpdate', event));
  await ShopifyCheckoutKit.addListener('checkoutComplete', (event) => {
    // A completed cart cannot be reused; presenting its URL again fails with `cart_completed`.
    forgetCart();
    urlInput.value = '';
    byId('cart-status').textContent = '';
    log('checkoutComplete', event);
    // `purchase` data; undefined when this order was already reported.
    const analytics = toAnalyticsEvent('checkoutComplete', event);
    if (analytics) log('analytics', analytics);
  });
  await ShopifyCheckoutKit.addListener('checkoutFail', (event) => log('checkoutFail', event));
  await ShopifyCheckoutKit.addListener('checkoutDismiss', () => log('checkoutDismiss'));
  await ShopifyCheckoutKit.addListener('checkoutLinkClick', (event) => log('checkoutLinkClick', event));
  await ShopifyCheckoutKit.addListener('preloadStateChange', (event) => log('preloadStateChange', event));
  await ShopifyCheckoutKit.addListener('customerSessionChange', (event) => {
    resetOrdersPage();
    // The log holds the customer's orders, profile and addresses as JSON. Clear it on every change (sign-out,
    // expiry, and a sign-in, which replaces any earlier customer's session), so nobody reads the previous
    // customer's data. Reads still in flight are dropped by `sessionScoped`.
    clearLog();
    log('customerSessionChange', event);
  });
  await ShopifyCheckoutKit.addListener('geolocationRequest', (event) => {
    log('geolocationRequest', event);
    // The sample app declares no location permission, so it always declines.
    void run('respondToGeolocationRequest', () => ShopifyCheckoutKit.respondToGeolocationRequest({ allow: false }));
  });
}
