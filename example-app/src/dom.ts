// Shared DOM access for the sample app: the element lookup, the inputs several controls read, and the
// helpers that run a plugin call and log its outcome. Element ids are in index.html.
import { log, logError } from './log';

/** The element with `id`; throws if index.html lacks it. */
export function byId<T extends HTMLElement = HTMLElement>(id: string): T {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found as T;
}

/** Checkout URL used by Preload and every Present control. */
export const urlInput = byId<HTMLInputElement>('checkout-url');
/** Appearance applied by Configure. */
export const appearanceSelect = byId<HTMLSelectElement>('appearance-type');
/** Color scheme applied by Configure when the appearance is `app`. */
export const colorSchemeSelect = byId<HTMLSelectElement>('color-scheme');

/** Runs a call and writes its result or rejection to the log. */
export async function run(name: string, call: () => Promise<unknown>): Promise<void> {
  try {
    log(`${name} resolved`, await call());
  } catch (error) {
    logError(name, error);
  }
}

/** Runs `handler` on every click of the button with `id`. The handler reports its own errors. */
export function onClick(id: string, handler: () => unknown): void {
  byId(id).addEventListener('click', () => {
    // Close the keyboard so it does not cover the log.
    urlInput.blur();
    void handler();
  });
}

/** The URL field without surrounding whitespace; may be empty or invalid, which the plugin rejects. */
export const checkoutUrl = (): string => urlInput.value.trim();
