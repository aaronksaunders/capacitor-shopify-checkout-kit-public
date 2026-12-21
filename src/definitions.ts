import type { PluginListenerHandle } from '@capacitor/core';

/**
 * Log level used by the native Checkout Kit SDK, ordered from most to least verbose.
 *
 * @since 0.1.0
 */
export type LogLevel = 'debug' | 'warn' | 'error' | 'none';

/**
 * Color scheme for the `app` appearance.
 *
 * - `light` / `dark`: always use that scheme.
 * - `automatic`: follow the device's light or dark setting, switching live while checkout is open.
 *
 * @since 0.1.0
 */
export type ColorScheme = 'light' | 'dark' | 'automatic';

/**
 * Colors of the native elements around the checkout web content.
 *
 * Every value is a hex string: `RRGGBB` or `AARRGGBB`, with or without a leading `#`.
 * Values that cannot be parsed are ignored and the native default is kept.
 *
 * @since 0.1.0
 */
export interface CheckoutColors {
  /** Background shown behind the checkout web content. */
  webViewBackgroundColor?: string;
  /** Background of the native header. */
  headerBackgroundColor?: string;
  /** Color of the checkout title in the native header. */
  headerTitleColor?: string;
  /** Color of the progress indicator shown while checkout loads. */
  progressIndicatorColor?: string;
  /** Tint of the close button. */
  closeIconTintColor?: string;
  /** Border shown under the header when content scrolls beneath it. */
  headerBorderColor?: string;
  /**
   * Color of the bottom sheet drag handle. Android only.
   */
  dragHandleColor?: string;
}

/**
 * Colors for the `app` appearance. Accepts every {@link CheckoutColors} key at the top level, plus
 * optional `light` and `dark` objects.
 *
 * Top-level values apply in both modes. `light` and `dark` override them for one mode and are used
 * only with `colorScheme: 'automatic'`; with `light` or `dark` they are ignored.
 *
 * @since 0.1.0
 */
export interface AutomaticCheckoutColors extends CheckoutColors {
  /** Overrides used when the device is in light mode. */
  light?: CheckoutColors;
  /** Overrides used when the device is in dark mode. */
  dark?: CheckoutColors;
}

/**
 * Storefront appearance (the native default): the merchant's own web checkout branding, always
 * light. `colors` only changes the native sheet around it.
 *
 * @since 0.1.0
 */
export interface StorefrontAppearance {
  /** Selects the merchant's web checkout branding. */
  type: 'storefront';
  /** Colors of the native sheet. Omitted colors use the native defaults. */
  colors?: CheckoutColors;
}

/**
 * App appearance: Checkout Kit's own styling with the given `colorScheme` (default `automatic`).
 *
 * @since 0.1.0
 */
export interface AppAppearance {
  /** Selects Checkout Kit's own styling. */
  type: 'app';
  /** @default 'automatic' */
  colorScheme?: ColorScheme;
  /** Colors of the native sheet, optionally per light and dark mode. */
  colors?: AutomaticCheckoutColors;
}

/**
 * Appearance of the presented checkout.
 *
 * @since 0.1.0
 */
export type CheckoutAppearance = StorefrontAppearance | AppAppearance;

/**
 * Options for {@link ShopifyCheckoutKitPlugin.configure}. Omitted keys keep their current value.
 *
 * @since 0.1.0
 */
export interface ConfigureOptions {
  /** Appearance of the checkout sheet. */
  appearance?: CheckoutAppearance;
  /** Title shown in the native header. Default: a localized "Checkout". */
  title?: string;
  /**
   * Whether `preload` loads checkout in the background.
   *
   * @default true
   */
  preloading?: boolean;
  /**
   * Whether Checkout Kit records and sends anonymous diagnostic metrics. Declare this in your App
   * Store privacy details and Play data safety form, or turn it off.
   *
   * @default true
   */
  telemetry?: boolean;
  /**
   * Native SDK log level.
   *
   * @default 'warn'
   */
  logLevel?: LogLevel;
  /**
   * Restricts which origins may send messages to the native checkout bridge.
   *
   * - Empty (the default): messages from any origin are accepted.
   * - One or more patterns: only matching origins are accepted. Checkout Kit always adds the loaded
   *   checkout's origin and Shopify's shop.app and shop.com domains.
   * - `*`: explicitly accept any origin.
   *
   * Patterns: `https://example.com` or `https://*.example.com`. Cart checkout URLs need nothing
   * here; set it only to lock the bridge down. The configuration result lists them in ascending
   * order.
   */
  allowedMessageOrigins?: string[];
}

/**
 * Appearance as reported by the native SDK. Colors are not reported.
 *
 * @since 0.1.0
 */
export interface ConfiguredAppearance {
  /** The appearance in effect. */
  type: 'storefront' | 'app';
  /** Present when `type` is `app`. */
  colorScheme?: ColorScheme;
}

/**
 * The shared configuration as reported by the native SDK.
 *
 * @since 0.1.0
 */
export interface CheckoutConfiguration {
  /** Appearance in effect, without colors. */
  appearance: ConfiguredAppearance;
  /** Header title. Missing on Android while the localized default is used. */
  title?: string;
  /** Whether `preload` does anything. */
  preloading: boolean;
  /** Whether anonymous diagnostic metrics are sent. */
  telemetry: boolean;
  /** Native SDK log level. */
  logLevel: LogLevel;
  /** Sorted ascending. */
  allowedMessageOrigins: string[];
  /** Version of the native Checkout Kit SDK, for example `4.2.0`, or `web`. */
  sdkVersion: string;
}

/**
 * The `code` on the error a rejected `present` or `preload` carries. Cast to it to have the compiler
 * check your comparisons: `(error as { code?: CheckoutRejectCode }).code`.
 *
 * - `INVALID_URL` (all platforms): from `present` and `preload`.
 * - `NO_VIEW_CONTROLLER` (iOS): from `present`.
 * - `NO_ACTIVITY` (Android): from `present` and `preload`.
 * - `PRESENTATION_FAILED` (iOS): from `present`.
 *
 * `presentCart` rejects with the codes of `present` too, besides its own (`PresentCartRejectCode`).
 *
 * This is not `CheckoutErrorCode`, which `checkoutFail` events carry.
 *
 * @since 0.1.0
 */
export type CheckoutRejectCode = 'INVALID_URL' | 'NO_VIEW_CONTROLLER' | 'NO_ACTIVITY' | 'PRESENTATION_FAILED';

/**
 * Options for `preload`.
 *
 * @since 0.1.0
 */
export interface PreloadOptions {
  /**
   * Checkout URL from the Storefront API (`cart.checkoutUrl`). It must be an absolute `https://`
   * URL; anything else, including `http://`, is rejected with code `INVALID_URL`.
   *
   * @example 'https://{your-store}.myshopify.com/cart/c/abc123?key=def456'
   */
  url: string;
}

/**
 * What the native SDK does when the buyer taps a link inside checkout.
 *
 * - `default`: Checkout Kit opens it with the system's default behaviour.
 * - `cancel`: the link is not opened.
 * - `handled`: the app handles it (listen for `checkoutLinkClick`).
 *
 * @since 0.1.0
 */
export type CheckoutLinkAction = 'default' | 'cancel' | 'handled';

/**
 * Options for `present`.
 *
 * @since 0.1.0
 */
export interface PresentOptions {
  /**
   * Checkout URL from the Storefront API (`cart.checkoutUrl`). It must be an absolute `https://`
   * URL; anything else, including `http://`, is rejected with code `INVALID_URL`.
   *
   * Draft order invoice URLs (`invoiceUrl`, paths under `/checkouts/do/`) emit no checkout events
   * in Checkout Kit v4, so only `checkoutDismiss` fires and a completed order is not reported. See
   * [Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031).
   *
   * @example 'https://{your-store}.myshopify.com/cart/c/abc123?key=def456'
   */
  url: string;
  /**
   * How links clicked inside checkout are handled. `checkoutLinkClick` fires either way.
   *
   * @default 'default'
   */
  linkAction?: CheckoutLinkAction;
  /**
   * The cart this checkout is for (`gid://shopify/Cart/...`). When given, the plugin remembers it on
   * the device until it receives the outcome, so `checkPendingCheckout` can tell you about an
   * order whose `checkoutComplete` was lost. Each presented checkout with a `cartId` replaces the
   * earlier one. The record also notes the store domain configured at that moment
   * (`configureStorefront`, else `configureCustomerAccounts`). Ignored on the web.
   *
   * @since 0.1.0
   */
  cartId?: string;
}

/**
 * Result of `present`.
 *
 * @since 0.1.0
 */
export interface PresentResult {
  /**
   * `true` when a new checkout was presented. `false` when a checkout is already open or still
   * closing; the existing checkout keeps running and no new event sequence starts. Android first
   * waits up to about a second for a closing sheet to finish. To open a new checkout right after
   * `dismiss()`, call `present` from your `checkoutDismiss` listener.
   *
   * If `present` keeps resolving `false` although no sheet is visible, a checkout disappeared
   * without being reported closed (Android). Call `dismiss()`: it emits the pending
   * `checkoutDismiss` and frees `present`.
   */
  presented: boolean;
}

/**
 * A checkout snapshot in the Universal Commerce Protocol wire format (snake_case keys), exactly
 * as the native SDK serializes it. Only the most useful fields are typed; every other protocol or
 * extension field is passed through unchanged.
 *
 * @since 0.1.0
 */
