/**
 * The "Items" list of the order detail screen: the lines (a line with a product ID opens its product
 * page), then the totals block (subtotal, discounts, shipping, tax, refunds) and any note that the list
 * was cut short.
 */
import { IonItem, IonLabel, IonList, IonListHeader, IonNote, IonThumbnail } from '@ionic/react';
import type { CustomerOrderDetail } from 'capacitor-shopify-checkout-kit';

import { discountLabel, formatOrderDate, truncationNotes } from '../../account/orders';
import { formatMoney } from '../../lib/money';

/** Shopify's variant title for products without options. */
const DEFAULT_VARIANT_TITLE = 'Default Title';

/** What the items list needs from the screen. */
export interface OrderItemsProps {
  /** The order to list. */
  order: CustomerOrderDetail;
  /** Why the last product link could not be opened, shown under the lines; `null` for none. */
  linkMessage: string | null;
  /** Called with a line's product ID when the line is tapped. */
  onOpenProduct: (productId: string | undefined) => void;
}

/** The lines and totals of an order. */
export function OrderItems({ order, linkMessage, onOpenProduct }: OrderItemsProps) {
  return (
    <IonList inset>
      <IonListHeader>
        <IonLabel>Items</IonLabel>
      </IonListHeader>
      {order.lineItems.map((line, index) => (
        <IonItem
          key={`${line.title}-${index}`}
          button={Boolean(line.productId)}
          detail={Boolean(line.productId)}
          onClick={line.productId ? () => void onOpenProduct(line.productId) : undefined}
        >
          {line.imageUrl && (
            <IonThumbnail slot="start">
              <img src={line.imageUrl} alt="" />
            </IonThumbnail>
          )}
          <IonLabel className="ion-text-wrap">
            {line.title}
            <p>
              {line.variantTitle &&
                line.variantTitle !== DEFAULT_VARIANT_TITLE &&
                !line.title.endsWith(line.variantTitle) &&
                `${line.variantTitle} · `}
              Qty {line.quantity}
            </p>
          </IonLabel>
          {line.totalDiscount && (
            <IonNote slot="end" color="success">
              −{formatMoney(line.totalDiscount)}
            </IonNote>
          )}
          {line.totalPrice && <IonNote slot="end">{formatMoney(line.totalPrice)}</IonNote>}
        </IonItem>
      ))}
      {linkMessage && (
        <IonItem lines="none">
          <IonNote color="danger" className="ion-text-wrap">
            {linkMessage}
          </IonNote>
        </IonItem>
      )}
      {truncationNotes(order).map((note) => (
        <IonItem key={note} lines="none">
          <IonNote className="ion-text-wrap">{note}</IonNote>
        </IonItem>
      ))}
      {order.subtotal && (
        <IonItem>
          <IonLabel>Subtotal</IonLabel>
          <IonNote slot="end">{formatMoney(order.subtotal)}</IonNote>
        </IonItem>
      )}
      {order.discounts.map((discount) => (
        <IonItem key={`${discount.kind}-${discount.title}`}>
          <IonLabel>{discountLabel(discount)}</IonLabel>
        </IonItem>
      ))}
      {order.shipping && (
        <IonItem>
          <IonLabel className="ion-text-wrap">
            Shipping
            <p>{order.shippingMethod?.title ?? '—'}</p>
          </IonLabel>
          <IonNote slot="end">{formatMoney(order.shipping)}</IonNote>
        </IonItem>
      )}
      {order.tax && (
        <IonItem>
          <IonLabel>Tax</IonLabel>
          <IonNote slot="end">{formatMoney(order.tax)}</IonNote>
        </IonItem>
      )}
      {order.refunds.map((refund) => (
        <IonItem key={refund.id}>
          <IonLabel className="ion-text-wrap">
            Refund
            <p>
              {[refund.returnName, refund.createdAt && formatOrderDate(refund.createdAt)].filter(Boolean).join(' · ')}
            </p>
          </IonLabel>
          <IonNote slot="end">−{formatMoney(refund.amount)}</IonNote>
        </IonItem>
      ))}
      {order.totalRefunded && (
        <IonItem>
          <IonLabel>Total refunded</IonLabel>
          <IonNote slot="end">{formatMoney(order.totalRefunded)}</IonNote>
        </IonItem>
      )}
    </IonList>
  );
}
