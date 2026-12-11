/**
 * The Settings screen's "Testing" section: switches that exist only in test builds (the dev store password
 * workaround, the full catalog, skipping the customer attach) and a note on why they are there. The caller
 * renders it only when `TEST_KNOBS_ENABLED` (lib/settings.ts) is on.
 */
import { IonItem, IonLabel, IonList, IonListHeader, IonToggle } from '@ionic/react';

import { accountsAvailable } from '../../account/account';
import { useStore } from '../../lib/store';
import { settings } from '../../services';

/** The testing switches, bound to the app settings store. */
export function TestingSection() {
  const { devStoreWorkaround, fullCatalog, skipCustomerAttach } = useStore(settings);
  return (
    <>
      <IonList inset>
        <IonListHeader>
          <IonLabel>Testing</IonLabel>
        </IonListHeader>
        <IonItem>
          <IonToggle
            checked={devStoreWorkaround}
            onIonChange={(event) => void settings.update({ devStoreWorkaround: event.detail.checked })}
            aria-label="Dev store password workaround (testing only)"
          >
            <IonLabel className="ion-text-wrap">
              Dev store password workaround
              <p>Testing only. Adds channel=headless-storefronts to the checkout URL.</p>
            </IonLabel>
          </IonToggle>
        </IonItem>
        <IonItem>
          <IonToggle
            checked={fullCatalog}
            onIonChange={(event) => void settings.update({ fullCatalog: event.detail.checked })}
            aria-label="Show full catalog (testing only)"
          >
            <IonLabel className="ion-text-wrap">
              Show full catalog
              <p>Testing only. Shows every product in the store instead of the curated list.</p>
            </IonLabel>
          </IonToggle>
        </IonItem>
        {accountsAvailable && (
          <IonItem>
            <IonToggle
              checked={skipCustomerAttach}
              onIonChange={(event) => void settings.update({ skipCustomerAttach: event.detail.checked })}
              aria-label="Skip customer attach (testing only)"
            >
              <IonLabel className="ion-text-wrap">
                Skip customer attach
                <p>
                  Testing only. Opens the cart's stored checkout URL without attaching the signed-in customer again.
                </p>
              </IonLabel>
            </IonToggle>
          </IonItem>
        )}
      </IonList>
      <p className="rl-settings-note">
        Development stores have a storefront password, and Checkout Kit refuses them with storefront_password_required.
        The workaround is an undocumented Shopify parameter for testing. These switches exist only in test builds and
        are off in any other build.
      </p>
    </>
  );
}
