/**
 * Order confirmation, shown when the plugin emits `checkoutComplete` for a checkout this app opened
 * (see `CheckoutOutcomes` in App.tsx). The app navigates here right away, behind the sheet, so it is
 * on screen when the buyer closes Shopify's own confirmation.
 */
import { IonButton, IonContent, IonHeader, IonIcon, IonPage, IonTitle, IonToolbar } from '@ionic/react';
import { checkmark, imageOutline, openOutline } from 'ionicons/icons';
import { Navigate } from 'react-router-dom';

import { formatMoney } from '../lib/money';
import { useStore } from '../lib/store';
import { lastOrder } from '../services';

/** Shopify's variant title for products without options. */
const DEFAULT_VARIANT_TITLE = 'Default Title';

/** The confirmation screen. Without a placed order (for example after a restart) it goes home. */
export function OrderPage() {
  const order = useStore(lastOrder);
  if (!order) return <Navigate to="/home" replace />;

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonTitle>Order confirmed</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        <div className="rl-state">
          <div className="rl-state-icon success">
            <IonIcon icon={checkmark} aria-hidden="true" />
          </div>
          <h2>Thank you for your order!</h2>
          <p>
            {order.label ? `Order ${order.label} is confirmed.` : 'Your order is confirmed.'} A receipt is on its way to
            your email.
          </p>
          <div className="rl-order-card">
            <div className="rl-order-meta">
              <span>
                {order.itemCount} {order.itemCount === 1 ? 'item' : 'items'}
              </span>
              <span>Subtotal {formatMoney(order.subtotal)}</span>
            </div>
            {order.lines.map((line) => (
              <div className="rl-cart-line" key={line.id}>
                <div className="rl-cart-thumb">
                  {line.merchandise.image ? (
                    <img src={line.merchandise.image.url} alt="" />
                  ) : (
                    <div className="rl-placeholder">
                      <IonIcon icon={imageOutline} aria-hidden="true" />
                    </div>
                  )}
                </div>
                <div className="rl-cart-info">
                  <h3>{line.merchandise.product.title}</h3>
                  <p>
                    {line.merchandise.title !== DEFAULT_VARIANT_TITLE && `${line.merchandise.title} · `}Qty{' '}
                    {line.quantity}
                  </p>
                </div>
                <div className="rl-cart-total">{formatMoney(line.total)}</div>
              </div>
            ))}
          </div>
          <IonButton routerLink="/home" routerDirection="root">
            Continue shopping
          </IonButton>
          {order.statusUrl && (
            <IonButton fill="clear" href={order.statusUrl} target="_blank">
              View order status
              <IonIcon slot="end" icon={openOutline} aria-hidden="true" />
            </IonButton>
          )}
        </div>
      </IonContent>
    </IonPage>
  );
}
