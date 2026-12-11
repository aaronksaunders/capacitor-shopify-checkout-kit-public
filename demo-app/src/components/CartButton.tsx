/** Toolbar button that opens the cart and shows the item count as a badge. */
import { IonBadge, IonButton, IonIcon } from '@ionic/react';
import { bagHandleOutline } from 'ionicons/icons';

import { useStore } from '../lib/store';
import { cart } from '../services';

/**
 * Cart icon with a badge while the cart has items. The accessible name includes the count (for
 * screen readers and the Maestro flow), for example "Cart, 2 items".
 */
export function CartButton() {
  const count = useStore(cart).cart?.totalQuantity ?? 0;
  const label = count === 0 ? 'Cart, empty' : `Cart, ${count} ${count === 1 ? 'item' : 'items'}`;
  return (
    <IonButton routerLink="/cart" aria-label={label} className="rl-cart-button">
      <IonIcon slot="icon-only" icon={bagHandleOutline} />
      {count > 0 && (
        <IonBadge color="primary" className="rl-cart-badge" aria-hidden="true">
          {count > 99 ? '99+' : count}
        </IonBadge>
      )}
    </IonButton>
  );
}
