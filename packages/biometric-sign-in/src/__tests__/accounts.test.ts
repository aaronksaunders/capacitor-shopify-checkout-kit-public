// The account state machine of src/biometric-sign-in.ts: start-up, every transition between
// `signedIn`, `biometricSignIn`, `signedOut` and `unavailable`, the biometric prompt and the session
// check, "Not you?", a customer switch, `expired`, listeners and `customerRead`. The native modules
// are fakes.ts.
//
//   npx vitest run src/__tests__/accounts.test.ts   (in packages/biometric-sign-in)
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { createBiometricSignIn } from '../index.js';
import type { AccountState } from '../index.js';
import { ACCOUNTS, ANA, BO, KEY, STARTED_KEY, pluginError, settle, setup, started } from './fakes.js';

/** The `kind` of each recorded state. */
const kinds = (states: AccountState[]) => states.map((state) => state.kind);

beforeEach(() => {
  vi.useFakeTimers();
  vi.spyOn(console, 'warn').mockImplementation(() => undefined);
  vi.spyOn(console, 'error').mockImplementation(() => undefined);
});

afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('start-up', () => {
  it('is unavailable until started', async () => {
    const { accounts } = setup({ session: ANA });
    expect(await accounts.accountState()).toEqual({ kind: 'unavailable' });
    expect(accounts.isSignedIn()).toBe(false);
  });

  it.each([
    ['no session', {}, 'signedOut'],
    ['a session', { session: ANA }, 'signedIn'],
    ['a session and biometric sign-in', { session: ANA, biometricFor: ANA }, 'biometricSignIn'],
    ["a session and another customer's preference", { session: ANA, biometricFor: BO }, 'signedIn'],
  ] as const)('with %s is %s', async (_name, given, kind) => {
    const { accounts, states } = await started(given);
    expect(kinds(states)).toEqual([kind]);
    expect(accounts.isSignedIn()).toBe(kind === 'signedIn');
  });

  it('passes the settings to the plugin', async () => {
    const { plugin } = await started();
    expect(plugin.configureCustomerAccounts).toHaveBeenCalledWith(ACCOUNTS);
  });

  it.each([
    ['shopId', { shopId: 'abc' }],
    ['clientId', { clientId: ' ' }],
    ['storeDomain', { storeDomain: '{your-store}.myshopify.com' }],
    ['storeDomain', { storeDomain: 'https://shop.myshopify.com' }],
    ['storeDomain', { storeDomain: 'shop' }],
    ['storeDomain', { storeDomain: 'shop.example.com' }],
    ['storeDomain', { storeDomain: 'shop.myshopify.com.evil.com' }],
    ['storefrontAccessToken', { storefrontAccessToken: undefined as never }],
    ['apiVersion', { apiVersion: '2026-1' }],
    ['apiVersion', { apiVersion: '2026-13' }],
    ['apiVersion', { apiVersion: 'latest' }],
    ['apiVersion', { apiVersion: '2026-10/../../x' }],
  ])('rejects a bad %s before adding listeners, showing unavailable', async (name, bad) => {
    const { accounts, plugin, app, onChange, states } = setup({
      options: { customerAccounts: { ...ACCOUNTS, ...bad } },
    });
    await expect(accounts.startAccounts(onChange)).rejects.toMatchObject({
      code: 'INVALID_OPTIONS',
      message: expect.stringContaining(`${name} `),
    });
    expect(kinds(states)).toEqual(['unavailable']);
    expect(plugin.count() + app.count()).toBe(0);
    expect(plugin.configureCustomerAccounts).not.toHaveBeenCalled();
    const retry = vi.fn();
    await expect(accounts.startAccounts(retry)).rejects.toMatchObject({ code: 'INVALID_OPTIONS' });
    expect(retry).toHaveBeenCalledOnce();
  });

  it.each(['2026-07', ' unstable ', '', undefined])('accepts apiVersion %o', async (apiVersion) => {
    const { accounts } = setup({ options: { customerAccounts: { ...ACCOUNTS, apiVersion } } });
    expect(await accounts.startAccounts()).toEqual({ kind: 'signedOut' });
  });

  it('names every bad value, also when there are no settings at all', async () => {
    const { accounts } = setup({ options: { customerAccounts: undefined as never } });
    await expect(accounts.startAccounts()).rejects.toThrow(/shopId.*clientId.*storeDomain.*storefrontAccessToken/);
  });

  it('is unavailable when configuring rejects', async () => {
    const { accounts, plugin, onChange, states } = setup();
    plugin.configureCustomerAccounts.mockRejectedValueOnce(pluginError('UNIMPLEMENTED'));
    expect(await accounts.startAccounts(onChange)).toEqual({ kind: 'unavailable' });
    expect(kinds(states)).toEqual(['unavailable']);
    expect(console.warn).toHaveBeenCalledWith('Customer accounts are unavailable: UNIMPLEMENTED');
  });

  it('adds listeners once, and calls a second onChange with the current state', async () => {
    const { accounts, plugin, app } = await started({ session: ANA });
    const listeners = plugin.count() + app.count();
    const second = vi.fn();
    expect(await accounts.startAccounts(second)).toMatchObject({ kind: 'signedIn' });
    expect(second).toHaveBeenCalledOnce();
    expect(plugin.count() + app.count()).toBe(listeners);
  });

  it('stop removes every listener, and it can start again', async () => {
    const { accounts, plugin, app } = await started();
    await accounts.stop();
    expect(plugin.count() + app.count()).toBe(0);
    await accounts.startAccounts();
    expect(plugin.count() + app.count()).toBe(4);
  });

  it('adds nothing when stopped while starting', async () => {
    const { accounts, plugin, app } = setup();
    const starting = accounts.startAccounts();
    await accounts.stop();
    await starting;
    expect(plugin.count() + app.count()).toBe(0);
    expect(plugin.configureCustomerAccounts).not.toHaveBeenCalled();
  });

  it('can be retried after a listener could not be added', async () => {
    const { accounts, app } = setup();
    app.addListener.mockRejectedValueOnce(new Error('no bridge'));
    await expect(accounts.startAccounts()).rejects.toThrow('no bridge');
    await expect(accounts.startAccounts()).resolves.toEqual({ kind: 'signedOut' });
  });

  it('refuses a sign-out time that is not positive', () => {
    expect(() => createBiometricSignIn({ customerAccounts: ACCOUNTS, signOutAfterAwayMs: 0 })).toThrow(
      'signOutAfterAwayMs',
    );
  });

  it('treats unreadable stored data as biometric sign-in off', async () => {
    const { accounts, preferences, onChange, states } = setup({ session: ANA });
    preferences.values.set(KEY, 'not json');
    await accounts.startAccounts(onChange);
    expect(kinds(states)).toEqual(['signedIn']);
  });

  it('ends a session left by an earlier installation, once', async () => {
    const { accounts, plugin, preferences, states } = await started({ session: ANA, firstStart: true });
    expect(plugin.signOutCustomer).toHaveBeenCalledOnce();
    expect(kinds(states)).toEqual(['signedOut']);
    expect(accounts.isSignedIn()).toBe(false);
    expect(preferences.values.get(STARTED_KEY)).toBe('1');
    // The next start of the same installation keeps whoever signed in since.
    await accounts.signInWithEmail();
    await accounts.stop();
    expect(await accounts.startAccounts()).toMatchObject({ kind: 'signedIn' });
    expect(plugin.signOutCustomer).toHaveBeenCalledOnce();
  });

  it('marks a first start without a session, and signs nobody out', async () => {
    const { plugin, preferences, states } = await started({ firstStart: true });
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
    expect(preferences.values.get(STARTED_KEY)).toBe('1');
    expect(kinds(states)).toEqual(['signedOut']);
  });

  it('stays signed out and tries again when that session cannot be ended', async () => {
    const { accounts, plugin, preferences, onChange, states } = setup({ session: ANA, firstStart: true });
    plugin.signOutCustomer.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));
    await accounts.startAccounts(onChange);
    expect(kinds(states)).toEqual(['signedOut']);
    expect(accounts.isSignedIn()).toBe(false);
    expect(preferences.values.has(STARTED_KEY)).toBe(false);
    await accounts.stop();
    expect(await accounts.startAccounts()).toEqual({ kind: 'signedOut' });
    expect(plugin.signOutCustomer).toHaveBeenCalledTimes(2);
    expect(preferences.values.get(STARTED_KEY)).toBe('1');
  });

  it('works with the real modules as defaults', () => {
    expect(createBiometricSignIn({ customerAccounts: ACCOUNTS }).isSignedIn()).toBe(false);
  });
});

