/**
 * How the assistant screen words the client tools (`add_to_cart`, `checkout`), which can finish without
 * having done anything: used by the thread's activity chips (ui/ChatThread.tsx) and the cards. Pure.
 */

/** The status shown for an item that could not be added, also by a card whose add failed. */
export const ADD_FAILED = "Couldn't add that item";

/** The status shown when checkout did not open and there is no more specific reason. */
const CHECKOUT_FAILED = "Couldn't open checkout";

/** `value` as an object whose properties can be read, or an empty one for anything else. */
function asRecord(value: unknown): Record<string, unknown> {
  return typeof value === 'object' && value !== null ? (value as Record<string, unknown>) : {};
}

/** The line for a tool call that has no output yet. */
export function runningText(name: string): string {
  if (name === 'add_to_cart') return 'Adding to cart…';
  if (name === 'checkout') return 'Opening checkout…';
  return 'Looking that up…';
}

/** The line for a tool call that ended in an error. The error text is for the model, not the shopper. */
export function failedText(name: string): string {
  if (name === 'add_to_cart') return ADD_FAILED;
  if (name === 'checkout') return CHECKOUT_FAILED;
  return "Couldn't look that up";
}

/** The line for the result of `checkout`. `opened` means the sheet is showing, nothing more. */
export function checkoutText(output: Record<string, unknown>): string {
  if (output.opened === true) return 'Checkout opened';
  if (output.reason === 'empty_cart') return 'Your cart is empty';
  if (output.reason === 'already_open') return 'Checkout is already open';
  if (output.reason === 'busy') return 'Checkout is already opening';
  return CHECKOUT_FAILED;
}

/**
 * The line for the result of a client tool (`add_to_cart`, `checkout`), which can report that nothing
 * happened, so a generic "done" label would be wrong. `null` for any other tool, and while there is no
 * output yet. A malformed output reads as a failure, never as success.
 */
export function clientToolText(name: string, output: unknown): string | null {
  if (output === undefined) return null;
  if (name === 'add_to_cart') return asRecord(output).added === true ? 'Added to cart' : ADD_FAILED;
  if (name === 'checkout') return checkoutText(asRecord(output));
  return null;
}
