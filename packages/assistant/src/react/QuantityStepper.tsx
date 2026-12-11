/** The − quantity + control of a cart drawer line. */

/** Props of a quantity control; replace it with `AssistantChat`'s `components.QuantityStepper`. */
export interface QuantityStepperProps {
  /** The item's title, for the accessible names. */
  name: string;
  /** Units in the cart. */
  quantity: number;
  /** This line's quantity is being changed. */
  busy: boolean;
  /** Changes are not possible right now, for example while another line is being changed. */
  disabled?: boolean;
  /** Gets the wanted quantity, 0 for removal. */
  onChange: (quantity: number) => void;
}

/**
 * Two buttons around the quantity; at 1 the minus button removes the line. The accessible names
 * include `name`, for example "Increase quantity of Board". While `busy` an ellipsis replaces the
 * quantity. Both buttons are disabled while `busy` or `disabled`.
 */
export function QuantityStepper({ name, quantity, busy, disabled = false, onChange }: QuantityStepperProps) {
  return (
    <div className="sa-stepper">
      <button
        type="button"
        disabled={busy || disabled}
        aria-label={quantity === 1 ? `Remove ${name}` : `Decrease quantity of ${name}`}
        onClick={() => onChange(quantity - 1)}
      >
        {quantity === 1 ? '×' : '−'}
      </button>
      <output aria-label={`Quantity of ${name}`}>{busy ? '…' : quantity}</output>
      <button
        type="button"
        disabled={busy || disabled}
        aria-label={`Increase quantity of ${name}`}
        onClick={() => onChange(quantity + 1)}
      >
        +
      </button>
    </div>
  );
}
