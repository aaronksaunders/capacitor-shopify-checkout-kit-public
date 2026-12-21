// JVM tests for `presentCart` up to the point of presenting (CartCheckout.prepare): option validation, the
// `cartCreate` request, reject codes, attaching the customer and falling back to a fresh anonymous cart when that
// fails; which store the customer may be attached to; the signed-in check just before presenting; the order of
// that step against other queued customer calls; plus the result shape and the plugin declaring the method. Driven through a scripted HTTP fake and an
// attach lambda. Presenting itself and the pending checkout record are `present`'s code path and are covered
// there and on device. Mirrors ios/Tests/.../PresentCartTests.swift.
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*PresentCartTest'`.
package io.github.aaronksaunders.shopifycheckoutkit

import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.getcapacitor.PluginMethod
import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNotNull
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Before
import org.junit.Test
import java.io.IOException
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** A valid variant GID. */
private const val VARIANT = "gid://shopify/ProductVariant/44713213985049"

/** ID of the cart the scripted reply creates. */
private const val CART_ID = "gid://shopify/Cart/abc?key=k1"

/** Checkout URL of the cart the scripted reply creates. */
private const val CART_URL = "https://shop.myshopify.com/cart/c/abc?key=k1"

/** Checkout URL a successful attach returns. */
private const val ATTACHED_URL = "https://shop.myshopify.com/cart/c/abc?key=k2"

/** ID of the second cart, created when attaching to the first one failed. */
private const val FRESH_ID = "gid://shopify/Cart/def?key=k3"

/** Checkout URL of the second cart. */
private const val FRESH_URL = "https://shop.myshopify.com/cart/c/def?key=k3"

/**
 * [CustomerHttp] answering with [queued] replies first, then every request with [reply] (`null`: transport
 * failure); records the requests.
 */
private class CartHttp : CustomerHttp {
    /** The scripted reply. */
    var reply: HttpReply? = null

    /** Replies used once each, in order, before [reply]. */
    val queued = ArrayDeque<HttpReply>()

    /** Requests received. */
    val sent = mutableListOf<Request>()

    /** One recorded request. */
    data class Request(
        /** HTTP method. */
        val method: String,
        /** Request URL. */
        val url: String,
        /** Request headers. */
        val headers: Map<String, String>,
        /** Request body. */
        val body: String?,
    )

    /** See [CustomerHttp.send]. */
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
        sent += Request(method, url, headers, body)
        return queued.removeFirstOrNull() ?: reply ?: throw IOException("offline")
    }
}

/** A successful `cart` object. */
private fun cart() = JSONObject().put("id", CART_ID).put("checkoutUrl", CART_URL)

/** A `cartCreate` reply with the given cart and user error messages. */
private fun created(cart: Any = cart(), vararg userErrors: String) = HttpReply(
    200,
    JSONObject().put(
        "data",
        JSONObject().put(
            "cartCreate",
            JSONObject().put("cart", cart)
                .put("userErrors", JSONArray(userErrors.map { JSONObject().put("message", it) })),
        ),
    ).toString(),
)

/** The second cart's `cart` object. */
private fun freshCart() = JSONObject().put("id", FRESH_ID).put("checkoutUrl", FRESH_URL)

/** One cart line. */
private fun line(merchandiseId: Any? = VARIANT, quantity: Any? = 1) =
    JSONObject().put("merchandiseId", merchandiseId).put("quantity", quantity)

/** Options holding [lines]. */
private fun options(vararg lines: Any) = JSONObject().put("lines", JSONArray(lines.toList()))

/** The customer who is signed in when a cart is attached. */
private const val CUSTOMER = "gid://shopify/Customer/1"

/** [CartCheckout], [PreparedCartCheckout], [CustomerPluginCalls.prepareCart] and the plugin method. */
class PresentCartTest {
    /** Settings used by every test. */
    private val config = StorefrontConfig("shop.myshopify.com", "sf", "2026-10")

