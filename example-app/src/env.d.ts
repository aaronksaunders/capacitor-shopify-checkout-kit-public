/// <reference types="vite/client" />

/** The `.env` settings Vite compiles into the bundle (see `.env.example`). */
interface ImportMetaEnv {
  /** Store host, for example `your-dev-store.myshopify.com`. */
  readonly VITE_SHOPIFY_STORE_DOMAIN?: string;
  /** PUBLIC Storefront API token only: it ships inside the app binary. */
  readonly VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN?: string;
  /** Numeric shop ID, as in `https://shopify.com/{shopId}/account`. Public. Only for sign-in and orders. */
  readonly VITE_SHOPIFY_CA_SHOP_ID?: string;
  /** Client ID of the Customer Account API client (type Public (mobile app)). Public. Only for sign-in and orders. */
  readonly VITE_SHOPIFY_CA_CLIENT_ID?: string;
}
