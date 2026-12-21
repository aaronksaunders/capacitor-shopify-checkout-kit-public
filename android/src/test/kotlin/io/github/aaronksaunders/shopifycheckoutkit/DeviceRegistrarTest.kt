// JVM tests for DeviceRegistrar.kt (`registerDevice`): argument validation, the request the plugin sends (URL,
// headers, JSON body) against a real local HTTP server (com.sun.net.httpserver, no extra dependency), the
// 401-refresh-retry, and the mapping of every outcome to its reject code. Tokens must never appear in a message.
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*DeviceRegistrarTest*'`.
package io.github.aaronksaunders.shopifycheckoutkit

import com.getcapacitor.JSObject
import com.getcapacitor.PluginCall
import com.sun.net.httpserver.HttpServer
import org.json.JSONObject
import org.junit.After
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Before
import org.junit.Test
import java.net.InetSocketAddress
import java.util.concurrent.CountDownLatch
import java.util.concurrent.Executors
import java.util.concurrent.TimeUnit

/** Tests for [DeviceRegistrar] over a local HTTP server. */
class DeviceRegistrarTest {
    /** One request the fake server received. */
    private data class Seen(val path: String, val method: String, val auth: String?, val type: String?, val body: String)

    /** The local server; answers with the next status of [statuses] (the last one repeats). */
    private lateinit var server: HttpServer

    /** Statuses to answer with, in order. */
    private var statuses = mutableListOf(200)

    /** Requests received, in order. */
    private val seen = mutableListOf<Seen>()

    /** Tokens handed out: each call of the token supplier appends whether it was a forced refresh. */
    private val tokenCalls = mutableListOf<Boolean>()

    /** Base URL of [server], on the loopback host the registrar allows over http. */
    private val base get() = "http://localhost:${server.address.port}"

    /** Starts the local server before each test. */
    @Before
    fun startServer() {
        server = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        server.createContext("/") { exchange ->
            seen += Seen(
                exchange.requestURI.path, exchange.requestMethod,
                exchange.requestHeaders.getFirst("Authorization"), exchange.requestHeaders.getFirst("Content-Type"),
                exchange.requestBody.readBytes().decodeToString(),
            )
            val status = if (statuses.size > 1) statuses.removeAt(0) else statuses[0]
            exchange.sendResponseHeaders(status, -1)
            exchange.close()
        }
        server.start()
    }

    /** Stops it after each test. */
    @After
    fun stopServer() = server.stop(0)

    /**
     * A registrar whose first token is `tok-1` and whose refreshed one is `tok-2`, allowed to talk to [origins]
     * (the plugin config `deviceServerOrigins`; by default the local server).
     */
    private fun registrar(signedIn: Boolean = true, origins: List<String> = listOf(base)) = DeviceRegistrar({ force ->
        tokenCalls += force
        if (!signedIn) throw CustomerAuth.Failure("NOT_SIGNED_IN", "No customer is signed in.")
        if (force) "tok-2" else "tok-1"
    }, origins)

    /** Valid options for [base], with [extra] overriding or adding keys. */
    private fun options(extra: Map<String, Any?> = emptyMap(), url: String = base): JSONObject {
        val json = JSONObject().put("serverUrl", url).put("pushToken", "fcm-token").put("platform", "android")
        extra.forEach { (key, value) -> if (value == null) json.remove(key) else json.put(key, value) }
        return json
    }

    /** The code of the failure [block] throws, or null when it does not throw. */
    private fun codeOf(block: () -> Unit): String? = try {
        block()
        null
    } catch (failure: CustomerAuth.Failure) {
        failure.code
    }

    @Test
    fun postsJsonToDevicesWithBearerToken() {
        val result = registrar().register(
            options(
                mapOf("liveActivityToken" to "la", "pushToStartToken" to "ps", "appVersion" to "1.2.3", "unregisterKey" to "key-1"),
            ),
        )
        assertEquals(true, result.getBoolean("ok"))
        val request = seen.single()
        assertEquals("/devices", request.path)
        assertEquals("POST", request.method)
        assertEquals("Bearer tok-1", request.auth)
        assertEquals("application/json", request.type)
        val body = JSONObject(request.body)
        assertEquals(setOf("platform", "pushToken", "liveActivityToken", "pushToStartToken", "appVersion", "unregisterKey"), body.keys().asSequence().toSet())
        assertEquals("android", body.getString("platform"))
        assertEquals("fcm-token", body.getString("pushToken"))
        assertEquals("la", body.getString("liveActivityToken"))
        assertEquals("ps", body.getString("pushToStartToken"))
        assertEquals("1.2.3", body.getString("appVersion"))
        assertEquals("key-1", body.getString("unregisterKey"))
        assertEquals(listOf(false), tokenCalls)
    }

