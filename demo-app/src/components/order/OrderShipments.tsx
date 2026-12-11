/**
 * The "Shipments" list of the order detail screen: each shipment's status, carrier and tracking number,
 * pick-up note, expected delivery, the carrier's event timeline and a "Track package" link.
 */
import { IonButton, IonItem, IonLabel, IonList, IonListHeader } from '@ionic/react';
import type { OrderFulfillment } from 'capacitor-shopify-checkout-kit';

import { eventLabel, formatOrderDate, shipmentStatusLabel } from '../../account/orders';

/** Renders nothing when the order has no shipments. */
export function OrderShipments({ shipments }: { shipments: OrderFulfillment[] }) {
  return (
    <>
      {shipments.length > 0 && (
        <IonList inset>
          <IonListHeader>
            <IonLabel>Shipments</IonLabel>
          </IonListHeader>
          {shipments.map((shipment) => (
            <IonItem key={shipment.id}>
              <IonLabel className="ion-text-wrap">
                {shipmentStatusLabel(shipment.status)}
                {shipment.carrier && (
                  <p>
                    {shipment.carrier}
                    {shipment.trackingNumber ? ` · ${shipment.trackingNumber}` : ''}
                  </p>
                )}
                {shipment.isPickedUp && <p>Picked up in store</p>}
                {shipment.estimatedDeliveryAt && shipment.status !== 'delivered' && (
                  <p>Expected {formatOrderDate(shipment.estimatedDeliveryAt)}</p>
                )}
                {shipment.events.map((event) => (
                  <p key={`${event.status}-${event.happenedAt}`}>
                    {formatOrderDate(event.happenedAt)} · {eventLabel(event.status)}
                  </p>
                ))}
              </IonLabel>
              {shipment.trackingUrl && (
                <IonButton slot="end" fill="clear" href={shipment.trackingUrl} target="_blank" rel="noreferrer">
                  Track package
                </IonButton>
              )}
            </IonItem>
          ))}
        </IonList>
      )}
    </>
  );
}
