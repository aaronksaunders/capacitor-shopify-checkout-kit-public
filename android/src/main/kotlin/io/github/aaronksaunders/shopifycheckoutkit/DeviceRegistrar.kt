package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONObject
import java.net.URI

/**
 * The configured `deviceServerOrigins`, from [read] (Capacitor's `config.getArray("deviceServerOrigins")`). Empty when
 * the key is absent, and also when an entry is not a string: `getArray` casts every entry to `String` and throws
 * `ClassCastException` otherwise, which must not crash the plugin call. An empty list makes [DeviceRegistrar.register]
 * reject `NOT_CONFIGURED`, so a bad config fails closed.
 */
internal fun configuredOrigins(read: () -> Array<String>?): List<String> =
    try {
        read()?.toList().orEmpty()
    } catch (_: ClassCastException) {
        emptyList()
    }

/**
 * `registerDevice` of `src/definitions.ts`, which is the contract: POSTs the device's push tokens to
 * `<serverUrl>/devices` of the app's own server with the signed-in customer's access token as a Bearer token.
 * iOS has the same logic in `DeviceRegistrar.swift`; both are checked against the same expectations.
 *
 * Plain JVM code so it is tested against a local HTTP server. [token] returns the customer's access token
 * (see [CustomerAccount.validAccessToken]; its argument forces a refresh); the token stays in this class and the
 * request, and is never logged or put in a failure message.
 *
 * Where the token may go is decided natively, not by JavaScript: `serverUrl` must have exactly the origin (scheme,
 * host ignoring case, port) of one entry of [allowedOrigins], the app's `plugins.ShopifyCheckoutKit.deviceServerOrigins`
 * in `capacitor.config`. Otherwise a script injected into the web view could ask for the token to be sent to its own
 * server. Order of work: `NOT_CONFIGURED` when no usable origin is configured, validate `serverUrl` (`INVALID_ARGUMENT`),
 * `FORBIDDEN_SERVER` when its origin is not listed, validate the other arguments (nothing is read or sent when they are
 * bad), get the token (`NOT_SIGNED_IN` and the like), send. HTTP 401 refreshes the token once and sends again, as
 * [CustomerAccount.customerApi] does; a second 401 fails `UNAUTHORIZED`. Redirects are not followed ([NoRedirectHttp]),
 * so the token cannot be forwarded elsewhere; a 3xx fails `SERVER_ERROR`. Failures are [CustomerAuth.Failure]s with
 * `NOT_CONFIGURED`, `INVALID_ARGUMENT`, `FORBIDDEN_SERVER`, `UNAUTHORIZED`, `SERVER_ERROR` or `NETWORK_ERROR`; what [token] throws (`NOT_SIGNED_IN`,
 * `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through.
 */
