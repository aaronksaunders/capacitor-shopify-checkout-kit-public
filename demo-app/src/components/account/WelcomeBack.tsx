/**
 * The "Welcome back" sheet. It opens by itself whenever the customer is signed out of the app with
 * biometric sign-in on: at launch, after "Sign out" and after time away. "Keep browsing" closes it,
 * because browsing and guest checkout need no account; Settings offers the same buttons afterwards.
 *
 * Ionic calls `onDidDismiss` after every close, also when the app closed the sheet itself because the
 * customer signed in, and by then the effect below has run. Only a close while still signed out counts as
 * the customer dismissing it (hardware back button); otherwise the sheet would stay shut next time.
 */
import { IonButton, IonContent, IonModal } from '@ionic/react';
import { useEffect, useState } from 'react';

import { accountState } from '../../account/account';
import { useStore } from '../../lib/store';
import { BrandMark } from '../BrandMark';
import { BiometricChoices } from './BiometricChoices';

/** Rendered once, by App. */
export function WelcomeBack() {
  const state = useStore(accountState);
  const [dismissed, setDismissed] = useState(false);
  const signedOutWithBiometric = state.kind === 'biometricSignIn';
  // The next time the app signs out, the sheet opens again.
  useEffect(() => {
    if (!signedOutWithBiometric) setDismissed(false);
  }, [signedOutWithBiometric]);

  return (
    <IonModal
      isOpen={signedOutWithBiometric && !dismissed}
      onDidDismiss={() => {
        // Read now: the callback may be the one from before the state changed.
        if (accountState.get().kind === 'biometricSignIn') setDismissed(true);
      }}
    >
      <IonContent>
        <div className="rl-welcome">
          <BrandMark />
          <h1>Welcome back</h1>
          <p>Sign in to check out with your saved details.</p>
          {state.kind === 'biometricSignIn' && <BiometricChoices biometry={state.biometry} />}
          <IonButton fill="clear" color="medium" onClick={() => setDismissed(true)}>
            Keep browsing
          </IonButton>
        </div>
      </IonContent>
    </IonModal>
  );
}
