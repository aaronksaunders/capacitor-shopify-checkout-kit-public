/** The − quantity + control of a cart line, used by the cart screen and the assistant's cart drawer. */
import { IonIcon, IonSpinner } from '@ionic/react';
import { addOutline, removeOutline, trashOutline } from 'ionicons/icons';

/**
 * Two buttons around the quantity; at 1 the minus button becomes a bin, because going lower removes
 * the line. `onChange` gets the wanted quantity, 0 for removal. The accessible names include `name`,
 * for example "Increase quantity of Board". While `busy` a spinner replaces the quantity. Both buttons
 * are disabled while `busy` or `disabled`.
 */
export function QuantityStepper({
  name,
  quantity,
  busy,
  disabled = false,
  onChange,
}: {
  name: string;
  quantity: number;
  /** This line's quantity is being changed. */
  busy: boolean;
  /** Changes are not possible right now, for example while another line is being changed. */
  disabled?: boolean;
  onChange: (quantity: number) => void;
}) {
  return (
    <div className="rl-stepper">
      <button
        type="button"
        disabled={busy || disabled}
        aria-label={quantity === 1 ? `Remove ${name}` : `Decrease quantity of ${name}`}
        onClick={() => onChange(quantity - 1)}
      >
        <IonIcon icon={quantity === 1 ? trashOutline : removeOutline} aria-hidden="true" />
      </button>
      <output aria-label={`Quantity of ${name}`}>
        {busy ? <IonSpinner name="dots" style={{ width: 18 }} /> : quantity}
      </output>
      <button
        type="button"
        disabled={busy || disabled}
        aria-label={`Increase quantity of ${name}`}
        onClick={() => onChange(quantity + 1)}
      >
        <IonIcon icon={addOutline} aria-hidden="true" />
      </button>
    </div>
  );
}
