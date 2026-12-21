/**
 * `capacitor-shopify-biometric-sign-in`: Face ID, Touch ID or fingerprint instead of Shopify's
 * emailed code on a returning customer's later visits. No UI: the app draws the screens from
 * `AccountState`. Start with `createBiometricSignIn`.
 *
 * @packageDocumentation
 */
export { createBiometricSignIn } from './biometric-sign-in.js';
export type {
  AccountChange,
  AccountListener,
  AccountState,
  AppCart,
  BiometricPrompt,
  BiometricSignIn,
  BiometricSignInDependencies,
  BiometricSignInOptions,
  BiometricSignInResult,
  CartHolder,
} from './types.js';