export interface Checkout {
  /** Checkout identifier. */
  id: string;
  /** Checkout status, for example `incomplete` or `completed`. */
  status: string;
  /** ISO 4217 currency code. */
  currency: string;
  /**
   * Line items in the checkout. Empty when the native SDK could not serialize the snapshot. The
   * exact shape comes from the UCP spec, so fields other than the documented ones may be absent:
   * code reading them should tolerate missing arrays and non-numeric amounts.
   */
  line_items: LineItem[];
  /**
   * Checkout-level totals (`subtotal`, `tax`, `shipping`, `total`, ...), amounts in ISO 4217 minor
   * units. Empty when the native SDK could not serialize the snapshot, and an entry such as `total`
   * may be missing, so read it defensively.
   */
  totals: Total[];
  /** Links such as policies shown in checkout. */
  links: Record<string, unknown>[];
  /** Buyer details, when known. */
  buyer?: Record<string, unknown>;
  /** Order confirmation, present once checkout completes. */
  order?: OrderConfirmation;
  /** URL to continue this checkout elsewhere. */
  continue_url?: string;
  /** Any other protocol or extension fields. */
  [key: string]: unknown;
}

/**
 * One line of a checkout (UCP `line_item`). The exact shape is defined by the UCP spec; fields
 * other than the documented ones may be absent, so read them defensively.
 *
 * @since 0.1.0
 */
export interface LineItem {
  /** Line item identifier, unique within the checkout. */
  id: string;
  /** The product variant being bought. */
  item: {
    /** Product variant identifier, for example `gid://shopify/ProductVariant/1`. */
    id: string;
    /** Product title. */
    title: string;
    /** Unit price in ISO 4217 minor units (cents for USD, whole yen for JPY). */
    price: number;
    /** Product image URL. */
    image_url?: string;
    /** How quantity is measured, for items sold by weight, length or similar. */
    quantity_unit?: {
      /** Unit name, for example `kg`. */
      unit: string;
      /** Decimal places of the quantity. */
      scale?: number;
      /** Unit text to show the buyer. */
      display_text?: string;
    };
    /** Any other protocol fields. */
    [key: string]: unknown;
  };
  /** Number of units bought. */
  quantity: number;
  /** Totals for this line; contains `subtotal` and `total` entries, in minor units. */
  totals: Total[];
  /** Any other protocol or extension fields. */
  [key: string]: unknown;
}

/**
 * A labelled amount (UCP `total`), used for checkout and line totals. Amounts are integers in ISO
 * 4217 minor units of the checkout currency. The exact shape is defined by the UCP spec, so
 * `amount` may be missing or not a number in practice; read it defensively.
 *
 * @since 0.1.0
 */
export interface Total {
  /** What the amount is. The known values are listed; other strings may appear. */
  type: 'subtotal' | 'total' | 'tax' | 'shipping' | 'discount' | 'fulfillment' | (string & {});
  /** Amount in ISO 4217 minor units. */
  amount: number;
  /** Label to show the buyer. */
  display_text?: string;
  /** Any other protocol fields. */
  [key: string]: unknown;
}

/**
 * The order created by a completed checkout (UCP `order_confirmation`). Use `id` to reconcile with
 * your server or Shopify order webhooks.
 *
 * @since 0.1.0
 */
export interface OrderConfirmation {
  /** Unique order identifier, for example `gid://shopify/Order/1234567890`. */
  id: string;
  /** Order page on the merchant's site, where the buyer can see the order. */
  permalink_url: string;
  /** Human-readable order label, such as an order number, when the store provides one. */
  label?: string;
  /** Any other protocol fields. */
  [key: string]: unknown;
}

/**
 * Payload of `checkoutStart`, `checkoutUpdate` and `checkoutComplete`.
 *
 * If the native SDK cannot serialize a snapshot, the event still fires with a minimal snapshot:
 * `id`, `status`, `currency` and `order` (when present), and empty `line_items`, `totals` and
 * `links`.
 *
 * @since 0.1.0
 */
export interface CheckoutEvent {
  /** The checkout as it was when the event fired. */
  checkout: Checkout;
}

/**
 * Stable reason for a terminal checkout failure. Use it for recovery logic; `message` is
 * diagnostic only. `web_view_not_supported` is sent only on Android.
 *
 * @since 0.1.0
 */
export type CheckoutErrorCode =
  | 'storefront_password_required'
  | 'customer_account_required'
  | 'cart_expired'
  | 'cart_completed'
  | 'invalid_cart'
  | 'http_error'
  | 'network_error'
  | 'web_view_not_supported'
  | 'web_content_process_terminated'
  | 'sdk_error'
  | 'unknown';

/**
 * A terminal checkout failure.
 *
 * @since 0.1.0
 */
export interface CheckoutError {
  /** Stable failure code. */
  code: CheckoutErrorCode;
  /** Diagnostic description. Do not branch on it. */
  message: string;
  /** HTTP status, present only when an HTTP response caused the failure. */
  statusCode?: number;
}

/**
 * Payload of `checkoutFail`.
 *
 * @since 0.1.0
 */
export interface CheckoutFailEvent {
  /** Why checkout cannot continue. */
  error: CheckoutError;
}

/**
 * Payload of `checkoutLinkClick`.
 *
 * @since 0.1.0
 */
export interface CheckoutLinkClickEvent {
  /** The URL the buyer tapped. */
  url: string;
}

/**
 * Payload of `preloadStateChange`.
 *
 * - `idle`: nothing cached. `reason` is `invalidated` or `expired` when a cached checkout went away.
 * - `loading` / `ready`: the cached checkout is loading or ready to present.
 * - `failed`: the preload could not be kept; `reason` is `httpError` (with `statusCode`),
 *   `navigationFailed`, `webContentUnavailable` or `protocolError`. A failed preload never fires
 *   `checkoutFail`; `present` still loads checkout normally.
 *
 * `loading` has no time limit. On iOS, a URL that leads to a web page other than checkout, with a
 * successful HTTP status, stays `loading`, and presenting it shows that page without a
 * `checkoutFail`.
 *
 * @since 0.1.0
 */
export interface PreloadStateChangeEvent {
  /** State of the preload cache. */
  state: 'idle' | 'loading' | 'ready' | 'failed';
  /** Why the state changed, for `idle` and `failed`; absent otherwise. */
  reason?: string;
  /** HTTP status, only with reason `httpError`. */
  statusCode?: number;
}

/**
 * Payload of `geolocationRequest` (Android only).
 *
 * @since 0.1.0
 */
export interface GeolocationRequestEvent {
  /** Origin of the page asking for the location. */
  origin: string;
}

/**
 * Options for `respondToGeolocationRequest`.
 *
 * @since 0.1.0
 */
export interface GeolocationResponseOptions {
  /** Whether checkout may read the device location. */
  allow: boolean;
}

/**
 * Names of every event the plugin emits.
 *
 * @since 0.1.0
 */
export type ShopifyCheckoutKitEventName =
  | 'checkoutStart'
  | 'checkoutUpdate'
  | 'checkoutComplete'
  | 'checkoutFail'
  | 'checkoutDismiss'
  | 'checkoutLinkClick'
  | 'preloadStateChange'
  | 'geolocationRequest'
  | 'customerSessionChange';

/**
 * Storefront API settings, passed to `configureStorefront`. Both values are public: the token is the
 * public Storefront API token the app already uses for its cart.
 *
 * @since 0.1.0
 */
export interface StorefrontOptions {
  /**
   * The store's `<store>.myshopify.com` domain, host only: letters, digits and hyphens before `.myshopify.com`,
   * no scheme, path or port. A custom domain (such as `shop.example.com`) rejects `INVALID_OPTIONS`, because the
   * plugin sends tokens to this host. Surrounding whitespace is ignored and the domain is used lower-cased.
   */
  storeDomain: string;
  /** Public Storefront API access token. */
  storefrontAccessToken: string;
  /**
   * Storefront API version: `YYYY-MM` (such as `2026-10`) or `unstable`. Absent or blank means `2026-10`; surrounding
   * whitespace is ignored. Anything else rejects `INVALID_OPTIONS`, because the value is part of the request URL.
   */
  apiVersion?: string;
}

/**
 * What `checkPendingCheckout` found out about the last checkout presented with a `cartId`.
 *
 * - `none`: nothing to report. No checkout with a `cartId` was presented, its `checkoutComplete`
 *   was delivered, an earlier check already reported it `ordered`, or it was presented more than
 *   24 hours ago (carts also disappear when they expire, so an old record proves nothing).
 * - `ordered`: the cart no longer exists. Shopify deletes a cart when its order is created, so an
 *   order was probably placed and its `checkoutComplete` never reached the app. "Probably": a cart
 *   also disappears when it expires, so treat it as a prompt to confirm (for example, look up the
 *   customer's orders) rather than proof. Reported once.
 * - `open`: the cart still exists, so no order yet. An order that is still being processed can
 *   still delete it, so the plugin keeps checking on later calls.
 * - `unknown`: the request failed, or the cart was recorded for a different store than the one
 *   now configured (the plugin then makes no request, because another store would report the cart
 *   as missing). The plugin keeps the record; check again later, with that store configured.
 *
 * @since 0.1.0
 */
export type PendingCheckoutStatus = 'none' | 'ordered' | 'open' | 'unknown';

/**
 * Result of `checkPendingCheckout`.
 *
 * @since 0.1.0
 */
export interface PendingCheckoutResult {
  /** See `PendingCheckoutStatus`. */
  status: PendingCheckoutStatus;
  /** The cart that was checked; absent when `status` is `none`. */
  cartId?: string;
}

/**
 * One line of the cart `presentCart` creates.
 *
 * @since 0.3.0
 */
