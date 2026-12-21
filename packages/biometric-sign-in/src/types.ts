/**
 * The public types of the package. `BiometricSignIn` is the contract: `biometric-sign-in.ts`
 * implements it and says nothing that is not said here.
 */
import type { AppPlugin } from '@capacitor/app';
import type { PreferencesPlugin } from '@capacitor/preferences';
import type { NativeBiometricPlugin } from '@capgo/capacitor-native-biometric';
import type {
  CartLineInput,
  CustomerAccountOptions,
  CustomerSession,
  PresentCartOptions,
  PresentCartResult,
  PresentOptions,
  PresentResult,
  ShopifyCheckoutKitPlugin,
  SignInCustomerOptions,
} from 'capacitor-shopify-checkout-kit';

/**
 * Which account screen to show.
 *
 * "Signed out" is something the app shows, not something enforced: the biometric check is a
 * JavaScript gate, not tied to the Keychain or Keystore, so any script in the app's WebView can still
 * call the plugin's customer methods, which work while it holds a session.
 */
export type AccountState =
  /** Signed in to the app. */
  | {
      /** Discriminator. */
      kind: 'signedIn';
      /** The plugin's session, with the customer's name and email. */
      session: CustomerSession;
      /** This customer turned biometric sign-in on, on this device. */
      biometricSignInOn: boolean;
      /** The word for buttons (see `biometricLabel`); `null` when no biometric is enrolled. */
      biometry: string | null;
    }
  /** Signed out of the app, Shopify session kept, biometric sign-in on. Show no name or email. */
  | {
      /** Discriminator. */
      kind: 'biometricSignIn';
      /** The word for buttons; `null` when no biometric is enrolled any more. */
      biometry: string | null;
    }
  /** No Shopify session, or one that biometric sign-in does not cover while signed out of the app. */
  | {
      /** Discriminator. */
      kind: 'signedOut';
    }
  /** Not started, or customer accounts could not be configured (bad settings, or the web). */
  | {
      /** Discriminator. */
      kind: 'unavailable';
    };

/** What happened besides the new state. */
export interface AccountChange {
  /**
   * `true` when the customer who was signed in to the app no longer is, since the previous call:
   * signed out, expired, or another customer signed in. Remove their data from the screen.
   */
  customerChanged: boolean;
}

/**
 * Called with the new state after every change. An exception it throws is logged with
 * `console.error` and does not stop other listeners.
 */
export type AccountListener = (state: AccountState, change: AccountChange) => void;

/**
 * How `signInWithBiometrics` ended. The prompt allows three attempts on Android; iOS does its own
 * retries.
 */
export type BiometricSignInResult =
  /** Signed in to the app. */
  | 'signedIn'
  /** The customer closed the prompt, or `signOut` was called meanwhile: stay on the screen. */
  | 'cancelled'
  /**
   * Locked out, nothing enrolled any more, or another error: offer "Use email instead". On iOS the
   * device passcode is offered in those cases, so they can also end `signedIn`.
   */
  | 'failed'
  /** No usable session for this customer any more; offer "Sign in". */
  | 'expired';

/** A cart the app created itself with the Storefront API. Save all fields if you save carts. */
export interface AppCart {
  /** Cart GID, `gid://shopify/Cart/...`. */
  id: string;
  /** The cart's `checkoutUrl` from the Storefront API, without the customer. */
  checkoutUrl: string;
  /** Set to `true` by `preloadCart` and `checkOutCart` when they attach a customer. Start with `false`. */
  attached: boolean;
  /** The customer it was attached to; set together with `attached`. */
  attachedCustomerId?: string;
  /** Set by `preloadCart`. */
  preloaded?: {
    /** The URL that was preloaded. */
    url: string;
    /** When, in milliseconds since the epoch. */
    at: number;
    /** The customer it was made for; absent for a guest. */
    customerId?: string;
  };
}

/** Where the app keeps its current cart, for `watchCart`. */
export interface CartHolder {
  /** The current cart, if any. */
  get(): AppCart | undefined;
  /** Replaces the current cart; `undefined` means no cart. Save it here if the app saves carts. */
  set(cart: AppCart | undefined): void;
  /** Creates the replacement for a stale cart. Default: `copyCart`. */
  copy?(cartId: string): Promise<AppCart>;
}

