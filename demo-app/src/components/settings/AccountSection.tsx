/**
 * The Settings screen's Account section, one of three states (see account.ts): signed out, with "Sign in"
 * (and an optional email hint); signed out of the app with biometric sign-in on, with the "Welcome back"
 * buttons; signed in, with the customer's profile card, their orders, "Use Face ID to sign in" or
 * "Turn off Face ID sign-in", and "Sign out".
 */
import { IonButton, IonInput, IonItem, IonLabel, IonList, IonListHeader, useIonAlert } from '@ionic/react';
import { useEffect, useState } from 'react';

import { accountState, disableBiometric, enableBiometric, lastSignInEmail, signOut } from '../../account/account';
import { addressLines, loadProfile, profileStore } from '../../account/profile';
import { useAsync } from '../../lib/useAsync';
import { useStore } from '../../lib/store';
import { cart } from '../../services';
import { BiometricChoices } from '../account/BiometricChoices';
import { useSignInByEmail } from '../account/useSignInByEmail';

/**
 * The signed-in customer's profile (`getCustomerProfile`): name, email, phone and default address.
 * Shows nothing while loading or when the read fails, since the account section already says who is
 * signed in.
 */
function ProfileCard() {
  useAsync(() => loadProfile(), 'profile');
  const profile = useStore(profileStore);
  if (!profile) return null;
  const lines = profile.defaultAddress ? addressLines(profile.defaultAddress) : [];
  return (
    <IonItem>
      <IonLabel className="ion-text-wrap">
        {profile.displayName}
        {profile.email && <p>{profile.email}</p>}
        {profile.phone && <p>{profile.phone}</p>}
        {lines.length > 0 && (
          <p>
            Default address: {lines.join(', ')}
            {profile.hasMoreAddresses || profile.addresses.length > 1
              ? ` (${profile.addresses.length}${profile.hasMoreAddresses ? '+' : ''} saved)`
              : ''}
          </p>
        )}
      </IonLabel>
    </IonItem>
  );
}

/**
 * Sign in / sign out. After a sign-out the current cart no longer carries the customer: the plugin
 * removes them, or, with biometric sign-in on, the cart is replaced (checkout/accountCart.ts). A failed
 * sign-in shows an alert; closing the sign-in page shows nothing.
 */
export function AccountSection() {
  const state = useStore(accountState);
  const [busy, setBusy] = useState(false);
  const [showAlert] = useIonAlert();
  const [email, setEmail] = useState('');
  const signInByEmail = useSignInByEmail();
  useEffect(() => setEmail(lastSignInEmail()), []);

  /** Runs `work` with the buttons disabled. */
  const run = (work: () => Promise<void>) => async () => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const customer = state.kind === 'signedIn' ? state.session.customer : undefined;
  const name = [customer?.firstName, customer?.lastName].filter(Boolean).join(' ');
  return (
    <IonList inset>
      <IonListHeader>
        <IonLabel>Account</IonLabel>
      </IonListHeader>
      {state.kind === 'signedIn' ? (
        <>
          <IonItem>
            <IonLabel className="ion-text-wrap">
              Signed in{name ? ` as ${name}` : ''}
              <p>{customer?.email ?? ''}</p>
              <p>Checkout opens with your saved details.</p>
            </IonLabel>
          </IonItem>
          <ProfileCard />
          <IonItem button detail routerLink="/addresses">
            <IonLabel>Saved addresses</IonLabel>
          </IonItem>
          <IonItem button detail routerLink="/orders">
            <IonLabel>Your orders</IonLabel>
          </IonItem>
          {state.biometry && !state.biometricSignInOn && (
            <IonItem>
              <IonButton
                fill="clear"
                disabled={busy}
                onClick={run(async () => {
                  if (!(await enableBiometric())) {
                    await showAlert({ header: `${state.biometry} sign-in was not turned on`, buttons: ['OK'] });
                  }
                })}
              >
                Use {state.biometry} to sign in
              </IonButton>
            </IonItem>
          )}
          {state.biometricSignInOn && (
            <IonItem>
              <IonButton fill="clear" disabled={busy} onClick={run(disableBiometric)}>
                Turn off {state.biometry ?? 'biometric'} sign-in
              </IonButton>
            </IonItem>
          )}
          <IonItem>
            <IonButton
              fill="clear"
              disabled={busy}
              onClick={run(async () => {
                await signOut(cart.get().cart?.id);
                setEmail('');
              })}
              aria-label="Sign out"
            >
              Sign out
            </IonButton>
          </IonItem>
        </>
      ) : state.kind === 'biometricSignIn' ? (
        <>
          <IonItem lines="none">
            <IonLabel className="ion-text-wrap">
              Welcome back
              <p>You are signed out.</p>
            </IonLabel>
          </IonItem>
          <BiometricChoices biometry={state.biometry} />
        </>
      ) : (
        <>
          <IonItem>
            <IonLabel className="ion-text-wrap">
              Not signed in
              <p>Sign in to check out with your saved address and details.</p>
            </IonLabel>
          </IonItem>
          <IonItem>
            <IonInput
              type="email"
              label="Email (optional)"
              placeholder="you@example.com"
              value={email}
              onIonInput={(event) => setEmail(String(event.detail.value ?? ''))}
            />
          </IonItem>
          <IonItem>
            <IonButton
              fill="clear"
              disabled={busy || state.kind === 'unavailable'}
              onClick={run(() => signInByEmail(email))}
              aria-label="Sign in"
            >
              Sign in
            </IonButton>
          </IonItem>
        </>
      )}
    </IonList>
  );
}
