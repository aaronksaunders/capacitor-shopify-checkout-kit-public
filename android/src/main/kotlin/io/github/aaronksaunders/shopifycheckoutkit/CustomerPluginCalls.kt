package io.github.aaronksaunders.shopifycheckoutkit

import android.content.Intent
import androidx.activity.ComponentActivity
import androidx.activity.result.ActivityResultLauncher
import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.shopify.checkoutkit.checkout.ShopifyCheckout
import org.json.JSONObject
import java.util.concurrent.ExecutorService

/**
 * The customer-account plugin calls that read or write through the Customer Account API, and the network half of
 * `presentCart`, run off Capacitor's plugin thread. [ShopifyCheckoutKitPlugin] keeps the `@PluginMethod` entry points (Capacitor needs them on the
 * plugin class) and hands the work here, so the plugin file stays a thin adapter.
 *
 * Every task runs on [executor], one at a time, inside [runCustomerCall]: an unexpected exception rejects
 * `REQUEST_FAILED` instead of reaching the thread's uncaught-exception handler, which on Android kills the app.
 */
internal class CustomerPluginCalls(
    private val executor: ExecutorService,
    /** Runs `registerDevice` only: it waits on the app's own server (up to about 60 s), so it must not delay a sign-out queued on [executor]. */
    private val deviceExecutor: ExecutorService,
) {

    /**
     * Runs [work] on [on] (the customer executor by default) and resolves [call] with its JSON; every failure becomes a rejection through
     * [runCustomerCall].
     */
    fun resolveJson(call: PluginCall, on: ExecutorService = executor, work: () -> JSONObject) {
        on.execute {
            runCustomerCall(call::reject) {
                call.resolve(JSObject.fromJSONObject(work()))
            }
        }
    }

    /**
     * Runs [CartCheckout.prepare] for `presentCart` on the executor and hands the cart to [then], also on the
     * executor; failures reject through [runCustomerCall].
     *
     * [then] is queued as a second task, so customer calls that arrived while the cart was being prepared run first.
     * Without that a `signOutCustomer` made meanwhile would still be waiting when presentation checks who is
     * signed in.
     */
    fun prepareCart(
        call: PluginCall,
        checkout: CartCheckout,
        config: StorefrontConfig?,
        then: (PreparedCartCheckout) -> Unit,
    ) {
        executor.execute {
            runCustomerCall(call::reject) {
                val prepared = checkout.prepare(call.data, config)
                executor.execute { runCustomerCall(call::reject) { then(prepared) } }
            }
        }
    }

    /**
     * Removes the customer from [cartId] on the executor, for a cart `presentCart` will not present. Best effort:
     * nothing is reported, also when the executor was already shut down with the activity.
     */
    fun removeCustomer(account: CustomerAccount, cartId: String) {
        runCatching { executor.execute { runCatching { account.removeCustomer(cartId) } } }
    }

    /** Runs one order query (`list`, `detail` or `tracking` of [CustomerOrders]) and resolves with its JSON. */
    fun order(call: PluginCall, account: CustomerAccount, query: (CustomerOrders) -> JSONObject) =
        resolveJson(call) { query(CustomerOrders(account::customerApi)) }

    /** Reads the profile (see [CustomerProfileReader.read]) and resolves with its JSON. */
    fun profile(call: PluginCall, account: CustomerAccount) =
        resolveJson(call) { CustomerProfileReader(account::customerApi).read() }

    /**
     * Registers the device with the app's server (see [DeviceRegistrar.register]) and resolves `{ok: true}`. The
     * customer's access token is read here, natively, through [CustomerAccount.validAccessToken]; it never reaches
     * JavaScript. [origins] are the servers it may send to (see [DeviceRegistrar]). Runs on [deviceExecutor];
     * [token] is [CustomerAccount.validAccessToken], which is synchronized, so it is safe off the customer executor.
     */
    fun registerDevice(call: PluginCall, token: (Boolean) -> String, origins: List<String>) =
        resolveJson(call, deviceExecutor) { DeviceRegistrar(token, origins).register(call.data) }

    /**
     * Reads `addressId` (a missing one rejects `INVALID_OPTIONS`) and runs [write] with it, resolving with the
     * refreshed profile JSON.
     */
    fun address(call: PluginCall, account: CustomerAccount, write: (CustomerAddressWriter, String) -> JSONObject) {
        val id = call.getString("addressId") ?: return call.reject("addressId is required.", "INVALID_OPTIONS")
        resolveJson(call) { write(CustomerAddressWriter(account::customerApi), id) }
    }

    /** Attaches the customer to `cartId` and resolves `{checkoutUrl, customerId}` (see [CustomerAccount.attach]). */
    fun attach(call: PluginCall, account: CustomerAccount) {
        val cartId = call.getString("cartId")?.takeIf { it.isNotEmpty() }
            ?: return call.reject("cartId is required.", "INVALID_OPTIONS")
        resolveJson(call) { account.attach(cartId) }
    }

    /**
     * Signs out (see [CustomerAccount.signOut]), then on the main thread ([onMain]) runs [clearCookies] and clears
     * the preloaded checkout, which may have been loaded with the customer's details, and resolves. Then calls
     * [announceSignedOut], only when a session existed. [SettleOnce] makes sure the call settles once even when a
     * step throws after resolving.
     */
    fun signOut(
        call: PluginCall,
        account: CustomerAccount,
        onMain: (() -> Unit) -> Unit,
        clearCookies: () -> Unit,
        announceSignedOut: () -> Unit,
    ) {
        val cartId = call.getString("cartId")?.takeIf { it.isNotEmpty() }
        val settle = SettleOnce(call::reject)
        executor.execute {
            runCustomerCall(settle::reject) {
                val hadSession = account.signOut(cartId)
                onMain {
                    runCustomerCall(settle::reject) {
                        clearCookies()
                        ShopifyCheckout.clearPreload()
                        settle.resolve { call.resolve() }
                        if (hadSession) announceSignedOut()
                    }
                }
            }
        }
    }

    /**
     * Validates the sign-in options and shows the page through [signIn]. `presentation` is `embedded` (the
     * default: a WebView dialog inside the app, which shares the app-wide cookie store, so when it ends without
     * a session the Shopify cookies are cleared, see [ShopifyCookies]) or `system` (an Auth Tab when the default
     * browser supports one, Chrome 137 or later, otherwise a Custom Tab whose callback arrives through
     * [CustomerAuthRedirectActivity], see [chooseSignInMode]); anything else rejects `INVALID_OPTIONS`. `loginHint`
     * (an email) and `locale` (a BCP 47 tag) are validated by [CustomerAuth.signInHints] and a bad one rejects
     * `INVALID_OPTIONS`. No usable activity rejects `NO_ACTIVITY`; a sign-in already on screen rejects
     * `SIGN_IN_FAILED`. `system` has not been verified end to end on Android: on an emulator with Chrome 109 the
     * Custom Tab fallback returned `SIGN_IN_CANCELLED`. [onMain] runs work on the main thread; [activity] is the
     * usable bridge activity or `null`; [authTabLauncher] is the Auth Tab launcher, or `null` when it could not be
     * registered.
     */
    fun signIn(
        call: PluginCall,
        account: CustomerAccount,
        signIn: CustomerSignIn,
        onMain: (() -> Unit) -> Unit,
        activity: () -> ComponentActivity?,
        authTabLauncher: () -> ActivityResultLauncher<Intent>?,
    ) {
        val presentation = call.getString("presentation") ?: "embedded"
        if (presentation !in setOf("system", "embedded")) {
            return call.reject("presentation must be 'system' or 'embedded'.", "INVALID_OPTIONS")
        }
        val (loginHint, locale) = try {
            CustomerAuth.signInHints(call.data)
        } catch (failure: CustomerAuth.Failure) {
            return call.reject(failure.message, failure.code)
        }
        val config = account.config
        val attempt = CustomerAuth.attempt(config.shopId, config.clientId, config.scopes, loginHint, locale)
        onMain {
            if (signIn.current != null) return@onMain call.reject("A sign-in is already in progress.", "SIGN_IN_FAILED")
            val host = activity()
                ?: return@onMain call.reject(PluginCodes.NO_ACTIVITY_MESSAGE, PluginCodes.NO_ACTIVITY)
            signIn.show(call, host, account, attempt, presentation, authTabLauncher())
        }
    }
}