export interface CartLineInput {
  /**
   * The product variant to buy: `gid://shopify/ProductVariant/` followed by the variant's numeric ID.
   * Anything else (a bare number, a product GID, an empty string) rejects `INVALID_OPTIONS`.
   *
   * @example 'gid://shopify/ProductVariant/44713213985049'
   */
  merchandiseId: string;
  /**
   * How many to buy: a whole number from 1 to 2147483647 (the largest GraphQL `Int`). `0`, negatives,
   * fractions, strings and larger numbers reject `INVALID_OPTIONS`.
   */
  quantity: number;
}

/**
 * Options for `presentCart`.
 *
 * @since 0.3.0
 */
export interface PresentCartOptions {
  /** The cart's lines, at least one. An empty or missing array rejects `INVALID_OPTIONS`. */
  lines: CartLineInput[];
  /**
   * Attach the signed-in customer to the cart before presenting it, so checkout opens with their details
   * filled in. Only `false` turns it off. Ignored on the web, which has no customer accounts.
   *
   * @default true
   */
  attachCustomer?: boolean;
  /** Passed to `present`; see `PresentOptions.linkAction`. */
  linkAction?: CheckoutLinkAction;
}

/**
 * Result of `presentCart`.
 *
 * @since 0.3.0
 */
export interface PresentCartResult extends PresentResult {
  /**
   * The cart that was created (`gid://shopify/Cart/...`). Also reported when `presented` is `false`:
   * the cart exists either way, but it is only recorded for `checkPendingCheckout` when it was presented.
   * When attaching failed, this is the second cart, created for anonymous checkout.
   */
  cartId: string;
  /**
   * The checkout URL to present: the one attaching returned when `customerAttached`, else that of the cart
   * `cartId`. It was not shown when `presented` is `false`.
   */
  checkoutUrl: string;
  /**
   * `true` when the signed-in customer was attached. `false` when `attachCustomer` is `false`, customer
   * accounts are not configured or are configured for another store than the cart's, nobody is signed in,
   * attaching failed (any reason; checkout then opens anonymously, with a new cart), and always on the web.
   */
  customerAttached: boolean;
}

/**
 * Codes `presentCart` rejects with, beyond those of `present` (`CheckoutRejectCode`).
 *
 * - `INVALID_OPTIONS`: `lines` is missing or empty, or a line has a bad `merchandiseId` or `quantity`
 *   (see `CartLineInput`). Checked before anything else, so no request is made.
 * - `NOT_CONFIGURED`: neither `configureStorefront` nor `configureCustomerAccounts` was called since the
 *   app started (on the web, `configureStorefront` since the page loaded). No request is made.
 * - `REQUEST_FAILED`: `cartCreate` failed: network, a non-2xx status or GraphQL `errors`.
 * - `CART_UPDATE_FAILED`: `cartCreate` answered with `userErrors` (for example an unknown variant),
 *   without a cart or checkout URL, or with an empty cart because nothing asked for is in stock. The
 *   message then carries Shopify's reason.
 * - `NOT_SIGNED_IN` (iOS and Android): the customer was attached, but was no longer signed in when checkout
 *   was about to be presented. Nothing is presented. Call again for an anonymous checkout.
 *
 * A failed attach does not reject by itself: a new cart is created and presented anonymously, with
 * `customerAttached: false`. Only creating that cart can fail the call (`REQUEST_FAILED`,
 * `CART_UPDATE_FAILED`).
 *
 * A rejection carries no `cartId`, also when the cart was already created and presenting it failed.
 *
 * @since 0.3.0
 */
export type PresentCartRejectCode =
  'INVALID_OPTIONS' | 'NOT_CONFIGURED' | 'REQUEST_FAILED' | 'CART_UPDATE_FAILED' | 'NOT_SIGNED_IN';

/**
 * Where the customer sign-in page is shown.
 *
 * - `embedded` (default): a web view inside the app. The customer never leaves the app and sees no
 *   system alert, but it does not share the browser's sign-in, so a customer signed in elsewhere
 *   must sign in again. Third-party sign-in providers may refuse to run in an embedded web view.
 * - `system`: the platform's sign-in browser. iOS uses `ASWebAuthenticationSession` in its private
 *   mode: it does not share Safari's sign-in (so a customer who signed in before still enters their
 *   email, and nobody is signed in as the previous customer on a shared device) and shows the system
 *   alert "'<App>' Wants to Use 'shopify.com' to Sign In" (the app name is your app's display name). Android uses an Auth Tab where the
 *   installed browser supports it (for example Chrome 137 or later) and a Custom Tab otherwise; the plugin's
 *   manifest declares the Custom Tabs `<queries>` entry this needs, so the app adds nothing.
 *   `system` on Android has not been tried end to end yet.
 *   Android shares the browser's sign-in, which an earlier customer's session can leave behind on a
 *   shared device. It suits apps that want the system browser's look and passkey or password-manager
 *   support, at the cost of leaving the app.
 *
 * @since 0.1.0
 */
export type CustomerSignInPresentation = 'system' | 'embedded';

/**
 * Settings for customer accounts, passed to `configureCustomerAccounts`. All values are public
 * identifiers, not secrets: the Storefront API token is the public one the app already uses.
 *
 * The store needs new customer accounts and a Headless storefront whose Customer Account API
 * client is of type **Public (mobile app)**; see "Customer sign-in" in docs/GUIDE.md.
 *
 * @since 0.1.0
 */
export interface CustomerAccountOptions {
  /** The numeric shop ID, as in `https://shopify.com/{shopId}/account`. Digits only. */
  shopId: string;
  /** Client ID of the storefront's Customer Account API client (type Public (mobile app)). */
  clientId: string;
  /**
   * The store's `<store>.myshopify.com` domain, used for Storefront API cart calls, which carry the customer's
   * access token. The same rule as `StorefrontOptions.storeDomain`: any other host rejects `INVALID_OPTIONS`.
   * A saved session is used only with the domain it was signed in under; with another one the customer is
   * signed out (the session stays stored). A session saved by a plugin version before 0.3.0 is bound to the
   * domain first configured after the upgrade, so upgrading signs nobody out.
   */
  storeDomain: string;
  /**
   * Public Storefront API access token, used for `attachCustomerToCart` and `signOutCustomer`, and by
   * `checkPendingCheckout` and `presentCart` when `configureStorefront` was not called.
   */
  storefrontAccessToken: string;
  /**
   * API version for the Storefront and Customer Account APIs. Default `2026-10`.
   * The same rule as `StorefrontOptions.apiVersion`: `YYYY-MM` or `unstable`, else `INVALID_OPTIONS`.
   */
  apiVersion?: string;
  /** OAuth scopes. Default `openid email customer-account-api:full`. */
  scopes?: string;
}

/**
 * Options for `signInCustomer`.
 *
 * @since 0.1.0
 */
export interface SignInCustomerOptions {
  /** Where the sign-in page is shown. Default `embedded` (inside the app). */
  presentation?: CustomerSignInPresentation;
  /**
   * An email address to prefill on Shopify's sign-in page, so a returning customer only has to
   * enter the code. It is a hint, not a login: the customer can change it. Must contain `@`
   * (otherwise `INVALID_OPTIONS`).
   */
  loginHint?: string;
  /**
   * Language of Shopify's sign-in page and of the code email, a BCP 47 tag such as `fr` or `fr-CA`.
   * Default: Shopify picks from the device or the shop's language. Anything that is not letters,
   * digits and hyphens rejects `INVALID_OPTIONS`.
   */
  locale?: string;
}

/**
 * The signed-in customer, as read from the Customer Account API when they signed in. Fields the
 * customer has not filled in are absent.
 *
 * @since 0.1.0
 */
export interface Customer {
  /** Customer GID, such as `gid://shopify/Customer/123`. */
  id: string;
  /** Email address. */
  email?: string;
  /** First name. */
  firstName?: string;
  /** Last name. */
  lastName?: string;
}

/**
 * Whether a customer is signed in. The plugin keeps the session (tokens included) in the Keychain
 * on iOS and in Keystore-encrypted storage on Android, so it survives app restarts. Tokens are
 * never passed to JavaScript.
 *
 * @since 0.1.0
 */
export interface CustomerSession {
  /** `true` while the plugin holds a session for the configured shop and client. */
  signedIn: boolean;
  /** The customer, when signed in. */
  customer?: Customer;
  /**
   * When the current access token expires, in milliseconds since the epoch. The plugin refreshes it
   * before use, so this is informational.
   */
  expiresAt?: number;
}

/**
 * Payload of `customerSessionChange`.
 *
 * @since 0.1.0
 */
export interface CustomerSessionChangeEvent extends CustomerSession {
  /**
   * Why it changed: `signedIn` after `signInCustomer`, `signedOut` after `signOutCustomer`, or
   * `expired` when Shopify refused to refresh the session (HTTP 400 or 401) and the plugin deleted it. On
   * `expired` the plugin also clears the preloaded checkout and, on Android, the in-app sign-in's Shopify
   * cookies, as `signOutCustomer` does, so the next person to sign in is not signed in as this customer.
   */
  reason: 'signedIn' | 'signedOut' | 'expired';
}

/**
 * Options for `attachCustomerToCart`.
 *
 * @since 0.1.0
 */
export interface AttachCustomerToCartOptions {
  /** Cart GID, such as `gid://shopify/Cart/...`, from the Storefront API. */
  cartId: string;
}

/**
 * Result of `attachCustomerToCart`.
 *
 * @since 0.1.0
 */
export interface AttachCustomerToCartResult {
  /**
   * The cart's checkout URL, read in the same request. Present this one: Shopify returns a different
   * URL on every read, and checkout opens with the customer's details filled in.
   */
  checkoutUrl: string;
  /** The customer the cart now belongs to, as Shopify reports it. */
  customerId?: string;
}

