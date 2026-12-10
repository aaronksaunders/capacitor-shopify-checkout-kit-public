import type { CustomerOrderPage, CustomerOrdersOptions, ShopifyCheckoutKitPlugin } from './definitions.js';

/**
 * Walks every page of the signed-in customer's orders, so a list screen does not handle cursors.
 *
 * Each iteration calls `getCustomerOrders` with the same `options` (`first`, `sortBy`, `reverse`,
 * `search` and `filter`) and the previous page's `endCursor` as `after`, which is the only way a
 * cursor stays valid. It yields every page, including an empty one, and stops after the page whose
 * `hasNextPage` is `false`. The first
 * request is made when iteration starts, not when this function is called. A rejection from
 * `getCustomerOrders` (for example `SESSION_EXPIRED`) is thrown from the loop; breaking out of the
 * loop sends no further request. A passed `options.after` starts the walk at that cursor.
 *
 * @param plugin The plugin whose `getCustomerOrders` to call (`ShopifyCheckoutKit`).
 * @param options Options for the first page; reused for every later page.
 */
export async function* iterateCustomerOrders(
  plugin: Pick<ShopifyCheckoutKitPlugin, 'getCustomerOrders'>,
  options: CustomerOrdersOptions = {},
): AsyncGenerator<CustomerOrderPage, void, undefined> {
  let after = options.after;
  for (;;) {
    const page = await plugin.getCustomerOrders({ ...options, after });
    yield page;
    if (!page.hasNextPage || !page.endCursor) return;
    after = page.endCursor;
  }
}
