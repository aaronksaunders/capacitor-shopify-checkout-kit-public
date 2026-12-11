/**
 * The Settings screen's Account section: sign in (with an optional email hint) and sign out, and, once
 * signed in, the customer's profile card and a link to their orders.
 */
import { IonButton, IonInput, IonItem, IonLabel, IonList, IonListHeader, useIonAlert } from '@ionic/react';
import { useEffect, useState } from 'react';

import { customerSession, lastSignInEmail, signIn, signOut } from '../../account/account';
import { addressLines, loadProfile, profileStore } from '../../account/profile';
import { useAsync } from '../../lib/useAsync';
import { useStore } from '../../lib/store';
import { cart } from '../../services';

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
 * Sign in / sign out. Signing out also removes the customer from the current cart, so its checkout
 * stops showing their details. A failed sign-in shows an alert; closing the sign-in page shows nothing.
 */
export function AccountSection() {
  const session = useStore(customerSession);
  const [busy, setBusy] = useState(false);
  const [showAlert] = useIonAlert();
  const [email, setEmail] = useState('');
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
  /**
   * Signs in with the page inside the app (the plugin default), showing an alert when it fails (not
   * when the page is closed). The browser-tab option is left out of the demo: handing over to the
   * browser confused testers.
   */
  const signInInApp = run(async () => {
    const error = await signIn('embedded', email);
    if (error) await showAlert({ header: error.title, message: error.message, buttons: ['OK'] });
  });

  const customer = session?.customer;
  const name = [customer?.firstName, customer?.lastName].filter(Boolean).join(' ');
  return (
    <IonList inset>
      <IonListHeader>
        <IonLabel>Account</IonLabel>
      </IonListHeader>
      {session?.signedIn ? (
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
            <IonButton fill="clear" disabled={busy || !session} onClick={signInInApp} aria-label="Sign in">
              Sign in
            </IonButton>
          </IonItem>
        </>
      )}
    </IonList>
  );
}
