// Moved from shopify-ai-assistant-demo app/src/components/Demo.tsx (main 0d8a3df)
// The chat thread: message bubbles, the cards that tool results become, one activity chip per other
// tool call with a placeholder while a card loads, the welcome shelf of an empty chat, and the product
// grid. The cards reach the store and the cart through `OptionsContext`, which the page provides.
// The styles are in `styles.css` and need an `.sa-chat` ancestor.
import type { UIMessage } from '@tanstack/ai-react';
import { createContext, Fragment, useContext, useEffect, useRef, useState } from 'react';
import type { ComponentType } from 'react';

import { RichText } from './RichText.js';
import { formatMoney } from './money.js';
import { clientToolText, failedText } from './render.js';
import type { Starter } from './api.js';
import { BundleCard, type BundleCartApi } from './components/BundleCard.js';
import { ComparisonTable } from './components/ComparisonTable.js';
import { AutoOptionsCard, OptionsCard, asOptionsCard, useAddItem, useQuickAdd } from './components/OptionsCard.js';
import {
  asBundle,
  asCategory,
  asProducts,
  asVariantCard,
  isStreamingText,
  lastWhere,
  lookupHandle,
  replyHasCard,
  replyPickerHandles,
  replyShownTitles,
  replyShowsVariant,
} from './reply.js';
import { skeletonKind, stepText, type SkeletonKind } from './shared/activity.js';
import { stripRepeatedProducts } from './shared/repeated-text.js';
import { comparisonOutput, type OptionsCard as OptionsCardData, type ProductSummary } from './shared/tools.js';

/**
 * The conversation: the welcome shelf while there are no messages, then every message, then
 * "Thinking…" while a reply is being written and has no text at its end yet.
 *
 * Returns the items without a wrapper, to be placed in the page's `.thread` element after the
 * greeting. The page also draws the error bubble and scrolls to new messages, and must provide
 * `OptionsContext`: without it, pickers do not show and "Add to cart" cannot add.
 */
export function ChatThread({
  messages,
  isLoading,
  currency,
  bundleCart,
  domain,
  starter,
}: {
  messages: ReadonlyArray<UIMessage>;
  /** A reply is being written. */
  isLoading: boolean;
  /** ISO 4217 code of the store's prices; while it is not known, prices show as bare amounts. */
  currency: string | undefined;
  /** The cart as the "Complete the order" card sees it; see `BundleCartApi` for what it must keep to. */
  bundleCart: BundleCartApi;
  /** The store's domain, named by the welcome shelf. */
  domain: string;
  /** The welcome shelf: `undefined` while loading, `null` when there is none. */
  starter: Starter | null | undefined;
}) {
  // Messages after the shopper's latest question belong to the reply still being written.
  const question = lastWhere(messages, (m) => m.role === 'user');
  const lastUser = question ? messages.indexOf(question) : -1;
  return (
    <>
      {/* Like the chips, the welcome shelf belongs to the empty chat and leaves once it starts. */}
      {messages.length === 0 && <Welcome domain={domain} starter={starter} currency={currency} />}
      {messages.map((m, i) => {
        const autoPicker = !replyHasCard(messages, i);
        return (
          <Message
            key={m.id}
            message={m}
            currency={currency}
            hideSearchCards={replyShowsVariant(messages, i)}
            autoPicker={autoPicker}
            pickerHandles={replyPickerHandles(messages, i, autoPicker)}
            shownTitles={replyShownTitles(messages, i, autoPicker)}
            bundleCart={bundleCart}
            live={isLoading && i > lastUser}
          />
        );
      })}
      {isLoading && !isStreamingText(messages.at(-1)) && (
        <div className="msg assistant typing" role="status" aria-label="The assistant is replying">
          <span className="dots" aria-hidden="true">
            <i />
            <i />
            <i />
          </span>
          Thinking…
        </div>
      )}
    </>
  );
}

