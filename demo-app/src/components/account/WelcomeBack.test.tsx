// Render tests for the "Welcome back" sheet and its buttons (WelcomeBack.tsx, BiometricChoices.tsx): it
// opens only when the customer is signed out of the app with biometric sign-in on, shows no name or
// email, and each button calls the matching account action. Ionic is stubbed with plain elements and the
// account actions are fakes. The modal stub reports `onDidDismiss` after any close, as Ionic does, also
// when the app closed it by itself. Run: npm test (from demo-app).
import { act, createElement } from 'react';
import type { ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import type { Root } from 'react-dom/client';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/** The account actions the buttons call, and the screen state. */
const fakes = vi.hoisted(() => ({
  signInWithBiometric: vi.fn(async () => null),
  forgetThisDevice: vi.fn(async () => undefined),
  signIn: vi.fn(async () => null),
}));
vi.mock('../../account/account', async () => {
  const { createStore } = await import('../../lib/store');
  return { ...fakes, accountState: createStore({ kind: 'signedOut' }), enableBiometric: vi.fn() };
});
vi.mock('../../services', () => ({ cart: { get: () => ({ cart: { id: 'c1' } }) } }));
vi.mock('@ionic/react', async () => {
  const { useEffect, useRef } = await import('react');
  return {
    IonContent: ({ children }: { children?: ReactNode }) => createElement('div', null, children),
    IonIcon: () => null,
    IonModal: function Modal({
      isOpen,
      onDidDismiss,
      children,
    }: {
      isOpen: boolean;
      onDidDismiss?: () => void;
      children?: ReactNode;
    }) {
      const wasOpen = useRef(false);
      useEffect(() => {
        // Later than the render that closed it, like the real modal after its animation.
        if (wasOpen.current && !isOpen) setTimeout(() => onDidDismiss?.());
        wasOpen.current = isOpen;
      });
      return isOpen ? createElement('div', null, children) : null;
    },
    IonButton: ({ children, onClick }: { children?: ReactNode; onClick?: () => void }) =>
      createElement('button', { onClick }, children),
    useIonAlert: () => [vi.fn(async () => undefined)],
  };
});

import { accountState } from '../../account/account';
import { WelcomeBack } from './WelcomeBack';

/** The element the sheet is rendered into. */
let container: HTMLElement;
/** The React root rendering into `container`. */
let root: Root;

/** Sets the account state, as the package does after a change, and lets a closing sheet finish. */
async function setState(state: Parameters<typeof accountState.set>[0]): Promise<void> {
  await act(async () => accountState.set(state));
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
}

/** Taps the button labelled `label`. */
async function tap(label: string): Promise<void> {
  const button = [...container.querySelectorAll('button')].find((item) => item.textContent === label);
  if (!button) throw new Error(`no button ${label}`);
  await act(async () => button.click());
  await act(() => new Promise<void>((resolve) => setTimeout(resolve)));
}

beforeEach(async () => {
  (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  container = document.createElement('div');
  document.body.append(container);
  root = createRoot(container);
  await setState({ kind: 'signedOut' });
  await act(async () => root.render(createElement(WelcomeBack)));
});

afterEach(async () => {
  await act(async () => root.unmount());
  container.remove();
});

describe('WelcomeBack', () => {
  it('opens only for biometric sign-in, and each button does its action', async () => {
    expect(container.textContent).toBe('');
    await setState({ kind: 'biometricSignIn', biometry: 'Face ID' });
    expect(container.textContent).toContain('Welcome back');

    await tap('Sign in with Face ID');
    await tap('Use email instead');
    await tap('Not you?');
    expect(fakes.signInWithBiometric).toHaveBeenCalled();
    expect(fakes.signIn).toHaveBeenCalledWith('embedded', undefined);
    expect(fakes.forgetThisDevice).toHaveBeenCalledWith('c1');
  });

  it('opens again on the next sign-out after a sign-in from the sheet', async () => {
    await setState({ kind: 'biometricSignIn', biometry: 'Face ID' });
    await setState({
      kind: 'signedIn',
      session: { signedIn: true },
      biometricSignInOn: true,
      biometry: 'Face ID',
    });
    expect(container.textContent).toBe('');
    await setState({ kind: 'biometricSignIn', biometry: 'Face ID' });
    expect(container.textContent).toContain('Welcome back');
  });

  it('closes for "Keep browsing" and opens again after the next sign-out', async () => {
    await setState({ kind: 'biometricSignIn', biometry: null });
    expect(container.textContent).not.toContain('Sign in with');
    await tap('Keep browsing');
    expect(container.textContent).toBe('');

    await setState({ kind: 'signedOut' });
    await setState({ kind: 'biometricSignIn', biometry: null });
    expect(container.textContent).toContain('Welcome back');
  });
});