describe('biometric label', () => {
  it.each([
    [1, 'Touch ID'],
    [2, 'Face ID'],
    [3, 'fingerprint'],
    [4, 'face unlock'],
    [6, 'biometrics'],
  ])('names type %i %s', async (biometryType, label) => {
    const { accounts, biometric } = setup();
    biometric.isAvailable.mockResolvedValueOnce({ isAvailable: true, biometryType } as never);
    expect(await accounts.biometricLabel()).toBe(label);
  });

  it('is null when nothing is enrolled, also in the state when the plugin rejects', async () => {
    const { accounts, biometric } = await started({ session: ANA, biometricFor: ANA });
    biometric.isAvailable.mockResolvedValueOnce({ isAvailable: false, biometryType: 0 } as never);
    expect(await accounts.biometricLabel()).toBeNull();
    biometric.isAvailable.mockRejectedValueOnce(new Error('no'));
    expect(await accounts.accountState()).toEqual({ kind: 'biometricSignIn', biometry: null });
  });
});

describe('sign in with email', () => {
  it('goes from signedOut to signedIn, told once', async () => {
    const { accounts, states, plugin } = await started();
    expect(await accounts.signInWithEmail({ locale: 'fr' })).toMatchObject({ kind: 'signedIn', biometry: 'Face ID' });
    await settle();
    expect(kinds(states)).toEqual(['signedOut', 'signedIn']);
    expect(plugin.signInCustomer).toHaveBeenCalledWith({ loginHint: undefined, locale: 'fr' });
  });

  it('prefills the email and keeps the preference for the same customer', async () => {
    const { accounts, plugin, preferences } = await started({ biometricFor: ANA });
    expect(await accounts.signInWithEmail()).toMatchObject({ kind: 'signedIn', biometricSignInOn: true });
    expect(plugin.signInCustomer).toHaveBeenCalledWith({ loginHint: ANA.email });
    expect(preferences.values.has(KEY)).toBe(true);
  });

  it('turns biometric sign-in off and clears the preload when someone else signs in', async () => {
    const { accounts, plugin, preferences, changes } = await started({ session: ANA, biometricFor: ANA });
    plugin.nextSignIn(BO);
    const state = await accounts.signInWithEmail();
    expect(state).toMatchObject({ kind: 'signedIn', biometricSignInOn: false });
    expect(preferences.values.has(KEY)).toBe(false);
    expect(plugin.clearPreload).toHaveBeenCalled();
    expect(changes.at(-1)).toEqual({ customerChanged: false });
  });

  it('reports a switch between two signed-in customers as a changed customer', async () => {
    const { accounts, plugin, states, changes } = await started({ session: ANA });
    plugin.nextSignIn(BO);
    await accounts.signInWithEmail();
    await settle();
    expect(kinds(states)).toEqual(['signedIn', 'signedIn']);
    expect(changes.map((change) => change.customerChanged)).toEqual([false, true]);
  });

  it('uses the embedded page instead of the system browser while a biometric customer is saved', async () => {
    const { accounts, plugin } = await started({ session: ANA, biometricFor: ANA });
    await accounts.signInWithEmail({ presentation: 'system' });
    expect(plugin.signInCustomer).toHaveBeenCalledWith({ loginHint: ANA.email, presentation: 'embedded' });
    const other = await started();
    await other.accounts.signInWithEmail({ presentation: 'system' });
    expect(other.plugin.signInCustomer).toHaveBeenCalledWith({ loginHint: undefined, presentation: 'system' });
  });

  it('changes nothing when the customer closes the page', async () => {
    const { accounts, plugin, states } = await started();
    plugin.signInCustomer.mockRejectedValueOnce(pluginError('SIGN_IN_CANCELLED'));
    await expect(accounts.signInWithEmail()).rejects.toMatchObject({ code: 'SIGN_IN_CANCELLED' });
    expect(kinds(states)).toEqual(['signedOut']);
  });
});