    /** Scripted network; answers with a created cart unless a test changes it. */
    private lateinit var http: CartHttp

    /** Cart IDs passed to the attach lambda, in order. */
    private lateinit var attached: MutableList<String>

    /** Fresh fakes before every test. */
    @Before
    fun setUp() {
        http = CartHttp().apply { reply = created() }
        attached = mutableListOf()
    }

    /** A [CartCheckout] whose attach succeeds with [ATTACHED_URL]. */
    private fun signedIn() = CartCheckout(http) { id ->
        attached += id
        JSONObject().put("checkoutUrl", ATTACHED_URL).put("customerId", "gid://shopify/Customer/1")
    }

    /** A [CartCheckout] without customer accounts. */
    private fun anonymous() = CartCheckout(http)

    /** The failure [CartCheckout.prepare] throws. */
    private fun failure(
        checkout: CartCheckout,
        options: JSONObject,
        settings: StorefrontConfig? = config,
    ): CustomerAuth.Failure {
        try {
            checkout.prepare(options, settings)
        } catch (failure: CustomerAuth.Failure) {
            return failure
        }
        fail("expected a failure for $options")
        throw AssertionError()
    }

    @Test
    fun sendsCartCreateWithTheLinesToTheStorefrontApi() {
        anonymous().prepare(options(line(quantity = 2), line("gid://shopify/ProductVariant/2")), config)

        val request = http.sent.single()
        assertEquals("POST", request.method)
        assertEquals("https://shop.myshopify.com/api/2026-10/graphql.json", request.url)
        assertEquals("application/json", request.headers["Content-Type"])
        assertEquals("sf", request.headers["X-Shopify-Storefront-Access-Token"])
        val body = JSONObject(request.body!!)
        val query = body.getString("query")
        assertTrue(query.contains("cartCreate"))
        assertTrue(query.contains("checkoutUrl"))
        assertTrue(query.contains("userErrors"))
        val lines = body.getJSONObject("variables").getJSONObject("input").getJSONArray("lines")
        assertEquals(2, lines.length())
        assertEquals(VARIANT, lines.getJSONObject(0).getString("merchandiseId"))
        assertEquals(2, lines.getJSONObject(0).getInt("quantity"))
        assertEquals("gid://shopify/ProductVariant/2", lines.getJSONObject(1).getString("merchandiseId"))
        assertEquals(1, lines.getJSONObject(1).getInt("quantity"))
    }

    @Test
    fun withoutCustomerAccountsPresentsTheCartUrlAnonymously() {
        assertEquals(
            PreparedCartCheckout(CART_ID, CART_URL, customerAttached = false, linkAction = null),
            anonymous().prepare(options(line()), config),
        )
    }

    @Test
    fun attachesTheCustomerByDefaultAndPresentsTheUrlAttachReturns() {
        val prepared = signedIn().prepare(options(line()), config)

        assertEquals(listOf(CART_ID), attached)
        assertEquals(PreparedCartCheckout(CART_ID, ATTACHED_URL, customerAttached = true, linkAction = null), prepared)
    }

    @Test
    fun attachCustomerFalseNeverAttaches() {
        val prepared = signedIn().prepare(options(line()).put("attachCustomer", false), config)

        assertTrue(attached.isEmpty())
        assertEquals(CART_URL, prepared.checkoutUrl)
        assertFalse(prepared.customerAttached)
    }

    @Test
    fun anyAttachFailureFallsBackToAFreshAnonymousCart() {
        val failures = listOf(
            CustomerAuth.Failure("NOT_SIGNED_IN", "No customer is signed in."),
            CustomerAuth.Failure("SESSION_EXPIRED", "Refresh refused."),
            CustomerAuth.Failure("REQUEST_FAILED", "offline"),
            CustomerAuth.Failure("CART_UPDATE_FAILED", "no"),
            IllegalStateException("keystore"),
        )
        for (thrown in failures) {
            http.sent.clear()
            http.queued.addAll(listOf(created(), created(freshCart())))
            val prepared = CartCheckout(http) { throw thrown }.prepare(options(line()), config)
            assertEquals(thrown.toString(), PreparedCartCheckout(FRESH_ID, FRESH_URL, false, null), prepared)
            assertEquals(thrown.toString(), 2, http.sent.size)
            assertEquals(thrown.toString(), http.sent[0], http.sent[1])
        }
    }

