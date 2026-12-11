// Shopify global ids of product variants. The tool contracts use plain numbers; GIDs exist only in
// Storefront API requests and responses.

/** Everything in a ProductVariant GID before the numeric id. */
const PREFIX = 'gid://shopify/ProductVariant/';

/** Whether `id` can be a variant id: a positive integer that a number holds exactly. */
const isVariantId = (id: number): boolean => Number.isSafeInteger(id) && id > 0;

/**
 * `gid://shopify/ProductVariant/{id}`.
 *
 * @throws RangeError unless `id` is a positive safe integer.
 */
export function toVariantGid(id: number): string {
  if (!isVariantId(id)) throw new RangeError(`Not a variant id: ${id}`);
  return `${PREFIX}${id}`;
}

/**
 * The numeric id of a ProductVariant GID.
 *
 * @throws RangeError for a GID of another kind, or when the tail is not the decimal digits of a
 *   positive safe integer (so a query string or surrounding space is refused too).
 */
export function fromVariantGid(gid: string): number {
  const tail = gid.startsWith(PREFIX) ? gid.slice(PREFIX.length) : '';
  const id = Number(tail);
  // The digit test refuses what `Number` would still accept, such as `1e3`, `0x1f` or ` 7`.
  if (!/^\d+$/.test(tail) || !isVariantId(id)) throw new RangeError(`Not a ProductVariant GID: ${gid}`);
  return id;
}