/** Text of a biometric prompt. Absent fields keep their defaults. */
export interface BiometricPrompt {
  /** Why the app asks. */
  reason?: string;
  /** Title of the Android prompt. */
  title?: string;
}

/**
 * The native modules the library calls. All default to the real ones; replace them in tests.
 */
export interface BiometricSignInDependencies {
  /** `ShopifyCheckoutKit`. */
  plugin?: Pick<
    ShopifyCheckoutKitPlugin,
    | 'addListener'
    | 'attachCustomerToCart'
    | 'clearPreload'
    | 'configureCustomerAccounts'
    | 'getCustomerProfile'
    | 'getCustomerSession'
    | 'preload'
    | 'present'
    | 'presentCart'
    | 'signInCustomer'
    | 'signOutCustomer'
  >;
  /** `NativeBiometric`. */
  biometric?: Pick<NativeBiometricPlugin, 'isAvailable' | 'verifyIdentity'>;
  /** `Preferences`. */
  preferences?: Pick<PreferencesPlugin, 'get' | 'set' | 'remove'>;
  /** `App`. */
  app?: Pick<AppPlugin, 'addListener'>;
  /** Used only by `copyCart`. */
  fetch?: typeof fetch;
}

/** Settings of `createBiometricSignIn`. */
export interface BiometricSignInOptions {
  /** Passed to `configureCustomerAccounts` by `startAccounts`. All public identifiers. */
  customerAccounts: CustomerAccountOptions;
  /**
   * With biometric sign-in on, sign out of the app when it comes back after more than this many
   * milliseconds in the background. `false` never does. Must be positive. Default 5 minutes.
   *
   * The time away is measured with the device's clock: a negative one (the clock was set back) counts as away. A
   * clock set back by less than the time away is not detected, and can make it look shorter than the limit.
   *
   * While a checkout is open the sign-out waits. It happens when `checkoutDismiss` arrives, or, for a
   * checkout past `checkoutOpenAtMostMs`, at the next `resume`, presentation, `preloadCart`,
   * `customerRead` or `disableBiometricSignIn`; until one of those, `isSignedIn` stays `true`. A new
   * sign-in, any other sign-out or `stop` drops it. A presentation that opens nothing applies it too.
   */
  signOutAfterAwayMs?: number | false;
  /**
   * Longest time a checkout counts as open without a `checkoutDismiss`, which can arrive late. A checkout whose
   * start is further than this in the future (the clock was set back) counts as closed too.
   * See `signOutAfterAwayMs`.
   * Default 30 minutes.
   */
  checkoutOpenAtMostMs?: number;
  /** How long `checkOutCart` reuses the URL `preloadCart` loaded. Default 5 minutes; `0` never reuses. */
  reusePreloadedMs?: number;
  /**
   * After the biometric passes, `signInWithBiometrics` asks Shopify (`getCustomerProfile`) whether
   * the session still works, and waits at most this long before signing in anyway. Only a session
   * Shopify reports as ended stops the sign-in; any other failure, or no answer in time, is logged
   * with `console.warn`. `false` skips the request. Default 5 seconds.
   */
  sessionCheckTimeoutMs?: number | false;
  /** Prompt texts for turning biometric sign-in on, and for signing in with it. */
  prompts?: {
    /** Shown by `enableBiometricSignIn`. */
    enable?: BiometricPrompt;
    /** Shown by `signInWithBiometrics`. */
    signIn?: BiometricPrompt;
  };
  /**
   * Preferences key under which the customer who turned biometric sign-in on is stored (their ID and
   * email). Default `biometricSignInCustomer`, the key of the code this package replaces. The mark
   * that this installation has started before is stored under this key followed by `.started`.
   */
  storageKey?: string;
  /** For tests. */
  dependencies?: BiometricSignInDependencies;
}