/** Renders one chat message: text bubbles, product cards for tool results, and tool status chips. */
function Message({
  message,
  currency,
  hideSearchCards,
  autoPicker,
  pickerHandles,
  shownTitles,
  bundleCart,
  live,
}: {
  message: UIMessage;
  currency: string | undefined;
  hideSearchCards: boolean;
  /** Show a picker for this message's last product lookup (the reply has no card of its own). */
  autoPicker: boolean;
  /** Products this reply shows in a picker; their search cards are left out. */
  pickerHandles: ReadonlySet<string>;
  /** Products the reply shows as cards; text that only lists them again is left out. */
  shownTitles: string[];
  bundleCart: BundleCartApi;
  /** This message is part of the reply still being written, so unfinished tools are still running. */
  live: boolean;
}) {
  // The last get_product_details call in this message gets the automatic picker.
  const lastLookup = autoPicker
    ? lastWhere(message.parts, (p) => p.type === 'tool-call' && p.name === 'get_product_details')
    : undefined;
  // Server tool results arrive as tool-result parts; index them by call id.
  const results = new Map<string, unknown>();
  // Calls with any result, including errors and plain text, so their step stops spinning.
  const settled = new Set<string>();
  // Calls whose result is an error.
  const errored = new Set<string>();
  for (const p of message.parts) {
    if (p.type === 'tool-result') {
      settled.add(p.toolCallId);
      if (p.state === 'error') errored.add(p.toolCallId);
      try {
        results.set(p.toolCallId, typeof p.content === 'string' ? JSON.parse(p.content) : p.content);
      } catch {
        // Tool results are usually JSON, but a tool (e.g. the MCP policy lookup) may return plain
        // text. Those have no cards to render, so the chip still shows and we skip the result.
      }
    }
  }

  return (
    <>
      {message.parts.map((part, i) => {
        if (part.type === 'text' && part.content.trim()) {
          // Assistant text drops lists that only repeat the product cards in this reply.
          const text = message.role === 'assistant' ? stripRepeatedProducts(part.content, shownTitles) : part.content;
          if (!text.trim()) return null;
          return (
            <div key={i} className={`msg ${message.role}`}>
              <RichText text={text} />
            </div>
          );
        }
        if (part.type === 'tool-call') {
          // Checked first: a failed call shows no card, and its input must not read as something done.
          // Its error text is for the model, not the shopper.
          if (part.state === 'error' || errored.has(part.id)) {
            return <ToolChip key={part.id} name={part.name} input={part.input} done failed />;
          }
          const output: unknown = part.output ?? results.get(part.id);
          const variant = part.name === 'show_variant' ? asVariantCard(output) : undefined;
          const options = part.name === 'show_options' ? asOptionsCard(output) : undefined;
          if (options) return <OptionsCard key={part.id} initial={options} />;
          if (part === lastLookup) {
            const handle = lookupHandle(output);
            if (handle) {
              return (
                <Fragment key={part.id}>
                  <ToolChip name={part.name} input={part.input} done />
                  <AutoOptionsCard handle={handle} />
                </Fragment>
              );
            }
          }
          if (variant) {
            return <ProductGrid key={part.id} products={[variant]} currency={currency} />;
          }
          // A specific color/option card supersedes this message's search cards,
          // which show the default color and would contradict it.
          if (part.name === 'search_products' && hideSearchCards) return null;
          const comparison = part.name === 'compare_products' ? comparisonOutput.safeParse(output) : undefined;
          if (comparison?.success) return <ComparisonTable key={part.id} data={comparison.data} currency={currency} />;
          if (part.name === 'suggest_bundle') {
            const bundle = asBundle(output);
            // BundleCard renders nothing when there are no related items; until the result arrives, the chip shows.
            if (bundle) return <BundleCard key={part.id} bundle={bundle} currency={currency} cart={bundleCart} />;
          }
          const category = part.name === 'browse_category' ? asCategory(output) : undefined;
          if (category) {
            return (
              <div key={part.id} className="category-result" data-category={category.handle}>
                <div className="chip done">
                  <span className="chip-icon" aria-hidden="true">
                    ✓
                  </span>{' '}
                  Showing {category.name}
                </div>
                <ProductGrid products={category.products} currency={currency} />
              </div>
            );
          }
          const products = part.name === 'search_products' ? asProducts(output) : undefined;
          if (products) {
            // Leave out products the reply already shows in a picker, so nothing appears twice.
            const rest = products.filter((p) => !pickerHandles.has(p.handle));
            if (rest.length === 0 && products.length > 0) return null;
            return <ProductGrid key={part.id} products={rest} currency={currency} />;
          }
          const done = part.state === 'complete' || output != null || settled.has(part.id);
          // A card tool still running gets a placeholder of the card's shape, so the reply visibly builds.
          const skeleton = !done && live ? skeletonKind(part.name) : null;
          if (skeleton) {
            return (
              <Fragment key={part.id}>
                <ToolChip name={part.name} input={part.input} done={false} running />
                <Skeleton kind={skeleton} />
              </Fragment>
            );
          }
          return (
            <ToolChip key={part.id} name={part.name} input={part.input} output={output} done={done} running={live} />
          );
        }
        return null;
      })}
    </>
  );
}