/**
 * Options for `signOutCustomer`.
 *
 * @since 0.1.0
 */
export interface SignOutCustomerOptions {
  /**
   * A cart to remove the customer from. The plugin detaches the customer and then removes every
   * delivery address on the cart, because attaching copies the customer's saved address onto the
   * cart and detaching alone leaves it there. Without `cartId`, carts attached earlier keep the
   * customer, and their checkout still opens with the customer's details.
   */
  cartId?: string;
}

/**
 * Codes customer account methods reject with.
 *
 * - `INVALID_OPTIONS`: a required option is missing or malformed.
 * - `NOT_CONFIGURED`: `configureCustomerAccounts` has not been called since the app started.
 * - `NOT_SIGNED_IN`: no session (`attachCustomerToCart`). On iOS also `signInCustomer` or
 *   `attachCustomerToCart` when `signOutCustomer` ran while its request to Shopify was in flight:
 *   the sign-out wins and nothing is stored.
 * - `SIGN_IN_CANCELLED`: the customer closed the sign-in page (Cancel, swiping the iOS sheet down,
 *   or Back on Android), or on Android the app's activity was destroyed while the in-app page was open.
 * - `SIGN_IN_FAILED`: Shopify returned an error, the callback did not match, or another sign-in is
 *   already on screen.
 * - `SESSION_EXPIRED`: Shopify refused to refresh the session with HTTP 400 or 401; it was deleted
 *   and `customerSessionChange` fired with reason `expired`. Sign in again.
 * - `REQUEST_FAILED`: a request to Shopify failed (network, HTTP error, or GraphQL error). Reads of
 *   orders and the profile, and the two address changes, first retry up to twice when Shopify throttles them
 *   (HTTP 429, honouring `Retry-After` up to 10 seconds, or a `THROTTLED` error), then fail this way. A refresh
 *   answered with any other status (408, 429, 5xx ...) fails this way and keeps the session. Also
 *   any unexpected native error (for example from the Android Keystore), named by its type only.
 * - `CART_UPDATE_FAILED`: the Storefront API returned user errors for the cart.
 * - `NO_VIEW_CONTROLLER` (iOS) / `NO_ACTIVITY` (Android): nothing to show sign-in from.
 * - `ORDER_NOT_FOUND`: `getCustomerOrder` or `getOrderTracking` found no order of the signed-in
 *   customer with that ID or number.
 * - `ADDRESS_NOT_FOUND`: `deleteCustomerAddress` or `setDefaultCustomerAddress` found no saved address of the
 *   signed-in customer with that ID.
 * - `DEFAULT_ADDRESS_DELETE`: `deleteCustomerAddress` was asked to delete the default address, which Shopify
 *   does not allow; make another address the default first.
 * - `UNIMPLEMENTED`: web, where every customer account method rejects.
 *
 * @since 0.1.0
 */
export type CustomerAccountRejectCode =
  | 'INVALID_OPTIONS'
  | 'NOT_CONFIGURED'
  | 'NOT_SIGNED_IN'
  | 'SIGN_IN_CANCELLED'
  | 'SIGN_IN_FAILED'
  | 'SESSION_EXPIRED'
  | 'REQUEST_FAILED'
  | 'CART_UPDATE_FAILED'
  | 'NO_VIEW_CONTROLLER'
  | 'NO_ACTIVITY'
  | 'ORDER_NOT_FOUND'
  | 'ADDRESS_NOT_FOUND'
  | 'DEFAULT_ADDRESS_DELETE'
  | 'UNIMPLEMENTED';

/**
 * Options of `registerDevice`.
 *
 * @since 0.3.0
 */
export interface RegisterDeviceOptions {
  /**
   * Base URL of your own server; the plugin POSTs to `<serverUrl>/devices` (a trailing slash is ignored). Must be
   * `https://` with a host, except in development: `http://` is accepted only for the hosts `localhost`,
   * `127.0.0.1` and `10.0.2.2` (the Android emulator's name for the development machine). Anything else, a URL
   * with user info (credentials such as `https://user:pw@host`), a query or a fragment rejects `INVALID_ARGUMENT`.
   *
   * It must also have exactly the origin (scheme, host ignoring case, port; `https://host` and
   * `https://host:443` are the same) of one entry of `plugins.ShopifyCheckoutKit.deviceServerOrigins` in the app's
   * `capacitor.config`, a list of origins such as `['https://app.example.com']` that only native code reads; no
   * other URL ever receives the customer's token, whatever JavaScript asks for. An `http://` development origin is
   * accepted only when it is listed there. Another origin rejects `FORBIDDEN_SERVER`; no usable entry in the list
   * rejects `NOT_CONFIGURED`.
   *
   * Do not ship `http://` development origins in a release build: the token is then sent unencrypted to whatever
   * answers there (on a phone, `localhost` is the phone itself, so any app listening on that port), and a script
   * injected into the web view can ask for that.
   */
  serverUrl: string;

  /** The device's push token: the APNs token (hex) on iOS, the FCM registration token on Android. Not empty. */
  pushToken: string;

  /** iOS only: the push token of a running Live Activity. Optional; when given it must not be empty. */
  liveActivityToken?: string;

  /** iOS only: the Live Activity push-to-start token. Optional; when given it must not be empty. */
  pushToStartToken?: string;

  /** The platform the tokens are for, sent as `platform`; anything else rejects `INVALID_ARGUMENT`. */
  platform: 'ios' | 'android';

  /** Your app's version, sent as `appVersion`. Optional; when given it must not be empty. */
  appVersion?: string;

  /**
   * A secret your app generates for this installation, sent as `unregisterKey`, so that your server can require
   * it before it removes the device (for example on sign-out, when there is no customer token any more). Make it
   * with a cryptographic random generator, keep it on the device and never log it. The plugin does not store or
   * check it beyond that. Optional; when given it must not be empty.
   *
   * @since 0.3.1
   */
  unregisterKey?: string;
}

/**
 * What `registerDevice` resolves with: the server answered HTTP 200.
 *
 * @since 0.3.0
 */
export interface RegisterDeviceResult {
  /** Always `true`; any other outcome rejects. */
  ok: true;
}

/**
 * Codes `registerDevice` rejects with.
 *
 * - `INVALID_ARGUMENT`: a bad or empty `serverUrl`, token or `platform` (see {@link RegisterDeviceOptions}). Nothing
 *   was sent.
 * - `NOT_CONFIGURED`: `configureCustomerAccounts` has not been called since the app started, or
 *   `plugins.ShopifyCheckoutKit.deviceServerOrigins` in `capacitor.config` has no usable origin.
 * - `FORBIDDEN_SERVER`: `serverUrl` is not one of the configured `deviceServerOrigins`. Nothing was sent and the
 *   token was not read.
 * - `NOT_SIGNED_IN`: no customer is signed in, so there is no access token to send. Nothing was sent.
 * - `SESSION_EXPIRED`: the token had to be refreshed and Shopify refused; the session was deleted (see
 *   `CustomerAccountRejectCode`).
 * - `UNAUTHORIZED`: your server answered HTTP 401 twice, the second time with a freshly refreshed token: it
 *   rejected the customer's token.
 * - `SERVER_ERROR`: your server answered any other status outside 200 to 299. A 2xx other than 200 is also this code.
 * - `NETWORK_ERROR`: no answer from your server (offline, DNS or TLS failure, timeout). The server may or may not
 *   have seen it.
 * - `REQUEST_FAILED`: the customer's token refresh failed on the network or with a Shopify server error (before
 *   anything was sent to your server), or an unexpected native error.
 * - `UNIMPLEMENTED`: web.
 *
 * @since 0.3.0
 */
export type RegisterDeviceRejectCode =
  | 'INVALID_ARGUMENT'
  | 'NOT_CONFIGURED'
  | 'FORBIDDEN_SERVER'
  | 'REQUEST_FAILED'
  | 'NOT_SIGNED_IN'
  | 'SESSION_EXPIRED'
  | 'UNAUTHORIZED'
  | 'SERVER_ERROR'
  | 'NETWORK_ERROR'
  | 'UNIMPLEMENTED';

/**
 * An amount of money. `amount` is a decimal string such as `"24.50"`, never a number, so it is not
 * rounded by JavaScript floats.
 *
 * @since 0.1.0
 */
export interface OrderMoney {
  /** Decimal amount as Shopify reports it. */
  amount: string;
  /** ISO 4217 currency code, for example `USD`. */
  currencyCode: string;
}

/**
 * A date or timestamp as an ISO 8601 string: a date such as `2026-06-30`, or a timestamp with
 * seconds and an offset such as `2026-06-30T12:00:00Z`. Documented alias of `string`; any other
 * value (for example `2026-06-30T12:00Z`) rejects `INVALID_OPTIONS`. Dates the plugin returns are
 * UTC timestamps as Shopify sends them.
 *
 * @since 0.1.0
 */
export type IsoDate = string;

/**
 * Where an order is, in a form that does not depend on Shopify's raw enums. Cancelled and refunded
 * orders win over fulfilment: a cancelled order is `cancelled` whatever its fulfilment was.
 * `unfulfilled` also covers orders Shopify reports as open, in progress, on hold or scheduled.
 * Anything the plugin does not recognise is `unknown`, so handle it (Shopify may add statuses).
 *
 * @since 0.1.0
 */
export type OrderStatus = 'unfulfilled' | 'partiallyFulfilled' | 'fulfilled' | 'cancelled' | 'refunded' | 'unknown';

