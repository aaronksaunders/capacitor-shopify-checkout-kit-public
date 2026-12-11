// A stateful stand-in for the Storefront API at the HTTP level, so that assistant.test.ts,
// loop.test.ts and recovery.test.ts can run the real Storefront client and cart controller. It makes
// no request. It knows the three operations those tests cause: `cart`, `cartCreate` and
// `cartLinesAdd`; anything else rejects. Synthetic, like the fixtures in fixtures/storefront/.

/** One Storefront request the fake saw. */
export interface ShopOperation {
  /** The GraphQL field that was called. */
  name: 'cart' | 'cartCreate' | 'cartLinesAdd';
  /** The requested URL. */
  url: string;
  /** The GraphQL variables. */
  variables: Record<string, any>;
}

/** The access token the tests configure; it must never show up in results or logs. */
export const SHOP_TOKEN = 'public-token-that-must-not-leak';

/** Storefront settings for the fake shop. */
export const SHOP_SETTINGS = { storeDomain: 'shop.example', storefrontAccessToken: SHOP_TOKEN };

/** The id of the nth cart the fake creates, starting at 1. */
export const cartId = (n: number): string => `gid://shopify/Cart/${n}`;

/** The checkout URL of the cart with this id. */
export const checkoutUrl = (id: string): string => `https://shop.example/cart/c/${id.split('/').pop()}`;

/** A fake shop with no carts. */
export function createFakeShop() {
  /** Units in each cart Shopify "has", by cart id. */
  const carts = new Map<string, number>();
  const operations: ShopOperation[] = [];
  let created = 0;

  /** The cart in the shape of the Storefront client's fragment. */
  const body = (id: string) => {
    const quantity = carts.get(id)!;
    return {
      id,
      checkoutUrl: checkoutUrl(id),
      totalQuantity: quantity,
      cost: { subtotalAmount: { amount: `${quantity * 49}.0`, currencyCode: 'USD' } },
      lines: {
        nodes: [
          {
            id: 'gid://shopify/CartLine/1',
            quantity,
            cost: { amountPerQuantity: { amount: '49.0' } },
            merchandise: {
              id: 'gid://shopify/ProductVariant/44713213985049',
              title: 'Medium / Blue',
              image: null,
              product: { title: 'Trail Harness' },
            },
          },
        ],
      },
    };
  };

  /** A 200 reply with `data`. */
  const reply = (data: unknown): Response =>
    new Response(JSON.stringify({ data }), { status: 200, headers: { 'Content-Type': 'application/json' } });

  /** Units across the lines of a mutation. */
  const units = (lines: Array<{ quantity: number }>): number => lines.reduce((sum, line) => sum + line.quantity, 0);

  const shop = {
    carts,
    operations,
    /** While true every request rejects, as without a connection. */
    offline: false,
    /** The names of the operations so far, in order. */
    names: (): string[] => operations.map((operation) => operation.name),
    /** Gives the shop a cart with `quantity` units, as one saved by an earlier run of the app. */
    seed(id: string, quantity = 1): void {
      carts.set(id, quantity);
    },
    /** The Storefront endpoint. */
    fetch: (async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
      const { query, variables } = JSON.parse(String(init?.body)) as {
        query: string;
        variables: Record<string, any>;
      };
      const name = /\{\s*(cartCreate|cartLinesAdd|cart)\(/.exec(query)?.[1] as ShopOperation['name'] | undefined;
      if (!name) throw new Error('The fake shop does not know this operation');
      operations.push({ name, url: String(input), variables });
      if (shop.offline) throw new TypeError('Failed to fetch');

      if (name === 'cart') return reply({ cart: carts.has(variables.id) ? body(variables.id) : null });
      if (name === 'cartCreate') {
        const id = cartId(++created);
        carts.set(id, units(variables.input.lines));
        return reply({ cartCreate: { cart: body(id), userErrors: [] } });
      }
      const id = variables.cartId as string;
      if (!carts.has(id)) {
        return reply({
          cartLinesAdd: { cart: null, userErrors: [{ field: ['cartId'], message: 'The cart does not exist.' }] },
        });
      }
      carts.set(id, carts.get(id)! + units(variables.lines));
      return reply({ cartLinesAdd: { cart: body(id), userErrors: [] } });
    }) as typeof fetch,
  };
  return shop;
}
