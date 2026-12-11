/**
 * The demo's made-up brand. One place, so a store owner can re-skin the demo by editing this file
 * and `src/theme/variables.css` (which repeats `accent` as `--ion-color-primary`).
 */

/** Brand name and copy shown in the app and in the native checkout header. */
export const brand = {
  /** Name in the toolbar, the splash and the home screen icon label. */
  name: 'Ridgeline',
  /** One-line pitch under the hero heading on the home screen. */
  tagline: 'Boards and gear for the whole mountain.',
  /** Title of the native checkout sheet. The Maestro flow asserts this text. */
  checkoutTitle: 'Checkout',
  /** Accent color: buttons, badges, the checkout progress bar. Keep in sync with variables.css. */
  accent: '#2f55e4',
  /** Accent used on dark backgrounds, lighter so it keeps contrast. */
  accentDark: '#7b97ff',
} as const;
