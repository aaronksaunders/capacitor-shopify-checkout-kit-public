/**
 * The check of `customerAccounts` that `startAccounts` makes before anything else, so a bad setting is named
 * before any listener is added. The plugin rejects the same values (and, on the web, every value), but only as an
 * `unavailable` state. The `storeDomain` and `apiVersion` rules are the plugin's from 0.3.0. `copyCart` makes the
 * same check, as it sends its own requests.
 */
import type { CustomerAccountOptions } from 'capacitor-shopify-checkout-kit';

/** A `<store>.myshopify.com` host, in any case: the customer's access token is sent to it. */
const HOST = /^[a-z0-9][a-z0-9-]*\.myshopify\.com$/i;

/** An `apiVersion`, which is part of request URLs. The plugin's rule from 0.3.0. */
const API_VERSION = /^(\d{4}-(0[1-9]|1[0-2])|unstable)$/;

/** The value without surrounding spaces, as the plugin reads it; `''` when it is not a string. */
const text = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/**
 * The settings as the plugin uses them: trimmed, the domain lower-cased and a blank `apiVersion` left out. Only for
 * settings `accountOptionsProblem` accepts.
 */
export function normalizedAccountOptions(options: CustomerAccountOptions): CustomerAccountOptions {
  return {
    ...options,
    shopId: text(options.shopId),
    clientId: text(options.clientId),
    storeDomain: text(options.storeDomain).toLowerCase(),
    storefrontAccessToken: text(options.storefrontAccessToken),
    apiVersion: text(options.apiVersion) || undefined,
  };
}

/** What is wrong with the settings, naming each option, or `undefined` when nothing is. */
export function accountOptionsProblem(options: CustomerAccountOptions | undefined): string | undefined {
  const shopId = text(options?.shopId);
  const storeDomain = text(options?.storeDomain);
  const problems: string[] = [];
  if (!/^[0-9]+$/.test(shopId)) problems.push(`shopId must be the numeric shop ID, digits only, not "${shopId}"`);
  if (!text(options?.clientId)) problems.push('clientId is missing');
  if (!HOST.test(storeDomain)) {
    problems.push(`storeDomain must be a <store>.myshopify.com domain, not "${storeDomain}"`);
  }
  if (!text(options?.storefrontAccessToken)) problems.push('storefrontAccessToken is missing');
  const apiVersion = text(options?.apiVersion);
  if (apiVersion && !API_VERSION.test(apiVersion)) {
    problems.push(`apiVersion must be YYYY-MM or unstable, not "${apiVersion}"`);
  }
  return problems.length ? `Check customerAccounts: ${problems.join('; ')}.` : undefined;
}
