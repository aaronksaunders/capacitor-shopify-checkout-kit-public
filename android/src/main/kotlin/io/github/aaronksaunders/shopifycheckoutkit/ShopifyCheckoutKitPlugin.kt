package io.github.aaronksaunders.shopifycheckoutkit

import android.os.Handler
import android.os.Looper
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import android.content.Intent
import androidx.browser.auth.AuthTabIntent
import com.getcapacitor.JSObject
import com.getcapacitor.Plugin
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import com.getcapacitor.annotation.CapacitorPlugin
import com.shopify.checkoutkit.checkout.CheckoutLinkAction
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import org.json.JSONObject
import java.util.concurrent.ExecutorService
import java.util.concurrent.Executors

/**
 * Capacitor bridge to Shopify Checkout Kit v4 on Android.
 *
 * Capacitor runs plugin methods on a background thread; every Checkout Kit call hops to the main
 * thread first. Presentation and preload state live in [CheckoutPresenter]; this class only adapts
 * Capacitor calls and the real SDK to it.
 */
@CapacitorPlugin(name = "ShopifyCheckoutKit")
class ShopifyCheckoutKitPlugin : Plugin() {

    /** Main-thread handler for [CheckoutPresenter]'s retries while a previous sheet is closing. */
    private val mainHandler by lazy { Handler(Looper.getMainLooper()) }

    /** [CheckoutSdk] backed by `ShopifyCheckout` and the bridge activity (see [ShopifyCheckoutSdk]). */
    private val sdk = ShopifyCheckoutSdk(activity = ::componentActivity) { delayMs, work -> mainHandler.postDelayed(work, delayMs) }

    /** Presentation and preload state; created on first use, after the bridge exists. */
    private val presenter by lazy {
        CheckoutPresenter(
            sdk = sdk,
            emit = { eventName, payload ->
                // Only a delivered `checkoutComplete` settles the pending checkout; without a listener the
                // record stays, so `checkPendingCheckout` can still report the order.
                if (eventName == "checkoutComplete" && hasListeners(eventName)) pendingCheckout.completed()
                notifyListeners(eventName, payload)
            },
            hasGeolocationListener = { hasListeners(PluginCodes.GEOLOCATION_REQUEST) },
        )
    }

    /**
     * Updates the shared Checkout Kit configuration and resolves with the applied configuration.
     * Changing configuration clears any preloaded checkout.
     */
    @PluginMethod
    fun configure(call: PluginCall) {
        val options = call.data
        onMain {
            ShopifyCheckout.configure { CheckoutKitMapping.apply(options, it) }
            call.resolve(CheckoutKitMapping.configurationResult(ShopifyCheckout.getConfiguration()))
        }
    }

    /** Resolves with the current shared configuration. */
    @PluginMethod
    fun getConfiguration(call: PluginCall) {
        onMain {
            call.resolve(CheckoutKitMapping.configurationResult(ShopifyCheckout.getConfiguration()))
        }
    }

    /**
     * Loads checkout in the background. Emits `preloadStateChange` for every state; emits `idle`
     * at once when preloading is disabled. Rejects with `INVALID_URL` or `NO_ACTIVITY`.
     */
    @PluginMethod
    fun preload(call: PluginCall) {
        val url = CheckoutKitMapping.checkoutUrl(call.getString("url"))
            ?: return call.reject(PluginCodes.INVALID_URL_MESSAGE, PluginCodes.INVALID_URL)
        onMain {
            if (presenter.preload(url)) call.resolve() else call.reject(PluginCodes.NO_ACTIVITY_MESSAGE, PluginCodes.NO_ACTIVITY)
        }
    }

    /** Discards any preloaded checkout. */
    @PluginMethod
    fun clearPreload(call: PluginCall) {
        onMain {
            ShopifyCheckout.clearPreload()
            call.resolve()
        }
    }

