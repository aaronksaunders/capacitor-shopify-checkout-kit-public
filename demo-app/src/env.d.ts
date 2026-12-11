/// <reference types="vite/client" />

/** The `.env` settings Vite compiles into the bundle (see `.env.example`). */
interface ImportMetaEnv {
  /** Store host, for example `your-dev-store.myshopify.com`. */
  readonly VITE_SHOPIFY_STORE_DOMAIN?: string;
  /** PUBLIC Storefront API token only: it ships inside the app binary. */
  readonly VITE_SHOPIFY_STOREFRONT_ACCESS_TOKEN?: string;
  /** Customer sign-in: numeric shop ID, as in `https://shopify.com/<id>/account` (`.env.local`). */
  readonly VITE_SHOPIFY_CA_SHOP_ID?: string;
  /** Customer sign-in: client ID of the Headless storefront's Public (mobile app) Customer Account API client. */
  readonly VITE_SHOPIFY_CA_CLIENT_ID?: string;
  /** `true` shows the testing switches in Settings in a production build (`npm start` always does). */
  readonly VITE_ENABLE_TEST_KNOBS?: string;
  /** AI assistant: absolute URL of the chat endpoint, for example `https://<host>/api/chat`. */
  readonly VITE_ASSISTANT_ENDPOINT?: string;
  /** AI assistant: absolute URL of the session token endpoint, for example `https://<host>/api/session`. */
  readonly VITE_ASSISTANT_SESSION_URL?: string;
}

/** Vite's `import.meta`, narrowed to this app's settings. */
interface ImportMeta {
  /** Values from `.env`, fixed at build time. */
  readonly env: ImportMetaEnv;
}