    @Test
    fun attachWithoutACheckoutUrlFallsBackToAFreshAnonymousCart() {
        http.queued.addAll(listOf(created(), created(freshCart())))

        val prepared = CartCheckout(http) { JSONObject() }.prepare(options(line()), config)

        assertEquals(PreparedCartCheckout(FRESH_ID, FRESH_URL, false, null), prepared)
    }

    @Test
    fun whenTheFreshCartCannotBeCreatedItsErrorRejects() {
        val replies = mapOf(
            HttpReply(500, "oops") to "REQUEST_FAILED",
            created(cart(), "Sold out.") to "CART_UPDATE_FAILED",
        )
        for ((second, code) in replies) {
            http.queued.addAll(listOf(created(), second))
            val checkout = CartCheckout(http) { throw CustomerAuth.Failure("NOT_SIGNED_IN", "no") }
            assertEquals(code, failure(checkout, options(line())).code)
        }
    }

    @Test
    fun linkActionIsCarriedToPresentation() {
        assertEquals("cancel", anonymous().prepare(options(line()).put("linkAction", "cancel"), config).linkAction)
        assertNull(anonymous().prepare(options(line()), config).linkAction)
    }

    @Test
    fun invalidOptionsRejectWithoutARequest() {
        val bad = listOf(
            JSONObject(),
            options(),
            JSONObject().put("lines", "x"),
            options(JSONObject.NULL),
            options(line(merchandiseId = null)),
            options(line(quantity = null)),
            options(line("")),
            options(line(44)),
            options(line("44713213985049")),
            options(line("gid://shopify/Product/1")),
            options(line("gid://shopify/ProductVariant/")),
            options(line("gid://shopify/ProductVariant/abc")),
            options(line("$VARIANT/x")),
            options(line(" x$VARIANT")),
            options(line(quantity = 0)),
            options(line(quantity = -1)),
            options(line(quantity = 1.5)),
            options(line(quantity = "1")),
            options(line(quantity = true)),
            options(line(quantity = 2147483648L)),
            options(line(quantity = 1e19)),
            options(line(), line(quantity = 0)),
        )
        for (options in bad) {
            assertEquals(options.toString(), "INVALID_OPTIONS", failure(signedIn(), options).code)
        }
        assertTrue(http.sent.isEmpty())
        assertTrue(attached.isEmpty())
    }

    @Test
    fun acceptsTheLargestGraphQlIntAsQuantity() {
        anonymous().prepare(options(line(quantity = 2147483647)), config)

        val body = JSONObject(http.sent.single().body!!)
        val sent = body.getJSONObject("variables").getJSONObject("input").getJSONArray("lines")
        assertEquals(2147483647L, sent.getJSONObject(0).getLong("quantity"))
    }

    @Test
    fun notConfiguredRejectsWithoutARequest() {
        assertEquals("NOT_CONFIGURED", failure(signedIn(), options(line()), null).code)
        assertTrue(http.sent.isEmpty())
        assertTrue(attached.isEmpty())
    }

    @Test
    fun optionsAreCheckedBeforeTheConfiguration() {
        assertEquals("INVALID_OPTIONS", failure(anonymous(), options(), null).code)
    }

    @Test
    fun failedRequestsRejectRequestFailed() {
        val replies = listOf(
            null,
            HttpReply(500, "oops"),
            HttpReply(401, created().body),
            HttpReply(200, """{"errors":[{"message":"bad token"}]}"""),
            HttpReply(200, "<html>"),
            HttpReply(200, "{}"),
        )
        for (reply in replies) {
            http.reply = reply
            assertEquals("$reply", "REQUEST_FAILED", failure(signedIn(), options(line())).code)
        }
        assertTrue(attached.isEmpty())
    }

