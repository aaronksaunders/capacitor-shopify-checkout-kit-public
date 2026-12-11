/**
 * One saved address on the Saved addresses screen: the address lines, a "Default" badge on the default one,
 * and its actions ("Make default" and "Delete"). What each row may do comes from `addressActions`
 * (account/addresses.ts); the default address cannot be deleted, so it shows the reason instead.
 */
import { IonBadge, IonButton, IonItem, IonLabel } from '@ionic/react';
import type { CustomerSavedAddress } from 'capacitor-shopify-checkout-kit';

import type { AddressActions } from '../../account/addresses';
import { addressLines } from '../../account/profile';

/** Props for `AddressRow`. */
interface AddressRowProps {
  /** The address to show. */
  address: CustomerSavedAddress;
  /** What the row may do. */
  actions: AddressActions;
  /** Disables the buttons while a change is running. */
  busy: boolean;
  /** Called when "Make default" is tapped. */
  onMakeDefault: () => void;
  /** Called when "Delete" is tapped (the page asks for confirmation). */
  onDelete: () => void;
}

/** A saved address with its badge and buttons. */
export function AddressRow({ address, actions, busy, onMakeDefault, onDelete }: AddressRowProps) {
  const lines = addressLines(address);
  return (
    <IonItem lines="full">
      <IonLabel className="ion-text-wrap">
        {actions.isDefault && (
          <IonBadge color="primary" data-testid="default-badge">
            Default
          </IonBadge>
        )}
        {lines.map((line) => (
          <p key={line}>{line}</p>
        ))}
        {address.phone && <p>{address.phone}</p>}
        {actions.deleteHint && <p>{actions.deleteHint}</p>}
      </IonLabel>
      {actions.canMakeDefault && (
        <IonButton fill="clear" slot="end" disabled={busy} onClick={onMakeDefault} aria-label="Make default">
          Make default
        </IonButton>
      )}
      <IonButton
        fill="clear"
        color="danger"
        slot="end"
        disabled={busy || !actions.canDelete}
        onClick={onDelete}
        aria-label="Delete"
      >
        Delete
      </IonButton>
    </IonItem>
  );
}
