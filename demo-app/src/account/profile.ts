/**
 * The signed-in customer's profile and the options for Shopify's sign-in page (docs/GUIDE.md,
 * "Customer sign-in"). Kept apart from account.ts so it can be unit tested without the checkout
 * setup (profile.test.ts).
 *
 * - `signInOptions` builds the `signInCustomer` options: the presentation, an email to prefill
 *   (`loginHint`) and the device language (`locale`), each only when the plugin would accept it.
 * - `loadProfile` reads the profile (name, email, phone, saved addresses); `profileStore` holds the latest one,
 *   so the Settings card and the Saved addresses screen show the same data.
 * - `addressLines` turns an order or saved address into the lines to show.
 */
import type {
  CustomerProfile,
  CustomerSignInPresentation,
  SignInCustomerOptions,
} from 'capacitor-shopify-checkout-kit';
import { ShopifyCheckoutKit } from 'capacitor-shopify-checkout-kit';

import { createStore } from '../lib/store';
import { accounts } from './accounts';

/** A BCP 47 tag the plugin accepts (letters, digits and hyphens, starting with a 2 to 3 letter language). */
const LOCALE = /^[A-Za-z]{2,3}(-[A-Za-z0-9]{2,8})*$/;

/** `locale` when the plugin would accept it, otherwise `undefined` (`en_US`, empty and so on). */
export function validLocale(locale: string | undefined): string | undefined {
  return locale && LOCALE.test(locale) ? locale : undefined;
}

/**
 * The options for `signInCustomer`. `loginHint` is sent only when it contains `@` (the plugin rejects
 * anything else) and `locale` only when it is a valid tag, so a stale or odd value never blocks sign-in.
 */
export function signInOptions(
  presentation: CustomerSignInPresentation,
  loginHint?: string,
  locale?: string,
): SignInCustomerOptions {
  const options: SignInCustomerOptions = { presentation };
  const hint = loginHint?.trim();
  if (hint && hint.includes('@') && hint.length <= 254 && !/\s/.test(hint)) options.loginHint = hint;
  const tag = validLocale(locale);
  if (tag) options.locale = tag;
  return options;
}

/** The latest profile read or returned by an address change; `undefined` until the first read. */
export const profileStore = createStore<CustomerProfile | undefined>(undefined);

/** Bumped by `resetProfile`; a read or write that started under an older value belongs to another customer. */
let customerGeneration = 0;
/** Counts address writes that finished; a read that started before one finished is older than the store. */
let writesFinished = 0;

/**
 * Forgets the stored profile and makes every read or write still in flight unable to store its result. Call it
 * when the customer signs out or a new sign-in starts, so one customer's data never shows for the next.
 */
export function resetProfile(): void {
  customerGeneration += 1;
  profileStore.set(undefined);
}

/**
 * Reads the signed-in customer's profile (through `accounts.customerRead`) and remembers it in `profileStore`, unless the customer changed
 * (`resetProfile`) or an address change finished while the read was in flight: then the read is older than
 * what the store holds, so it is returned but not stored. Rejects like the plugin (`NOT_SIGNED_IN`,
 * `REQUEST_FAILED`...).
 */
export async function loadProfile(): Promise<CustomerProfile> {
  const generation = customerGeneration;
  const writesAtStart = writesFinished;
  const profile = await accounts.customerRead(() => ShopifyCheckoutKit.getCustomerProfile());
  if (generation === customerGeneration && writesAtStart === writesFinished) profileStore.set(profile);
  return profile;
}

/**
 * Awaits an address change (a promise of the refreshed profile) and stores the result, unless the customer
 * changed while it ran. Resolves with the profile either way and rejects with the change's error.
 */
export async function storeWrite(change: Promise<CustomerProfile>): Promise<CustomerProfile> {
  const generation = customerGeneration;
  const profile = await change;
  if (generation === customerGeneration) {
    writesFinished += 1;
    profileStore.set(profile);
  }
  return profile;
}

/** The fields of an order address and of a saved address that `addressLines` reads. */
export interface AddressLike {
  /** Recipient name (order addresses). */
  name?: string;
  /** First name (saved addresses). */
  firstName?: string;
  /** Last name (saved addresses). */
  lastName?: string;
  /** First address line. */
  address1?: string;
  /** Second address line. */
  address2?: string;
  /** City. */
  city?: string;
  /** Province or state name. */
  province?: string;
  /** Province or state code (saved addresses). */
  zoneCode?: string;
  /** Postal code. */
  zip?: string;
  /** Country name. */
  country?: string;
}

/** The lines to show for an address: name, street lines, "city region postcode" and country; empty ones are skipped. */
export function addressLines(address: AddressLike): string[] {
  const name = address.name ?? [address.firstName, address.lastName].filter(Boolean).join(' ');
  const region = [address.city, address.zoneCode ?? address.province, address.zip].filter(Boolean).join(' ');
  return [name, address.address1, address.address2, region, address.country].filter((line): line is string =>
    Boolean(line),
  );
}
