/**
 * The "Payment" list and the return hint of the order detail screen. The payment list shows status, paid
 * and still-to-pay amounts only: the Customer Account API has no card details.
 */
import { IonItem, IonLabel, IonList, IonListHeader, IonNote } from '@ionic/react';
import type { CustomerOrderDetail } from 'capacitor-shopify-checkout-kit';

import { paymentStatusLabel } from '../../account/orders';
import { formatMoney } from '../../lib/money';

/** The order's payment summary and, when something can still be returned, a note on how to start a return. */
export function OrderPaymentAndReturns({ order }: { order: CustomerOrderDetail }) {
  return (
    <>
      {order.payment && (
        <IonList inset>
          <IonListHeader>
            <IonLabel>Payment</IonLabel>
          </IonListHeader>
          <IonItem>
            <IonLabel>{paymentStatusLabel(order.payment.status) || 'Status'}</IonLabel>
          </IonItem>
          <IonItem>
            <IonLabel>Amount paid</IonLabel>
            <IonNote slot="end">{formatMoney(order.payment.paid)}</IonNote>
          </IonItem>
          {Number(order.payment.outstanding.amount) > 0 && (
            <IonItem>
              <IonLabel>Still to pay</IonLabel>
              <IonNote slot="end">{formatMoney(order.payment.outstanding)}</IonNote>
            </IonItem>
          )}
        </IonList>
      )}

      {order.returnable && (
        <IonList inset>
          <IonItem lines="none">
            <IonNote className="ion-text-wrap">
              Items from this order can be returned. Start a return from the order status page.
            </IonNote>
          </IonItem>
        </IonList>
      )}
    </>
  );
}