describe('turning biometric sign-in on and off', () => {
  it('saves the customer after one prompt, and removes it', async () => {
    const { accounts, biometric, preferences } = await started({
      session: ANA,
      options: { prompts: { enable: { reason: 'Why' } } },
    });
    expect(await accounts.enableBiometricSignIn()).toMatchObject({ biometricSignInOn: true });
    expect(biometric.verifyIdentity).toHaveBeenCalledWith({
      reason: 'Why',
      title: 'Turn on biometric sign-in',
      useFallback: false,
      maxAttempts: 3,
    });
    expect(JSON.parse(preferences.values.get(KEY)!)).toEqual({ id: ANA.id, email: ANA.email });
    expect(await accounts.disableBiometricSignIn()).toMatchObject({ biometricSignInOn: false });
    expect(preferences.values.has(KEY)).toBe(false);
  });

  it('does nothing when signed out of the app', async () => {
    const { accounts, biometric, preferences } = await started({ session: ANA, biometricFor: ANA });
    expect(await accounts.enableBiometricSignIn()).toMatchObject({ kind: 'biometricSignIn' });
    expect(await accounts.disableBiometricSignIn()).toMatchObject({ kind: 'biometricSignIn' });
    expect(biometric.verifyIdentity).not.toHaveBeenCalled();
    expect(preferences.values.has(KEY)).toBe(true);
  });

  it('stays off when the prompt fails or nothing is enrolled', async () => {
    const { accounts, biometric, preferences } = await started({ session: ANA });
    biometric.verifyIdentity.mockRejectedValueOnce(pluginError('16'));
    expect(await accounts.enableBiometricSignIn()).toMatchObject({ biometricSignInOn: false });
    biometric.isAvailable.mockResolvedValueOnce({ isAvailable: false, biometryType: 0 } as never);
    await accounts.enableBiometricSignIn();
    expect(preferences.values.has(KEY)).toBe(false);
  });

  it('stays off when the session expires during the prompt', async () => {
    const { accounts, biometric, plugin, preferences } = await started({ session: ANA });
    biometric.verifyIdentity.mockImplementationOnce(async () => plugin.expire());
    expect(await accounts.enableBiometricSignIn()).toEqual({ kind: 'signedOut' });
    expect(preferences.values.has(KEY)).toBe(false);
  });
});

