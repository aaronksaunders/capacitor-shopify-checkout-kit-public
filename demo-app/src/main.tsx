/**
 * Entry point. Order matters:
 *
 * 1. `initCheckout()` is called before React renders, not inside a component, so the plugin is
 *    configured and its listeners are added exactly once. It waits for the window `load` event
 *    itself (Android drops listeners added earlier); it is not awaited, so the first render is not
 *    held up.
 * 2. Saved settings, the saved cart and a saved customer sign-in (`initAccount`, iOS and Android
 *    only) are restored in the background. The assistant, when set up (assistant/setup.ts), is
 *    started only once `initAccount` has configured customer accounts: `start` forgets a signed-in
 *    customer's cart if the plugin cannot yet say that they are signed in. If that setup fails the
 *    assistant is started anyway, and such a cart is then forgotten. Nothing is awaited here.
 * 3. The splash screen hides as soon as React has rendered the first frame, so the home screen's
 *    loading skeleton (not a frozen splash) covers the wait for the first products.
 */
import { Capacitor } from '@capacitor/core';
import { SplashScreen } from '@capacitor/splash-screen';
import { setupIonicReact } from '@ionic/react';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';

import '@ionic/react/css/core.css';
import '@ionic/react/css/normalize.css';
import '@ionic/react/css/structure.css';
import '@ionic/react/css/typography.css';
import '@ionic/react/css/text-alignment.css';
import '@ionic/react/css/palettes/dark.system.css';
import './theme/variables.css';
import './theme/app.css';
import 'capacitor-shopify-assistant/react/styles.css';
import './theme/assistant-chat.css';

import { App } from './App';
import { initAccount } from './account/account';
import { assistant } from './assistant/setup';
import { initCheckout } from './checkout/checkout';
import { initBackButton } from './lib/backButton';
import { cart, settings } from './services';

setupIonicReact();
initBackButton();

initCheckout().catch((error) => console.error('Checkout Kit setup failed', error));
void settings.load();
void cart.restore();
initAccount()
  .catch((error) => console.error('Customer account setup failed', error))
  .then(() => assistant?.start())
  .catch((error) => console.error('Assistant setup failed', error));

/** Hides the native splash once; later calls do nothing. */
let splashHidden = false;
/** Hides the splash screen once the first frame (the skeleton grid) is on screen. */
function hideSplash(): void {
  if (splashHidden || !Capacitor.isNativePlatform()) return;
  splashHidden = true;
  void SplashScreen.hide();
}
createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
// Two animation frames: the first lets React commit, the second runs after the browser has painted it.
requestAnimationFrame(() => requestAnimationFrame(hideSplash));