internal class DeviceRegistrar(
    /** Returns a valid access token; `true` forces a refresh. Throws like [CustomerAccount.validAccessToken]. */
    private val token: (forceRefresh: Boolean) -> String,
    /**
     * Configured `deviceServerOrigins`: `https://host[:port]` (or `http://` for a development host), no path, user
     * info, query or fragment. Entries that are not like that are ignored, so a typo leaves fewer origins, never more.
     */
    allowedOrigins: List<String>,
    /** Network transport. */
    private val http: CustomerHttp = NoRedirectHttp,
) {
    /** Origins of [allowedOrigins] that are usable, as [origin] spells them. */
    private val origins = allowedOrigins.mapNotNull { parse(it.trim())?.takeIf { uri -> uri.rawPath.orEmpty() in setOf("", "/") }?.let(::origin) }.toSet()

    /** Registers the device described by [options] (the `registerDevice` options) and returns `{ok: true}`. */
    fun register(options: JSONObject): JSONObject {
        if (origins.isEmpty()) {
            throw CustomerAuth.Failure("NOT_CONFIGURED", "Set plugins.ShopifyCheckoutKit.deviceServerOrigins in capacitor.config to the origin of your server.")
        }
        val url = endpoint(options.opt("serverUrl"))
        if (origin(URI(url)) !in origins) {
            throw CustomerAuth.Failure("FORBIDDEN_SERVER", "serverUrl is not one of the configured deviceServerOrigins.")
        }
        val body = JSONObject().put("platform", platform(options.opt("platform")))
            .put("pushToken", requiredText(options.opt("pushToken"), "pushToken"))
        for (key in listOf("liveActivityToken", "pushToStartToken", "appVersion", "unregisterKey")) {
            optionalText(options.opt(key), key)?.let { body.put(key, it) }
        }
        val text = body.toString()
        var reply = send(url, token(false), text)
        if (reply.status == 401) reply = send(url, token(true), text)
        return when {
            reply.status == 200 -> JSONObject().put("ok", true)
            reply.status == 401 -> throw CustomerAuth.Failure("UNAUTHORIZED", "The server rejected the customer's token (HTTP 401).", status = 401)
            else -> throw CustomerAuth.Failure("SERVER_ERROR", "The server answered HTTP ${reply.status}.", status = reply.status)
        }
    }

    /** Sends one POST; a transport error becomes `NETWORK_ERROR` naming only the exception class. */
    private fun send(url: String, accessToken: String, body: String): HttpReply = try {
        http.send(
            "POST", url,
            mapOf("Authorization" to "Bearer $accessToken", "Content-Type" to "application/json"), body,
        )
    } catch (error: Exception) {
        throw CustomerAuth.Failure("NETWORK_ERROR", "The request to the server failed: ${error.javaClass.simpleName}.")
    }

    /** Constants and argument checks. */
    companion object {
        /** Hosts that may use plain `http://`: this machine, and the Android emulator's alias for the host machine. */
        private val DEVELOPMENT_HOSTS = setOf("localhost", "127.0.0.1", "10.0.2.2")

        /**
         * `<serverUrl>/devices` for [value], the `serverUrl` option. It must be a string holding an `https://` URL
         * with a host, or an `http://` one whose host is in [DEVELOPMENT_HOSTS]; surrounding whitespace and trailing
         * slashes are dropped; user info (credentials in the URL), a query or a fragment are refused. Throws
         * `INVALID_ARGUMENT`; whether the origin is allowed is checked by [register].
         */
        fun endpoint(value: Any?): String {
            val text = (value as? String)?.trim().orEmpty()
            if (parse(text) == null) {
                throw CustomerAuth.Failure(
                    "INVALID_ARGUMENT",
                    "serverUrl must be an https URL (http only for localhost, 127.0.0.1 or 10.0.2.2) without credentials, query or fragment.",
                )
            }
            return text.trimEnd('/') + "/devices"
        }

        /** [text] as a URI when it is a valid `serverUrl` shape (see [endpoint]), else `null`. */
        private fun parse(text: String): URI? {
            val uri = runCatching { URI(text) }.getOrNull() ?: return null
            val host = uri.host?.lowercase() ?: return null
            val allowed = uri.scheme?.lowercase() == "https" || (uri.scheme?.lowercase() == "http" && host in DEVELOPMENT_HOSTS)
            return uri.takeIf { allowed && it.rawUserInfo == null && it.rawQuery == null && it.rawFragment == null }
        }

        /** `scheme://host:port` of [uri] with the scheme and host lower-cased and the default port filled in. */
        private fun origin(uri: URI): String {
            val scheme = uri.scheme.lowercase()
            return "$scheme://${uri.host.lowercase()}:${if (uri.port == -1) if (scheme == "https") 443 else 80 else uri.port}"
        }

        /** [value] when it is `ios` or `android`, else `INVALID_ARGUMENT`. */
        private fun platform(value: Any?): String =
            (value as? String)?.takeIf { it == "ios" || it == "android" }
                ?: throw CustomerAuth.Failure("INVALID_ARGUMENT", "platform must be 'ios' or 'android'.")

        /** [value] as a non-blank string, else `INVALID_ARGUMENT` naming [name]. */
        private fun requiredText(value: Any?, name: String): String =
            (value as? String)?.takeIf { it.isNotBlank() }
                ?: throw CustomerAuth.Failure("INVALID_ARGUMENT", "$name is required and must not be empty.")

        /** `null` when [value] is absent, else [requiredText]. */
        private fun optionalText(value: Any?, name: String): String? =
            if (value == null || value == JSONObject.NULL) null else requiredText(value, name)
    }
}
