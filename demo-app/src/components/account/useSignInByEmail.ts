/**
 * Sign-in with Shopify's emailed code, followed by the offer to use Face ID (or Touch ID, or a
 * fingerprint) next time. The one path for "Sign in" and "Use email instead".
 */
import { useIonAlert } from '@ionic/react';
import { useCallback } from 'react';

import { accountState, enableBiometric, signIn } from '../../account/account';

/**
 * Returns a function that signs in with the page inside the app (the plugin default), prefilled with
 * `email`. Shows an alert when sign-in fails (not when the page is closed), and after a successful one
 * offers biometric sign-in when a biometric is enrolled and it is not on yet. The browser-tab option is
 * left out of the demo: handing over to the browser confused testers.
 */
export function useSignInByEmail(): (email?: string) => Promise<void> {
  const [showAlert] = useIonAlert();
  return useCallback(
    async (email?: string) => {
      const error = await signIn('embedded', email);
      if (error) {
        await showAlert({ header: error.title, message: error.message, buttons: ['OK'] });
        return;
      }
      const state = accountState.get();
      if (state.kind !== 'signedIn' || state.biometricSignInOn || !state.biometry) return;
      const label = `Use ${state.biometry} to sign in`;
      await showAlert({
        header: `${label}?`,
        message: 'Next time, skip the email code.',
        buttons: [
          { text: 'Not now', role: 'cancel' },
          { text: label, handler: () => void enableBiometric() },
        ],
      });
    },
    [showAlert],
  );
}
