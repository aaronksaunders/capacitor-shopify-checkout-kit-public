/**
 * Cart: lines with quantity steppers, the subtotal and the Checkout button that opens the native
 * Shopify checkout sheet through the plugin. Checkout is preloaded when this screen appears and after
 * changes made on it (see `checkout/flow.ts`), so the sheet usually opens with the page loaded.
 */
import {
  IonBackButton,
  IonButton,
  IonButtons,
  IonContent,
  IonFooter,
  IonHeader,
  IonIcon,
  IonPage,
  IonSkeletonText,
  IonSpinner,
  IonTitle,
  IonToolbar,
  useIonAlert,
  useIonToast,
  useIonViewDidLeave,
  useIonViewWillEnter,
} from '@ionic/react';
import { alertCircleOutline, bagHandleOutline, imageOutline, lockClosed } from 'ionicons/icons';
import { useEffect, useState } from 'react';

import { toastPlacement } from '../lib/anchor';
import { describeError } from '../lib/errors';
import { formatMoney } from '../lib/money';
import { useStore } from '../lib/store';
import type { CartLine } from '../lib/storefront';
import { cart, setCartVisible, startCheckout } from '../services';
import { QuantityStepper } from '../components/QuantityStepper';
import { StateMessage } from '../components/StateMessage';

/** Shopify's variant title for products without options; not worth showing. */
const DEFAULT_VARIANT_TITLE = 'Default Title';

/** One cart line with its stepper. − on a single item removes the line. */
function CartLineRow({
  line,
  busy,
  onChange,
}: {
  line: CartLine;
  busy: boolean;
  onChange: (quantity: number) => void;
}) {
  const { merchandise } = line;
  const name = merchandise.product.title;
  return (
    <div className="rl-cart-line">
      <div className="rl-cart-thumb">
        {merchandise.image ? (
          <img src={merchandise.image.url} alt="" />
        ) : (
          <div className="rl-placeholder">
            <IonIcon icon={imageOutline} aria-hidden="true" />
          </div>
        )}
      </div>
      <div className="rl-cart-info">
        <h3>{name}</h3>
        <p>
          {merchandise.title !== DEFAULT_VARIANT_TITLE && `${merchandise.title} · `}
          {formatMoney(merchandise.price)}
        </p>
        <QuantityStepper name={name} quantity={line.quantity} busy={busy} onChange={onChange} />
      </div>
      <div className="rl-cart-total">{formatMoney(line.total)}</div>
    </div>
  );
}

/** Skeleton lines while the saved cart is fetched at start-up. */
function CartSkeleton() {
  return (
    <div aria-busy="true" aria-label="Loading cart">
      {[0, 1].map((key) => (
        <div className="rl-cart-line" key={key}>
          <IonSkeletonText animated style={{ width: 76, height: 76, borderRadius: 10, margin: 0 }} />
          <div>
            <IonSkeletonText animated style={{ width: '80%' }} />
            <IonSkeletonText animated style={{ width: '40%' }} />
          </div>
          <span />
        </div>
      ))}
    </div>
  );
}

/** The cart screen. */
export function CartPage() {
  const state = useStore(cart);
  const [opening, setOpening] = useState(false);
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();
  const current = state.cart;

  // Checkout is preloaded while this screen shows: the buyer is likely to check out soon (flow.ts).
  useIonViewWillEnter(() => setCartVisible(true));
  useIonViewDidLeave(() => setCartVisible(false));

  // Cart errors (a failed quantity change, an offline restore) are shown once, as a toast.
  useEffect(() => {
    if (!state.error) return;
    const friendly = describeError(state.error);
    cart.clearError();
    void presentToast({
      header: friendly.title,
      message: friendly.message,
      icon: alertCircleOutline,
      color: 'danger',
      duration: 3500,
      ...toastPlacement(),
    });
  }, [state.error, presentToast]);

  /** Opens the native checkout; outcomes come back through `CheckoutOutcomes` in App.tsx. */
  async function checkout() {
    setOpening(true);
    try {
      const problem = await startCheckout();
      if (problem) void presentAlert({ header: problem.title, message: problem.message, buttons: ['OK'] });
    } finally {
      setOpening(false);
    }
  }

  /** Applies a stepper change; a failure is reported through `state.error`. */
  function change(line: CartLine, quantity: number) {
    cart.setQuantity(line.id, quantity).catch(() => undefined);
  }

  let body;
  if (state.status === 'restoring') {
    body = <CartSkeleton />;
  } else if (!current || current.lines.length === 0) {
    body = (
      <StateMessage
        icon={bagHandleOutline}
        title="Your cart is empty"
        message="Find a board you love and it will wait for you here."
        actionLabel="Start shopping"
        routerLink="/home"
      />
    );
  } else {
    body = current.lines.map((line) => (
      <CartLineRow
        key={line.id}
        line={line}
        busy={state.updatingLineIds.includes(line.id)}
        onChange={(quantity) => change(line, quantity)}
      />
    ));
  }

  const hasItems = !!current && current.lines.length > 0;
  return (
    <IonPage>
      <IonHeader>
        <IonToolbar>
          <IonButtons slot="start">
            <IonBackButton defaultHref="/home" text="" aria-label="Back" />
          </IonButtons>
          <IonTitle>{hasItems ? `Cart (${current.totalQuantity})` : 'Cart'}</IonTitle>
        </IonToolbar>
      </IonHeader>
      <IonContent>{body}</IonContent>
      {hasItems && (
        <IonFooter>
          <IonToolbar className="rl-checkout-bar">
            <div className="rl-summary-row">
              <span>Subtotal</span>
              <strong aria-label={`Subtotal ${formatMoney(current.subtotal)}`}>{formatMoney(current.subtotal)}</strong>
            </div>
            <p className="rl-summary-note">Shipping and taxes are calculated at checkout.</p>
            {/* Not labelled just "Checkout": that is the native sheet's title, which the Maestro flow waits for. */}
            <IonButton
              expand="block"
              disabled={opening}
              onClick={() => void checkout()}
              aria-label="Check out securely"
            >
              {opening ? (
                <IonSpinner name="crescent" />
              ) : (
                <>
                  <IonIcon slot="start" icon={lockClosed} aria-hidden="true" />
                  Check out
                </>
              )}
            </IonButton>
            <div className="rl-secure-note">Secure checkout by Shopify</div>
          </IonToolbar>
        </IonFooter>
      )}
    </IonPage>
  );
}
