/**
 * Android's back button. `@capacitor/app` passes a press on to the page only while the page has a
 * `backButton` listener; Ionic then closes an open alert or goes back a screen. On the first screen,
 * where there is nowhere to go back to, the app moves to the background, as Android apps do.
 */
import { App } from '@capacitor/app';
import { Capacitor } from '@capacitor/core';

/** Ionic's `ionBackButton` event. Handlers run from the highest priority down; the router's is 0. */
export type BackButtonEvent = CustomEvent<{
  register: (priority: number, handler: (processNextHandler: () => void) => void) => void;
}>;

/** Sets up the back button. Does nothing off Android. Call once. */
export function initBackButton(): void {
  if (Capacitor.getPlatform() !== 'android') return;
  /** Whether the web view had somewhere to go back to at the last press. */
  let canGoBack = true;
  document.addEventListener('ionBackButton', (event) => {
    (event as BackButtonEvent).detail.register(-1, () => {
      if (!canGoBack) void App.minimizeApp();
    });
  });
  /** Adds the listener that makes the plugin report presses. */
  const listen = (): void => {
    void App.addListener('backButton', (press) => {
      canGoBack = press.canGoBack;
    });
  };
  // Android drops listeners added before the page has loaded.
  if (document.readyState === 'complete') listen();
  else window.addEventListener('load', listen, { once: true });
}
