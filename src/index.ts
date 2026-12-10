import { registerPlugin } from '@capacitor/core';

import type { ShopifyCheckoutKitPlugin } from './definitions';

/**
 * The plugin. On iOS and Android calls go to the native `ShopifyCheckoutKit` plugin; on the web the
 * fallback in `web.ts` is loaded on first use. See `ShopifyCheckoutKitPlugin` for the contract.
 */
const ShopifyCheckoutKit = registerPlugin<ShopifyCheckoutKitPlugin>('ShopifyCheckoutKit', {
  web: () => import('./web').then((m) => new m.ShopifyCheckoutKitWeb()),
});

export * from './definitions';
export { iterateCustomerOrders } from './orders';
export { ShopifyCheckoutKit };
