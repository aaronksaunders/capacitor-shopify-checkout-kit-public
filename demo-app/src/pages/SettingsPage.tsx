/**
 * Settings: customer sign-in (iOS and Android, when `.env.local` has the customer account IDs), the
 * testing switches (test builds only, see lib/settings.ts) and a readout of the plugin's configuration. Reached from the small button at the start of the home toolbar, so it
 * stays out of a demo's way. The store domain is shown masked. The account and testing sections are
 * components in `components/settings/`; this file holds the configuration readout.
 */
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonListHeader,
  IonNote,
  IonPage,
  IonTitle,
  IonToolbar,
  useIonViewWillEnter,
} from '@ionic/react';
import type { CheckoutConfiguration } from 'capacitor-shopify-checkout-kit';
import { useState } from 'react';

import { accountsAvailable } from '../account/account';
import { preloadState, readCheckoutConfiguration } from '../checkout/checkout';
import { AccountSection } from '../components/settings/AccountSection';
import { TestingSection } from '../components/settings/TestingSection';
import { useStore } from '../lib/store';
import { TEST_KNOBS_ENABLED } from '../lib/settings';
import { STOREFRONT_API_VERSION, maskDomain } from '../lib/storefront';
import { storefront } from '../services';

/** One label/value row. */
function Row({ label, value }: { label: string; value: string }) {
  return (
    <IonItem>
      <IonLabel>{label}</IonLabel>
      <IonNote slot="end" className="rl-mono">
        {value}
      </IonNote>
    </IonItem>
  );
}

/** The Settings screen. The configuration is read again each time the screen opens. */
export function SettingsPage() {
  const preload = useStore(preloadState);
  const [configuration, setConfiguration] = useState<CheckoutConfiguration | null>(null);
  const [configurationError, setConfigurationError] = useState(false);

  useIonViewWillEnter(() => {
    readCheckoutConfiguration()
      .then((value) => {
        setConfiguration(value);
        setConfigurationError(false);
      })
      .catch(() => setConfigurationError(true));
  });

  const unavailable = configurationError ? 'unavailable' : '…';
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" aria-label="Back" />
          </IonButtons>
          <IonTitle>Settings</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {accountsAvailable && <AccountSection />}
        {TEST_KNOBS_ENABLED && <TestingSection />}
        <IonList inset>
          <IonListHeader>
            <IonLabel>Checkout Kit</IonLabel>
          </IonListHeader>
          <Row label="SDK version" value={configuration?.sdkVersion ?? unavailable} />
          <Row
            label="Appearance"
            value={
              configuration
                ? `${configuration.appearance.type}${
                    configuration.appearance.colorScheme ? ` · ${configuration.appearance.colorScheme}` : ''
                  }`
                : unavailable
            }
          />
          <Row label="Sheet title" value={configuration?.title ?? unavailable} />
          <Row label="Preloading" value={configuration ? (configuration.preloading ? 'on' : 'off') : unavailable} />
          <Row
            label="Last preload"
            value={preload ? `${preload.state}${preload.reason ? ` (${preload.reason})` : ''}` : 'none yet'}
          />
          <Row label="Log level" value={configuration?.logLevel ?? unavailable} />
        </IonList>

        <IonList inset>
          <IonListHeader>
            <IonLabel>Store</IonLabel>
          </IonListHeader>
          <Row label="Domain" value={maskDomain(storefront.storeDomain) || 'not set'} />
          <Row label="Storefront token" value={storefront.configured ? 'set (public)' : 'not set'} />
          <Row label="Storefront API" value={STOREFRONT_API_VERSION} />
        </IonList>
      </IonContent>
    </IonPage>
  );
}