/**
 * Shipment progress of one fulfilment, from Shopify's latest shipment event, or from the
 * fulfilment's own status when it has no event. `pending`: created, not on its way yet (label
 * created, ready for pickup). `inTransit`: carrier has it, including out for delivery, and a
 * fulfilment that succeeded but has no shipment event yet. `delivered`: delivered or picked up.
 * `failed`: delivery failed, was cancelled or errored. `unknown`: anything else.
 *
 * @since 0.1.0
 */
export type FulfillmentStatus = 'pending' | 'inTransit' | 'delivered' | 'failed' | 'unknown';

/**
 * What `getCustomerOrders` sorts by.
 *
 * @since 0.1.0
 */
export type CustomerOrderSortKey = 'processedAt' | 'total' | 'orderNumber';

/**
 * Narrows `getCustomerOrders` by date. Both keys are optional and combine (AND). Shopify cannot
 * filter orders by status, so there is no status filter; read `status` on each order.
 *
 * @since 0.1.0
 */
export interface CustomerOrdersFilter {
  /** Only orders processed on or after this date. */
  processedAfter?: IsoDate;
  /** Only orders processed on or before this date; a date without a time includes that whole day. */
  processedBefore?: IsoDate;
}

/**
 * Options for `getCustomerOrders`.
 *
 * @since 0.1.0
 */
export interface CustomerOrdersOptions {
  /**
   * Orders per page, 1 to 50. Other values reject `INVALID_OPTIONS`.
   *
   * @default 10
   */
  first?: number;
  /**
   * `endCursor` of the previous page. Only valid with the same `sortBy`, `reverse`, `search` and
   * `filter` dates as the call that returned it; to change any of them, start again without `after`.
   */
  after?: string;
  /**
   * What to sort by.
   *
   * @default 'processedAt'
   */
  sortBy?: CustomerOrderSortKey;
  /**
   * Newest or largest first.
   *
   * @default true
   */
  reverse?: boolean;
  /**
   * Free-text search, matched by Shopify across the order's fields (order number, product titles
   * and similar). The plugin quotes it, so search operators typed by the customer are matched as
   * text. Blank is ignored.
   */
  search?: string;
  /** Date filters. */
  filter?: CustomerOrdersFilter;
}

/**
 * One order in a list.
 *
 * @since 0.1.0
 */
export interface CustomerOrderSummary {
  /** Order GID, such as `gid://shopify/Order/123`. */
  id: string;
  /** The order number the customer sees, such as `#1042`. */
  name: string;
  /** When the order was processed. */
  processedAt: IsoDate;
  /** Order total. */
  total: OrderMoney;
  /** Simplified status. */
  status: OrderStatus;
  /** `true` when the order was cancelled. Then `status` is `cancelled`. */
  cancelled: boolean;
  /** The order's hosted status page. Always present on iOS and Android. */
  statusPageUrl: string;
  /** Image of the first line item, when it has one. */
  thumbnailUrl?: string;
  /**
   * The short code Shopify shows the customer in the confirmation email and that they quote to
   * support, such as `XK7D2P9QA`. Not guaranteed to be unique, and the order number (`name`) is
   * the identifier to look orders up by. Absent when Shopify has none.
   */
  confirmationNumber?: string;
  /** Why the order was cancelled; present only when `cancelled` is `true` and Shopify gave a reason. */
  cancelReason?: OrderCancelReason;
}

/**
 * Why an order was cancelled, from Shopify's `OrderCancelReason`: `customer` (the customer
 * changed or cancelled it), `declined` (payment was declined), `fraud`, `inventory` (items were
 * not available), `staff` (the merchant cancelled it) or `other`. Anything newer Shopify adds is
 * `other`.
 *
 * @since 0.1.0
 */
export type OrderCancelReason = 'customer' | 'declined' | 'fraud' | 'inventory' | 'staff' | 'other';

/**
 * One page of orders.
 *
 * @since 0.1.0
 */
export interface CustomerOrderPage {
  /** The orders on this page, in the requested sort order. */
  orders: CustomerOrderSummary[];
  /** Whether another page follows (call again with `after: endCursor`). */
  hasNextPage: boolean;
  /** Pass as `after` to get the next page. Absent when there is none. */
  endCursor?: string;
}

/**
 * A product line of an order.
 *
 * @since 0.1.0
 */
export interface CustomerOrderLineItem {
  /**
   * Shopify's line `name` (falls back to the product title when there is none). Checked against a live store: it includes
   * the variant, for example `The Complete Snowboard - Dawn` with `variantTitle` `Dawn`, so show
   * `variantTitle` only when it is not already part of this text.
   */
  title: string;
  /** Variant title such as `Large / Blue`, when the product has variants. */
  variantTitle?: string;
  /** Quantity ordered. */
  quantity: number;
  /** Price of one unit. */
  price?: OrderMoney;
  /** Price of the line (quantity times price, discounts included). */
  totalPrice?: OrderMoney;
  /** Product image. */
  imageUrl?: string;
  /**
   * Global ID of the product (`gid://shopify/Product/…`), the same ID the Storefront API uses, so
   * `product(id:)` there gives the handle, current price and availability. Absent for a custom line
   * (no product behind it) and after the product was deleted from the store; treat absence as
   * "cannot link".
   */
  productId?: string;
  /**
   * Global ID of the purchased variant (`gid://shopify/ProductVariant/…`), for "Buy again": pass it
   * to a Storefront `cartLinesAdd`. Absent in the same cases as `productId`, and when only the
   * variant was deleted.
   */
  variantId?: string;
  /** Stock-keeping unit of the purchased variant, when the merchant set one. */
  sku?: string;
  /** Discount taken off this line in total (all discounts, whole quantity). Absent when none. */
  totalDiscount?: OrderMoney;
}

/**
 * A postal address on an order. Fields Shopify has no value for are absent.
 *
 * @since 0.1.0
 */
export interface CustomerOrderAddress {
  /** Recipient name. */
  name?: string;
  /** First address line. */
  address1?: string;
  /** Second address line. */
  address2?: string;
  /** City. */
  city?: string;
  /** Province or state. */
  province?: string;
  /** Postal code. */
  zip?: string;
  /** Country name. */
  country?: string;
  /** Phone number. */
  phone?: string;
}

/**
 * What a carrier reported at one point of a shipment, from Shopify's `FulfillmentEventStatus`:
 * `labelPurchased`, `labelPrinted`, `readyForPickup`, `pickedUp`, `carrierPickedUp`, `inTransit`,
 * `outForDelivery`, `attemptedDelivery`, `delivered`, `delayed`, `failure` and `confirmed`.
 * Anything newer Shopify adds is `unknown`, so handle it.
 *
 * @since 0.1.0
 */
export type FulfillmentEventStatus =
  | 'labelPurchased'
  | 'labelPrinted'
  | 'readyForPickup'
  | 'pickedUp'
  | 'carrierPickedUp'
  | 'inTransit'
  | 'outForDelivery'
  | 'attemptedDelivery'
  | 'delivered'
  | 'delayed'
  | 'failure'
  | 'confirmed'
  | 'unknown';

/**
 * One step in a shipment's history.
 *
 * @since 0.1.0
 */
export interface FulfillmentEvent {
  /** What the carrier reported. */
  status: FulfillmentEventStatus;
  /** When it happened, according to the carrier. */
  happenedAt: IsoDate;
}

/**
 * One shipment of an order, with its tracking.
 *
 * @since 0.1.0
 */
export interface OrderFulfillment {
  /** Fulfilment GID. */
  id: string;
  /** Shipment progress. */
  status: FulfillmentStatus;
  /** Carrier's estimated delivery, when Shopify has one. */
  estimatedDeliveryAt?: IsoDate;
  /** Carrier name, from the first tracking entry. */
  carrier?: string;
  /** Tracking number, from the first tracking entry. */
  trackingNumber?: string;
  /** Tracking page, from the first tracking entry. */
  trackingUrl?: string;
  /** `true` when the customer collected this shipment in a shop (pick-up) instead of receiving it. */
  isPickedUp: boolean;
  /**
   * The shipment's history, oldest first, at most 20 events (Shopify's first 20; a shipment with
   * more is rare). Empty when the carrier reported nothing. `getOrderTracking` returns it too, so a
   * "where is my order" screen can show a timeline.
   */
  events: FulfillmentEvent[];
}

/**
 * A refund on an order. An order can have several (partial refunds).
 *
 * @since 0.1.0
 */
export interface OrderRefund {
  /** Refund GID. */
  id: string;
  /** Amount refunded. */
  amount: OrderMoney;
  /** When the refund was made, when Shopify says. */
  createdAt?: IsoDate;
  /** Name of the return this refund belongs to (such as `#1042-R1`), when it came from a return. */
  returnName?: string;
}

/**
 * A discount that applies to an order. `kind` says what `title` is: the code the customer typed
 * (`code`), the name of an automatic discount (`automatic`), a discount the merchant added by hand
 * (`manual`) or a script discount (`script`). Amounts are on the lines (`totalDiscount`).
 *
 * @since 0.1.0
 */
export interface OrderDiscount {
  /** How the discount was applied. */
  kind: 'code' | 'automatic' | 'manual' | 'script';
  /** The discount code or the discount's name. */
  title: string;
}

/**
 * How the customer chose to have the order shipped, with the price before any shipping discount.
 *
 * @since 0.1.0
 */
export interface OrderShippingMethod {
  /** The method's name, such as `Standard (3-5 days)`. */
  title: string;
  /** What the method cost before discounts. */
  price: OrderMoney;
}

/**
 * Payment progress of an order. There is deliberately no card number or brand: the Customer Account
 * API does not expose them.
 *
 * @since 0.1.0
 */