    @Test
    fun userErrorsRejectCartUpdateFailedWithTheirMessagesEvenWithACart() {
        http.reply = created(cart(), "The merchandise does not exist.")

        val failure = failure(signedIn(), options(line()))

        assertEquals("CART_UPDATE_FAILED", failure.code)
        assertTrue(failure.message!!.contains("The merchandise does not exist."))
        assertTrue(attached.isEmpty())
    }

    @Test
    fun missingCartIdOrCheckoutUrlRejectsCartUpdateFailed() {
        val carts = listOf(JSONObject.NULL, JSONObject().put("id", CART_ID), JSONObject().put("checkoutUrl", CART_URL))
        for (cart in carts) {
            http.reply = created(cart)
            assertEquals("$cart", "CART_UPDATE_FAILED", failure(signedIn(), options(line())).code)
        }
        assertTrue(attached.isEmpty())
    }

    /** A `cartCreate` reply whose cart holds [total] units, with one warning saying [warning]. */
    private fun stocked(total: Int, warning: String) = HttpReply(
        200,
        JSONObject().put(
            "data",
            JSONObject().put(
                "cartCreate",
                JSONObject().put("cart", cart().put("totalQuantity", total))
                    .put("userErrors", JSONArray())
                    .put(
                        "warnings",
                        JSONArray().put(JSONObject().put("code", "MERCHANDISE_OUT_OF_STOCK").put("message", warning)),
                    ),
            ),
        ).toString(),
    )

    @Test
    fun asksCartCreateForTheTotalQuantityAndTheWarnings() {
        anonymous().prepare(options(line()), config)

        val query = JSONObject(http.sent.single().body!!).getString("query")
        assertTrue(query.contains("totalQuantity"))
        assertTrue(query.contains("warnings { code message }"))
    }

    @Test
    fun anEmptyCartRejectsCartUpdateFailedWithTheWarnings() {
        http.reply = stocked(0, "The product is already sold out.")

        val failure = failure(signedIn(), options(line()))

        assertEquals("CART_UPDATE_FAILED", failure.code)
        assertTrue(failure.message!!.contains("The product is already sold out."))
        assertTrue(attached.isEmpty())
    }

    @Test
    fun anEmptyCartWithoutAWarningRejectsCartUpdateFailed() {
        http.reply = created(cart().put("totalQuantity", 0))

        assertEquals("CART_UPDATE_FAILED", failure(anonymous(), options(line())).code)
    }

    @Test
    fun preparesACartThatHasFewerUnitsThanAskedFor() {
        http.reply = stocked(1, "Only 1 item was added.")

        assertEquals(CART_ID, anonymous().prepare(options(line()), config).cartId)
    }

    @Test
    fun attachesOnlyWhenTheAccountsStoreIsTheCartsStore() {
        assertTrue(CartCheckout.attachesCustomer("shop.myshopify.com", "shop.myshopify.com"))
        assertTrue(CartCheckout.attachesCustomer("Shop.MyShopify.com", "shop.myshopify.com"))
        assertFalse(CartCheckout.attachesCustomer("other.myshopify.com", "shop.myshopify.com"))
        assertFalse(CartCheckout.attachesCustomer(null, "shop.myshopify.com"))
        assertFalse(CartCheckout.attachesCustomer("shop.myshopify.com", null))
        assertFalse(CartCheckout.attachesCustomer(null, null))
    }

    @Test
    fun remembersWhoWasSignedInWhenItAttached() {
        var signedIn: String? = CUSTOMER
        val checkout = CartCheckout(http, signedInCustomerId = { signedIn }) {
            // A sign-out right after Shopify answered must not change who the cart belongs to.
            signedIn = null
            JSONObject().put("checkoutUrl", ATTACHED_URL)
        }

        assertEquals(CUSTOMER, checkout.prepare(options(line()), config).customerId)
    }

