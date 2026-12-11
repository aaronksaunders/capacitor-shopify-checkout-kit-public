// Contracts of the client tools: the ones the model calls and this package runs on the device.
// The server declares the same tools, so name, description and schemas must match on both sides;
// contracts/client-tools.json is the committed comparable form. The model reads the descriptions, so
// changing one changes behaviour: change both repositories, then `npm run contracts:update`.
import { toolDefinition } from '@tanstack/ai';
import { z } from 'zod';

/**
 * Arguments the model passes to `add_to_cart`. Copied verbatim from shopify-ai-assistant-demo
 * `app/src/shared/tools.ts`; do not edit it here alone (see contracts/client-tools.json).
 * `variantId` is the numeric id, not a GID. `quantity` is a positive integer and defaults to 1.
 * `title`, `price` and `image` describe the item as the model saw it.
 */
export const addToCartInput = z.object({
  variantId: z.number(),
  quantity: z.number().int().min(1).default(1),
  title: z.string().meta({ description: 'Product title plus variant, e.g. "Harness - Medium / Blue"' }),
  price: z.string(),
  image: z.string().nullable().optional(),
});
/** Parsed `add_to_cart` arguments. */
export type AddToCartInput = z.infer<typeof addToCartInput>;

/**
 * Result of `add_to_cart`. `added: true` means at least one unit was added; stock can make it fewer
 * than asked for, which this schema cannot say. `added: false` means nothing is known to have been
 * added (see `Assistant.tools` for when the outcome is unknown); no error text is returned.
 * `cartItemCount` is the number of units in the whole cart.
 */
export const addToCartOutput = z.object({ added: z.boolean(), cartItemCount: z.number() });

/** Client tool: adds one variant to the shopper's Storefront cart. */
export const addToCartDef = toolDefinition({
  name: 'add_to_cart',
  description:
    "Add a specific variant to the shopper's cart. Only use a variant id returned by get_product_details, " +
    'and only when the shopper asks to add or buy something.',
  inputSchema: addToCartInput,
  outputSchema: addToCartOutput,
});

/** `checkout` takes no arguments: it always checks out the whole current cart. */
export const checkoutInput = z.object({});

/**
 * Result of `checkout`. `opened: true` means the checkout screen is showing, not that an order was
 * placed. `reason` explains `opened: false`.
 */
export const checkoutOutput = z.object({
  opened: z.boolean(),
  reason: z.enum(['empty_cart', 'already_open', 'busy', 'failed']).optional(),
});
/** Parsed `checkout` result. */
export type CheckoutToolResult = z.infer<typeof checkoutOutput>;

/** Client tool: opens Shopify checkout for the cart. Returns as soon as the sheet opens. */
export const checkoutDef = toolDefinition({
  name: 'checkout',
  description:
    "Open Shopify's secure checkout for everything in the shopper's cart. Only call it when the shopper asks to " +
    'check out or pay. opened: true means the checkout screen is showing, NOT that an order was placed; the ' +
    'shopper still has to pay. reason explains opened: false.',
  inputSchema: checkoutInput,
  outputSchema: checkoutOutput,
});

/**
 * The client tools this package implements, sent to the server as `forwardedProps.clientTools` so
 * that the server declares only tools the client can run.
 */
export const CLIENT_TOOL_NAMES = ['add_to_cart', 'checkout'] as const;
/** Name of a client tool this package implements. */
export type ClientToolName = (typeof CLIENT_TOOL_NAMES)[number];

/** The comparable form of a tool contract, with both schemas as JSON Schema. */
export interface ContractJson {
  /** Tool name the model calls. */
  name: string;
  /** Description the model reads. */
  description: string;
  /** JSON Schema of the arguments, as a caller may pass them (defaulted properties are optional). */
  input: unknown;
  /** JSON Schema of the result. */
  output: unknown;
}

/**
 * Converts a tool definition to its comparable form. The demo repository's parity script must use
 * exactly this conversion, otherwise equal contracts compare as different.
 */
export function contractJson(def: {
  name: string;
  description: string;
  inputSchema: z.ZodType;
  outputSchema: z.ZodType;
}): ContractJson {
  return {
    name: def.name,
    description: def.description,
    input: z.toJSONSchema(def.inputSchema, { io: 'input' }),
    output: z.toJSONSchema(def.outputSchema, { io: 'output' }),
  };
}