describe('sign in with biometrics', () => {
  const given = { session: ANA, biometricFor: ANA };

  it('goes from biometricSignIn to signedIn after checking the session', async () => {
    const { accounts, plugin, states } = await started(given);
    expect(await accounts.signInWithBiometrics()).toBe('signedIn');
    expect(plugin.getCustomerProfile).toHaveBeenCalledOnce();
    expect(kinds(states)).toEqual(['biometricSignIn', 'signedIn']);
    expect(accounts.isSignedIn()).toBe(true);
  });

  it.each(['11', '15', '16'])('resolves cancelled for code %s and stays', async (code) => {
    const { accounts, biometric, states } = await started(given);
    biometric.verifyIdentity.mockRejectedValueOnce(pluginError(code));
    expect(await accounts.signInWithBiometrics()).toBe('cancelled');
    expect(kinds(states)).toEqual(['biometricSignIn']);
  });

  it('resolves failed for any other error', async () => {
    const { accounts, biometric } = await started(given);
    biometric.verifyIdentity.mockRejectedValueOnce(pluginError('10'));
    expect(await accounts.signInWithBiometrics()).toBe('failed');
  });

  it('resolves expired without a prompt when the plugin has no session', async () => {
    const { accounts, plugin, biometric, states } = await started(given);
    plugin.getCustomerSession.mockResolvedValueOnce({ signedIn: false });
    expect(await accounts.signInWithBiometrics()).toBe('expired');
    expect(biometric.verifyIdentity).not.toHaveBeenCalled();
    expect(kinds(states)).toEqual(['biometricSignIn', 'signedOut']);
  });

  it.each(['SESSION_EXPIRED', 'NOT_SIGNED_IN'])(
    'resolves expired, never showing signedIn, when Shopify answers %s',
    async (code) => {
      const { accounts, plugin, states } = await started(given);
      plugin.getCustomerProfile.mockImplementationOnce(async () => {
        plugin.expire();
        throw pluginError(code);
      });
      expect(await accounts.signInWithBiometrics()).toBe('expired');
      await settle();
      expect(kinds(states)).toEqual(['biometricSignIn', 'signedOut']);
    },
  );

  it('signs in when the check fails for another reason, such as being offline', async () => {
    const { accounts, plugin } = await started(given);
    plugin.getCustomerProfile.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));
    expect(await accounts.signInWithBiometrics()).toBe('signedIn');
  });

  it.each([
    ['being offline', 'The Internet connection appears to be offline.', false],
    ['a refusal by Shopify', 'GraphQL error: Access denied', true],
  ])('warns why the session was not checked: %s', async (_name, message, hinted) => {
    const { accounts, plugin } = await started(given);
    plugin.getCustomerProfile.mockRejectedValueOnce(Object.assign(new Error(message), { code: 'REQUEST_FAILED' }));
    expect(await accounts.signInWithBiometrics()).toBe('signedIn');
    const warning = vi.mocked(console.warn).mock.calls[0][0];
    expect(warning).toContain(`REQUEST_FAILED ${message}`);
    expect(warning.includes('Read customer details')).toBe(hinted);
  });

  it('does not warn when the check answers', async () => {
    const { accounts } = await started(given);
    await accounts.signInWithBiometrics();
    await vi.advanceTimersByTimeAsync(5000);
    expect(console.warn).not.toHaveBeenCalled();
  });

  it('signs in when the check does not answer in time', async () => {
    const { accounts, plugin } = await started(given);
    plugin.getCustomerProfile.mockReturnValueOnce(new Promise(() => undefined));
    const result = accounts.signInWithBiometrics();
    await vi.advanceTimersByTimeAsync(5000);
    expect(await result).toBe('signedIn');
    expect(console.warn).toHaveBeenCalledWith(expect.stringContaining('no answer within 5000 ms'));
  });

  it('skips the check when turned off', async () => {
    const { accounts, plugin } = await started({ ...given, options: { sessionCheckTimeoutMs: false } });
    expect(await accounts.signInWithBiometrics()).toBe('signedIn');
    expect(plugin.getCustomerProfile).not.toHaveBeenCalled();
  });

  it('gives way to a signOut made while Shopify is being asked', async () => {
    const { accounts, plugin, states } = await started(given);
    /** Makes Shopify answer the session check. */
    let answer = (): void => undefined;
    plugin.getCustomerProfile.mockImplementationOnce(
      () => new Promise<never>((resolve) => (answer = resolve as () => void)),
    );
    const signingIn = accounts.signInWithBiometrics();
    await settle();
    await accounts.signOut();
    answer();
    expect(await signingIn).toBe('cancelled');
    expect(accounts.isSignedIn()).toBe(false);
    expect(kinds(states)).toEqual(['biometricSignIn']);
  });

  it('prompts once for a double tap, and both calls get the same result', async () => {
    const { accounts, biometric } = await started(given);
    const results = await Promise.all([accounts.signInWithBiometrics(), accounts.signInWithBiometrics()]);
    expect(results).toEqual(['signedIn', 'signedIn']);
    expect(biometric.verifyIdentity).toHaveBeenCalledOnce();
    // A later call prompts again.
    await accounts.signOut();
    expect(await accounts.signInWithBiometrics()).toBe('signedIn');
    expect(biometric.verifyIdentity).toHaveBeenCalledTimes(2);
  });

  it('resolves expired when "Not you?" ran during the prompt', async () => {
    const { accounts, biometric } = await started(given);
    biometric.verifyIdentity.mockImplementationOnce(async () => void (await accounts.forgetThisDevice()));
    expect(await accounts.signInWithBiometrics()).toBe('expired');
    expect(accounts.isSignedIn()).toBe(false);
  });
});