export interface OrderPayment {
  /**
   * Shopify's `OrderPaymentStatus` in lower camel case (`pending`, `authorized`, `paid`,
   * `partiallyPaid`, `partiallyRefunded`, `refunded`, `voided`, `expired`); unrecognised values are passed through
   * the same way. Absent when Shopify has none.
   */
  status?: string;
  /** Amount received so far. */
  paid: OrderMoney;
  /** Amount still to be paid. Zero when the order is paid in full. */
  outstanding: OrderMoney;
}

/**
 * An order with its lines, totals, address and shipments.
 *
 * @since 0.1.0
 */
export interface CustomerOrderDetail extends CustomerOrderSummary {
  /** Product lines, at most 50; `hasMoreLineItems` says whether the order has more than that. */
  lineItems: CustomerOrderLineItem[];
  /**
   * `true` when the order has more than 50 lines and `lineItems` holds only the first 50. Show a
   * "more items" hint and send the customer to `statusPageUrl` for the full list.
   */
  hasMoreLineItems: boolean;
  /** Total before shipping and tax. */
  subtotal?: OrderMoney;
  /** Shipping cost. */
  shipping?: OrderMoney;
  /** Tax. */
  tax?: OrderMoney;
  /** Where the order ships to. */
  shippingAddress?: CustomerOrderAddress;
  /** Shipments, at most 20, oldest first; `hasMoreFulfillments` says whether there are more. */
  fulfillments: OrderFulfillment[];
  /** `true` when the order has more than 20 shipments and `fulfillments` holds only the first 20. */
  hasMoreFulfillments: boolean;
  /** Refunds, oldest first. Empty when nothing was refunded. */
  refunds: OrderRefund[];
  /** Total refunded across `refunds`. Absent when nothing was refunded. */
  totalRefunded?: OrderMoney;
  /** Discounts applied to the order; empty when none. */
  discounts: OrderDiscount[];
  /** The chosen shipping method, for orders that ship. */
  shippingMethod?: OrderShippingMethod;
  /** Billing address, when Shopify has one. */
  billingAddress?: CustomerOrderAddress;
  /** Payment progress. */
  payment?: OrderPayment;
  /** `true` when the merchant edited the order after it was placed. */
  edited: boolean;
  /** `false` for orders with nothing to ship (gift cards, digital goods). */
  requiresShipping: boolean;
  /**
   * `true` when at least one line can still be returned. It says nothing about the merchant's
   * return window beyond what Shopify reports; start a return on `statusPageUrl`.
   */
  returnable: boolean;
}

/**
 * Which saved address `deleteCustomerAddress` and `setDefaultCustomerAddress` act on.
 *
 * @since 0.1.0
 */
export interface CustomerAddressLookup {
  /** The address's global ID, `gid://shopify/CustomerAddress/...`, from `CustomerProfile.addresses`. */
  addressId: string;
}

/**
 * Identifies one of the signed-in customer's orders: give exactly one of `orderId` and
 * `orderNumber`; both or neither rejects `INVALID_OPTIONS`.
 *
 * @since 0.1.0
 */
export interface CustomerOrderLookup {
  /** Order GID, such as `gid://shopify/Order/123` (`CustomerOrderSummary.id`). */
  orderId?: string;
  /** The number the customer sees, with or without `#` (`1042` or `#1042`). */
  orderNumber?: string;
}

/**
 * Where is my order: the answer for one order in a single call.
 *
 * @since 0.1.0
 */
export interface OrderTracking {
  /** Order GID. */
  orderId: string;
  /** The order number the customer sees. */
  name: string;
  /** Simplified order status. */
  status: OrderStatus;
  /** The order's hosted status page. */
  statusPageUrl: string;
  /** Shipments with tracking, oldest first. Empty before anything shipped. */
  fulfillments: OrderFulfillment[];
  /**
   * The latest estimated delivery of the shipments that are not yet `delivered`, when Shopify has
   * one. Absent when delivered or unknown.
   */
  estimatedDeliveryAt?: IsoDate;
}

/**
 * A saved address of the signed-in customer. Fields Shopify has no value for are absent.
 *
 * @since 0.1.0
 */
export interface CustomerSavedAddress {
  /** Address GID. */
  id: string;
  /** Recipient's first name. */
  firstName?: string;
  /** Recipient's last name. */
  lastName?: string;
  /** Company. */
  company?: string;
  /** First address line. */
  address1?: string;
  /** Second address line. */
  address2?: string;
  /** City. */
  city?: string;
  /** Province or state name. */
  province?: string;
  /** Province or state code, such as `IA`. */
  zoneCode?: string;
  /** Postal code. */
  zip?: string;
  /** Country name. */
  country?: string;
  /** ISO 3166-1 alpha-2 country code, such as `US`. */
  countryCode?: string;
  /** Phone number in E.164 format. */
  phone?: string;
}

/**
 * The signed-in customer's profile: more than the `customer` on a `CustomerSession`, which has only
 * name and email.
 *
 * @since 0.1.0
 */
export interface CustomerProfile {
  /** Customer GID. */
  id: string;
  /** First name, when the customer gave one. */
  firstName?: string;
  /** Last name, when the customer gave one. */
  lastName?: string;
  /** Full name, falling back to the email and then the phone number. Always present. */
  displayName: string;
  /** Email address. */
  email?: string;
  /** Phone number in E.164 format. */
  phone?: string;
  /** The address the customer marked as default. */
  defaultAddress?: CustomerSavedAddress;
  /** Saved addresses, at most 20, default address first. */
  addresses: CustomerSavedAddress[];
  /** `true` when the customer has more than 20 saved addresses. */
  hasMoreAddresses: boolean;
}

/**
 * Capacitor plugin for Shopify Checkout Kit v4.
 *
 * Event order for one presentation: `checkoutStart`, any number of `checkoutUpdate`, then
 * `checkoutComplete` (the confirmation stays visible) or `checkoutFail`, and finally
 * `checkoutDismiss` when the sheet closes, whatever the outcome. v4 has no separate "cancelled"
 * event: a `checkoutDismiss` without a `checkoutComplete` or `checkoutFail` means checkout was
 * closed before it finished.
 *
 * `checkoutStart` is not guaranteed: it may not fire for every presentation, in particular when a
 * preloaded checkout is reused, and events received during preload are not replayed. If you keep
 * per-checkout flags (such as "completed" or "failed"), reset them where you call `present`, not
 * in a `checkoutStart` listener.
 *
 * Draft order invoice URLs emit no checkout events at all apart from `checkoutDismiss`
 * ([Shopify/checkout-kit#1031](https://github.com/Shopify/checkout-kit/issues/1031)).
 *
 * Platform difference: on Android, web permission requests made by checkout (such as camera or
 * microphone) are denied and file inputs are not supported. iOS handles these natively.
 * Geolocation is separate; see `geolocationRequest`.
 *
 * Web: checkout is not supported. The web implementation exists so shared code runs in a
 * browser: it validates URLs, keeps the configuration in memory, and `present` navigates the
 * whole page to the checkout URL with no events and no way back to the app.
 *
 * @since 0.1.0
 */
export interface ShopifyCheckoutKitPlugin {
  /**
   * Updates the shared Checkout Kit configuration and resolves with the applied result.
   * Changing configuration clears any preloaded checkout.
   *
   * @since 0.1.0
   */
  configure(options: ConfigureOptions): Promise<CheckoutConfiguration>;

  /**
   * Reads the current shared configuration.
   *
   * @since 0.1.0
   */
  getConfiguration(): Promise<CheckoutConfiguration>;

  /**
   * Loads checkout in the background so `present` opens faster. Each call refreshes the cache,
   * even for the same URL. State changes arrive as `preloadStateChange` events. Does nothing when
   * preloading is disabled. Rejects with code `INVALID_URL` unless the URL is `https://`, and on
   * Android with `NO_ACTIVITY` when there is no screen to preload from.
   *
   * Only preload when the buyer is likely to check out (for example on the cart screen).
   *
   * @since 0.1.0
   */
  preload(options: PreloadOptions): Promise<void>;

  /**
   * Discards any preloaded checkout.
   *
   * @since 0.1.0
   */
  clearPreload(): Promise<void>;

  /**
   * Presents Shopify checkout in a native sheet. Resolves once presentation has started; follow
   * progress through the `checkout*` events. On the web there is no checkout support: the page
   * navigates to the checkout URL and no events fire.
   *
   * Rejects with code:
   *
   * - `INVALID_URL` (all platforms): the URL is not an absolute `https://` URL.
   * - `NO_VIEW_CONTROLLER` (iOS): there is no screen to present from.
   * - `NO_ACTIVITY` (Android): there is no activity, or it is finishing or destroyed.
   * - `PRESENTATION_FAILED` (iOS): the sheet could not be shown, for example because another
   *   screen was being dismissed at that moment. No checkout events are emitted; call `present`
   *   again later.
   *
   * Android never rejects when checkout itself cannot start. It resolves `{ presented: true }` and
   * then emits `checkoutDismiss`, preceded by `checkoutFail` (`web_view_not_supported` for an
   * unsupported WebView) when Checkout Kit reports the failure.
   *
   * If an earlier checkout disappeared without being reported closed: on iOS its `checkoutDismiss`
   * is emitted first, before the new checkout is presented. On Android `present` resolves
   * `{ presented: false }` until you call `dismiss()`.
   *
   * Reset any per-checkout flags just before this call; `checkoutStart` is not guaranteed.
   *
   * @since 0.1.0
   */
  present(options: PresentOptions): Promise<PresentResult>;