    @Test
    fun omitsOptionalFieldsAndIgnoresTrailingSlash() {
        registrar().register(options(url = "$base/"))
        assertEquals("/devices", seen.single().path)
        assertEquals(setOf("platform", "pushToken"), JSONObject(seen.single().body).keys().asSequence().toSet())
    }

    @Test
    fun invalidArgumentsRejectBeforeAnythingIsSent() {
        val bad = listOf(
            options(mapOf("serverUrl" to "")),
            options(mapOf("serverUrl" to "not a url")),
            options(mapOf("serverUrl" to "ftp://localhost/")),
            options(mapOf("serverUrl" to "http://example.com")),
            options(mapOf("serverUrl" to "http://localhost.evil.com")),
            options(mapOf("serverUrl" to "https://")),
            options(mapOf("serverUrl" to "https://example.com?x=1")),
            options(mapOf("serverUrl" to "https://user:pw@example.com")),
            options(mapOf("serverUrl" to null)),
            options(mapOf("serverUrl" to 5)),
            options(mapOf("pushToken" to "")),
            options(mapOf("pushToken" to "  ")),
            options(mapOf("pushToken" to null)),
            options(mapOf("pushToken" to 7)),
            options(mapOf("liveActivityToken" to "")),
            options(mapOf("pushToStartToken" to " ")),
            options(mapOf("unregisterKey" to "")),
            options(mapOf("appVersion" to "")),
            options(mapOf("platform" to "web")),
            options(mapOf("platform" to null)),
        )
        for (json in bad) {
            assertEquals(json.toString(), "INVALID_ARGUMENT", codeOf { registrar().register(json) })
        }
        assertTrue(seen.isEmpty())
        assertTrue("token must not be read for bad arguments", tokenCalls.isEmpty())
    }

    @Test
    fun httpIsAllowedOnlyForDevelopmentHosts() {
        for (host in listOf("localhost", "127.0.0.1", "10.0.2.2")) {
            assertEquals("http://$host:8080/devices", DeviceRegistrar.endpoint("http://$host:8080"))
        }
        assertEquals("INVALID_ARGUMENT", codeOf { DeviceRegistrar.endpoint("http://example.com") })
        assertEquals("https://example.com/devices", DeviceRegistrar.endpoint(" https://example.com/ "))
        assertEquals("https://example.com/api/devices", DeviceRegistrar.endpoint("https://example.com/api"))
    }

    /** Fake transport that records the URLs it is asked to send to. */
    private class RecordingHttp : CustomerHttp {
        /** URLs received, in order. */
        val urls = mutableListOf<String>()