describe('the sign-in prompt', () => {
  it('allows three attempts, where Android alone would allow one', async () => {
    const { accounts, biometric } = await started({ session: ANA, biometricFor: ANA });
    await accounts.signInWithBiometrics();
    expect(biometric.verifyIdentity).toHaveBeenCalledWith({
      reason: 'Sign in to your account',
      title: 'Sign in',
      useFallback: true,
      maxAttempts: 3,
    });
  });
});

describe('sign out, Not you? and expired', () => {
  it('keeps the session when biometric sign-in is on', async () => {
    const { accounts, plugin, changes } = await started({ session: ANA });
    await accounts.enableBiometricSignIn();
    expect(await accounts.signOut('cart')).toMatchObject({ kind: 'biometricSignIn' });
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
    expect(plugin.clearPreload).toHaveBeenCalledOnce();
    expect(changes.at(-1)).toEqual({ customerChanged: true });
  });

  it('signs out fully otherwise, with the cart, told once', async () => {
    const { accounts, plugin, states } = await started({ session: ANA });
    expect(await accounts.signOut('cart')).toEqual({ kind: 'signedOut' });
    await settle();
    expect(plugin.signOutCustomer).toHaveBeenCalledWith({ cartId: 'cart' });
    expect(kinds(states)).toEqual(['signedIn', 'signedOut']);
  });

  it('is signed out of the app even when the full sign-out rejects', async () => {
    const { accounts, plugin, states } = await started({ session: ANA });
    plugin.signOutCustomer.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));
    await expect(accounts.signOut()).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
    expect(accounts.isSignedIn()).toBe(false);
    expect(kinds(states)).toEqual(['signedIn', 'signedOut']);
  });

  it('tells listeners even when Preferences cannot be read, and rejects', async () => {
    const { accounts, plugin, preferences, states, changes } = await started({ session: ANA });
    preferences.get.mockRejectedValue(new Error('storage broke'));
    await expect(accounts.signOut()).rejects.toThrow('storage broke');
    expect(kinds(states)).toEqual(['signedIn', 'signedOut']);
    expect(changes.at(-1)).toEqual({ customerChanged: true });
    // Whether biometric sign-in is on is unknown: the session is left, the preload is not.
    expect(plugin.signOutCustomer).not.toHaveBeenCalled();
    expect(plugin.clearPreload).toHaveBeenCalledOnce();
  });

  it('"Not you?" ends the session and turns biometric sign-in off', async () => {
    const { accounts, plugin, preferences } = await started({ session: ANA, biometricFor: ANA });
    expect(await accounts.forgetThisDevice('cart')).toEqual({ kind: 'signedOut' });
    expect(plugin.signOutCustomer).toHaveBeenCalledWith({ cartId: 'cart' });
    expect(preferences.values.has(KEY)).toBe(false);
    await accounts.signInWithEmail();
    expect(plugin.signInCustomer).toHaveBeenCalledWith({ loginHint: undefined });
  });

  it('"Not you?" keeps the biometric guard when ending the session rejects', async () => {
    const { accounts, plugin, preferences } = await started({ session: ANA, biometricFor: ANA });
    plugin.signOutCustomer.mockRejectedValueOnce(pluginError('REQUEST_FAILED'));
    await expect(accounts.forgetThisDevice()).rejects.toMatchObject({ code: 'REQUEST_FAILED' });
    expect(preferences.values.has(KEY)).toBe(true);
    expect(await accounts.accountState()).toMatchObject({ kind: 'biometricSignIn' });
  });

  it('expired ends in signedOut and keeps the preference for the next email sign-in', async () => {
    const { accounts, plugin, states, changes } = await started({ session: ANA });
    await accounts.enableBiometricSignIn();
    plugin.expire();
    await settle();
    expect(kinds(states).at(-1)).toBe('signedOut');
    expect(changes.at(-1)).toEqual({ customerChanged: true });
    expect(await accounts.signInWithEmail()).toMatchObject({ biometricSignInOn: true });
  });
});

