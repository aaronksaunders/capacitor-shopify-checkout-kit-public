/**
 * Turns failures into messages a shopper can act on. Screens show these, never `error.message`,
 * GraphQL output or the plugin's diagnostic text. The exceptions are texts written for the shopper:
 * Shopify's cart user errors and the assistant server's own error message.
 */
import type { CheckoutErrorCode, CheckoutRejectCode } from 'capacitor-shopify-checkout-kit';

import { StorefrontError } from './storefront';

/** A title and a sentence for an error state, toast or alert. */
export interface FriendlyError {
  /** Short heading, for example "You're offline". */
  title: string;
  /** One or two sentences saying what to do. */
  message: string;
}

/**
 * Describes a Storefront API failure, or anything else thrown while loading the store. Shopify's
 * own cart user errors are shown as they are, because Shopify writes them for buyers.
 */
export function describeError(error: unknown): FriendlyError {
  if (error instanceof StorefrontError) {
    switch (error.kind) {
      case 'not-configured':
        return {
          title: 'Store not connected',
          message: 'Add the store domain and its public Storefront token to demo-app/.env, then rebuild the app.',
        };
      case 'offline':
        return { title: "You're offline", message: 'Check your connection and try again.' };
      case 'http':
        if (error.status === 401 || error.status === 403) {
          return { title: 'Store unavailable', message: "The store didn't accept this app's access token." };
        }
        if (error.status === 429) {
          return { title: 'Busy right now', message: 'Too many requests. Wait a moment and try again.' };
        }
        return { title: 'Store unavailable', message: 'The store is not responding. Please try again shortly.' };
      case 'cart':
        return {
          title: "Couldn't update your cart",
          message: error.userMessages[0] ?? 'Please try again.',
        };
      case 'api':
        return { title: 'Something went wrong', message: "We couldn't load the store. Please try again." };
    }
  }
  return { title: 'Something went wrong', message: 'Please try again.' };
}

/**
 * Describes a `checkoutFail` event by its code (never by its message), following the table in
 * "Error handling" in docs/GUIDE.md.
 */
export function describeCheckoutFailure(code: CheckoutErrorCode): FriendlyError {
  switch (code) {
    case 'storefront_password_required':
      return {
        title: 'Store is password-protected',
        message:
          'Checkout is not available while the store has a password. For a development store, turn on the dev store workaround in Settings (test builds only).',
      };
    case 'cart_expired':
    case 'cart_completed':
    case 'invalid_cart':
      return {
        title: 'Your cart has changed',
        message: 'This cart can no longer be checked out, so it was cleared. Please add your items again.',
      };
    case 'customer_account_required':
      return { title: 'Sign-in required', message: 'This store only allows checkout for signed-in customers.' };
    case 'network_error':
      return { title: "You're offline", message: 'Checkout needs a connection. Check it and try again.' };
    case 'web_view_not_supported':
      return {
        title: 'Update required',
        message: 'Update Android System WebView from the Play Store, then try again.',
      };
    case 'http_error':
    case 'web_content_process_terminated':
    case 'sdk_error':
    case 'unknown':
    default:
      return {
        title: "Checkout didn't finish",
        message: 'Something went wrong in checkout. Your cart is saved; please try again.',
      };
  }
}

/**
 * Whether checkout failed because the cart itself can no longer be checked out (already paid,
 * expired or invalid). The app then forgets the cart, or every retry would fail the same way.
 */
export function isDeadCart(code: CheckoutErrorCode): boolean {
  return code === 'cart_completed' || code === 'cart_expired' || code === 'invalid_cart';
}

/**
 * Describes a rejected checkout start: a `CheckoutRejectCode` of `present`, or `NOT_SIGNED_IN` and
 * `SESSION_EXPIRED` from attaching the customer.
 */
export function describeRejection(code: CheckoutRejectCode | undefined): FriendlyError {
  switch (code as string | undefined) {
    case 'NOT_SIGNED_IN':
    case 'SESSION_EXPIRED':
      // Checkout for the signed-in customer (accountCart.ts): the sign-in ended on the way.
      return { title: 'Your sign-in changed', message: 'Check your cart and tap Check out again.' };
    case 'INVALID_URL':
      return {
        title: "Checkout couldn't open",
        message: 'This cart has no valid checkout link. Please add your items again.',
      };
    case 'PRESENTATION_FAILED':
    case 'NO_VIEW_CONTROLLER':
    case 'NO_ACTIVITY':
    default:
      return { title: "Checkout couldn't open", message: 'Please try again in a moment.' };
  }
}
