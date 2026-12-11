# Synthetic Storefront API responses

These files are **synthetic**. Except as noted below, they were written by hand from the Storefront API 2026-10 schema for
the cart selection in `docs/assistant-phase-4-plan.md` (section 4.3). None is a recording from a real
store, and every id, URL, price and message in them is made up.

So the tests prove that the package reads responses of this shape, not that Shopify sends this
shape. Section 7 of the plan lists what only a real Storefront token can confirm, including what
Shopify returns for a cart it no longer has (`cart-user-error.json` is a guess).

| File | Response to |
|---|---|
| `cart.json` | `cart(id:)`, two lines: one with options and an image, one `Default Title` without an image |
| `cart-not-found.json` | `cart(id:)` for a cart Shopify does not have |
| `cart-create.json` | `cartCreate` |
| `cart-lines-add.json` | `cartLinesAdd` |
| `cart-lines-update.json` | `cartLinesUpdate` |
| `cart-lines-remove.json` | `cartLinesRemove` |
| `cart-user-error.json` | `cartLinesAdd` refused with `userErrors` |
| `graphql-error.json` | any request answered with top-level GraphQL `errors` |
| `cart-sold-out.json` | `cartLinesAdd` of a sold-out variant: empty `userErrors`, a warning, and a line of quantity 0 |
| `cart-not-enough-stock.json` | `cartLinesAdd` of 5000 units with 50 in stock: empty `userErrors`, a warning, 50 added |

The shape of the last two, including the warning codes and the wording of their messages, is that of
responses the real Storefront API sent. Their ids, titles and prices are made up like the rest.
