// The sample app's product list and cart: renders the products with an "Add to cart" button each, keeps the
// current cart's ID, and puts the cart's checkout URL in the URL field. Failures are logged.
import { byId, urlInput } from './dom';
import { log, logError } from './log';
import { addToCart, withDevStorePasswordWorkaround } from './storefront';
import type { Product } from './storefront';

/** Cart that "Add to cart" adds to; `undefined` makes it create one. */
let cartId: string | undefined;

/** The ID of the cart "Add to cart" adds to, or `undefined` when the next add creates one. */
export function currentCartId(): string | undefined {
  return cartId;
}

/** Forgets the cart, so the next "Add to cart" creates a new one (after checkout completes or a failure). */
export function forgetCart(): void {
  cartId = undefined;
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
    cartId = cart.id;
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
