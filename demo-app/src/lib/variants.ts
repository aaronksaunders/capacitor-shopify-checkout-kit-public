/** Variant selection for the product screen: which variant a set of option values picks. */
import type { ProductOption, ProductVariant } from './storefront';

/** Chosen value per option name, for example `{ Color: 'Ice' }`. */
export type Selection = Record<string, string>;

/** The options to render as pickers: those with more than one value. */
export function visibleOptions(options: ProductOption[]): ProductOption[] {
  return options.filter((option) => option.values.length > 1);
}

/** The variant whose selected options all match `selection`, or `undefined`. */
export function findVariant(variants: ProductVariant[], selection: Selection): ProductVariant | undefined {
  return variants.find((variant) => variant.selectedOptions.every(({ name, value }) => selection[name] === value));
}

/**
 * The starting selection: the variant numbered `variantNumber` (the `?variant=` of a product link, the
 * last segment of its ID), even if sold out. Without one, or when the product has no such variant, the
 * first variant for sale, else the first variant; `{}` with none.
 */
export function initialSelection(variants: ProductVariant[], variantNumber?: string | null): Selection {
  const linked = variantNumber ? variants.find((candidate) => candidate.id.endsWith(`/${variantNumber}`)) : undefined;
  const variant = linked ?? variants.find((candidate) => candidate.availableForSale) ?? variants[0];
  if (!variant) return {};
  return Object.fromEntries(variant.selectedOptions.map(({ name, value }) => [name, value]));
}

/**
 * Whether choosing `value` for `optionName`, keeping the other choices, leads to a variant that is
 * for sale. Used to dim sold-out values in the picker.
 */
export function isValueAvailable(
  variants: ProductVariant[],
  selection: Selection,
  optionName: string,
  value: string,
): boolean {
  return findVariant(variants, { ...selection, [optionName]: value })?.availableForSale ?? false;
}