    /**
     * Presents checkout in the SDK's bottom sheet and resolves `{ presented }`.
     *
     * Resolves `{ presented: false }` while a checkout is open, without disturbing it. While the
     * previous checkout is still closing, waits up to about a second for it and then presents.
     * Rejects with `INVALID_URL` or `NO_ACTIVITY`. With a non-empty `cartId`, a presented checkout
     * replaces the pending checkout record (see [PendingCheckoutTracker]), tagged with the store domain of
     * `configureStorefront`, else of `configureCustomerAccounts` (none when neither was called).
     */
    @PluginMethod
    fun present(call: PluginCall) {
        val url = CheckoutKitMapping.checkoutUrl(call.getString("url"))
            ?: return call.reject(PluginCodes.INVALID_URL_MESSAGE, PluginCodes.INVALID_URL)
        val linkAction = CheckoutKitMapping.linkAction(call.getString("linkAction"))
        val cartId = call.getString("cartId")?.takeIf { it.isNotEmpty() }

        onMain { show(call, url, linkAction, cartId, { currentStorefront()?.storeDomain }, ::presentResult) }
    }

    /**
     * Creates a cart and presents its checkout. Contract: `presentCart` in `src/definitions.ts`.
     *
     * The cart is prepared on [customerExecutor] by [CartCheckout] (rejects `INVALID_OPTIONS`, `NOT_CONFIGURED`,
     * `REQUEST_FAILED`, `CART_UPDATE_FAILED`), with the settings read when the call arrives, so it waits for customer
     * calls queued before it (iOS does not queue). The customer is attached only when customer accounts are
     * configured for the same store domain as the cart ([CartCheckout.attachesCustomer]). On the main thread, an
     * attached cart is presented only while that customer is still signed in, else this rejects `NOT_SIGNED_IN`
     * ([PreparedCartCheckout.presentIfStillSignedIn]). Presents like [present] (rejects `INVALID_URL` or
     * `NO_ACTIVITY`), resolving `PresentCartResult`; a presented cart replaces the pending checkout record, tagged
     * with the domain it was created on.
     */
    @PluginMethod
    fun presentCart(call: PluginCall) {
        val config = currentStorefront()
        val account = customerAccount?.takeIf { CartCheckout.attachesCustomer(it.config.storeDomain, config?.storeDomain) }
        val checkout = CartCheckout(signedInCustomerId = { account?.signedInCustomerId }, attach = account?.let { it::attach })
        customerCalls.prepareCart(call, checkout, config) { prepared ->
            val url = CheckoutKitMapping.checkoutUrl(prepared.checkoutUrl)
                ?: return@prepareCart call.reject(PluginCodes.INVALID_URL_MESSAGE, PluginCodes.INVALID_URL)
            val linkAction = CheckoutKitMapping.linkAction(prepared.linkAction)
            onMain {
                prepared.presentIfStillSignedIn(
                    account?.signedInCustomerId,
                    removeCustomer = { cartId -> account?.let { customerCalls.removeCustomer(it, cartId) } },
                    reject = { call.reject(it.message, it.code) },
                ) {
                    show(call, url, linkAction, prepared.cartId, { config?.storeDomain }) {
                        JSObject.fromJSONObject(prepared.result(it))
                    }
                }
            }
        }
    }

    /**
     * The presentation step shared by [present] and [presentCart]: presents [url] and settles [call], resolving
     * with [result] of whether it was presented, or rejecting `NO_ACTIVITY`. Only a presented checkout with a
     * [cartId] is recorded as pending, tagged with [storeDomain] as read at that moment. Main thread.
     */
    private fun show(
        call: PluginCall,
        url: String,
        linkAction: CheckoutLinkAction,
        cartId: String?,
        storeDomain: () -> String?,
        result: (Boolean) -> JSObject,
    ) {
        presenter.present(url, linkAction) { outcome ->
            when (outcome) {
                CheckoutPresenter.PresentResult.PRESENTED -> {
                    cartId?.let { pendingCheckout.began(it, storeDomain()) }
                    call.resolve(result(true))
                }
                CheckoutPresenter.PresentResult.NOT_PRESENTED -> call.resolve(result(false))
                CheckoutPresenter.PresentResult.NO_ACTIVITY -> call.reject(PluginCodes.NO_ACTIVITY_MESSAGE, PluginCodes.NO_ACTIVITY)
            }
        }
    }

