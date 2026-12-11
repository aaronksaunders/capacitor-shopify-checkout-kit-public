/**
 * Small, pure helpers around the store settings from `.env`: reading a setting, normalising the domain,
 * masking it for display and the development-store password workaround for checkout URLs.
 */

/** Storefront API version every request uses; the version this plugin was tested with. */
export const STOREFRONT_API_VERSION = '2026-10';

/** Placeholder values from `.env.example`, treated as not set. */
const PLACEHOLDERS = ['your-dev-store.myshopify.com', 'your-storefront-access-token'];

/** The trimmed setting, or `''` when it is missing or still the placeholder. */
export function readSetting(value: string | undefined): string {
  const trimmed = (value ?? '').trim();
  return PLACEHOLDERS.includes(trimmed) ? '' : trimmed;
}

/** `https://shop.example/` → `shop.example`. */
export function normalizeDomain(domain: string): string {
  return domain
    .trim()
    .replace(/^https?:\/\//, '')
    .replace(/\/+$/, '');
}

/**
 * The store domain shortened for display, for example `tes•••.myshopify.com`, so screenshots and
 * screen recordings do not name the store. Returns `''` for an empty domain.
 */
export function maskDomain(domain: string): string {
  const dot = domain.indexOf('.');
  if (dot <= 0) return domain ? `${domain.slice(0, 3)}•••` : '';
  return `${domain.slice(0, Math.min(3, dot))}•••${domain.slice(dot)}`;
}

/**
 * Adds `channel=headless-storefronts` to a checkout URL. TESTING ONLY: this undocumented Shopify
 * parameter lets checkout open on a password-protected development store (see "Password-protected
 * development stores" in docs/GUIDE.md). The app applies it only when the Settings switch is on,
 * which is off by default. Never ship it on.
 *
 * @returns the same URL with the parameter set; an existing `channel` value is replaced.
 */
export function withDevStorePasswordWorkaround(checkoutUrl: string): string {
  const url = new URL(checkoutUrl);
  url.searchParams.set('channel', 'headless-storefronts');
  return url.toString();
}
