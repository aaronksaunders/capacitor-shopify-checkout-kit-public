/**
 * The AI assistant screen (`/assistant`): the package's `AssistantChat`
 * (`capacitor-shopify-assistant/react`) in an Ionic frame, with Ridgeline's quantity stepper. What the
 * chat itself does is documented there.
 *
 * The app supplies what the package leaves to it: the page, its header with a back button, and
 * navigation. A link to one of the store's products opens the app's product screen on top of this one,
 * so Back returns to the conversation; opened this way, the product screen's "Add to cart" fills the
 * assistant's cart, and the drawer here opens for it. Android's back button closes the open cart drawer
 * before it leaves the screen.
 */
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonPage,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from '@ionic/react';
import { AssistantChat, type ChatLayoutProps } from 'capacitor-shopify-assistant/react';
import { chatbubbleEllipsesOutline } from 'ionicons/icons';
import { useEffect, useRef } from 'react';

import { chatProductRoute } from '../assistant/productLinks';
import { assistant } from '../assistant/setup';
import { brand } from '../brand';
import { QuantityStepper } from '../components/QuantityStepper';
import { StateMessage } from '../components/StateMessage';
import type { BackButtonEvent } from '../lib/backButton';
import { describeCheckoutFailure } from '../lib/errors';
import { storefront } from '../services';

/** The chat's parts in an Ionic page: header with Back, scrolling content, footer, drawer. */
function IonicChatLayout({
  className,
  style,
  brand,
  cartButton,
  thread,
  footer,
  drawer,
  cartOpen,
  closeCart,
}: ChatLayoutProps) {
  /** Any element of this page, to find out whether another screen covers it. */
  const here = useRef<HTMLSpanElement>(null);

  // Android's back button closes the open drawer before it leaves the screen.
  useEffect(() => {
    if (!cartOpen) return;
    /** Takes the press for the drawer. */
    const onBack = (event: Event) => {
      (event as BackButtonEvent).detail.register(10, (processNextHandler) => {
        // This screen stays mounted under a screen opened on top of it.
        if (here.current?.closest('.ion-page-hidden')) processNextHandler();
        else closeCart();
      });
    };
    document.addEventListener('ionBackButton', onBack);
    return () => document.removeEventListener('ionBackButton', onBack);
  }, [cartOpen, closeCart]);

  return (
    <IonPage className={className} style={style}>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" aria-label="Back" />
          </IonButtons>
          {brand}
          <IonButtons slot="end">{cartButton}</IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>{thread}</IonContent>
      <IonFooter>
        <span ref={here} hidden />
        {footer}
      </IonFooter>
      {drawer}
    </IonPage>
  );
}

/** What replaces the chat's own parts. */
const COMPONENTS = { Layout: IonicChatLayout, QuantityStepper };

/** Ridgeline's wording of a failed checkout, which can point at its Settings screen. */
const TEXT = {
  checkoutFailed: (code: Parameters<typeof describeCheckoutFailure>[0]) => describeCheckoutFailure(code).message,
};

/** What the chat shows until the server's branding arrives. */
const FALLBACK = { name: brand.name };

/** The store's currency, which the server's prices lack. */
const loadCurrency = () => storefront.fetchShopCurrency();

/** The assistant screen. Without an assistant (the route opened directly) it says it is not set up. */
export function AssistantPage() {
  const router = useIonRouter();
  if (assistant) {
    return (
      <AssistantChat
        assistant={assistant}
        components={COMPONENTS}
        text={TEXT}
        fallback={FALLBACK}
        loadCurrency={loadCurrency}
        onOpenProduct={(handle, { variantId }) => router.push(chatProductRoute(handle, variantId))}
      />
    );
  }
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" aria-label="Back" />
          </IonButtons>
          <IonTitle>Assistant</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <StateMessage
          icon={chatbubbleEllipsesOutline}
          title="Assistant not set up"
          message="This build has no assistant server. See “AI assistant” in the demo app's README."
        />
      </IonContent>
    </IonPage>
  );
}