    /**
     * Closes the presented checkout, if any, and resolves at once. `checkoutDismiss` is emitted
     * here, while the sheet is still animating closed, because the SDK does not notify the
     * listener of programmatic dismissal. (iOS emits it after the sheet is gone.)
     *
     * Also the documented recovery when a checkout disappeared without being reported closed and
     * `present` keeps resolving `{ presented: false }`: it ends that presentation and emits its
     * `checkoutDismiss`, so the next `present` works.
     */
    @PluginMethod
    fun dismiss(call: PluginCall) {
        onMain {
            presenter.dismiss()
            call.resolve()
        }
    }

    /**
     * Answers the latest `geolocationRequest` of the presented checkout. Does nothing when no
     * request is pending. Allowing only lets the checkout WebView ask for the location: the app
     * must also hold the Android location permission for a position to be returned.
     */
    @PluginMethod
    fun respondToGeolocationRequest(call: PluginCall) {
        val allow = call.getBoolean("allow", false) ?: false
        onMain {
            presenter.respondToGeolocationRequest(allow)
            call.resolve()
        }
    }

    // region Customer accounts

    /** The sign-in on screen and how it ends (see [CustomerSignIn]). */
    private val signIn by lazy {
        CustomerSignIn(
            runOnMain = ::onMain,
            runBlocking = { work -> customerExecutor.execute(work) },
            emitSessionChange = { change -> notifyListeners(PluginCodes.CUSTOMER_SESSION_CHANGE, change) },
            shopId = { customerAccount?.config?.shopId },
            mainHandler = mainHandler,
        )
    }

    /** The account from the last `configureCustomerAccounts`; `null` before it. */
    @Volatile
    private var customerAccount: CustomerAccount? = null

    /** Settings from the last `configureStorefront`; `null` before it. */
    @Volatile
    private var storefront: StorefrontConfig? = null

    /** Remembers the cart of the checkout on screen until its outcome is known (`checkPendingCheckout`). */
    private val pendingCheckout by lazy { PendingCheckoutTracker(SharedPreferencesPendingCheckoutStore(context)) }

    /** Stores the Storefront API settings `checkPendingCheckout` and `presentCart` use and resolves. Rejects `INVALID_OPTIONS`. */
    @PluginMethod
    fun configureStorefront(call: PluginCall) {
        storefront = try {
            StorefrontConfig.parse { call.getString(it) }
        } catch (failure: CustomerAuth.Failure) {
            return call.reject(failure.message, failure.code)
        }
        call.resolve()
    }

    /**
     * Resolves with the outcome of the recorded checkout (see [PendingCheckoutTracker.check]). Uses the
     * settings of `configureStorefront`, else those of `configureCustomerAccounts`. Rejects
     * `NOT_CONFIGURED` when a record exists and neither was called.
     */
    @PluginMethod
    fun checkPendingCheckout(call: PluginCall) {
        val config = currentStorefront()
        customerCalls.resolveJson(call) { pendingCheckout.check(config) }
    }

    /** Storefront settings of `configureStorefront`, else of `configureCustomerAccounts`; `null` before either. */
    private fun currentStorefront(): StorefrontConfig? = storefront ?: customerAccount?.config?.let(StorefrontConfig::from)

    /**
     * Runs blocking customer-account work, and `presentCart`'s requests, off Capacitor's plugin thread, one task at a time. Every
     * task runs inside [runCustomerCall], so an unexpected exception rejects `REQUEST_FAILED` instead
     * of reaching this thread's uncaught-exception handler, which on Android kills the app.
     */
    private val customerExecutorLazy = lazy { Executors.newSingleThreadExecutor() }

    /** The executor itself; created on first use and shut down in [handleOnDestroy]. */
    private val customerExecutor: ExecutorService get() = customerExecutorLazy.value