  /**
   * Closes the presented checkout, if any. Resolves immediately, before the sheet has finished
   * closing. On iOS `checkoutDismiss` fires once the sheet is gone; on Android it fires right
   * away, while the sheet is still animating closed.
   *
   * Also the recovery for a checkout that disappeared without being reported closed, on both
   * platforms: it emits that checkout's pending `checkoutDismiss`, so `present` works again.
   *
   * @since 0.1.0
   */
  dismiss(): Promise<void>;

  /**
   * Answers the latest `geolocationRequest`. Android only; does nothing on iOS and the web.
   *
   * @since 0.1.0
   */
  respondToGeolocationRequest(options: GeolocationResponseOptions): Promise<void>;

  /**
   * Sets the Storefront API settings `checkPendingCheckout` and `presentCart` use. Not needed when
   * you call `configureCustomerAccounts`, whose settings are used otherwise. Resolves without a
   * network request. Rejects `INVALID_OPTIONS` when the domain or token is missing or the domain is not a
   * `<store>.myshopify.com` host, on every platform. On the web the settings are kept in memory for `presentCart`
   * only (lost when the page reloads); `checkPendingCheckout` still reports `none` there.
   *
   * @since 0.1.0
   */
  configureStorefront(options: StorefrontOptions): Promise<void>;

  /**
   * One-shot "buy now": creates a Storefront API cart with `lines` (`cartCreate`), attaches the
   * signed-in customer when there is one, then presents its checkout as `present` does, passing the
   * new `cartId` so `checkPendingCheckout` can follow it up.
   *
   * In order:
   *
   * 1. Validates `options` (`INVALID_OPTIONS`) and the configuration (`NOT_CONFIGURED`), with no request.
   * 2. Creates the cart with the settings of `configureStorefront`, else of `configureCustomerAccounts`.
   *    If none of the units asked for is in stock, rejects `CART_UPDATE_FAILED` and presents nothing. If
   *    only some are, checkout opens with those, and the result does not say which are missing.
   * 3. Unless `attachCustomer` is `false`, when customer accounts are configured, attaches the customer as
   *    `attachCustomerToCart` does. This happens only when the `storeDomain` of `configureCustomerAccounts`
   *    equals the one the cart was created on (ignoring case); otherwise nothing is attached, so the
   *    customer's token is never sent to a different store.
   * 4. If attaching fails for any reason (signed out, expired session, network, user errors), that cart is
   *    not presented, because it may carry the customer anyway (Shopify can apply the change and the reply get
   *    lost). A second cart is created with the same lines and presented anonymously, with
   *    `customerAttached: false` and its own `cartId`; if creating it fails, the call rejects with that error.
   *    An expired session still emits `customerSessionChange` `expired`.
   * 5. Just before presenting an attached cart, checks that the same customer is still signed in. If not (a
   *    sign-out ran meanwhile), nothing is presented or recorded, the plugin tries to remove the customer from
   *    the cart, and the call rejects `NOT_SIGNED_IN`.
   * 6. Presents the URL attaching returned, or else the anonymous cart's, with `linkAction`.
   *
   * Android runs `presentCart`'s requests one at a time with the other customer account calls, so it waits
   * for those made before it (a slow `getCustomerOrders` delays checkout). iOS does not queue it.
   *
   * Resolves `{ presented, cartId, checkoutUrl, customerAttached }` when presentation starts; follow the
   * outcome through the `checkout*` events. `presented: false` (a checkout is already open) still
   * created a cart, which is then not recorded for `checkPendingCheckout`. Every call creates a new cart
   * (two when attaching fails, also for a signed-out buyer when customer accounts are configured),
   * so a double tap creates two (the second call normally resolves `presented: false`); disable your
   * button while the call is pending.
   *
   * Rejects with a `PresentCartRejectCode`, or with `present`'s codes (`CheckoutRejectCode`) once the
   * cart exists; neither rejection carries the `cartId`. On the web it never attaches a customer and, like `present`, navigates the page to
   * checkout.
   *
   * @since 0.3.0
   */
  presentCart(options: PresentCartOptions): Promise<PresentCartResult>;

  /**
   * Finds out whether the last checkout presented with a `cartId` placed an order that the app
   * never heard about. `checkoutComplete` can be lost when the system ends the app while the buyer
   * approves the payment in another app, or when the buyer closes the sheet before checkout reports
   * the order. Closing while it says "Processing" is not enough on its own: in a test on iOS the
   * event still arrived. A real lost order has been tested on iOS and Android.
   *
   * The plugin records the `cartId` when the checkout is presented and deletes the record when it
   * delivers `checkoutComplete` to a listener. This method asks the Storefront API whether the
   * recorded cart still exists; see `PendingCheckoutStatus` for the results. It makes no request
   * when nothing is recorded, or when the cart was recorded for a different store than the one now
   * configured (`unknown`).
   *
   * Call it after a `checkoutDismiss` that had no `checkoutComplete`, and when the app starts or
   * returns to the foreground. Rejects `NOT_CONFIGURED` when a cart is recorded and neither
   * `configureStorefront` nor `configureCustomerAccounts` was called since the app started. Never
   * rejects for network errors (`unknown`). Resolves `{ status: 'none' }` on the web.
   *
   * @since 0.1.0
   */
  checkPendingCheckout(): Promise<PendingCheckoutResult>;

  /**
   * Sets the shop, client and storefront used by every customer account method, and loads a saved
   * session for that shop and client. Call it once at start-up, before any other customer method.
   * Calling it again with the same settings changes nothing and resolves with the current session (so a
   * reload or a second call on resume cannot start a second account over the same stored session); with
   * different settings it replaces them. Resolves with the loaded session (no network request).
   * Rejects `INVALID_OPTIONS` (including a `storeDomain` that is not `<store>.myshopify.com`); web rejects
   * `UNIMPLEMENTED`.
   *
   * @since 0.1.0
   */
  configureCustomerAccounts(options: CustomerAccountOptions): Promise<CustomerSession>;

  /**
   * Shows Shopify's sign-in page and, once the customer signs in (by emailed code, Shop or another
   * option the store offers), stores the session natively and reads the customer. Resolves with
   * the new session and fires `customerSessionChange` with reason `signedIn`. Signing in again
   * replaces the stored session. If the device cannot save the session (Keychain or Keystore
   * failure), sign-in still resolves and the session lasts until the app restarts.
   *
   * Uses OAuth 2.0 authorization code with PKCE. Every token request is made natively, because
   * Shopify's token endpoint does not accept requests from the app's web view.
   *
   * Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `SIGN_IN_CANCELLED`, `SIGN_IN_FAILED` (also while
   * another sign-in is on screen), `REQUEST_FAILED`, `NOT_SIGNED_IN` (iOS, when `signOutCustomer`
   * ran meanwhile), `NO_VIEW_CONTROLLER` (iOS) or `NO_ACTIVITY` (Android). Web rejects
   * `UNIMPLEMENTED`.
   *
   * @since 0.1.0
   */
  signInCustomer(options?: SignInCustomerOptions): Promise<CustomerSession>;

  /**
   * Resolves with the stored session without a network request. Rejects `NOT_CONFIGURED`; web
   * rejects `UNIMPLEMENTED`.
   *
   * @since 0.1.0
   */
  getCustomerSession(): Promise<CustomerSession>;

  /**
   * Makes the signed-in customer the cart's buyer (Storefront API `cartBuyerIdentityUpdate`, made
   * natively) and resolves with the cart's checkout URL. Refreshes the session first when its
   * access token expires within five minutes. Call it right before `present`, with the URL it
   * returns, so checkout opens with the customer's email, address and shipping filled in.
   *
   * Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (the refresh was
   * refused with HTTP 400 or 401), `REQUEST_FAILED` (also a refresh that failed any other way; the
   * session is kept) or `CART_UPDATE_FAILED`. Web rejects `UNIMPLEMENTED`.
   *
   * @since 0.1.0
   */
  attachCustomerToCart(options: AttachCustomerToCartOptions): Promise<AttachCustomerToCartResult>;

  /**
   * Signs the customer out, in this order: deletes the stored session (first, on both platforms, so
   * a slow network, or the app being ended meanwhile, cannot bring the customer back on the next
   * launch), removes them, the email and phone Shopify copied onto the cart, and the cart's delivery addresses from `cartId` when given (also when
   * nobody is signed in), ends the session at Shopify, clears the preloaded checkout (as
   * `clearPreload`, since it may have been loaded with the customer's details) and the pending
   * checkout record (so `checkPendingCheckout` reports `none` and the next person is not offered
   * this customer's unfinished checkout), then resolves and
   * fires `customerSessionChange` with reason `signedOut` if a session existed. Requests to Shopify
   * are best effort: the local session is deleted even when they fail. A sign-in or refresh still in flight cannot bring the session back. Data
   * reads (`getCustomerOrders`, `getCustomerOrder`, `getOrderTracking`, `getCustomerProfile` and the two address
   * calls) still in flight are not cancelled and can resolve with the previous customer's data after this call:
   * drop them in the app before showing or logging them, for example by counting sign-outs and ignoring an answer when
   * the count changed during the call.
   *
   * It also removes the sign-in page's cookies, so the next in-app sign-in asks for an email even
   * when the logout request failed (for example offline). On Android it expires the shop's
   * shopify.com sign-in cookies in the app's WebView cookie store; on iOS the in-app sign-in keeps
   * its cookies in a private store that is never saved, and sign-out also removes shopify.com data
   * that older builds of the plugin left in the app's web data. With `presentation: 'system'` on
   * iOS the sign-in runs in a private browser session that keeps nothing, so there is nothing to
   * clear. On Android the system browser's own cookies are out of the plugin's reach (Chrome offers
   * no private Custom Tab): there, ending the session at Shopify is what signs the customer out,
   * and a shared device should use `embedded`.
   *
   * An `attachCustomerToCart` still in flight when `signOutCustomer({ cartId })` runs is handled:
   * Android runs the two one after the other, and on iOS an attach whose cart request succeeds after
   * the sign-out removes the customer again (best effort) and rejects `NOT_SIGNED_IN`, so the
   * customer is on the cart for a moment in between. iOS does not remove them again when that
   * request fails (`REQUEST_FAILED`, although Shopify may have applied it), or when
   * `configureCustomerAccounts` with different settings ran while it was in flight: in those cases
   * call `signOutCustomer({ cartId })` again after the attach has settled.
   *
   * A `presentCart` still in flight needs nothing from you: it does not present a cart for a customer who
   * has signed out (it rejects `NOT_SIGNED_IN`, or presents a new anonymous cart if attaching failed).
   *
   * It does not unregister a device registered with `registerDevice`: your server is not told. Remove the device
   * from your server before you call this.
   *
   * Preload again afterwards if you want a cached checkout. Rejects `NOT_CONFIGURED`, or on Android
   * `REQUEST_FAILED` for an unexpected native error; web rejects `UNIMPLEMENTED`.
   *
   * @since 0.1.0
   */
  signOutCustomer(options?: SignOutCustomerOptions): Promise<void>;

