/** Formats Storefront API `MoneyV2` values for display. */

/** A Storefront API `MoneyV2`: a decimal string and an ISO 4217 currency code. */
export interface Money {
  /** Decimal amount as Shopify sends it, for example `"949.95"`. */
  amount: string;
  /** ISO 4217 code, for example `USD`. */
  currencyCode: string;
}

/**
 * Formats money in the device locale, for example `$949.95`. Whole amounts keep their cents so
 * prices line up in lists. An amount that is not a number is shown as Shopify sent it, with the code.
 */
export function formatMoney(money: Money, locale?: string): string {
  const value = Number(money.amount);
  if (!Number.isFinite(value)) return `${money.amount} ${money.currencyCode}`;
  try {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: money.currencyCode }).format(value);
  } catch {
    // An unknown currency code makes Intl throw.
    return `${value.toFixed(2)} ${money.currencyCode}`;
  }
}

/**
 * Whether `compareAt` is a real "was" price for `price`: same currency and strictly higher. Shopify
 * sends `0.0` or the same amount for products without a sale, and those must not show a strikethrough.
 */
export function isDiscounted(price: Money, compareAt: Money | null | undefined): compareAt is Money {
  return (
    !!compareAt && compareAt.currencyCode === price.currencyCode && Number(compareAt.amount) > Number(price.amount)
  );
}
