package io.github.aaronksaunders.shopifycheckoutkit

/**
 * Reject codes, messages and event names of [ShopifyCheckoutKitPlugin] that are shared with iOS and the web (see
 * `src/definitions.ts`), kept out of the plugin class so it stays a thin adapter.
 */
internal object PluginCodes {
    /** `preload` / `present` got a missing, malformed or non-https `url`. */
    const val INVALID_URL = "INVALID_URL"

    /** Rejection message for [INVALID_URL]. */
    const val INVALID_URL_MESSAGE = "A valid https checkout `url` is required."

    /** No usable activity (Android-only code; iOS uses `NO_VIEW_CONTROLLER`). */
    const val NO_ACTIVITY = "NO_ACTIVITY"

    /** Rejection message for [NO_ACTIVITY]. */
    const val NO_ACTIVITY_MESSAGE = "No activity is available to present checkout."

    /** Event whose JS listeners decide whether geolocation prompts wait for an answer. */
    const val GEOLOCATION_REQUEST = "geolocationRequest"

    /** Event for customer sign-in, sign-out and expiry. */
    const val CUSTOMER_SESSION_CHANGE = "customerSessionChange"
}
