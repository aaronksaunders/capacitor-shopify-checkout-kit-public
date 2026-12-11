/** How `AssistantChat` arranges its parts, and the arrangement it uses unless the app brings its own. */
import type { CSSProperties, ReactNode } from 'react';

/**
 * What a layout is given. It must render every node, and put `className` and `style` on an element
 * around all of them: the stylesheet and the store's colour apply from there.
 */
export interface ChatLayoutProps {
  /** `sa-chat`, the stylesheet's root. */
  className: string;
  /** The store's colour as CSS variables, when it has one. */
  style: CSSProperties | undefined;
  /** The store's logo, name and assistant name. */
  brand: ReactNode;
  /** The button that opens and closes the cart drawer. */
  cartButton: ReactNode;
  /** The conversation. Goes in the part that scrolls. */
  thread: ReactNode;
  /** The notice, starter chips, composer and footer line. Stays at the bottom. */
  footer: ReactNode;
  /** The cart drawer, which positions itself; `false` while closed. */
  drawer: ReactNode;
  /** The drawer is open, so that the app's back gesture or button can close it first. */
  cartOpen: boolean;
  /** Closes the drawer. */
  closeCart: () => void;
}

/** A column filling its parent: header, scrolling thread, composer. Has no back button. */
export function DefaultLayout({ className, style, brand, cartButton, thread, footer, drawer }: ChatLayoutProps) {
  return (
    <div className={`${className} sa-layout`} style={style}>
      <div className="sa-header">
        {brand}
        {cartButton}
      </div>
      <div className="sa-body">{thread}</div>
      <div className="sa-bottom">{footer}</div>
      {drawer}
    </div>
  );
}
