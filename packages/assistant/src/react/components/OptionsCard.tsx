// Moved from shopify-ai-assistant-demo app/src/components/OptionsCard.tsx (main 0d8a3df)
// The variant picker / quick-buy card shown for the `show_options` tool.
// The model only chooses the product; options, photos, prices and stock come from the store's data.
import { useContext, useEffect, useState } from 'react';
import { formatMoney } from '../money.js';
import { ADD_FAILED } from '../render.js';
import { optionsCard, type OptionsCard as OptionsCardData } from '../shared/tools.js';
import { findVariant, optionState, selectValue } from '../shared/options.js';
import { loadOptionsCard } from '../api.js';
import { OptionsContext } from '../context.js';

/** Narrows a `show_options` tool output to a card payload, or undefined if it isn't one. */
export function asOptionsCard(output: unknown): OptionsCardData | undefined {
  const parsed = optionsCard.safeParse(output);
  return parsed.success ? parsed.data : undefined;
}

/** Formats a price string in the store's currency; returns it unchanged without one or if it isn't numeric. */
function money(amount: string, currency: string | undefined) {
  return !currency || Number.isNaN(Number(amount)) ? amount : formatMoney({ amount, currencyCode: currency });
}

/** Shown when a sibling's card can't be loaded and the server gave no message of its own. */
const LOAD_FAILED = "Couldn't load that option. Try again.";

/** Resizes a Shopify CDN image URL. */
const sized = (url: string, width: number) => `${url}${url.includes('?') ? '&' : '?'}width=${width}`;

/**
 * One product with its options as buttons, the photo and price of the selected variant,
 * sold-out combinations disabled, sibling products as a Color/Style choice, and Add to cart.
 * The button says "Adding…" until the cart answers, then "Added ✓" for 1.5 s, or a line says
 * why the item is not in the cart.
 */