  /**
   * The buyer started checkout. Not guaranteed to fire for every presentation, so do not rely on
   * it to reset state.
   *
   * @since 0.1.0
   */
  addListener(eventName: 'checkoutStart', listenerFunc: (event: CheckoutEvent) => void): Promise<PluginListenerHandle>;

  /**
   * The buyer-visible checkout state changed (line items, totals, address, ...).
   *
   * @since 0.1.0
   */
  addListener(eventName: 'checkoutUpdate', listenerFunc: (event: CheckoutEvent) => void): Promise<PluginListenerHandle>;

  /**
   * Checkout completed and an order was created. The confirmation stays visible until the buyer
   * closes the sheet. Can be missed when the app is ended during payment, or when the sheet is
   * closed before checkout reports the order; see `checkPendingCheckout`.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'checkoutComplete',
    listenerFunc: (event: CheckoutEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * Checkout cannot continue. When the failure closes checkout, `checkoutDismiss` follows.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'checkoutFail',
    listenerFunc: (event: CheckoutFailEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * The checkout sheet closed, whatever the outcome (buyer closed it, it completed or failed, or
   * `dismiss()` was called).
   *
   * After `dismiss()` on Android it fires while the sheet is still animating closed.
   *
   * @since 0.1.0
   */
  addListener(eventName: 'checkoutDismiss', listenerFunc: () => void): Promise<PluginListenerHandle>;

  /**
   * The buyer tapped a link inside checkout. What happens next depends on `linkAction`.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'checkoutLinkClick',
    listenerFunc: (event: CheckoutLinkClickEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * The state of the preloaded checkout changed.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'preloadStateChange',
    listenerFunc: (event: PreloadStateChangeEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * Checkout asked for the device location (Android only). Answer with
   * `respondToGeolocationRequest`. If no listener is registered, the request is denied.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'geolocationRequest',
    listenerFunc: (event: GeolocationRequestEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * A customer signed in, signed out, or their session expired. See `CustomerSessionChangeEvent`.
   *
   * @since 0.1.0
   */
  addListener(
    eventName: 'customerSessionChange',
    listenerFunc: (event: CustomerSessionChangeEvent) => void,
  ): Promise<PluginListenerHandle>;

  /**
   * Removes all listeners for this plugin.
   *
   * @since 0.1.0
   */
  removeAllListeners(): Promise<void>;

  /**
   * Reads one page of the signed-in customer's orders from the Customer Account API. Resolves
   * with `{ orders, hasNextPage, endCursor }`, newest first unless `sortBy` or `reverse` say
   * otherwise. For endless paging use `iterateCustomerOrders`. Needs `configureCustomerAccounts`
   * and a signed-in customer; refreshes the access token when needed.
   *
   * Rejects with `INVALID_OPTIONS` (`first` outside 1 to 50, unknown `sortBy`, an unparsable
   * date), `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after `customerSessionChange`
   * `expired`) or `REQUEST_FAILED`. Rejects `UNIMPLEMENTED` on the web.
   *
   * @since 0.1.0
   */
  getCustomerOrders(options?: CustomerOrdersOptions): Promise<CustomerOrderPage>;

  /**
   * Reads one of the signed-in customer's orders in full, by `orderId` or by the `orderNumber` the
   * customer sees. Rejects like `getCustomerOrders`, plus `ORDER_NOT_FOUND` when the customer has
   * no such order. `INVALID_OPTIONS` also covers giving both or neither of `orderId` and
   * `orderNumber`.
   *
   * @since 0.1.0
   */
  getCustomerOrder(options: CustomerOrderLookup): Promise<CustomerOrderDetail>;

  /**
   * One-call "where is my order": status, shipments with carrier and tracking links, and the
   * estimated delivery. Takes the same lookup and rejects the same way as `getCustomerOrder`, but
   * fetches no line items.
   *
   * @since 0.1.0
   */
  getOrderTracking(options: CustomerOrderLookup): Promise<OrderTracking>;

  /**
   * Reads the signed-in customer's profile: name, email, phone and saved addresses. Needs the
   * `customer_read_customers` permission on the Customer Account API client (granted with the
   * default scopes on a client that has it). Rejects like `getCustomerOrders` apart from the
   * order-specific codes. Refreshes the access token when needed.
   *
   * @since 0.1.0
   */
  getCustomerProfile(): Promise<CustomerProfile>;

  /**
   * Deletes one of the signed-in customer's saved addresses and resolves with the refreshed profile (same
   * shape as {@link getCustomerProfile}). Shopify refuses to delete the default address: that rejects
   * `DEFAULT_ADDRESS_DELETE`, so make another address the default first
   * ({@link setDefaultCustomerAddress}). Needs the `customer_write_customers` permission on the Customer
   * Account API client. The address ID is one from `getCustomerProfile`; a blank or non-address ID rejects
   * `INVALID_OPTIONS`, an address the customer does not have rejects `ADDRESS_NOT_FOUND`. Other rejects: as
   * `getCustomerProfile`. Deleting cannot be undone.
   *
   * The delete can succeed and the call still reject, when the profile read that follows it fails (network,
   * throttling, an expired session). Call `getCustomerProfile` again before deciding: repeating the delete
   * then rejects `ADDRESS_NOT_FOUND`, because the address is already gone.
   *
   * @since 0.1.0
   */
  deleteCustomerAddress(options: CustomerAddressLookup): Promise<CustomerProfile>;

  /**
   * Makes one of the signed-in customer's saved addresses the default (the one checkout offers first) and
   * resolves with the refreshed profile, whose `defaultAddress` is the chosen one and whose `addresses` list it
   * first. Making the current default the default again succeeds. Needs the `customer_write_customers`
   * permission. Rejects `INVALID_OPTIONS`, `ADDRESS_NOT_FOUND` and the others like {@link deleteCustomerAddress}. Like
   * the delete, it can change the default and still reject when the profile read that follows fails: read the
   * profile again before assuming nothing changed (repeating this call is harmless).
   *
   * @since 0.1.0
   */
  setDefaultCustomerAddress(options: CustomerAddressLookup): Promise<CustomerProfile>;

  /**
   * Registers this device with your own server so it can send push notifications to the signed-in customer. The
   * plugin POSTs JSON `{ platform, pushToken, liveActivityToken?, pushToStartToken?, appVersion?, unregisterKey? }` to
   * `<serverUrl>/devices` from native code, with the headers `Authorization: Bearer <access token>` and
   * `Content-Type: application/json`, where the access token is the signed-in customer's Customer Account API
   * access token. Your server can check it against the Customer Account API and learn the customer's ID from
   * the answer.
   *
   * The access token is read from the plugin's own session and never passes through JavaScript: that is the reason
   * this is a plugin method and not a `fetch` in your app. The servers it may be sent to are listed natively in
   * `plugins.ShopifyCheckoutKit.deviceServerOrigins` (see `serverUrl` of the options), so a script
   * injected into the web view can neither read the token nor redirect it to a server of its own. It is refreshed first when it is about to expire, and
   * once more when the server answers 401 (as the order and profile reads do). It is never logged and never
   * put in a rejection message. Call it again after the push token changes or the customer signs in; the server
   * should treat it as an upsert keyed on the push token, so a device belongs to one customer at a time.
   *
   * **Your server receives the customer's full Customer Account API access token** (with the default scopes it can
   * read and change the customer's account). Use it to identify the customer, and do not log or store it.
   *
   * **Signing out does not unregister the device.** The plugin has no unregister call and `signOutCustomer` tells
   * your server nothing: remove the device from your server (by push token) before signing out, or it keeps
   * receiving that customer's notifications. A session that expires leaves it registered too.
   *
   * Resolves `{ ok: true }` when the server answers HTTP 200. Rejects with a {@link RegisterDeviceRejectCode}.
   * Order of checks on iOS and Android: `NOT_CONFIGURED` first (`configureCustomerAccounts` not called, or no
   * usable `deviceServerOrigins`), then `serverUrl` (`INVALID_ARGUMENT`, then `FORBIDDEN_SERVER` when its origin is
   * not listed), then the other arguments (`INVALID_ARGUMENT`), then the session, then the request. So a bad
   * argument rejects `INVALID_ARGUMENT` even when nobody is signed in, but not before `configureCustomerAccounts`
   * has been called. Web rejects `UNIMPLEMENTED`.
   *
   * @since 0.3.0
   */
  registerDevice(options: RegisterDeviceOptions): Promise<RegisterDeviceResult>;
}
