/**
 * One order of the signed-in customer: status, shipments with a "Track package" link, the lines, the
 * totals and the shipping address. A line whose product still exists opens its product page (the line carries
 * the product ID, the Storefront API turns it into the handle); a deleted product says so instead.
 * Also shows the confirmation number, why a cancelled order was cancelled, discounts, refunds, the shipping
 * method, payment status (no card details: the API has none), each shipment's carrier timeline, a note when
 * items or shipments were cut short, and whether something can still be returned. The order is read from the route's GID by `loadOrder`
 * (account/orders.ts). Opened from the Orders screen, whose search box also goes straight here.
 *
 * This file holds the route, loading and the product link; the sections are components in
 * `components/order/` (shipments, items and totals, payment and returns, addresses).
 */
import {
  IonBackButton,
  IonButtons,
  IonContent,
  IonHeader,
  IonItem,
  IonLabel,
  IonList,
  IonNote,
  IonPage,
  IonSpinner,
  IonTitle,
  IonToolbar,
  useIonRouter,
} from '@ionic/react';
import { receiptOutline } from 'ionicons/icons';
import { useState } from 'react';
import { useParams } from 'react-router-dom';

import { customerScope, customerSession } from '../account/account';
import {
  cancelReasonLabel,
  describeOrdersError,
  formatOrderDate,
  loadOrder,
  orderStatusLabel,
} from '../account/orders';
import { OrderAddresses } from '../components/order/OrderAddresses';
import { OrderItems } from '../components/order/OrderItems';
import { OrderPaymentAndReturns } from '../components/order/OrderPaymentAndReturns';
import { OrderShipments } from '../components/order/OrderShipments';
import { StateMessage } from '../components/StateMessage';
import { formatMoney } from '../lib/money';
import { useStore } from '../lib/store';
import { useAsync } from '../lib/useAsync';
import { productPathForOrderLine } from '../services';

/** The order detail screen. */
export function OrderDetailPage() {
  const { id = '' } = useParams();
  const orderId = decodeURIComponent(id);
  // Keyed on who is signed in as well as on the order: Ionic keeps this screen mounted under later ones, so
  // without the scope customer A's order would stay on screen after A signs out.
  const scope = customerScope(useStore(customerSession));
  const signedIn = scope !== 'signed-out';
  const { data: loaded, error, loading, reload } = useAsync(() => loadOrder(orderId), `${scope}:${orderId}`);
  const order = signedIn ? loaded : undefined;
  const problem = signedIn && error ? describeOrdersError(error) : null;
  const router = useIonRouter();
  const [linkMessage, setLinkMessage] = useState<string | null>(null);

  /** Opens the product an order line was bought from, or says why it cannot be opened. */
  const openProduct = async (productId: string | undefined) => {
    setLinkMessage(null);
    try {
      const path = await productPathForOrderLine(productId);
      if (path) router.push(path);
      else setLinkMessage('This product is no longer available in the shop.');
    } catch (caught) {
      console.warn('product lookup failed', (caught as { kind?: string }).kind);
      setLinkMessage("Couldn't open the product. Check your connection and try again.");
    }
  };

  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/orders" />
          </IonButtons>
          <IonTitle>{order?.name ?? 'Order'}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>
        {!signedIn && (
          <StateMessage
            icon={receiptOutline}
            title="Sign in to see this order"
            message="Sign in from Settings to see your order history."
            actionLabel="Open Settings"
            routerLink="/settings"
          />
        )}
        {signedIn && loading && (
          <div className="ion-text-center ion-padding">
            <IonSpinner aria-label="Loading order" />
          </div>
        )}
        {problem && !order && (
          <StateMessage
            icon={receiptOutline}
            tone="error"
            title={problem.title}
            message={problem.message}
            actionLabel="Try again"
            onAction={() => void reload()}
          />
        )}
        {order && (
          <>
            <IonList inset>
              <IonItem>
                <IonLabel>
                  {orderStatusLabel(order.status)}
                  <p>Placed {formatOrderDate(order.processedAt)}</p>
                  {order.confirmationNumber && <p>Confirmation {order.confirmationNumber}</p>}
                  {order.cancelReason && <p>{cancelReasonLabel(order.cancelReason)}</p>}
                  {order.edited && <p>This order was edited after it was placed.</p>}
                </IonLabel>
                <IonNote slot="end">{formatMoney(order.total)}</IonNote>
              </IonItem>
              <IonItem button detail href={order.statusPageUrl} target="_blank" rel="noreferrer">
                <IonLabel>Order status page</IonLabel>
              </IonItem>
            </IonList>

            <OrderShipments shipments={order.fulfillments} />
            <OrderItems
              order={order}
              linkMessage={linkMessage}
              onOpenProduct={(productId) => void openProduct(productId)}
            />
            <OrderPaymentAndReturns order={order} />
            <OrderAddresses shipping={order.shippingAddress} billing={order.billingAddress} />
          </>
        )}
      </IonContent>
    </IonPage>
  );
}
