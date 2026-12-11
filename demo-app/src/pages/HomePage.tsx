/** Home: brand hero and the curated product grid (catalog.ts) from the Storefront API, with skeletons and error states. */
import {
  IonButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonIcon,
  IonPage,
  IonRefresher,
  IonRefresherContent,
  IonTitle,
  IonToolbar,
} from '@ionic/react';
import type { RefresherEventDetail } from '@ionic/react';
import { chatbubbleEllipsesOutline, cloudOfflineOutline, cubeOutline, optionsOutline } from 'ionicons/icons';

import { assistantAvailable } from '../assistant/setup';
import { brand } from '../brand';
import { curate } from '../catalog';
import { BrandMark } from '../components/BrandMark';
import { CartButton } from '../components/CartButton';
import { ProductCard, ProductCardSkeleton } from '../components/ProductCard';
import { StateMessage } from '../components/StateMessage';
import { describeError } from '../lib/errors';
import { useStore } from '../lib/store';
import { useAsync } from '../lib/useAsync';
import { loadProducts, settings } from '../services';

/** Number of skeleton tiles while loading: enough to fill a phone screen. */
const SKELETONS = 6;

/**
 * The storefront's home screen. The Settings button sits quietly at the toolbar's start; the
 * assistant button, next to the cart, appears only in a build with an assistant (assistant/setup.ts).
 */
export function HomePage() {
  const products = useAsync(loadProducts, 'products');
  const { fullCatalog } = useStore(settings);
  const shown = products.data ? curate(products.data, fullCatalog) : null;

  /** Pull-to-refresh handler. */
  async function refresh(event: CustomEvent<RefresherEventDetail>) {
    await products.reload();
    event.detail.complete();
  }

  let body;
  if (products.error && !products.data) {
    const friendly = describeError(products.error);
    body = (
      <StateMessage
        icon={cloudOfflineOutline}
        tone="error"
        title={friendly.title}
        message={friendly.message}
        actionLabel="Try again"
        onAction={() => void products.reload()}
      />
    );
  } else if (!shown) {
    body = (
      <div className="rl-grid" aria-busy="true" aria-label="Loading products">
        {Array.from({ length: SKELETONS }, (_, index) => (
          <ProductCardSkeleton key={index} />
        ))}
      </div>
    );
  } else if (shown.length === 0) {
    body = (
      <StateMessage
        icon={cubeOutline}
        title="Nothing here yet"
        message="This store has no products on this sales channel."
      />
    );
  } else {
    body = (
      <>
        <div className="rl-section-title">
          <h2>Shop all</h2>
          <span>{`${shown.length} products`}</span>
        </div>
        <div className="rl-grid">
          {shown.map((product) => (
            <ProductCard key={product.id} product={product} />
          ))}
        </div>
      </>
    );
  }

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonButton routerLink="/settings" aria-label="Settings">
              <IonIcon slot="icon-only" icon={optionsOutline} />
            </IonButton>
          </IonButtons>
          <IonTitle>
            <BrandMark />
          </IonTitle>
          <IonButtons slot="end">
            {assistantAvailable && (
              <IonButton routerLink="/assistant" aria-label="Shopping assistant">
                <IonIcon slot="icon-only" icon={chatbubbleEllipsesOutline} />
              </IonButton>
            )}
            <CartButton />
          </IonButtons>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <IonRefresher slot="fixed" onIonRefresh={refresh}>
          <IonRefresherContent />
        </IonRefresher>
        <section className="rl-hero">
          <div className="rl-hero-eyebrow">New season</div>
          <h1>Built for deep days.</h1>
          <p>{brand.tagline}</p>
        </section>
        {body}
      </IonContent>
    </IonPage>
  );
}
