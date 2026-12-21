// The sample app's plugin event listeners: log every event, report analytics data, forget a completed cart and
// decline Android geolocation requests. The biometric sign-in package adds its own listeners (accounts.ts);
// main.ts clears the log and the orders cursor when the customer changes.
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import { toAnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';

import { run } from './dom';
import { log } from './log';
import { forgetCart } from './products';

/**
 * Logs every plugin event (`customerSessionChange` without the customer's name and email), forgets a completed
 * cart and its URL, and declines Android geolocation requests.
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
    // `forgetCart` also empties the URL field and the cart status.
    forgetCart();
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
    // Without the customer's name and email: the event carries them also while the app is signed out
    // (biometric sign-in keeps the Shopify session), and they are to be shown only when signed in.
    log('customerSessionChange', { signedIn: event.signedIn, reason: event.reason });
  });
  await ShopifyCheckoutKit.addListener('geolocationRequest', (event) => {
    log('geolocationRequest', event);
    // The sample app declares no location permission, so it always declines.
    void run('respondToGeolocationRequest', () => ShopifyCheckoutKit.respondToGeolocationRequest({ allow: false }));
  });
}
