/**
 * The "Ships to" and "Billing address" lists of the order detail screen. Each renders only when the
 * order has that address.
 */
import { IonItem, IonLabel, IonList, IonListHeader } from '@ionic/react';
import type { CustomerOrderAddress } from 'capacitor-shopify-checkout-kit';

import { addressLines } from '../../account/profile';

/** One titled list holding an address's lines. */
function AddressList({ title, address }: { title: string; address: CustomerOrderAddress }) {
  return (
    <IonList inset>
      <IonListHeader>
        <IonLabel>{title}</IonLabel>
      </IonListHeader>
      <IonItem>
        <IonLabel className="ion-text-wrap">
          {addressLines(address).map((text) => (
            <p key={text}>{text}</p>
          ))}
        </IonLabel>
      </IonItem>
    </IonList>
  );
}

/** The shipping and billing addresses of an order; either may be missing. */
export function OrderAddresses({
  shipping,
  billing,
}: {
  shipping?: CustomerOrderAddress;
  billing?: CustomerOrderAddress;
}) {
  return (
    <>
      {shipping && <AddressList title="Ships to" address={shipping} />}
      {billing && <AddressList title="Billing address" address={billing} />}
    </>
  );
}
