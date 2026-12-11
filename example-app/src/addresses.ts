/**
 * The sample app's saved-address calls, kept out of main.ts so they can be unit tested
 * (test/addresses.test.ts). Setup and the reject codes are in docs/GUIDE.md ("The customer's profile", "Delete an address, choose the default").
 *
 * - `listAddresses` reads the profile, whose `addresses` are the saved addresses (default first).
 * - `makeSecondDefault` makes the second saved address the default.
 * - `deleteLastAddress` deletes the last saved address that is not the default (Shopify refuses to delete the
 *   default one).
 */
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';
import type { CustomerProfile } from 'capacitor-shopify-checkout-kit';

import { ensureAccounts } from './orders';

/** Reads the signed-in customer's profile, including every saved address (up to 20). */
export async function listAddresses(): Promise<CustomerProfile> {
  await ensureAccounts();
  return ShopifyCheckoutKit.getCustomerProfile();
}

/**
 * Makes the second saved address the default and resolves with the refreshed profile. Rejects with an
 * `Error` when the customer has fewer than two addresses.
 */
export async function makeSecondDefault(): Promise<CustomerProfile> {
  const { addresses } = await listAddresses();
  const second = addresses[1];
  if (!second) throw new Error('Needs at least two saved addresses to make the second one the default.');
  return ShopifyCheckoutKit.setDefaultCustomerAddress({ addressId: second.id });
}

/**
 * Deletes the last saved address that is not the default and resolves with the refreshed profile. Rejects with
 * an `Error` when only the default address is left, because Shopify does not allow deleting it.
 */
export async function deleteLastAddress(): Promise<CustomerProfile> {
  const profile = await listAddresses();
  const candidate = [...profile.addresses].reverse().find((address) => address.id !== profile.defaultAddress?.id);
  if (!candidate) throw new Error('Only the default address is left, and the default cannot be deleted.');
  return ShopifyCheckoutKit.deleteCustomerAddress({ addressId: candidate.id });
}
