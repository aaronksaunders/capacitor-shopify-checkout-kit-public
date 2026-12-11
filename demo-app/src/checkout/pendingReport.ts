/**
 * Shares the plugin's report of a lost order between the two things that ask for it: the app's own
 * follow-up (`checkPendingOrder` in checkout.ts) and the assistant (assistant/setup.ts).
 *
 * The plugin answers `ordered` only once, then forgets the cart, whoever asked. So every call to its
 * `checkPendingCheckout` goes through `sharedPendingCheckout`, which keeps that answer for the other
 * side. Each side acts only on its own cart: the assistant ignores carts it does not hold, and
 * `appPendingCheckout` hides the cart the assistant last presented, which is saved on the device so
 * that it is still recognised after a restart.
 *
 * The kept answer is in memory only: if the app is ended before the other side asks, that side never
 * hears of the order.
 */
import { Preferences } from '@capacitor/preferences';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { PendingCheckoutResult } from 'capacitor-shopify-checkout-kit';

/** Preferences key of the cart the assistant last presented. */
const ASSISTANT_CART_KEY = 'ridgeline.assistant.presentedCartId';

/** The plugin call in progress, shared by overlapping callers. */
let asking: Promise<PendingCheckoutResult> | undefined;
/** The last `ordered` answer of the plugin. */
let lastOrder: PendingCheckoutResult | undefined;
/** Carts whose order `appPendingCheckout` has already returned. */
const toldApp = new Set<string | undefined>();

/**
 * The plugin's `checkPendingCheckout`, except that once it has answered `ordered`, that answer is
 * given again wherever the plugin would say `none`. Overlapping calls make one plugin call. Rejects
 * as the plugin does.
 */
export function sharedPendingCheckout(): Promise<PendingCheckoutResult> {
  asking ??= ShopifyCheckoutKit.checkPendingCheckout()
    .then((result) => {
      if (result.status === 'ordered') lastOrder = result;
      return result.status === 'none' && lastOrder ? lastOrder : result;
    })
    .finally(() => {
      asking = undefined;
    });
  return asking;
}

/**
 * `sharedPendingCheckout` as the app's own follow-up sees it: each order is returned once, and an
 * order of the assistant's cart not at all (both become `none`).
 */
export async function appPendingCheckout(): Promise<PendingCheckoutResult> {
  const result = await sharedPendingCheckout();
  if (result.status !== 'ordered') return result;
  const assistants = result.cartId !== undefined && result.cartId === (await assistantCartId());
  if (assistants || toldApp.has(result.cartId)) return { status: 'none' };
  toldApp.add(result.cartId);
  return result;
}

/**
 * Records that the assistant is about to present `cartId`. Never rejects: if it cannot be saved (which
 * is logged), checkout still opens, and the app may report that order as its own.
 */
export async function rememberAssistantCart(cartId: string): Promise<void> {
  try {
    await Preferences.set({ key: ASSISTANT_CART_KEY, value: cartId });
  } catch {
    console.warn("could not save the assistant's cart id");
  }
}

/** The cart `rememberAssistantCart` last saved, or `null`, also when it cannot be read. */
async function assistantCartId(): Promise<string | null> {
  try {
    return (await Preferences.get({ key: ASSISTANT_CART_KEY })).value;
  } catch {
    return null;
  }
}
