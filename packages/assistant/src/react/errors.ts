/** What the chat says when a reply or a checkout fails. */
import type { CheckoutErrorCode } from 'capacitor-shopify-checkout-kit';

/**
 * Describes a failed checkout by its event's code (never by its message). Replace with
 * `AssistantChat`'s `text.checkoutFailed`.
 */
export function describeCheckoutFailure(code: CheckoutErrorCode): string {
  switch (code) {
    case 'storefront_password_required':
      return 'Checkout is not available while the store has a password.';
    case 'cart_expired':
    case 'cart_completed':
    case 'invalid_cart':
      return 'This cart can no longer be checked out, so it was cleared. Please add your items again.';
    case 'customer_account_required':
      return 'This store only allows checkout for signed-in customers.';
    case 'network_error':
      return 'Checkout needs a connection. Check it and try again.';
    case 'web_view_not_supported':
      return 'Update Android System WebView from the Play Store, then try again.';
    default:
      return 'Something went wrong in checkout. Your cart is saved; please try again.';
  }
}

/** The assistant's reply failed and there is nothing more exact to say. */
export const CHAT_NO_ANSWER = "The assistant couldn't answer. Check your connection and try again.";

/** What an HTTP status that refused a chat request means. Other statuses get `CHAT_NO_ANSWER`. */
const CHAT_STATUS_MESSAGES: Record<number, string> = {
  401: "The assistant isn't available to this app right now. Please try again later.",
  403: "The assistant isn't available to this app right now. Please try again later.",
  // The assistant server's own words for its rate limit.
  429: 'Too many requests. Please wait a moment and try again.',
  503: 'The assistant is unavailable right now. Please try again later.',
};

/** The numeric `status` of an error, if it has one. */
function statusOf(error: unknown): number | undefined {
  const status = (error as { status?: unknown } | null | undefined)?.status;
  return typeof status === 'number' ? status : undefined;
}

/**
 * The line that ends the thread when the assistant's reply fails.
 *
 * `serverMessage` is the message of a `RUN_ERROR` event the server sent for this reply, or `null`.
 * When it is what `error` says, it is shown, because the server writes those for the shopper. Any
 * other error text is the chat library's or the platform's ("HTTP error! status: 429", "Load
 * failed") and is replaced according to the HTTP status: the error's own (the chat endpoint), or its
 * cause's (the session endpoint, whose error the library wraps).
 */
export function describeChatFailure(error: Error, serverMessage: string | null): string {
  if (error.message === serverMessage) return `Something went wrong: ${serverMessage}`;
  const status = statusOf(error) ?? statusOf(error.cause);
  return (status !== undefined && CHAT_STATUS_MESSAGES[status]) || CHAT_NO_ANSWER;
}
