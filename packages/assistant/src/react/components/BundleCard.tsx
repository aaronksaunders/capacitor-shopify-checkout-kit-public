// Moved from shopify-ai-assistant-demo app/src/components/BundleCard.tsx (main 0d8a3df)
import { useState } from 'react';
import { formatMoney } from '../money.js';
import type { BundleLine, SuggestBundleOutput } from '../shared/tools.js';

/**
 * Why a line did not go in: it is sold out (`soldout`); no reply came back, so it may be in the cart
 * after all (`unknown`); or anything else (`error`).
 */
export type BundleFailureReason = 'soldout' | 'unknown' | 'error';

/** What came of adding bundle lines: those that did not go in, and why. Empty when all did. */
export interface BundleAddResult {
  /** The lines that are not known to be in the cart. */
  failed: Array<{ variantId: number; reason: BundleFailureReason }>;
}

/** What the card needs from the page to put items in the assistant's cart. */
export interface BundleCartApi {
  /** Variant ids already in the cart. */
  inCart: ReadonlySet<number>;
  /** Handles of products in the cart in any variant (lines added by cards that knew the product). */
  productsInCart: ReadonlySet<string>;
  /**
   * Adds one of each line to the cart (the page's own cart, not a model call). Resolves, once every
   * line has been dealt with, with the ones that did not go in. The others must then show in
   * `inCart`, so that a retry leaves them out. The card calls it again for a retry, so it must not add
   * a line twice, also when the earlier reply was lost. A rejection is treated like a failed line.
   */
  addItems: (lines: BundleLine[]) => Promise<BundleAddResult>;
}

/**
 * A price in the store's currency. Without a currency it is a bare amount rather than a guessed one:
 * a price string unchanged, and the computed total with two decimals.
 */
function money(amount: number | string, currency: string | undefined) {
  if (!currency) return typeof amount === 'number' ? amount.toFixed(2) : amount;
  return formatMoney({ amount: String(amount), currencyCode: currency });
}

/**
 * "Complete the order" card: the main item plus related items, each with a checkbox, a running
 * total and one "Add all to cart" button. Renders nothing when there are no related items.
 * Sold-out items start unchecked and can't be checked; an item found to be sold out when it is added
 * is unchecked, locked and tagged the same way.
 *
 * While adding, the button reads "Adding…" and the checkboxes are locked. It reads "Added to cart ✓"
 * only when every line went in. If a line failed for another reason than being sold out, it reads
 * "Try again" and adds the checked lines that are still not in the cart.
 */
export function BundleCard({
  bundle,
  currency,
  cart,
}: {
  bundle: SuggestBundleOutput;
  currency: string | undefined;
  cart: BundleCartApi;
}) {
  const lines = bundle.main ? [bundle.main, ...bundle.items] : bundle.items;
  const [off, setOff] = useState<ReadonlySet<number>>(
    () => new Set(lines.filter((l) => !l.available).map((l) => l.variantId)),
  );
  /** Variants that were in stock when the bundle was made but not when they were added. */
  const [ranOut, setRanOut] = useState<ReadonlySet<number>>(new Set());
  const [added, setAdded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [failed, setFailed] = useState(false);
  if (!bundle.main || bundle.items.length === 0) return null;

  /** Whether a line can be bought, as far as the card knows. */
  const inStock = (l: BundleLine) => l.available && !ranOut.has(l.variantId);
  const chosen = lines.filter((l) => !off.has(l.variantId));
  // Items already in the cart count toward the order total but aren't added a second time.
  // The main item counts as owned if the shopper already has it in another colour or size:
  // the model often asks for the bundle without saying which variant they picked.
  /** Whether line `i` is already in the cart. */
  const owns = (l: BundleLine, i: number) =>
    cart.inCart.has(l.variantId) || (i === 0 && cart.productsInCart.has(l.handle));
  const toAdd = chosen.filter((l) => !owns(l, lines.indexOf(l)));
  const total = chosen.reduce((sum, l) => sum + Number(l.price), 0);
  /** Checks or unchecks a line. */
  const toggle = (id: number) =>
    setOff((prev) => {
      const next = new Set(prev);
      if (!next.delete(id)) next.add(id);
      return next;
    });
  /** Adds what is left to add, and says "Added" only if all of it went in. */
  const addAll = async () => {
    setBusy(true);
    setFailed(false);
    try {
      const result = await cart.addItems(toAdd);
      const soldOut = result.failed.filter((f) => f.reason === 'soldout').map((f) => f.variantId);
      setRanOut((prev) => new Set([...prev, ...soldOut]));
      setOff((prev) => new Set([...prev, ...soldOut]));
      if (result.failed.length === 0) setAdded(true);
      // A sold-out line is not worth another try.
      else setFailed(result.failed.length > soldOut.length);
    } catch {
      setFailed(true);
    } finally {
      setBusy(false);
    }
  };

  return (
    <section className="bundle" aria-label="Complete the order" data-bundle-source={bundle.source}>
      <h3>{bundle.source === 'recommendations' ? 'Complete the order' : 'You might also like'}</h3>
      <ul>
        {lines.map((l, i) => {
          const owned = owns(l, i);
          return (
            <li key={l.variantId} className={off.has(l.variantId) ? 'off' : ''}>
              <label>
                <input
                  type="checkbox"
                  checked={!off.has(l.variantId)}
                  disabled={!inStock(l) || busy || added}
                  onChange={() => toggle(l.variantId)}
                  data-variant-id={l.variantId}
                />
                {l.image ? (
                  <img src={`${l.image}${l.image.includes('?') ? '&' : '?'}width=160`} alt="" loading="lazy" />
                ) : (
                  <span className="b-noimg" />
                )}
                <span className="b-text">
                  <span className="b-title">{l.title}</span>
                  {/* When the shopper owns it in another variant, this line's variant isn't theirs, so hide it. */}
                  {l.variantTitle && !(i === 0 && owned && !cart.inCart.has(l.variantId)) && (
                    <span className="b-variant">{l.variantTitle}</span>
                  )}
                  {i === 0 && <span className="b-tag">{owned ? 'In your cart' : 'This item'}</span>}
                  {!inStock(l) && <span className="b-tag soldout">Sold out</span>}
                </span>
                <span className="b-price">
                  {money(l.price, currency)}
                  {l.compareAtPrice && Number(l.compareAtPrice) > Number(l.price) && (
                    <s>{money(l.compareAtPrice, currency)}</s>
                  )}
                </span>
              </label>
            </li>
          );
        })}
      </ul>
      <div className="b-foot">
        <div className="b-total">
          <span>
            Total · {chosen.length} {chosen.length === 1 ? 'item' : 'items'}
          </span>
          <strong data-testid="bundle-total">{money(total, currency)}</strong>
        </div>
        <button
          type="button"
          className="b-add"
          disabled={busy || added || toAdd.length === 0}
          onClick={() => void addAll()}
        >
          {busy ? 'Adding…' : added ? 'Added to cart ✓' : failed && toAdd.length > 0 ? 'Try again' : 'Add all to cart'}
        </button>
      </div>
    </section>
  );
}