        /** Answers 200. */
        override fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
            urls += url
            return HttpReply(200, "")
        }
    }

    @Test
    fun serverUrlOutsideTheConfiguredOriginsIsForbiddenAndNothingIsSentOrRead() {
        val http = RecordingHttp()
        val allowed = listOf("https://good.example")
        val forbidden = listOf(
            "https://evil.example",
            "https://good.example.evil.com",
            "https://evilgood.example",
            "https://sub.good.example",
            "https://good.example:8443",
            "http://localhost:8080",
            "https://localhost",
        )
        for (url in forbidden) {
            val code = codeOf { DeviceRegistrar({ tokenCalls += it; "tok-1" }, allowed, http).register(options(url = url)) }
            assertEquals(url, "FORBIDDEN_SERVER", code)
        }
        // Credentials in the URL make it invalid before the origin is compared: `good.example` is only user info here.
        assertEquals("INVALID_ARGUMENT", codeOf {
            DeviceRegistrar({ "tok-1" }, allowed, http).register(options(url = "https://good.example@evil.com"))
        })
        assertTrue(http.urls.isEmpty())
        assertTrue("token must not be read", tokenCalls.isEmpty())
    }

    @Test
    fun configuredOriginsPassWhateverTheHostCaseOrDefaultPort() {
        val http = RecordingHttp()
        val urls = mapOf(
            "https://good.example" to listOf("https://good.example", "https://GOOD.Example/api", "https://good.example:443/"),
            "https://good.example:8443/" to listOf("https://good.example:8443"),
            "http://localhost:3000" to listOf("http://localhost:3000/x"),
        )
        for ((config, requests) in urls) {
            for (url in requests) {
                DeviceRegistrar({ "tok-1" }, listOf("https://other.example", config), http).register(options(url = url))
            }
        }
        assertEquals(
            listOf(
                "https://good.example/devices", "https://GOOD.Example/api/devices", "https://good.example:443/devices",
                "https://good.example:8443/devices", "http://localhost:3000/x/devices",
            ),
            http.urls,
        )
    }

    @Test
    fun noUsableConfiguredOriginRejectsNotConfiguredWithoutSendingOrReadingTheToken() {
        val http = RecordingHttp()
        val unusable = listOf(
            emptyList(), listOf(""), listOf("good.example"), listOf("http://example.com"),
            listOf("https://good.example/path"), listOf("https://u:p@good.example"), listOf("https://good.example?x=1"),
        )
        for (origins in unusable) {
            val code = codeOf { DeviceRegistrar({ tokenCalls += it; "tok-1" }, origins, http).register(options(url = "https://good.example")) }
            assertEquals(origins.toString(), "NOT_CONFIGURED", code)
        }
        assertTrue(http.urls.isEmpty())
        assertTrue(tokenCalls.isEmpty())
    }

    @Test
    fun nonStringConfiguredOriginMakesTheConfigUnusableNotAClassCastException() {
        // Capacitor's PluginConfig.getArray casts each entry to String and throws ClassCastException for a number.
        assertEquals(emptyList<String>(), configuredOrigins { throw ClassCastException("Integer cannot be cast to String") })
        assertEquals(listOf("https://a.example"), configuredOrigins { arrayOf("https://a.example") })
        assertEquals(emptyList<String>(), configuredOrigins { null })
        val code = codeOf { DeviceRegistrar({ "tok-1" }, configuredOrigins { throw ClassCastException() }, RecordingHttp()).register(options()) }
        assertEquals("NOT_CONFIGURED", code)
    }

    @Test
    fun encodedSlashInBasePathIsKept() {
        val http = RecordingHttp()
        DeviceRegistrar({ "tok-1" }, listOf("https://good.example"), http).register(options(url = "https://good.example/a%2Fb/"))
        assertEquals(listOf("https://good.example/a%2Fb/devices"), http.urls)
    }

    @Test
    fun differentPortOnTheRealServerSendsNothing() {
        val other = "http://localhost:${server.address.port + 1}"
        assertEquals("FORBIDDEN_SERVER", codeOf { registrar(origins = listOf(other)).register(options()) })
        assertTrue(seen.isEmpty())
        assertTrue(tokenCalls.isEmpty())
    }

    @Test
    fun notSignedInRejectsWithoutSending() {
        assertEquals("NOT_SIGNED_IN", codeOf { registrar(signedIn = false).register(options()) })
        assertTrue(seen.isEmpty())
    }

    @Test
    fun unauthorizedRefreshesOnceThenSucceeds() {
        statuses = mutableListOf(401, 200)
        registrar().register(options())
        assertEquals(listOf("Bearer tok-1", "Bearer tok-2"), seen.map { it.auth })
        assertEquals(listOf(false, true), tokenCalls)
    }

    @Test
    fun unauthorizedTwiceRejectsUnauthorized() {
        statuses = mutableListOf(401)
        assertEquals("UNAUTHORIZED", codeOf { registrar().register(options()) })
        assertEquals(2, seen.size)
    }

    @Test
    fun refusedRefreshPassesItsCodeThrough() {
        statuses = mutableListOf(401)
        val registrar = DeviceRegistrar({ force ->
            if (force) throw CustomerAuth.Failure("SESSION_EXPIRED", "The session expired.") else "tok-1"
        }, listOf(base))
        assertEquals("SESSION_EXPIRED", codeOf { registrar.register(options()) })
        assertEquals(1, seen.size)
    }

    @Test
    fun otherStatusesAreServerErrors() {
        for (status in listOf(400, 403, 404, 500, 503, 201, 204)) {
            seen.clear()
            statuses = mutableListOf(status)
            val thrown = try {
                registrar().register(options())
                null
            } catch (failure: CustomerAuth.Failure) {
                failure
            }
            assertEquals("status $status", "SERVER_ERROR", thrown?.code)
            assertTrue(thrown?.message, thrown?.message?.contains("$status") == true)
            assertEquals("a non-401 error is not retried", 1, seen.size)
        }
    }

    @Test
    fun unreachableServerIsNetworkError() {
        val dead = base
        server.stop(0)
        assertEquals("NETWORK_ERROR", codeOf { registrar().register(options(url = dead)) })
    }

    @Test
    fun redirectsAreNotFollowed() {
        // A second server the 302 points at: it must get no request, or the Bearer token would have been forwarded.
        val target = HttpServer.create(InetSocketAddress("127.0.0.1", 0), 0)
        val targetHits = mutableListOf<String>()
        target.createContext("/") { exchange ->
            targetHits += exchange.requestURI.path
            exchange.sendResponseHeaders(200, -1)
            exchange.close()
        }
        target.start()
        try {
            server.removeContext("/")
            server.createContext("/") { exchange ->
                seen += Seen(exchange.requestURI.path, exchange.requestMethod, null, null, "")
                exchange.responseHeaders.add("Location", "http://127.0.0.1:${target.address.port}/stolen")
                exchange.sendResponseHeaders(307, -1)
                exchange.close()
            }
            assertEquals("SERVER_ERROR", codeOf { registrar().register(options()) })
            assertEquals(1, seen.size)
            assertTrue("redirect target was contacted: $targetHits", targetHits.isEmpty())
        } finally {
            target.stop(0)
        }
    }

    @Test
    fun blockedRegisterDeviceDoesNotBlockTheCustomerExecutor() {
        val customer = Executors.newSingleThreadExecutor()
        val device = Executors.newSingleThreadExecutor()
        val entered = CountDownLatch(1)
        val release = CountDownLatch(1)
        try {
            // Stands for a slow app server: the request is stuck until released.
            val call = PluginCall(null, "ShopifyCheckoutKit", "1", "registerDevice", JSObject.fromJSONObject(options()))
            CustomerPluginCalls(customer, device).registerDevice(call, { entered.countDown(); release.await(); "tok-1" }, listOf(base))
            assertTrue(entered.await(5, TimeUnit.SECONDS))
            val signOutRan = CountDownLatch(1)
            customer.execute { signOutRan.countDown() }
            assertTrue("a queued sign-out must not wait for registerDevice", signOutRan.await(5, TimeUnit.SECONDS))
        } finally {
            release.countDown()
            customer.shutdown()
            device.shutdown()
        }
    }

    @Test
    fun tokenRefreshFailuresPassThroughWithTheirCode() {
        val registrar = DeviceRegistrar({ throw CustomerAuth.Failure("REQUEST_FAILED", "The token refresh failed.") }, listOf(base))
        assertEquals("REQUEST_FAILED", codeOf { registrar.register(options()) })
        assertTrue(seen.isEmpty())
    }

    @Test
    fun explicitJsonNullOptionalFieldsAreLeftOut() {
        val json = options()
        for (key in listOf("liveActivityToken", "pushToStartToken", "appVersion", "unregisterKey")) json.put(key, JSONObject.NULL)
        registrar().register(json)
        assertEquals(setOf("platform", "pushToken"), JSONObject(seen.single().body).keys().asSequence().toSet())
    }

    @Test
    fun explicitJsonNullRequiredFieldsAreInvalid() {
        for (key in listOf("serverUrl", "pushToken", "platform")) {
            val json = options().put(key, JSONObject.NULL)
            assertEquals(key, "INVALID_ARGUMENT", codeOf { registrar().register(json) })
        }
        assertTrue(seen.isEmpty())
    }

    @Test
    fun messagesNeverContainTokens() {
        val secrets = listOf("tok-1", "tok-2", "fcm-token")
        val failures = mutableListOf<CustomerAuth.Failure>()
        for (status in listOf(401, 500)) {
            statuses = mutableListOf(status)
            try {
                registrar().register(options())
            } catch (failure: CustomerAuth.Failure) {
                failures += failure
            }
        }
        try {
            DeviceRegistrar({ "tok-1" }, listOf("http://localhost:1")).register(options(url = "http://localhost:1"))
        } catch (failure: CustomerAuth.Failure) {
            failures += failure
        }
        assertEquals(3, failures.size)
        for (failure in failures) {
            for (secret in secrets) assertFalse("${failure.code}: ${failure.message}", failure.message.orEmpty().contains(secret))
        }
        assertNull(failures.firstOrNull { it.code == "INVALID_ARGUMENT" })
    }
}