describe('listeners and customerRead', () => {
  it('calls a subscriber with the current state at once, until it unsubscribes', async () => {
    const { accounts } = await started();
    const listener = vi.fn();
    const stop = accounts.onAccountChange(listener);
    expect(listener).toHaveBeenCalledWith({ kind: 'signedOut' }, { customerChanged: false });
    stop();
    await accounts.signInWithEmail();
    expect(listener).toHaveBeenCalledOnce();
  });

  it('keeps going when a listener throws', async () => {
    const { accounts, states } = await started();
    accounts.onAccountChange(() => {
      throw new Error('boom');
    });
    await accounts.signInWithEmail();
    expect(kinds(states)).toEqual(['signedOut', 'signedIn']);
    expect(console.error).toHaveBeenCalled();
  });

  it('returns what a read returns', async () => {
    const { accounts } = await started({ session: ANA });
    await expect(accounts.customerRead(async () => 'orders')).resolves.toBe('orders');
  });

  it('does not read when signed out of the app', async () => {
    const { accounts } = await started({ session: ANA, biometricFor: ANA });
    const read = vi.fn(async () => 'orders');
    await expect(accounts.customerRead(read)).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
    expect(read).not.toHaveBeenCalled();
  });

  it('drops a result when the customer signed out, even if back again', async () => {
    const { accounts } = await started({ session: ANA });
    await expect(
      accounts.customerRead(async () => {
        await accounts.signOut();
        await accounts.signInWithEmail();
        return 'orders';
      }),
    ).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
  });

  it('drops a result when another customer signed in', async () => {
    const { accounts, plugin } = await started({ session: ANA });
    await expect(
      accounts.customerRead(async () => {
        plugin.nextSignIn(BO);
        await accounts.signInWithEmail();
        return "Ana's orders";
      }),
    ).rejects.toMatchObject({ code: 'NOT_SIGNED_IN' });
  });
});
