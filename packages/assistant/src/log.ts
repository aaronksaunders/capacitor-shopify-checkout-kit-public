// The package's only way of logging a failure. Error messages are never logged: Shopify's can quote
// the cart id, which includes the cart's secret key, and others can quote URLs or tokens.

/** The string `code` of a plugin rejection or `StorefrontError`, if it has one. */
export function errorCode(error: unknown): string | undefined {
  const code = (error as { code?: unknown } | null | undefined)?.code;
  return typeof code === 'string' ? code : undefined;
}

/** Warns that `what` happened, naming the error by its code, or else its name, and nothing more. */
export function warn(what: string, error: unknown): void {
  const name = (error as { name?: unknown } | null | undefined)?.name;
  const detail = errorCode(error) ?? (typeof name === 'string' ? name : 'unknown error');
  console.warn(`[shopify-assistant] ${what}: ${detail}`);
}
