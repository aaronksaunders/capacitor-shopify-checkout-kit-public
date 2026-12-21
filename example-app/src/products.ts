// The sample app's product list and cart: renders the products with an "Add to cart" button each, keeps the
// current cart's ID and whether a customer may have been attached to it, and puts the cart's checkout URL in the
// URL field. Failures are logged.
import { byId, urlInput } from './dom';
import { log, logError } from './log';
import { addToCart, withDevStorePasswordWorkaround } from './storefront';
import type { Product } from './storefront';

/** Cart that "Add to cart" adds to; `undefined` makes it create one. */
let cartId: string | undefined;
/**
 * Whether `attachCustomerToCart` was called for `cartId` (successfully or not: a failed call may still have
 * attached the customer). Such a cart carries the customer's details, also through its guest checkout URL.
 */
let attached = false;

/** The ID of the cart "Add to cart" adds to, or `undefined` when the next add creates one. */
export function currentCartId(): string | undefined {
  return cartId;
}

/** The checkout URL of the current cart as the Storefront API returned it, or `undefined` without a cart. */
let cartCheckoutUrl: string | undefined;

/** The current cart's guest checkout URL (without the dev store workaround), or `undefined` without a cart. */
export function currentCartCheckoutUrl(): string | undefined {
  return cartCheckoutUrl;
}

/** Records that the customer is about to be attached to the current cart. Call before `attachCustomerToCart`. */
export function markCartAttached(): void {
  attached = cartId !== undefined;
}

/** Whether the current cart may carry the signed-in customer (see `markCartAttached`). */
export function cartAttached(): boolean {
  return attached;
}

/**
 * Forgets the cart, so the next "Add to cart" creates a new one (after checkout completes, after a failure, and
 * when the customer signs out or changes while the cart may carry them). Its lines are not copied to a new cart.
 * Also empties the URL field and the cart status, which would otherwise still open the forgotten cart.
 */
export function forgetCart(): void {
  cartId = undefined;
  cartCheckoutUrl = undefined;
  attached = false;
  urlInput.value = '';
  byId('cart-status').textContent = '';
}

/** Replaces the product list, with an "Add to cart" button per product (disabled when sold out). */
export function renderProducts(products: Product[]): void {
  const items = products.map((product, index) => {
    const label = document.createElement('span');
    label.textContent = `${product.title} (${product.price})`;

    const button = document.createElement('button');
    button.type = 'button';
    button.id = `add-to-cart-${index}`;
    button.textContent = product.availableForSale ? 'Add to cart' : 'Sold out';
    button.disabled = !product.availableForSale;
    // Sold out buttons get a different label, so tests can pick the first one that works.
    const action = product.availableForSale ? 'Add to cart' : 'Sold out';
    button.setAttribute('aria-label', `${action}: product ${index + 1}, ${product.title}`);
    button.addEventListener('click', () => {
      void addProduct(product, button);
    });

    const item = document.createElement('li');
    item.append(label, button);
    return item;
  });
  byId('products').replaceChildren(...items);
}

/**
 * Adds the product to the cart and puts the cart's checkout URL in the URL field. Failures are
 * logged and forget the cart. `button` is disabled while the request runs.
 */
async function addProduct(product: Product, button: HTMLButtonElement): Promise<void> {
  button.disabled = true;
  try {
    const cart = await addToCart(product.variantId, cartId);
    if (cart.id !== cartId) attached = false;
    cartId = cart.id;
    cartCheckoutUrl = cart.checkoutUrl;
    // Testing only: lets checkout open on a password-protected development store.
    const workaround = (byId('dev-store-workaround') as HTMLInputElement).checked;
    urlInput.value = workaround ? withDevStorePasswordWorkaround(cart.checkoutUrl) : cart.checkoutUrl;
    byId('cart-status').textContent = `Cart: ${cart.totalQuantity} item(s). Checkout URL filled in below.`;
    // The checkout URL carries the cart key, so keep it out of the log.
    log('addToCart resolved', {
      product: product.title,
      totalQuantity: cart.totalQuantity,
      devStoreWorkaround: workaround,
    });
  } catch (error) {
    // The cart may have expired or completed; start a new one next time.
    forgetCart();
    logError('addToCart', error);
  } finally {
    button.disabled = false;
  }
}
