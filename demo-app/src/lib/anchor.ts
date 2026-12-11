/**
 * Where toasts go. Toasts sit at the bottom, just above the footer bar of the page on screen (the
 * Add to cart bar or the checkout bar), so they never cover the toolbar and its cart badge, which
 * changes at the same moment. Ionic keeps earlier pages of the stack in the DOM (hidden), so the
 * footer is looked up on the visible page only.
 */

/** The footer of the page on screen, or `undefined` when it has none (the toast then sits at the bottom edge). */
export function activeFooter(): HTMLElement | undefined {
  return (
    document.querySelector<HTMLElement>('ion-router-outlet > .ion-page:not(.ion-page-hidden) ion-footer') ?? undefined
  );
}

/** Options for a toast at the bottom, above the visible page's footer. */
export function toastPlacement(): { position: 'bottom'; positionAnchor?: HTMLElement } {
  return { position: 'bottom', positionAnchor: activeFooter() };
}
