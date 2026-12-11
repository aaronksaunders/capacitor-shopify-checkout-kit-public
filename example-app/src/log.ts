/** On-screen event log, so results are visible on a device and assertable from Maestro. */

/** Longest string shown from a checkout snapshot. */
const MAX_STRING = 120;
/** Most array items shown from a checkout snapshot. */
const MAX_ITEMS = 3;

/** The element with `id`; throws if index.html lacks it. */
function element(id: string): HTMLElement {
  const found = document.getElementById(id);
  if (!found) throw new Error(`Missing element #${id}`);
  return found;
}

/** Shortens long strings and arrays so a checkout snapshot stays readable. */
function truncate(value: unknown, depth = 0): unknown {
  if (typeof value === 'string') {
    return value.length > MAX_STRING ? `${value.slice(0, MAX_STRING)}…` : value;
  }
  if (Array.isArray(value)) {
    const items = value.slice(0, MAX_ITEMS).map((item) => truncate(item, depth + 1));
    return value.length > MAX_ITEMS ? [...items, `… ${value.length - MAX_ITEMS} more`] : items;
  }
  if (value && typeof value === 'object') {
    if (depth >= 3) return '{…}';
    return Object.fromEntries(Object.entries(value).map(([key, item]) => [key, truncate(item, depth + 1)]));
  }
  return value;
}

/**
 * Appends an entry. The newest entry is first so it is on screen without scrolling the log.
 * The `checkout` of an event is truncated; other values are shown as they are.
 */
export function log(name: string, payload?: unknown): void {
  let shown = payload;
  if (payload && typeof payload === 'object' && 'checkout' in payload) {
    shown = { ...payload, checkout: truncate(payload.checkout) };
  }
  const time = new Date().toISOString().slice(11, 23);

  // The heading is its own element so tests can match it without the JSON.
  const heading = document.createElement('div');
  heading.textContent = `${time} ${name}`;
  const entry = document.createElement('li');
  entry.append(heading);
  if (shown !== undefined) {
    const body = document.createElement('div');
    body.className = 'payload';
    body.textContent = JSON.stringify(shown, null, 2);
    entry.append(body);
  }
  element('event-log').prepend(entry);
}

/** Logs `<name> rejected` with the error's `message` and `code`, which the Maestro flows assert on. */
export function logError(name: string, error: unknown): void {
  const { message, code } = (error ?? {}) as { message?: string; code?: string };
  log(`${name} rejected`, { message: message ?? String(error), code });
}

/** Removes every entry. */
export function clearLog(): void {
  element('event-log').replaceChildren();
}