/**
 * Customer accounts with biometric sign-in, made by `createBiometricSignIn`. Create one per app.
 * The methods do not use `this`, so they can be passed around as functions.
 *
 * The plugin keeps the Shopify session whether or not the app treats the customer as signed in, and
 * its own customer methods work in both cases: check `isSignedIn` or use `customerRead`.
 */
export interface BiometricSignIn {
  /**
   * Call once at start-up, after the page has loaded. Adds the `App` and plugin listeners, then
   * configures customer accounts (no network request). Resolves with the first state, which
   * `onChange` also receives. A stored session means signed in, unless biometric sign-in is on for
   * it.
   *
   * The first start of an installation ends a session that is already stored (the plugin's
   * `signOutCustomer`) and resolves `signedOut`: on iOS the session outlives a deleted app while the
   * record of biometric sign-in does not, so a reinstalled app would otherwise start signed in. This
   * also signs out, once, a customer who was signed in before the app started using this package.
   * If ending it rejects, a `console.warn` is logged, the app stays signed out and the next start
   * tries again.
   *
   * Rejects `INVALID_OPTIONS`, after calling `onChange` with `unavailable` and before anything
   * else, when `customerAccounts` lacks a value, `shopId` is not digits, `storeDomain` is not a
   * `<store>.myshopify.com` host (a placeholder such as `{your-store}.myshopify.com` is not) or
   * `apiVersion` is neither `YYYY-MM` nor `unstable`; the message names each one. When the plugin itself rejects the configuration (the web), it resolves `unavailable` and
   * logs a `console.warn`.
   *
   * Calling it again while started replaces `onChange`, adds no listeners and calls the new
   * `onChange` with the current state.
   */
  startAccounts(onChange?: AccountListener): Promise<AccountState>;
  /** Removes every listener added by this instance, including `onAccountChange` ones. */
  stop(): Promise<void>;
  /**
   * The screen to show now. Does not call listeners. When Preferences cannot be read it logs a `console.warn` and
   * reports biometric sign-in as off: `signedOut` when not signed in to the app.
   */
  accountState(): Promise<AccountState>;
  /** Whether the app may use the customer now. */
  isSignedIn(): boolean;
  /**
   * Subscribes to every state change, besides `startAccounts`' `onChange`. Called at once with the
   * current state when there is one. Returns the function that unsubscribes.
   */
  onAccountChange(listener: AccountListener): () => void;
  /**
   * Runs a read of customer data (orders, profile, addresses) and returns its result. Rejects
   * `NOT_SIGNED_IN` without calling `read` when not signed in to the app, and rejects the same
   * after it when the customer signed out or changed while it ran, so their data is never shown to
   * the next person. A rejection of `read` passes through.
   */
  customerRead<T>(read: () => Promise<T>): Promise<T>;
  /**
   * The word for buttons: `Face ID`, `Touch ID`, `fingerprint`, `face unlock` or `biometrics`.
   * `null` when no biometric is enrolled. Rejects what the biometric plugin rejects.
   */
  biometricLabel(): Promise<string | null>;
  /**
   * Shopify's sign-in page and email code, for "Sign in" and "Use email instead". Prefills the email
   * of the customer who turned biometric sign-in on, so it is visible on Shopify's page to whoever
   * holds the phone, even though no signed-out `AccountState` carries it. While that customer is saved,
   * `presentation: 'system'` is replaced by `'embedded'`: on Android the system browser keeps
   * Shopify's sign-in cookie, which would sign the kept customer in again with no code and no
   * biometric. When someone else signs in, biometric sign-in is turned off and a preloaded checkout
   * is cleared. Rejects what `signInCustomer` rejects, such as `SIGN_IN_CANCELLED`.
   */
  signInWithEmail(options?: SignInCustomerOptions): Promise<AccountState>;
  /**
   * Turns biometric sign-in on for the signed-in customer, after one prompt that takes a biometric
   * only, not the device passcode. Does nothing when not
   * signed in, when no biometric is enrolled, when the prompt is closed or fails, or when the
   * customer signs out meanwhile: `biometricSignInOn` of the resolved state says which.
   */
  enableBiometricSignIn(): Promise<AccountState>;
  /** Turns it off. Does nothing unless signed in, so the signed-out screen cannot skip the prompt. */
  disableBiometricSignIn(): Promise<AccountState>;
  /**
   * Signs in to the app with the biometric and the kept session. The state reaches the listeners.
   * Unless `sessionCheckTimeoutMs` is `false`, resolves `expired` for a session Shopify has ended;
   * offline it resolves `signedIn`, and the first request to Shopify then finds out. A call made
   * while another is in progress shows no second prompt and resolves with that one's result. A
   * `signOut` made meanwhile wins: this resolves `cancelled` and the app stays signed out. Rejects
   * `NOT_CONFIGURED` (or `UNIMPLEMENTED` on the web) before prompting.
   */
  signInWithBiometrics(): Promise<BiometricSignInResult>;
  /**
   * "Sign out". With biometric sign-in on, keeps the Shopify session, clears the preloaded checkout
   * and ignores `cartId`. Otherwise it is the plugin's `signOutCustomer({ cartId })`. Either way,
   * replace an attached cart (`watchCart`). The app is signed out even when this rejects, and the
   * listeners are told. When Preferences cannot be read it rejects with that error, keeping the
   * Shopify session.
   *
   * With biometric sign-in on, the plugin's record of an unfinished checkout stays, as only
   * `signOutCustomer` removes it: `checkPendingCheckout` can still report the previous customer's
   * cart. Offer it to the customer only while `isSignedIn()`, or use `forgetThisDevice`.
   */
  signOut(cartId?: string): Promise<AccountState>;
  /**
   * "Not you?": ends the Shopify session, then turns biometric sign-in off. When ending the session
   * rejects, biometric sign-in stays on, so the next person still has to pass it.
   */
  forgetThisDevice(cartId?: string): Promise<AccountState>;
  /**
   * The plugin's `presentCart`, attaching the customer only while signed in to the app
   * (`attachCustomer: false` still turns it off), and noticed by the sign-out after time away.
   */
  presentCart(options: PresentCartOptions): Promise<PresentCartResult>;
  /** `presentCart` for these lines: prefilled when signed in to the app, as for a guest otherwise. */
  checkOut(lines: CartLineInput[], options?: Omit<PresentCartOptions, 'lines'>): Promise<PresentCartResult>;
  /**
   * The plugin's `present`, noticed by the sign-out after time away. It does not attach a customer
   * or check the URL: for your own cart use `checkOutCart`.
   */
  present(options: PresentOptions): Promise<PresentResult>;
  /**
   * Attaches the signed-in customer to your cart and preloads its checkout, for example when the
   * cart screen opens and after the cart changes. Rejects like `checkOutCart`.
   */
  preloadCart(cart: AppCart): Promise<void>;
  /**
   * Checkout for your own cart. Signed in, attaches the customer right before presenting, or reuses
   * a `preloadCart` URL made for the same customer within `reusePreloadedMs`. Rejects
   * `NOT_SIGNED_IN`, presenting nothing, when the cart may carry a customer who is not the one
   * signed in to the app now, also when that happens while attaching: replace the cart.
   */
  checkOutCart(cart: AppCart, options?: Omit<PresentOptions, 'url' | 'cartId'>): Promise<PresentResult>;
  /** Whether the cart may carry a customer who is not the one signed in to the app now. */
  isStaleCart(cart: AppCart): boolean;
  /**
   * A new cart with the first 100 lines of `cartId` and no customer, made with the public
   * Storefront API token. Discount codes, notes and attributes are not copied. Rejects when the old
   * cart cannot be read (it expired, or its checkout completed) or Shopify refuses the new one, and
   * `INVALID_OPTIONS`, without a request, for the settings `startAccounts` rejects.
   */
  copyCart(cartId: string): Promise<AppCart>;
  /**
   * Replaces the app's cart whenever it becomes stale (sign-out of either kind, `expired`, another
   * customer, or a saved attached cart at start-up): sets `undefined` at once, then the copy, unless
   * the app set another cart meanwhile. When copying fails the cart stays `undefined`. It looks on
   * every account change, so a stale cart put in the holder in between is caught by `checkOutCart`.
   * Returns the function that stops watching.
   */
  watchCart(holder: CartHolder): () => void;
}
