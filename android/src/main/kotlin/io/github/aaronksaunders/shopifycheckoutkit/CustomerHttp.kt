package io.github.aaronksaunders.shopifycheckoutkit

import java.net.HttpURLConnection
import java.net.URL

/** One HTTP response. */
internal data class HttpReply(
    /** Status code. */
    val status: Int,
    /** Body text (empty when none). */
    val body: String,
    /** Response headers the account reads; only `Retry-After` is filled by [UrlConnectionHttp]. */
    val headers: Map<String, String> = emptyMap(),
)

/** Sends one blocking HTTP request. The live implementation is [UrlConnectionHttp]; tests script replies. */
internal interface CustomerHttp {
    /** Sends [method] to [url] with [headers] and [body]; throws only for transport failures. */
    fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply
}

/** [HttpURLConnection] transport with 15 s connect and read timeouts. */
internal object UrlConnectionHttp : CustomerHttp {
    /** See [CustomerHttp.send]. */
    override fun send(method: String, url: String, headers: Map<String, String>, body: String?): HttpReply {
        val connection = URL(url).openConnection() as HttpURLConnection
        try {
            connection.requestMethod = method
            connection.connectTimeout = 15_000
            connection.readTimeout = 15_000
            headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
            if (body != null) {
                connection.doOutput = true
                connection.outputStream.use { it.write(body.toByteArray()) }
            }
            val status = connection.responseCode
            val stream = if (status in 200..299) connection.inputStream else connection.errorStream
            val retryAfter = connection.getHeaderField("Retry-After")
            return HttpReply(
                status, stream?.bufferedReader()?.use { it.readText() } ?: "",
                if (retryAfter == null) emptyMap() else mapOf("Retry-After" to retryAfter),
            )
        } finally {
            connection.disconnect()
        }
    }
}