export function OptionsCard({ initial }: { initial: OptionsCardData }) {
  const ctx = useContext(OptionsContext);
  const [card, setCard] = useState(initial);
  const [selected, setSelected] = useState(initial.selected);
  const [loading, setLoading] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [justAdded, setJustAdded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [addError, setAddError] = useState<string | null>(null);
  if (!ctx) return null;

  const variant = findVariant(card, selected);
  const photo = variant?.image ?? card.image;
  const price = variant?.price ?? card.variants[0]?.price ?? '';

  /** Loads a sibling product's card in place of this one; on failure keeps this one and says so. */
  const switchTo = async (handle: string) => {
    if (handle === card.handle || loading) return;
    setLoading(handle);
    setError(null);
    setAddError(null);
    try {
      const res = await loadOptionsCard({ data: { store: ctx.store, handle } }, ctx.server);
      if ('error' in res) throw new Error(res.error);
      setCard(res.card);
      setSelected(res.card.selected);
    } catch (err) {
      const { message } = err as Error;
      // `unavailable` is the API client's code for "no usable answer", not words for a shopper.
      setError(message === 'unavailable' ? LOAD_FAILED : message);
    } finally {
      setLoading(null);
    }
  };

  /** Puts the selected variant in the cart. Does nothing while an earlier add is still running. */
  const add = async () => {
    if (!variant || !variant.available || busy) return;
    const name = variant.options.length ? `${card.title} - ${variant.options.join(' / ')}` : card.title;
    setBusy(true);
    setAddError(null);
    const result = await ctx
      .addItem({
        variantId: variant.id,
        quantity: 1,
        title: name,
        price: variant.price,
        image: photo,
        handle: card.handle,
      })
      .catch(() => ({ added: false, reason: 'error' }) as const);
    setBusy(false);
    if (!result.added) {
      setAddError(result.reason === 'soldout' ? 'Sold out' : ADD_FAILED);
      return;
    }
    setJustAdded(true);
    setTimeout(() => setJustAdded(false), 1500);
  };

  return (
    <div className="options-card" data-handle={card.handle}>
      <div className="opt-photo">{photo && <img className="opt-img" src={sized(photo, 480)} alt={card.title} />}</div>
      <div className="opt-body">
        <a className="opt-title" href={card.url} target="_blank" rel="noreferrer">
          {card.title}
        </a>
        <div className="opt-price">
          <span className="opt-price-now">{money(price, ctx.currency)}</span>
          {variant?.compareAtPrice && <s>{money(variant.compareAtPrice, ctx.currency)}</s>}
        </div>

        {card.siblings && (
          <fieldset className="opt-group" disabled={loading !== null}>
            <legend>{card.siblings.label}</legend>
            <div className="opt-values">
              {card.siblings.items.map((s) => (
                <button
                  key={s.handle}
                  type="button"
                  className={`opt-btn ${s.image ? 'swatch' : ''} ${s.handle === card.handle ? 'on' : ''} ${
                    s.available ? '' : 'soldout'
                  }`}
                  aria-pressed={s.handle === card.handle}
                  title={s.label}
                  onClick={() => void switchTo(s.handle)}
                >
                  {s.image ? <img src={sized(s.image, 80)} alt={s.label} /> : s.label}
                </button>
              ))}
            </div>
            <div className="opt-selected">{card.siblings.items.find((s) => s.handle === card.handle)?.label}</div>
          </fieldset>
        )}

        {card.options.map((opt, i) => (
          <fieldset className="opt-group" key={opt.name}>
            <legend>
              {opt.name}: <strong>{selected[i]}</strong>
            </legend>
            <div className="opt-values">
              {opt.values.map((v) => {
                const state = optionState(card, selected, i, v.value);
                return (
                  <button
                    key={v.value}
                    type="button"
                    className={`opt-btn ${v.swatch ? 'swatch' : ''} ${selected[i] === v.value ? 'on' : ''} ${
                      state === 'soldout' ? 'soldout' : ''
                    }`}
                    aria-pressed={selected[i] === v.value}
                    disabled={state === 'soldout'}
                    title={state === 'soldout' ? `${v.value} (sold out)` : v.value}
                    onClick={() => {
                      setSelected(selectValue(card, selected, i, v.value));
                      setAddError(null);
                    }}
                  >
                    {v.swatch ? <img src={sized(v.swatch, 80)} alt={v.value} /> : v.value}
                  </button>
                );
              })}
            </div>
          </fieldset>
        ))}

        <div className="opt-stock">
          {!variant
            ? 'Not available in this combination'
            : !variant.available
              ? 'Sold out'
              : variant.lowStock
                ? `Only ${variant.lowStock} left`
                : 'In stock'}
        </div>
        {error && <div className="opt-error">{error}</div>}
        {addError && <div className="opt-error">{addError}</div>}
        <button type="button" className="opt-add" disabled={!variant?.available || busy} onClick={() => void add()}>
          {busy ? 'Adding…' : justAdded ? 'Added ✓' : variant && !variant.available ? 'Sold out' : 'Add to cart'}
        </button>
      </div>
    </div>
  );
}

/**
 * Loads and shows the picker for `handle` by itself. Used when the model looked a product up
 * with `get_product_details` but answered in text instead of calling `show_options` (small local
 * models often do), so the shopper still gets the buttons instead of a list of sizes. Also the
 * picker a product card opens.
 * Renders nothing until loaded, on error, or, without `always`, for a product with no real options.
 * `onShown` is called once the card is in the page, for a caller that has to scroll to it.
 */
export function AutoOptionsCard({
  handle,
  always = false,
  initial,
  onShown,
}: {
  handle: string;
  /** Show the card even when there is nothing to choose. */
  always?: boolean;
  /** The product's card, if the caller has it already; then nothing is loaded. */
  initial?: OptionsCardData;
  onShown?: () => void;
}) {
  const ctx = useContext(OptionsContext);
  const [loaded, setCard] = useState<OptionsCardData | null>(null);
  const card = loaded ?? initial;
  const store = ctx?.store;
  const server = ctx?.server;
  const given = initial !== undefined;
  useEffect(() => {
    if (!store || !server || given) return;
    let live = true;
    loadOptionsCard({ data: { store, handle } }, server)
      .then((res) => {
        if (live && 'card' in res) setCard(res.card);
      })
      .catch(() => {}); // The text answer still stands; the card is a bonus.
    return () => {
      live = false;
    };
  }, [store, server, handle, given]);
  // Only when the card arrives: `onShown` is a new function on every render of the caller.
  useEffect(() => {
    if (card) onShown?.();
  }, [card]);
  // Shown automatically, a card with nothing to choose adds noise; opened by the shopper, it's what they asked for.
  if (!card || (!always && card.options.length === 0 && !card.siblings)) return null;
  return <OptionsCard initial={card} />;
}

/**
 * Result of a quick add: added straight to the cart, not added (sold out or failed), or the product
 * needs a choice first, with its card for the picker.
 */
export type QuickAddResult = 'added' | 'soldout' | 'error' | { choose: OptionsCardData };

/**
 * Add-to-cart for a product card. A product with a single variant goes straight into the cart;
 * one with options returns `{ choose: card }` so the caller can open its picker without loading the
 * card again. 'added' means the cart confirmed it. The returned function never rejects.
 */
export function useQuickAdd() {
  const ctx = useContext(OptionsContext);
  return async (handle: string): Promise<QuickAddResult> => {
    if (!ctx) return 'error';
    try {
      const res = await loadOptionsCard({ data: { store: ctx.store, handle } }, ctx.server);
      if ('error' in res) return 'error';
      const { card } = res;
      if (card.variants.length !== 1) return card.variants.some((v) => v.available) ? { choose: card } : 'soldout';
      const v = card.variants[0];
      if (!v.available) return 'soldout';
      const result = await ctx.addItem({
        variantId: v.id,
        quantity: 1,
        title: card.title,
        price: v.price,
        image: v.image ?? card.image,
        handle: card.handle,
      });
      return result.added ? 'added' : result.reason;
    } catch {
      return 'error';
    }
  };
}

/** The page's cart add function, for cards that already know the exact variant. */
export function useAddItem() {
  return useContext(OptionsContext)?.addItem;
}
