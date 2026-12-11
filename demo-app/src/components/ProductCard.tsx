/** A product tile in the home grid, plus its loading skeleton. */
import { IonCard, IonIcon, IonSkeletonText } from '@ionic/react';
import { imageOutline } from 'ionicons/icons';

import { formatMoney, isDiscounted } from '../lib/money';
import type { ProductSummary } from '../lib/storefront';

import { Price } from './Price';

/**
 * Image, title and price; a "Sold out" or "Sale" chip when it applies. Tapping opens the product.
 * The accessible name, for example "Product: The Complete Snowboard, $699.95", is what the Maestro
 * flow taps.
 */
export function ProductCard({ product }: { product: ProductSummary }) {
  const sale = isDiscounted(product.price, product.compareAtPrice);
  return (
    <IonCard
      className="rl-card"
      routerLink={`/product/${product.handle}`}
      button
      aria-label={`Product: ${product.title}, ${formatMoney(product.price)}`}
    >
      <div className="rl-card-media">
        {product.featuredImage ? (
          <img src={product.featuredImage.url} alt={product.featuredImage.altText ?? ''} loading="lazy" />
        ) : (
          <div className="rl-placeholder">
            <IonIcon icon={imageOutline} aria-hidden="true" />
          </div>
        )}
        {!product.availableForSale ? (
          <span className="rl-chip">Sold out</span>
        ) : (
          sale && <span className="rl-chip sale">Sale</span>
        )}
      </div>
      <div className="rl-card-body">
        <h3 className="rl-card-title">{product.title}</h3>
        <Price price={product.price} compareAt={product.compareAtPrice} />
      </div>
    </IonCard>
  );
}

/** A grey placeholder the size of a `ProductCard`, shown while products load. */
export function ProductCardSkeleton() {
  return (
    <div aria-hidden="true">
      <IonSkeletonText animated className="rl-skeleton-media" />
      <IonSkeletonText animated style={{ width: '85%', marginTop: 10 }} />
      <IonSkeletonText animated style={{ width: '40%' }} />
    </div>
  );
}