/**
 * One step of the assistant's work: what a tool call is doing, with its real input ("Searching
 * the catalog for “harness”…"). Spins while `running`; a step left unfinished by a stopped
 * reply shows a plain dot, and so does one that ended without doing what it names: a `failed`
 * call, an item that was not added, a checkout that did not open.
 */
function ToolChip({
  name,
  input,
  output,
  done,
  running = false,
  failed = false,
}: {
  name: string;
  input?: unknown;
  /** The call's result, read for the client tools only. */
  output?: unknown;
  done: boolean;
  running?: boolean;
  /** The call or its result is in the error state. */
  failed?: boolean;
}) {
  // `add_to_cart` and `checkout` can finish without doing anything, so their result words the step.
  // A finished one with no readable result counts as failed. `clientToolText` knows nothing of the
  // error state, hence `failed` first. A successful add keeps the step's own text, which names the item.
  const clientText =
    done && (name === 'add_to_cart' || name === 'checkout') ? (clientToolText(name, output) ?? failedText(name)) : null;
  const added = name === 'add_to_cart' && clientText === 'Added to cart';
  const problem = failed ? failedText(name) : added ? null : clientText;
  const ok = done && (problem === null || problem === 'Checkout opened');
  const state = ok ? 'done' : !done && running ? 'running' : '';
  return (
    <div className={`chip ${state}`} data-tool={name}>
      <span className="chip-icon" aria-hidden="true">
        {ok ? '✓' : state === 'running' ? '' : '•'}
      </span>{' '}
      {problem ?? stepText(name, input, done)}
    </div>
  );
}

/** Shimmering placeholder in the shape of the card a running tool will show. */
function Skeleton({ kind, count = 3 }: { kind: SkeletonKind; count?: number }) {
  if (kind === 'card') {
    return (
      <div className="skeleton skeleton-card" aria-hidden="true">
        <i className="sk-img" />
        <div className="sk-lines">
          <i className="sk-line" />
          <i className="sk-line short" />
          <i className="sk-line" />
          <i className="sk-btn" />
        </div>
      </div>
    );
  }
  return (
    <div className="skeleton products" aria-hidden="true">
      {Array.from({ length: count }, (_, i) => (
        <div key={i} className="sk-tile">
          <i className="sk-img" />
          <i className="sk-line" />
          <i className="sk-line short" />
        </div>
      ))}
    </div>
  );
}

/**
 * The empty chat's opening: a line that says what was read from the store, then a shelf of its
 * real products (best sellers, else sale items, else a mix). Built in code, so it appears in a
 * second or two with no model call. While the catalog loads, the line spins over a placeholder shelf.
 */
