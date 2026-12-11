// The React entry point (`capacitor-shopify-assistant/react`). Kept apart from the package's main entry
// so that apps and servers without React can use that one. Import the styles once as well:
// `capacitor-shopify-assistant/react/styles.css`.
export { AssistantChat } from './AssistantChat.js';
export type {
  AssistantChatComponents,
  AssistantChatFallback,
  AssistantChatProps,
  AssistantChatText,
} from './AssistantChat.js';
export type { PublicStoreConfig } from './api.js';
export { ProductCard } from './ChatThread.js';
export type { AddState, ProductCardProps } from './ChatThread.js';
export { DefaultLayout } from './Layout.js';
export type { ChatLayoutProps } from './Layout.js';
export { productLink } from './productLinks.js';
export type { ProductLink } from './productLinks.js';
export { QuantityStepper } from './QuantityStepper.js';
export type { QuantityStepperProps } from './QuantityStepper.js';
export { RichText } from './RichText.js';
