/** Centered icon, heading, sentence and optional button: empty, error and not-found states. */
import { IonButton, IonIcon } from '@ionic/react';
import type { ReactNode } from 'react';

/** Props for `StateMessage`. */
interface StateMessageProps {
  /** Ionicons icon. */
  icon: string;
  /** `error` tints the icon red. */
  tone?: 'neutral' | 'error';
  /** Heading. */
  title: string;
  /** One or two sentences. */
  message: string;
  /** Button text; the button is shown only with `onAction` or `routerLink`. */
  actionLabel?: string;
  /** Called when the button is tapped. */
  onAction?: () => void;
  /** Route the button opens instead of `onAction`. */
  routerLink?: string;
  /** Extra content under the button. */
  children?: ReactNode;
}

/** A friendly full-width state. Never pass raw error text as `message`; use `describeError`. */
export function StateMessage({
  icon,
  tone = 'neutral',
  title,
  message,
  actionLabel,
  onAction,
  routerLink,
  children,
}: StateMessageProps) {
  return (
    <div className="rl-state" role={tone === 'error' ? 'alert' : undefined}>
      <div className={`rl-state-icon${tone === 'error' ? ' error' : ''}`}>
        <IonIcon icon={icon} aria-hidden="true" />
      </div>
      <h2>{title}</h2>
      <p>{message}</p>
      {actionLabel && (onAction || routerLink) && (
        <IonButton onClick={onAction} routerLink={routerLink} routerDirection="root">
          {actionLabel}
        </IonButton>
      )}
      {children}
    </div>
  );
}
