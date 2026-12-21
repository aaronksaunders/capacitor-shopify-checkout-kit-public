/**
 * The buttons of the "Welcome back" screen, shown when biometric sign-in is on and the customer is
 * signed out of the app: "Sign in with Face ID" (or Touch ID, or fingerprint; left out when none is
 * enrolled), "Use email instead" and "Not you?". No name or email: somebody else may hold the phone.
 * Used by the sheet (WelcomeBack.tsx) and by the Account section of Settings.
 */
import { IonButton, IonIcon, useIonAlert } from '@ionic/react';
import { fingerPrintOutline, scanOutline } from 'ionicons/icons';
import { useState } from 'react';

import { forgetThisDevice, signInWithBiometric } from '../../account/account';
import type { FriendlyError } from '../../lib/errors';
import { cart } from '../../services';
import { useSignInByEmail } from './useSignInByEmail';

/** `biometry` is the package's word for the enrolled biometric, or `null` when none is. */
export function BiometricChoices({ biometry }: { biometry: string | null }) {
  const [busy, setBusy] = useState(false);
  const [showAlert] = useIonAlert();
  const signInByEmail = useSignInByEmail();

  /** Runs `work` with the buttons disabled, and shows the message it resolves with. */
  const run = (work: () => Promise<FriendlyError | null | void>) => async () => {
    setBusy(true);
    try {
      const problem = await work();
      if (problem) await showAlert({ header: problem.title, message: problem.message, buttons: ['OK'] });
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="rl-welcome-actions">
      {biometry && (
        <IonButton expand="block" disabled={busy} onClick={run(signInWithBiometric)}>
          <IonIcon slot="start" icon={biometry === 'Face ID' ? scanOutline : fingerPrintOutline} aria-hidden="true" />
          Sign in with {biometry}
        </IonButton>
      )}
      <IonButton expand="block" fill="outline" disabled={busy} onClick={run(() => signInByEmail())}>
        Use email instead
      </IonButton>
      <IonButton fill="clear" disabled={busy} onClick={run(() => forgetThisDevice(cart.get().cart?.id))}>
        Not you?
      </IonButton>
    </div>
  );
}