    /** Executor of `registerDevice` alone (see [CustomerPluginCalls]); created on first use, shut down in [handleOnDestroy]. */
    private val deviceExecutorLazy = lazy { Executors.newSingleThreadExecutor() }

    /** Guards `customerAccount` against two `configureCustomerAccounts` calls running at once. */
    private val accountLock = Any()

    /** The Customer Account API calls that run on [customerExecutor] (see [CustomerPluginCalls]). */
    private val customerCalls by lazy { CustomerPluginCalls(customerExecutor, deviceExecutorLazy.value) }

    /** Auth Tab result launcher; registered in [load] because launchers must exist before the activity starts. */
    private var authTabLauncher: ActivityResultLauncher<Intent>? = null

    /** Lets [CustomerSignIn] treat a Custom Tab that comes back without a callback as cancelled. */
    override fun handleOnResume() {
        super.handleOnResume()
        signIn.onResume()
    }

    /** Registers the Auth Tab launcher on the bridge activity. */
    override fun load() {
        super.load()
        authTabLauncher = (activity as? ComponentActivity)?.let { host ->
            runCatching {
                AuthTabIntent.registerActivityResultLauncher(host) { result ->
                    signIn.authTabResult(if (result.resultCode == AuthTabIntent.RESULT_OK) result.resultUri else null)
                }
            }.getOrNull()
        }
    }

    /**
     * Configures customer accounts and resolves with the session. When the settings are the same as the
     * current account's, that account is kept (a second call, for example after a reload or on resume, must
     * not start a second account over the same stored session: a request still running on the first could
     * otherwise write a session back after a sign-out). With different settings a new [CustomerAccount] loads
     * its stored session and the old one is retired (see [CustomerAccount.retire]). Rejects `INVALID_OPTIONS`,
     * or `REQUEST_FAILED` if creating the account throws unexpectedly (the previous account then stays
     * configured).
     */
    @PluginMethod
    fun configureCustomerAccounts(call: PluginCall) {
        val config = try {
            CustomerAccountConfig.parse { call.getString(it) }
        } catch (failure: CustomerAuth.Failure) {
            return call.reject(failure.message, failure.code)
        }
        customerCalls.resolveJson(call) {
            synchronized(accountLock) {
                customerAccount?.takeIf { it.config == config }?.let { return@synchronized it.sessionPayload() }
                val account = CustomerAccount(config, KeystoreSessionStore(context), onExpired = { onSessionExpired() })
                customerAccount?.retire()
                customerAccount = account
                account.sessionPayload()
            }
        }
    }

    /**
     * A refused refresh deleted the session: tells JavaScript (`customerSessionChange` `expired`) and, on the main
     * thread, removes what the customer left behind, as `signOutCustomer` does: the Shopify sign-in cookies (so the
     * next embedded sign-in asks for an email and cannot finish as this customer) and the preloaded checkout,
     * which may have been loaded with their details. Runs on the customer executor.
     */
    private fun onSessionExpired() {
        onMain {
            signIn.clearSignInCookies()
            ShopifyCheckout.clearPreload()
        }
        notifyListeners(PluginCodes.CUSTOMER_SESSION_CHANGE, JSObject().put("signedIn", false).put("reason", "expired"))
    }

    /**
     * Shows the sign-in page and completes the sign-in natively. Resolves with the session, then
     * emits `customerSessionChange` (`signedIn`). Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`
     * (`presentation`, `loginHint` or `locale`), `NO_ACTIVITY`, `SIGN_IN_CANCELLED`, `SIGN_IN_FAILED` (also
     * while another sign-in is on screen) or `REQUEST_FAILED`. The two presentations, the Auth Tab and Custom
     * Tab fallback, and what is cleared when a sign-in ends without a session are described on
     * [CustomerSignIn.show] and [CustomerPluginCalls.signIn]; `system` is unverified end to end on Android.
     */
    @PluginMethod
    fun signInCustomer(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        customerCalls.signIn(call, account, signIn, ::onMain, ::componentActivity) { authTabLauncher }
    }

