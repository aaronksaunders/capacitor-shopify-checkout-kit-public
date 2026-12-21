/** The app shell: routes, the "Welcome back" sheet, and the one component that turns checkout outcomes into navigation and messages. */
import { IonApp, IonRouterOutlet, useIonAlert, useIonRouter, useIonToast } from '@ionic/react';
import { IonReactRouter } from '@ionic/react-router';
import { checkmarkCircleOutline } from 'ionicons/icons';
import { useEffect, useMemo } from 'react';
import { Navigate, Route } from 'react-router-dom';

import { WelcomeBack } from './components/account/WelcomeBack';
import { checkPendingOrder, onCheckoutOutcome } from './checkout/checkout';
import { applyEffect } from './checkout/outcomes';
import { followUpPendingOrder } from './checkout/pendingOrder';
import type { PendingOrderDeps } from './checkout/pendingOrder';
import { toastPlacement } from './lib/anchor';
import { TEST_KNOBS_ENABLED } from './lib/settings';
import { AssistantPage } from './pages/AssistantPage';
import { CartPage } from './pages/CartPage';
import { AddressesPage } from './pages/AddressesPage';
import { HomePage } from './pages/HomePage';
import { OrderDetailPage } from './pages/OrderDetailPage';
import { OrderPage } from './pages/OrderPage';
import { OrdersPage } from './pages/OrdersPage';
import { ProductPage } from './pages/ProductPage';
import { SettingsPage } from './pages/SettingsPage';
import { cart, lastOrder, session } from './services';

/**
 * Subscribes to checkout outcomes for as long as the app is mounted; renders nothing. The plugin's
 * listeners themselves were added once by `initCheckout` (main.tsx). The subscription's unsubscribe
 * is the effect cleanup, so StrictMode's double effect leaves exactly one. What each outcome does is
 * decided by `session.handle` and `applyEffect` (unit-tested); this component only supplies the UI.
 *
 * It also follows up on orders whose `checkoutComplete` was lost (pendingOrder.ts): when the app
 * starts, whenever it returns to the foreground, and after checkout closed without an order (checking
 * again after 5 s, since the payment may still have been processing when the sheet closed).
 */
function CheckoutOutcomes() {
  const router = useIonRouter();
  const [presentToast] = useIonToast();
  const [presentAlert] = useIonAlert();

  const pendingOrderDeps = useMemo<PendingOrderDeps>(
    () => ({
      check: checkPendingOrder,
      currentCartId: () => cart.get().cart?.id ?? null,
      clearCart: () => void cart.clear(),
      showRecoveredOrder: () => {
        router.push('/home', 'root', 'replace');
        void presentAlert({
          header: 'Your order was placed',
          message: 'Checkout closed before showing the confirmation. A receipt is on its way to your email.',
          buttons: ['OK'],
        });
      },
      wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    }),
    [router, presentAlert],
  );

  useEffect(() => {
    void followUpPendingOrder(pendingOrderDeps);
    /** Follows up when the app returns to the foreground. */
    const onVisible = () => {
      if (document.visibilityState === 'visible') void followUpPendingOrder(pendingOrderDeps);
    };
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [pendingOrderDeps]);

  useEffect(
    () =>
      onCheckoutOutcome((outcome) =>
        applyEffect(
          session.handle(outcome),
          {
            clearCart: () => void cart.clear(),
            showOrder: (order) => {
              lastOrder.set(order);
              router.push('/order', 'root', 'replace');
            },
            showClosed: () => {
              void presentToast({
                message: 'Checkout closed. Your cart is saved.',
                icon: checkmarkCircleOutline,
                duration: 3000,
                color: 'dark',
                ...toastPlacement(),
              });
              // The buyer may have paid and closed the sheet before the confirmation loaded.
              void followUpPendingOrder(pendingOrderDeps, 5000);
            },
            showFailure: (error, offerSettings) =>
              void presentAlert({
                header: error.title,
                message: error.message,
                buttons: offerSettings
                  ? [
                      { text: 'Not now', role: 'cancel' },
                      { text: 'Open Settings', handler: () => router.push('/settings') },
                    ]
                  : ['OK'],
              }),
          },
          TEST_KNOBS_ENABLED,
        ),
      ),
    [router, presentToast, presentAlert, pendingOrderDeps],
  );
  return null;
}

/** Root component. */
export function App() {
  return (
    <IonApp>
      <IonReactRouter>
        <CheckoutOutcomes />
        <WelcomeBack />
        <IonRouterOutlet>
          <Route path="/home" element={<HomePage />} />
          <Route path="/product/:handle" element={<ProductPage />} />
          <Route path="/cart" element={<CartPage />} />
          <Route path="/order" element={<OrderPage />} />
          <Route path="/addresses" element={<AddressesPage />} />
          <Route path="/orders" element={<OrdersPage />} />
          <Route path="/orders/:id" element={<OrderDetailPage />} />
          <Route path="/settings" element={<SettingsPage />} />
          <Route path="/assistant" element={<AssistantPage />} />
          <Route path="/" element={<Navigate to="/home" replace />} />
        </IonRouterOutlet>
      </IonReactRouter>
    </IonApp>
  );
}
