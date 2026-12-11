/**
 * Start-up order in main.tsx: the assistant is started only after customer accounts are configured,
 * because `start` discards a signed-in customer's cart if the plugin cannot yet vouch for the session.
 * Everything main.tsx imports that would touch the plugin, the network or the screen is a stub.
 *
 * Run: npx vitest run src/main.test.ts (in demo-app).
 */
import { beforeEach, describe, expect, it, vi } from 'vitest';

/** The calls the tests watch. */
const calls = vi.hoisted(() => ({ initAccount: vi.fn(), start: vi.fn(), render: vi.fn(), initBackButton: vi.fn() }));

vi.mock('./lib/backButton', () => ({ initBackButton: calls.initBackButton }));
vi.mock('./account/account', () => ({ initAccount: calls.initAccount }));
vi.mock('./assistant/setup', () => ({ assistant: { start: calls.start } }));
vi.mock('./checkout/checkout', () => ({ initCheckout: () => Promise.resolve() }));
vi.mock('./services', () => ({
  cart: { restore: () => Promise.resolve() },
  settings: { load: () => Promise.resolve() },
}));
vi.mock('./App', () => ({ App: () => null }));
vi.mock('@ionic/react', () => ({ setupIonicReact: () => {} }));
vi.mock('@capacitor/splash-screen', () => ({ SplashScreen: { hide: () => Promise.resolve() } }));
vi.mock('react-dom/client', () => ({ createRoot: () => ({ render: calls.render }) }));

/** Lets every pending promise callback run. */
const flush = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 0));

/** Runs main.tsx from the top. */
async function launch(): Promise<void> {
  await import('./main');
  await flush();
}

beforeEach(() => {
  vi.resetModules();
  calls.initAccount.mockReset();
  calls.start.mockReset().mockResolvedValue(undefined);
  calls.render.mockReset();
  calls.initBackButton.mockReset();
});

describe('app start-up', () => {
  it("handles Android's back button", async () => {
    calls.initAccount.mockResolvedValue(undefined);

    await launch();

    expect(calls.initBackButton).toHaveBeenCalledTimes(1);
  });

  it('starts the assistant only once customer accounts are configured, without delaying the first render', async () => {
    let configured!: () => void;
    calls.initAccount.mockReturnValue(new Promise<void>((resolve) => (configured = resolve)));

    await launch();

    expect(calls.render).toHaveBeenCalledTimes(1);
    expect(calls.start).not.toHaveBeenCalled();
    configured();
    await flush();
    expect(calls.start).toHaveBeenCalledTimes(1);
  });

  it('starts the assistant also when customer account setup fails', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {});
    calls.initAccount.mockRejectedValue(new Error('no bridge'));

    await launch();

    expect(calls.start).toHaveBeenCalledTimes(1);
  });
});
