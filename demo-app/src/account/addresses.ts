/**
 * The logic of the Saved addresses screen (docs/GUIDE.md, "The customer's profile", subsection "Delete an address, choose the default"), kept apart from the page so it
 * can be unit tested (addresses.test.ts).
 *
 * - `orderedAddresses` lists the saved addresses with the default first.
 * - `addressActions` says what a row may do: Shopify refuses to delete the default address, so that row can
 *   only be left alone and the shopper is told to choose another default first.
 * - `limitNote` tells the shopper when the list is cut at the plugin's 20 addresses.
 * - `deleteConfirmTitle` words the delete confirmation so it names the address.
 * - `removeAddress` and `makeDefault` call the plugin; each resolves with the refreshed profile, which the page
 *   shows as it is (no second read).
 * - `describeAddressError` turns a rejection into a message a shopper can act on.
 */
import type { CustomerProfile, CustomerSavedAddress } from 'capacitor-shopify-checkout-kit';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import type { FriendlyError } from '../lib/errors';
import { accounts } from './accounts';
import { storeWrite } from './profile';

/** What one row of the list may do. */
export interface AddressActions {
  /** Whether this is the customer's default address. */
  isDefault: boolean;
  /** Whether "Make default" applies (any address that is not already the default). */
  canMakeDefault: boolean;
  /** Whether "Delete" applies (never the default address). */
  canDelete: boolean;
  /** Why Delete is off, shown under the default address. */
  deleteHint?: string;
}

/** The saved addresses with the default first and the rest in the order the plugin returned them. */
export function orderedAddresses(profile: CustomerProfile): CustomerSavedAddress[] {
  const defaultId = profile.defaultAddress?.id;
  const first = profile.addresses.filter((address) => address.id === defaultId);
  const others = profile.addresses.filter((address) => address.id !== defaultId);
  return [...first, ...others];
}

/** What the address with `addressId` may do in `profile`. */
export function addressActions(profile: CustomerProfile, addressId: string): AddressActions {
  const isDefault = profile.defaultAddress?.id === addressId;
  return isDefault
    ? { isDefault, canMakeDefault: false, canDelete: false, deleteHint: 'Choose another default first' }
    : { isDefault, canMakeDefault: true, canDelete: true };
}

/**
 * The title of the delete confirmation: names the address so the shopper sees which one goes. Uses the street,
 * else the recipient's name, else the city, else the plain question.
 */
export function deleteConfirmTitle(address: CustomerSavedAddress): string {
  const street = address.address1?.trim();
  if (street) return `Delete ${street}?`;
  const name = [address.firstName, address.lastName].filter(Boolean).join(' ').trim();
  if (name) return `Delete ${name}?`;
  const city = address.city?.trim();
  return city ? `Delete the address in ${city}?` : 'Delete this address?';
}

/** A note for a list that was cut short (the plugin returns at most 20 addresses), else `undefined`. */
export function limitNote(profile: CustomerProfile): string | undefined {
  return profile.hasMoreAddresses ? 'Showing the first 20' : undefined;
}

/** Deletes a saved address. Resolves with the refreshed profile (also stored in `profileStore`); rejects like the plugin. */
export async function removeAddress(addressId: string): Promise<CustomerProfile> {
  return storeWrite(accounts.customerRead(() => ShopifyCheckoutKit.deleteCustomerAddress({ addressId })));
}

/** Makes a saved address the default. Resolves with the refreshed profile (also stored in `profileStore`); rejects like the plugin. */
export async function makeDefault(addressId: string): Promise<CustomerProfile> {
  return storeWrite(accounts.customerRead(() => ShopifyCheckoutKit.setDefaultCustomerAddress({ addressId })));
}

/** A message for a failed address call. An expired session asks the shopper to sign in again. */
export function describeAddressError(error: unknown): FriendlyError {
  switch ((error as { code?: string }).code) {
    case 'NOT_SIGNED_IN':
    case 'SESSION_EXPIRED':
      return { title: 'Please sign in', message: 'Sign in from Settings to manage your addresses.' };
    case 'ADDRESS_NOT_FOUND':
      return { title: 'Address not found', message: 'That address no longer exists.' };
    case 'DEFAULT_ADDRESS_DELETE':
      return {
        title: "Can't delete the default",
        message: 'Choose another default address first, then delete this one.',
      };
    case 'REQUEST_FAILED':
      return { title: "Couldn't update addresses", message: 'Check your connection and try again.' };
    default:
      return { title: "Couldn't update addresses", message: 'Something went wrong. Please try again.' };
  }
}