export function Welcome({
  domain,
  starter,
  currency,
}: {
  domain: string;
  /** `undefined` while loading, `null` when there is none (then nothing shows). */
  starter: Starter | null | undefined;
  currency: string | undefined;
}) {
  if (starter === null || (starter && starter.products.length === 0)) return null;
  if (starter === undefined) {
    return (
      <section className="welcome loading" aria-busy="true" aria-label="Loading the store's products">
        <div className="reveal chip running">
          <span className="chip-icon" aria-hidden="true" /> Reading {domain}’s catalog…
        </div>
        <Skeleton kind="grid" count={4} />
      </section>
    );
  }
  const products = `${starter.productCount}${starter.productCountCapped ? '+' : ''} products`;
  const categories = starter.categoryCount > 0 ? ` · ${starter.categoryCount} categories` : '';
  return (
    <section className="welcome" data-testid="welcome-shelf" aria-label={starter.label}>
      <div className="reveal chip done">
        <span className="chip-icon" aria-hidden="true">
          ✓
        </span>{' '}
        Read {products}
        {categories} from {domain}
      </div>
      <h2 className="shelf-title">{starter.label}</h2>
      <ProductGrid products={starter.products} currency={currency} layout="row" />
    </section>
  );
}

/** One product card's state while its Add button works. */
export type AddState = 'idle' | 'busy' | 'added' | 'soldout' | 'error';

/** What a product card is given; replace the card with `AssistantChat`'s `components.ProductCard`. */
export interface ProductCardProps {
  /** The product, with `variantTitle` and `variantId` when the card is for one variant. */
  product: ProductSummary & { variantTitle?: string; variantId?: number };
  /** The price, formatted. */
  price: string;
  /** The formatted "was" price; absent unless it is higher than the price. */
  compareAtPrice?: string;
  /** This card's option picker is open below the grid. */
  open: boolean;
  /** Where the card's add stands. Adding is not possible while `busy` or `soldout`. */
  addState: AddState;
  /** What the add button should read for that state, or "Sold out" for an unavailable product. */
  addLabel: string;
  /** Adds the product, or opens its picker when there is a choice to make. */
  onAdd: () => void;
  /** Opens or closes the picker. */
  onToggleOptions: () => void;
}

/**
 * The default product card. Tapping it opens its picker (cmd/ctrl-click still opens the store page);
 * the ↗ link goes to the product.
 */
export function ProductCard({
  product: p,
  price,
  compareAtPrice,
  open,
  addState,
  addLabel,
  onAdd,
  onToggleOptions,
}: ProductCardProps) {
  return (
    <div className={`product-card${open ? ' open' : ''}`}>
      <a
        className="product"
        href={p.url}
        target="_blank"
        rel="noreferrer"
        onClick={(e) => {
          if (e.metaKey || e.ctrlKey || e.shiftKey || e.button !== 0) return;
          e.preventDefault();
          onToggleOptions();
        }}
      >
        {p.image && <img src={`${p.image}${p.image.includes('?') ? '&' : '?'}width=300`} alt="" loading="lazy" />}
        <div className="p-title">{p.title}</div>
        {p.variantTitle && <div className="p-variant">{p.variantTitle}</div>}
        <div className="p-price">
          {price}
          {compareAtPrice && <s>{compareAtPrice}</s>}
        </div>
        {!p.available && <div className="muted">Sold out</div>}
      </a>
      <div className="p-actions">
        <button
          type="button"
          className={`p-add ${addState}`}
          disabled={!p.available || addState === 'busy' || addState === 'soldout'}
          onClick={onAdd}
        >
          {addLabel}
        </button>
        <a className="p-store" href={p.url} target="_blank" rel="noreferrer" aria-label={`View ${p.title}`}>
          ↗
        </a>
      </div>
    </div>
  );
}

/** The component the product grids draw each product with. */
export const ProductCardContext = createContext<ComponentType<ProductCardProps>>(ProductCard);