    /** Resolves with the stored session; no network. Rejects `NOT_CONFIGURED`. */
    @PluginMethod
    fun getCustomerSession(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        call.resolve(JSObject.fromJSONObject(account.sessionPayload()))
    }

    /**
     * Attaches the signed-in customer to `cartId` and resolves `{checkoutUrl, customerId}`. Rejects
     * `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after emitting
     * `customerSessionChange` `expired`), `REQUEST_FAILED` or `CART_UPDATE_FAILED`.
     */
    @PluginMethod
    fun attachCustomerToCart(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        customerCalls.attach(call, account)
    }

    /**
     * Reads one page of the signed-in customer's orders and resolves `{orders, hasNextPage, endCursor}`
     * (see [CustomerOrders.list]). Rejects `NOT_CONFIGURED`, `INVALID_OPTIONS`, `NOT_SIGNED_IN`,
     * `SESSION_EXPIRED` (after emitting `customerSessionChange` `expired`) or `REQUEST_FAILED`.
     */
    @PluginMethod
    fun getCustomerOrders(call: PluginCall) = orderCall(call) { orders -> orders.list(call.data) }

    /**
     * Reads one order in full (see [CustomerOrders.detail]). Rejects like [getCustomerOrders], plus
     * `ORDER_NOT_FOUND`.
     */
    @PluginMethod
    fun getCustomerOrder(call: PluginCall) = orderCall(call) { orders -> orders.detail(call.data) }

    /**
     * Reads the tracking view of one order (see [CustomerOrders.tracking]). Rejects like
     * [getCustomerOrder].
     */
    @PluginMethod
    fun getOrderTracking(call: PluginCall) = orderCall(call) { orders -> orders.tracking(call.data) }

    /**
     * Resolves the signed-in customer's `CustomerProfile` (see [CustomerProfileReader.read]). Rejects
     * `NOT_CONFIGURED`, `NOT_SIGNED_IN`, `SESSION_EXPIRED` (after emitting `customerSessionChange` `expired`) or
     * `REQUEST_FAILED`. Needs the `customer_read_customers` access scope on the Customer Account API client.
     */
    @PluginMethod
    fun getCustomerProfile(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        customerCalls.profile(call, account)
    }

    /**
     * Deletes the saved address `addressId` and resolves the refreshed `CustomerProfile` (see
     * [CustomerAddressWriter.delete]). Rejects `INVALID_OPTIONS` (missing or bad `addressId`), `ADDRESS_NOT_FOUND`,
     * `DEFAULT_ADDRESS_DELETE`, and the other codes of `getCustomerProfile`. Needs `customer_write_customers`.
     */
    @PluginMethod
    fun deleteCustomerAddress(call: PluginCall) = addressCall(call) { writer, id -> writer.delete(id) }

    /**
     * Makes the saved address `addressId` the default and resolves the refreshed `CustomerProfile` (see
     * [CustomerAddressWriter.setDefault]). Rejects like [deleteCustomerAddress] apart from `DEFAULT_ADDRESS_DELETE`.
     */
    @PluginMethod
    fun setDefaultCustomerAddress(call: PluginCall) = addressCall(call) { writer, id -> writer.setDefault(id) }

    /**
     * Registers this device and its push tokens with the app's server, authenticated with the signed-in customer's
     * access token, read natively (see [DeviceRegistrar]). Resolves `{ok: true}` on HTTP 200. Rejects
     * `NOT_CONFIGURED` (also when `plugins.ShopifyCheckoutKit.deviceServerOrigins` in `capacitor.config` lists no usable
     * origin), `INVALID_ARGUMENT`, `FORBIDDEN_SERVER` (`serverUrl` is not one of those origins), `NOT_SIGNED_IN`,
     * `SESSION_EXPIRED`, `UNAUTHORIZED`, `SERVER_ERROR`, `NETWORK_ERROR` or `REQUEST_FAILED` (the token refresh failed
     * or an unexpected native error). The request runs on its own executor, so a slow server of the app does not delay `signOutCustomer`.
     */
    @PluginMethod
    fun registerDevice(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        customerCalls.registerDevice(call, account::validAccessToken, configuredOrigins { config.getArray("deviceServerOrigins") })
    }

