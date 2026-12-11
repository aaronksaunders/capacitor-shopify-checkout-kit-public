/**
 * Where this app reports checkout analytics. It uses `toAnalyticsEvent` from
 * `capacitor-shopify-checkout-kit/analytics`, which maps `checkoutStart` to `begin_checkout` and
 * `checkoutComplete` to `purchase` (amounts already converted from minor units) and returns
 * `undefined` for a purchase it has already returned, so a repeated `checkoutComplete` is not
 * counted twice.
 *
 * The demo has no analytics vendor: `sink` only logs. To use Firebase, Segment or another SDK, replace
 * `sink`'s body with its call, for example `analytics.track(event.name, event.params)`.
 */
import type { CheckoutEvent } from 'capacitor-shopify-checkout-kit';
import { toAnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';
import type { AnalyticsEvent } from 'capacitor-shopify-checkout-kit/analytics';

/** Receives each analytics event. Replace the body with your vendor's call. */
export function sink(event: AnalyticsEvent): void {
  console.info('[analytics]', event.name, event.params);
}

/**
 * Reports a `checkoutStart` or `checkoutComplete` event to `sink`. Does nothing for an order that was
 * already reported or has no order id. Never throws: analytics must not break checkout, so a failing
 * `sink` is logged.
 */
export function trackCheckout(type: 'checkoutStart' | 'checkoutComplete', event: CheckoutEvent): void {
  try {
    const analytics = toAnalyticsEvent(type, event);
    if (analytics) sink(analytics);
  } catch (error) {
    console.error(error);
  }
}