    @Test
    fun anAnonymousCartRemembersNoCustomer() {
        val checkout = CartCheckout(http, signedInCustomerId = { CUSTOMER })

        assertNull(checkout.prepare(options(line()), config).customerId)
    }

    /** What [PreparedCartCheckout.presentIfStillSignedIn] did, in order. */
    private fun guard(prepared: PreparedCartCheckout, signedInNow: String?): List<String> {
        val done = mutableListOf<String>()
        prepared.presentIfStillSignedIn(
            signedInNow,
            removeCustomer = { done += "remove $it" },
            reject = { done += "reject ${it.code}" },
            present = { done += "present" },
        )
        return done
    }

    @Test
    fun presentsAnAttachedCartWhileTheSameCustomerIsSignedIn() {
        val prepared = PreparedCartCheckout(CART_ID, ATTACHED_URL, true, null, CUSTOMER)

        assertEquals(listOf("present"), guard(prepared, CUSTOMER))
    }

    @Test
    fun refusesAnAttachedCartOnceThatCustomerIsNoLongerSignedIn() {
        val prepared = PreparedCartCheckout(CART_ID, ATTACHED_URL, true, null, CUSTOMER)
        for (signedInNow in listOf(null, "gid://shopify/Customer/2")) {
            assertEquals(listOf("remove $CART_ID", "reject NOT_SIGNED_IN"), guard(prepared, signedInNow))
        }
        assertEquals(
            listOf("remove $CART_ID", "reject NOT_SIGNED_IN"),
            guard(prepared.copy(customerId = null), null),
        )
    }

    @Test
    fun presentsAnAnonymousCartWhoeverIsSignedIn() {
        val prepared = PreparedCartCheckout(CART_ID, CART_URL, false, null)
        for (signedInNow in listOf(null, CUSTOMER)) {
            assertEquals(listOf("present"), guard(prepared, signedInNow))
        }
    }

    @Test
    fun customerCallsQueuedWhilePreparingRunBeforePresentation() {
        val executor = Executors.newSingleThreadExecutor()
        val order = mutableListOf<String>()
        val done = CountDownLatch(1)
        // Stands for a `signOutCustomer` that arrives while `presentCart` is still making requests.
        val checkout = CartCheckout(http) {
            executor.execute { order += "sign out" }
            JSONObject().put("checkoutUrl", ATTACHED_URL)
        }
        val data = JSObject.fromJSONObject(options(line()))
        val call = PluginCall(null, "ShopifyCheckoutKit", "1", "presentCart", data)

        CustomerPluginCalls(executor, executor).prepareCart(call, checkout, config) {
            order += "present"
            done.countDown()
        }

        assertTrue(done.await(5, TimeUnit.SECONDS))
        executor.shutdown()
        assertEquals(listOf("sign out", "present"), order)
    }

    @Test
    fun resultHasTheJavaScriptShape() {
        val prepared = PreparedCartCheckout(CART_ID, CART_URL, customerAttached = true, linkAction = "cancel")
        for (presented in listOf(true, false)) {
            val result = prepared.result(presented)
            assertEquals(setOf("presented", "cartId", "checkoutUrl", "customerAttached"), result.keys().asSequence().toSet())
            assertEquals(presented, result.getBoolean("presented"))
            assertEquals(CART_ID, result.getString("cartId"))
            assertEquals(CART_URL, result.getString("checkoutUrl"))
            assertTrue(result.getBoolean("customerAttached"))
        }
    }

    @Test
    fun pluginDeclaresPresentCart() {
        val method = ShopifyCheckoutKitPlugin::class.java.methods.firstOrNull {
            it.name == "presentCart" && it.parameterTypes.contentEquals(arrayOf(PluginCall::class.java))
        }
        assertNotNull("ShopifyCheckoutKitPlugin.presentCart(PluginCall) is missing", method)
        assertNotNull("presentCart needs @PluginMethod", method!!.getAnnotation(PluginMethod::class.java))
    }
}