    /** Runs [write] for the `addressId` of [call] (see [CustomerPluginCalls.address]); `NOT_CONFIGURED` first. */
    private fun addressCall(call: PluginCall, write: (CustomerAddressWriter, String) -> JSONObject) {
        val account = configuredAccount(call) ?: return
        customerCalls.address(call, account, write)
    }

    /** Runs one order query (see [CustomerPluginCalls.order]); a missing `configureCustomerAccounts` rejects `NOT_CONFIGURED`. */
    private fun orderCall(call: PluginCall, query: (CustomerOrders) -> JSONObject) {
        val account = configuredAccount(call) ?: return
        customerCalls.order(call, account, query)
    }

    /**
     * Signs out (see [CustomerAccount.signOut]), then on the main thread expires the Shopify
     * sign-in cookies in the app-wide cookie store (see [ShopifyCookies]; this also covers a logout
     * request that failed offline), clears the preloaded checkout, which may have been loaded with the
     * customer's details, and deletes the pending checkout record (so the next person is not offered this
     * customer's unfinished checkout), and resolves. Then emits `customerSessionChange` `signedOut`, only when a
     * session existed. Rejects `NOT_CONFIGURED`, or `REQUEST_FAILED` if signing out throws
     * unexpectedly. A failure to clear cookies is logged (exception class only) and does not reject.
     */
    @PluginMethod
    fun signOutCustomer(call: PluginCall) {
        val account = configuredAccount(call) ?: return
        customerCalls.signOut(
            call, account, onMain = ::onMain,
            // Also forgets the pending checkout record, so the next person is not offered this customer's unfinished checkout.
            clearCookies = {
                signIn.clearSignInCookies()
                pendingCheckout.completed()
            },
            announceSignedOut = {
                notifyListeners(PluginCodes.CUSTOMER_SESSION_CHANGE, JSObject().put("signedIn", false).put("reason", "signedOut"))
            },
        )
    }

    /** The configured account, or `null` after rejecting `NOT_CONFIGURED`. */
    private fun configuredAccount(call: PluginCall): CustomerAccount? = customerAccount ?: run {
        call.reject("Call configureCustomerAccounts first.", "NOT_CONFIGURED")
        null
    }

    /**
     * When the activity goes away: stops preload callbacks, denies any pending geolocation prompt, and ends
     * an embedded sign-in (`SIGN_IN_CANCELLED`, cookies cleared, dialog dismissed; see [CustomerSignIn.finish]),
     * so the next `signInCustomer` is not refused as "already in progress". A Custom Tab sign-in is ended the
     * same way (see [CustomerSignIn.onActivityDestroyed]); an Auth Tab one is left alone. Main thread.
     */
    override fun handleOnDestroy() {
        presenter.onDestroy()
        signIn.onActivityDestroyed()
        // Capacitor builds a new plugin (and so a new executor) when the activity is recreated; without this the
        // old single thread, which is not a daemon, would stay alive for the life of the process.
        if (customerExecutorLazy.isInitialized()) customerExecutor.shutdown()
        if (deviceExecutorLazy.isInitialized()) deviceExecutorLazy.value.shutdown()
        super.handleOnDestroy()
    }

    /** The bridge activity as a [ComponentActivity], or `null` when it is unavailable or finishing. */
    private fun componentActivity(): ComponentActivity? =
        (activity as? ComponentActivity)?.takeUnless { it.isFinishing || it.isDestroyed }

    /** Runs [work] on the main thread. */
    private fun onMain(work: () -> Unit) {
        bridge.executeOnMainThread(work)
    }

    /** The `present` result object `{ presented }`. */
    private fun presentResult(presented: Boolean) = JSObject().put("presented", presented)

    // endregion
}
