// The package's only entry point: everything an app or a server may use.
export { createAssistant } from './assistant.js';
export type {
  AddToCartClientTool,
  Assistant,
  AssistantChatOptions,
  AssistantClientConfig,
  AssistantServer,
  CheckoutClientTool,
} from './assistant.js';
// For apps that draw their own chat: the server's tool results, its other endpoints, and the wording of
// failures. See REPLACING-THE-UI.md. None of this needs React.
export { loadOptionsCard, loadStarter, loadStore, publicStoreConfig, starter } from './react/api.js';
export type { PublicStoreConfig, Starter } from './react/api.js';
export { CHAT_NO_ANSWER, describeChatFailure, describeCheckoutFailure } from './react/errors.js';
export { findVariant, initialSelection, optionState, selectValue } from './react/shared/options.js';
export {
  browseCategoryOutput,
  comparisonOutput,
  getProductDetailsOutput,
  optionsCard,
  productSummary,
  searchProductsOutput,
  suggestBundleOutput,
  variantCard,
} from './react/shared/tools.js';
export type {
  BrowseCategoryOutput,
  BundleLine,
  ComparisonOutput,
  ComparisonProduct,
  ComparisonRow,
  GetProductDetailsOutput,
  OptionsCard,
  ProductSummary,
  SearchProductsOutput,
  SuggestBundleOutput,
  VariantCard,
} from './react/shared/tools.js';
export { createCartController } from './cart.js';
export type { Cart, CartController, CartControllerDeps, CartLine, CartWarning } from './cart.js';
export type {
  AssistantCheckoutEvent,
  AssistantPlugin,
  CheckoutCoordinator,
  CheckoutCoordinatorDeps,
} from './checkout.js';
export {
  CLIENT_TOOL_NAMES,
  addToCartDef,
  addToCartInput,
  addToCartOutput,
  checkoutDef,
  checkoutInput,
  checkoutOutput,
  contractJson,
} from './contracts.js';
export type { AddToCartInput, CheckoutToolResult, ClientToolName, ContractJson } from './contracts.js';
export { fromVariantGid, toVariantGid } from './gid.js';
export { SessionTokenError, createAuthorizedFetch, createSessionTokenSource } from './session.js';
export type { GetSessionToken, SessionTokenErrorCode, SessionTokenSourceOptions } from './session.js';
export { localStorageStorage } from './storage.js';
export type { KeyValueStorage } from './storage.js';
export { DEFAULT_STOREFRONT_API_VERSION, StorefrontError, createStorefrontCartApi } from './storefront.js';
export type {
  CartLineInput,
  StorefrontCartApi,
  StorefrontCartApiOptions,
  StorefrontErrorCode,
  StorefrontSettings,
} from './storefront.js';
