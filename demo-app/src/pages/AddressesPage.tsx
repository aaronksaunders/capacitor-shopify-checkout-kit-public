/**
 * The Saved addresses screen, reached from the "Saved addresses" row of Settings' Account section: every saved address the plugin
 * returns (default first), with "Make default" and "Delete" (after a confirmation). Shopify does not allow
 * deleting the default, so that row shows "Choose another default first". The logic and wording are in
 * account/addresses.ts (unit tested); the page lays them out. After a change the profile that the plugin
 * returns is shown as it is, and shared with the Settings card through `profileStore`.
 */
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonList,
  IonNote,
  IonPage,
  IonSpinner,
  IonTitle,
  IonToolbar,
  useIonAlert,
} from '@ionic/react';
import type { CustomerSavedAddress } from 'capacitor-shopify-checkout-kit';
import { homeOutline } from 'ionicons/icons';
import { useEffect, useState } from 'react';

import { customerSession } from '../account/account';
import {
  addressActions,
  deleteConfirmTitle,
  describeAddressError,
  limitNote,
  makeDefault,
  orderedAddresses,
  removeAddress,
} from '../account/addresses';
import { loadProfile, profileStore } from '../account/profile';
import { AddressRow } from '../components/addresses/AddressRow';
import { StateMessage } from '../components/StateMessage';
import type { FriendlyError } from '../lib/errors';
import { useStore } from '../lib/store';

/** The Saved addresses screen. */
export function AddressesPage() {
  const session = useStore(customerSession);
  const signedIn = session?.signedIn === true;
  const profile = useStore(profileStore);
  const [error, setError] = useState<FriendlyError | null>(null);
  const [loading, setLoading] = useState(false);
  const [busy, setBusy] = useState(false);
  const [showAlert] = useIonAlert();

  /** Reads the profile whenever someone is signed in, so the list is fresh each time the screen opens. */
  useEffect(() => {
    if (!signedIn) return;
    setLoading(true);
    setError(null);
    loadProfile()
      .catch((caught: unknown) => {
        console.warn('addresses failed', (caught as { code?: string }).code);
        setError(describeAddressError(caught));
      })
      .finally(() => setLoading(false));
  }, [signedIn]);

  /** Runs a change with the buttons off; a failure shows an alert and reads the list again, a success updates the list through the store. */
  const change = async (work: () => Promise<unknown>) => {
    setBusy(true);
    try {
      await work();
    } catch (caught) {
      const friendly = describeAddressError(caught);
      await showAlert({ header: friendly.title, message: friendly.message, buttons: ['OK'] });
      // The change may have happened anyway (the answer was lost, or it was made on another device), so read the
      // list again instead of leaving a row that is no longer there. A failed read keeps what is shown.
      if ((caught as { code?: string }).code !== 'INVALID_OPTIONS') await loadProfile().catch(() => undefined);
    } finally {
      setBusy(false);
    }
  };

  /** Asks before deleting, because it cannot be undone. */
  const confirmDelete = (address: CustomerSavedAddress) =>
    showAlert({
      header: deleteConfirmTitle(address),
      message: 'This removes it from your saved addresses and cannot be undone.',
      buttons: [
        { text: 'Cancel', role: 'cancel' },
        { text: 'Delete', role: 'destructive', handler: () => void change(() => removeAddress(address.id)) },
      ],
    });

  const addresses = profile ? orderedAddresses(profile) : [];
  const note = profile ? limitNote(profile) : undefined;
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/settings" />
          </IonButtons>
          <IonTitle>Saved addresses</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {!signedIn ? (
          <StateMessage
            icon={homeOutline}
            title="Sign in to see your addresses"
            message="Sign in from Settings to manage your saved addresses."
            actionLabel="Open Settings"
            routerLink="/settings"
          />
        ) : error && !profile ? (
          <StateMessage icon={homeOutline} tone="error" title={error.title} message={error.message} />
        ) : loading && !profile ? (
          <IonSpinner className="ion-margin" />
        ) : !profile || addresses.length === 0 ? (
          <StateMessage
            icon={homeOutline}
            title="No saved addresses"
            message="Addresses you save at checkout appear here."
          />
        ) : (
          <IonList inset>
            {addresses.map((address) => (
              <AddressRow
                key={address.id}
                address={address}
                actions={addressActions(profile, address.id)}
                busy={busy || loading}
                onMakeDefault={() => void change(() => makeDefault(address.id))}
                onDelete={() => void confirmDelete(address)}
              />
            ))}
            {note && <IonNote className="ion-padding">{note}</IonNote>}
          </IonList>
        )}
      </IonContent>
    </IonPage>
  );
}
