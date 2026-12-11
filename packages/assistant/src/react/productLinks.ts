/**
 * Which links in the chat are the store's products. The chat server and the model link to the
 * storefront website; an app with a product screen of its own opens those there instead
 * (`AssistantChat`'s `onOpenProduct`).
 */

/** A product's path, optionally under a locale (`/en-ca`) and a collection, capturing the handle. */
const PRODUCT_PATH = /^(?:\/[a-z]{2}(?:-[a-z]{2})?)?(?:\/collections\/[^/]+)?\/products\/([^/]+)\/?$/i;

/** A host name as compared here: lower case, without a leading `www.`. */
const bare = (host: string) => host.toLowerCase().replace(/^www\./, '');

/** A link to one of the store's products. */
export interface ProductLink {
  /** The product's handle, decoded. */
  handle: string;
  /** The numeric id of the variant the link names, if it names one. */
  variantId?: string;
}

/**
 * The product a link points to. `null` for everything else, which should open as an ordinary link:
 * other pages of the store, other sites, and anything that is not an absolute `http(s)` URL.
 *
 * @param href The link's URL.
 * @param hosts The store's host names; empty strings are ignored.
 */
export function productLink(href: string, hosts: string[]): ProductLink | null {
  try {
    const url = new URL(href);
    if (!/^https?:$/.test(url.protocol)) return null;
    if (!hosts.some((host) => host && bare(host) === bare(url.hostname))) return null;
    const handle = PRODUCT_PATH.exec(url.pathname)?.[1];
    if (!handle) return null;
    const variant = url.searchParams.get('variant') ?? '';
    const link = { handle: decodeURIComponent(handle) };
    return /^\d+$/.test(variant) ? { ...link, variantId: variant } : link;
  } catch {
    return null; // Not a URL, or a malformed escape in it.
  }
}
