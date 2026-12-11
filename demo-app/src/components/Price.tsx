/** A price with an optional struck-through "was" price. */
import { formatMoney, isDiscounted } from '../lib/money';
import type { Money } from '../lib/money';

/** Shows `price`, and `compareAt` struck through when it is a real discount (see `isDiscounted`). */
export function Price({ price, compareAt }: { price: Money; compareAt?: Money | null }) {
  const sale = isDiscounted(price, compareAt);
  return (
    <span className={`rl-price${sale ? ' sale' : ''}`}>
      <span className="rl-price-now">{formatMoney(price)}</span>
      {sale && <span className="rl-price-was">{formatMoney(compareAt)}</span>}
    </span>
  );
}
