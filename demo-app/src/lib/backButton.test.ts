/**
 * Android's back button (backButton.ts), with a fake `@capacitor/app`.
 *
 * Run: npx vitest run src/lib/backButton.test.ts (in demo-app).
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The fake `App` plugin. */
const app = vi.hoisted(() => ({
  addListener: vi.fn(async (_event: string, _fn: (e: { canGoBack: boolean }) => void) => ({ remove: async () => {} })),
  minimizeApp: vi.fn(async () => {}),
}));
/** The platform the fake Capacitor reports. */
const device = vi.hoisted(() => ({ platform: 'android' }));
vi.mock('@capacitor/app', () => ({ App: app }));
vi.mock('@capacitor/core', () => ({ Capacitor: { getPlatform: () => device.platform } }));

import { initBackButton } from './backButton';

/** Takes back every `ionBackButton` listener a test added. */
const added: EventListener[] = [];

/** A press as the app sees it: the plugin's listener, then Ionic's event. Runs the root handler. */
function press(canGoBack: boolean): void {
  app.addListener.mock.calls[0][1]({ canGoBack });
  document.dispatchEvent(
    new CustomEvent('ionBackButton', {
      detail: {
        register: (priority: number, handler: () => void) => {
          // Below the router (0), so it runs after the router has had its turn.
          expect(priority).toBeLessThan(0);
          handler();
        },
      },
    }),
  );
}

beforeEach(() => {
  device.platform = 'android';
  app.addListener.mockClear();
  app.minimizeApp.mockClear();
  const add = document.addEventListener.bind(document);
  vi.spyOn(document, 'addEventListener').mockImplementation((type, fn, options) => {
    if (type === 'ionBackButton') added.push(fn as EventListener);
    add(type, fn, options);
  });
});

afterEach(() => {
  for (const fn of added.splice(0)) document.removeEventListener('ionBackButton', fn);
});

describe('initBackButton', () => {
  it('listens for the back button, without which the plugin tells Ionic nothing', () => {
    initBackButton();

    expect(app.addListener).toHaveBeenCalledWith('backButton', expect.any(Function));
  });

  it('puts the app in the background when there is no screen to go back to', () => {
    initBackButton();

    press(false);

    expect(app.minimizeApp).toHaveBeenCalledTimes(1);
  });

  it('leaves going back a screen to Ionic', () => {
    initBackButton();

    press(true);

    expect(app.minimizeApp).not.toHaveBeenCalled();
  });

  it('waits for the page to load, because Android drops listeners added before that', () => {
    vi.spyOn(document, 'readyState', 'get').mockReturnValue('loading');

    initBackButton();
    expect(app.addListener).not.toHaveBeenCalled();
    window.dispatchEvent(new Event('load'));

    expect(app.addListener).toHaveBeenCalledTimes(1);
  });

  it('does nothing off Android', () => {
    device.platform = 'ios';

    initBackButton();

    expect(app.addListener).not.toHaveBeenCalled();
  });
});
