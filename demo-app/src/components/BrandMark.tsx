/** The Ridgeline logo mark (a near and a far peak, as in the app icon) and wordmark, used in the home toolbar. */
import { brand } from '../brand';

/** Logo mark plus brand name. The SVG uses `currentColor`, so it follows the accent in both modes. */
export function BrandMark() {
  return (
    <span className="rl-brand-mark">
      <svg viewBox="0 0 24 24" aria-hidden="true" fill="currentColor">
        <path d="M9 19 15.5 7 22 19Z" opacity="0.6" />
        <path d="M2 19 9.5 5 17 19Z" />
      </svg>
      <span className="rl-brand-title">{brand.name}</span>
    </span>
  );
}
