// JVM tests for CustomerCalls.kt: the guard every customer-executor task of the plugin runs in
// (runCustomerCall: unexpected exceptions become one REQUEST_FAILED, CustomerAuth.Failure codes pass
// through, a settled call is not settled again) and the sign-in mode choice (chooseSignInMode).
// The plugin wiring itself is checked by reading ShopifyCheckoutKitPlugin.kt and on an emulator.
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*CustomerCallsTest*'`.
package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONException
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test
import java.security.KeyStoreException

/** Tests for [runCustomerCall], [SettleOnce] and [chooseSignInMode]. */
class CustomerCallsTest {
    /** Rejections received by a guarded call, as (message, code). */
    private val rejected = mutableListOf<Pair<String, String>>()

    /** The reject lambda handed to [runCustomerCall]. */
    private val reject: (String, String) -> Unit = { message, code -> rejected += message to code }

    @Test
    fun unexpectedExceptionsRejectRequestFailed() {
        val secret = "shcat_SECRET_VALUE"
        val thrown = listOf(
            RuntimeException("token $secret"),
            KeyStoreException("key $secret"),
            JSONException("json $secret"),
        )
        for (exception in thrown) {
            rejected.clear()
            runCustomerCall(reject) { throw exception }
            assertEquals(exception.javaClass.simpleName, 1, rejected.size)
            val (message, code) = rejected.single()
            assertEquals("REQUEST_FAILED", code)
            assertTrue(message, message.contains(exception.javaClass.simpleName))
            assertFalse(message, message.contains(secret))
        }
    }

    @Test
    fun failureCodesPassThrough() {
        runCustomerCall(reject) { throw CustomerAuth.Failure("SESSION_EXPIRED", "The session expired.") }
        assertEquals(listOf("The session expired." to "SESSION_EXPIRED"), rejected)

        rejected.clear()
        var ran = false
        runCustomerCall(reject) { ran = true }
        assertTrue(ran)
        assertEquals(emptyList<Pair<String, String>>(), rejected)
    }

    @Test
    fun settledCallIsNotSettledAgain() {
        val settle = SettleOnce(reject)
        var resolved = 0
        runCustomerCall(settle::reject) {
            settle.resolve { resolved++ }
            throw IllegalStateException("listener failed after resolve")
        }
        assertEquals(1, resolved)
        assertEquals(emptyList<Pair<String, String>>(), rejected)

        val second = SettleOnce(reject)
        runCustomerCall(second::reject) { throw IllegalStateException("before resolve") }
        second.resolve { resolved++ }
        assertEquals(1, resolved)
        assertEquals(listOf("REQUEST_FAILED"), rejected.map { it.second })
    }

    @Test
    fun signInModeChoice() {
        val supported: (String) -> Boolean = { it == "com.android.chrome" }
        val never: (String) -> Boolean = { throw AssertionError("must not ask about Auth Tab support") }

        assertEquals(SignInMode.EMBEDDED, chooseSignInMode("embedded", true, "com.android.chrome", supported))
        assertEquals(SignInMode.EMBEDDED, chooseSignInMode("embedded", false, null, never))
        assertEquals(SignInMode.AUTH_TAB, chooseSignInMode("system", true, "com.android.chrome", supported))
        assertEquals(SignInMode.CUSTOM_TAB, chooseSignInMode("system", false, "com.android.chrome", supported))
        assertEquals(SignInMode.CUSTOM_TAB, chooseSignInMode("system", true, null, never))
        assertEquals(SignInMode.CUSTOM_TAB, chooseSignInMode("system", true, "org.mozilla.firefox", supported))
    }
}