/**
 * Product cards. Tapping a card opens its picker right here in the chat (cmd/ctrl-click still
 * opens the store page). The ↗ link goes to the product; `AssistantChat` can hand it to the
 * app (`onOpenProduct`). "Add to cart" adds a single-variant product straight away and opens
 * the picker when there is a size or colour to choose. The button reads "Adding…" until the cart
 * answers, then "Added ✓", "Sold out", or "Try again" when the item did not go in.
 */
function ProductGrid({
  products,
  currency,
  layout = 'grid',
}: {
  products: Array<ProductSummary & { variantTitle?: string; variantId?: number }>;
  currency: string | undefined;
  /** 'row' scrolls sideways in one line (the welcome shelf); 'grid' wraps. */
  layout?: 'grid' | 'row';
}) {
  /** The product whose picker is open, with its card if a quick add has already loaded it. */
  const [open, setOpen] = useState<{ handle: string; card?: OptionsCardData } | null>(null);
  const [states, setStates] = useState<Record<string, AddState>>({});
  const Card = useContext(ProductCardContext);
  const quickAdd = useQuickAdd();
  const addItem = useAddItem();
  const pickerRef = useRef<HTMLDivElement>(null);
  /** Brings the open picker into view. */
  const showPicker = () => pickerRef.current?.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  useEffect(() => {
    if (open?.handle) showPicker();
  }, [open?.handle]);
  if (products.length === 0) return <div className="chip done">No matching products found</div>;

  /** Sets what the Add button of the card for `handle` shows. */
  const setState = (handle: string, state: AddState) => setStates((s) => ({ ...s, [handle]: state }));
  /** The card's Add button: adds the product, or opens its picker when there is a choice to make. */
  const add = async (p: (typeof products)[number]) => {
    // A variant card already knows its exact variant.
    if (p.variantId && addItem) {
      setState(p.handle, 'busy');
      const result = await addItem({
        variantId: p.variantId,
        quantity: 1,
        title: `${p.title} - ${p.variantTitle ?? ''}`,
        price: p.price,
        image: p.image,
        handle: p.handle,
      }).catch(() => ({ added: false, reason: 'error' }) as const);
      setState(p.handle, result.added ? 'added' : result.reason);
      return;
    }
    setState(p.handle, 'busy');
    const result = await quickAdd(p.handle);
    if (typeof result === 'object') {
      setState(p.handle, 'idle');
      setOpen({ handle: p.handle, card: result.choose });
    } else setState(p.handle, result);
  };
  const label: Record<AddState, string> = {
    idle: 'Add to cart',
    busy: 'Adding…',
    added: 'Added ✓',
    soldout: 'Sold out',
    error: 'Try again',
  };

  return (
    <div className="product-grid">
      <div className={layout === 'row' ? 'products row' : 'products'}>
        {products.map((p) => {
          const state = states[p.handle] ?? 'idle';
          return (
            <Card
              key={p.handle}
              product={p}
              price={money(p.price, currency)}
              compareAtPrice={
                p.compareAtPrice && Number(p.compareAtPrice) > Number(p.price)
                  ? money(p.compareAtPrice, currency)
                  : undefined
              }
              open={open?.handle === p.handle}
              addState={state}
              addLabel={p.available ? label[state] : 'Sold out'}
              onAdd={() => void add(p)}
              onToggleOptions={() => setOpen((o) => (o?.handle === p.handle ? null : { handle: p.handle }))}
            />
          );
        })}
      </div>
      {open && (
        <div ref={pickerRef} className="inline-picker">
          {/* Scrolls again when the card arrives: until then the box is empty, and on a phone the card would land below the screen. */}
          <AutoOptionsCard key={open.handle} handle={open.handle} initial={open.card} always onShown={showPicker} />
        </div>
      )}
    </div>
  );
}

/** Formats a price string in the store's currency; returns it unchanged without one or if it isn't numeric. */
function money(amount: string, currency: string | undefined) {
  return !currency || Number.isNaN(Number(amount)) ? amount : formatMoney({ amount, currencyCode: currency });
}
