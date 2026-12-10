package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import java.time.LocalDate
import java.time.OffsetDateTime

/**
 * The signed-in customer's orders, read from the Customer Account API: `getCustomerOrders`,
 * `getCustomerOrder` and `getOrderTracking` of `src/definitions.ts`, which is the contract. iOS has
 * the same logic in `CustomerOrders.swift`; both are checked against the same expectations.
 *
 * Plain JVM code: [api] sends one GraphQL request with the customer's access token and returns its
 * `data` (see [CustomerAccount.customerApi]), so the class is unit tested without a network. Every
 * failure is a [CustomerAuth.Failure]: `INVALID_OPTIONS` for bad input (checked before any request),
 * `ORDER_NOT_FOUND`, `REQUEST_FAILED` for an answer without the expected shape, and whatever [api]
 * throws (`NOT_SIGNED_IN`, `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through unchanged.
 */
internal class CustomerOrders(
    /** Sends a GraphQL query to the Customer Account API and returns its `data`. */
    private val api: (query: String, variables: JSONObject) -> JSONObject,
) {
    /**
     * One page of orders. [options] is the JSON of `CustomerOrdersOptions`.
     */
    fun list(options: JSONObject): JSONObject {
        val first = readFirst(options)
        val after = options.optionalText("after", allowBlank = false)
        val sortKey = SORT_KEYS[options.optionalText("sortBy") ?: "processedAt"]
            ?: throw invalid("sortBy must be processedAt, total or orderNumber.")
        val reverse = if (options.has("reverse") && !options.isNull("reverse")) {
            options.opt("reverse") as? Boolean ?: throw invalid("reverse must be true or false.")
        } else {
            true
        }
        val filter = options.optJSONObject("filter")
        val query = buildQuery(
            options.optionalText("search"),
            filter?.optionalText("processedAfter")?.also(::requireDate),
            filter?.optionalText("processedBefore")?.also(::requireDate),
        )
        val variables = JSONObject().put("first", first).put("sortKey", sortKey).put("reverse", reverse)
        if (after != null) variables.put("after", after)
        if (query != null) variables.put("query", query)
        val connection = orderConnection(api(OrderQueries.LIST_QUERY, variables))
        val nodes = connection.optJSONArray("nodes") ?: JSONArray()
        val result = JSONArray()
        for (i in 0 until nodes.length()) {
            result.put(OrderMapping.summary(nodes.getJSONObject(i)))
        }
        val pageInfo = connection.optJSONObject("pageInfo")
        val cursor = pageInfo?.optStringOrNull("endCursor")
        val hasNext = pageInfo?.optBoolean("hasNextPage", false) == true && cursor != null
        return JSONObject().put("orders", result).put("hasNextPage", hasNext).apply { if (hasNext) put("endCursor", cursor) }
    }

    /** One order in full, looked up as described by [lookup] (`CustomerOrderLookup`). */
    fun detail(lookup: JSONObject): JSONObject = OrderMapping.mapDetail(fetch(lookup, OrderQueries.DETAIL_FIELDS))

    /** The tracking view of one order: status, shipments and the latest estimate of undelivered ones. */
    fun tracking(lookup: JSONObject): JSONObject {
        val order = fetch(lookup, OrderQueries.TRACKING_FIELDS)
        val shipments = OrderMapping.shipments(order)
        val result = JSONObject()
            .put("orderId", order.getString("id")).put("name", order.getString("name"))
            .put("status", OrderMapping.orderStatus(order)).put("statusPageUrl", order.optString("statusPageUrl"))
            .put("fulfillments", shipments)
        val estimates = (0 until shipments.length()).map { shipments.getJSONObject(it) }
            .filter { it.getString("status") != "delivered" && it.getString("status") != "failed" }
            .mapNotNull { it.optStringOrNull("estimatedDeliveryAt") }
        // Shopify sends UTC timestamps in one format, so the lexical maximum is the latest.
        estimates.maxOrNull()?.let { result.put("estimatedDeliveryAt", it) }
        return result
    }

    /**
     * Fetches the raw order node selected by [fields] for [lookup]: by GID through `order(id:)`, or by
     * number through a `name:` search whose exact match is taken (a search for 1042 also finds 10420).
     */
    private fun fetch(lookup: JSONObject, fields: String): JSONObject {
        val id = lookup.optionalText("orderId", allowBlank = false)
        val number = lookup.optionalText("orderNumber", allowBlank = false)
        if ((id == null) == (number == null)) throw invalid("Give exactly one of orderId and orderNumber.")
        if (id != null) {
            if (!id.startsWith("gid://shopify/Order/")) throw invalid("orderId must be a gid://shopify/Order/ ID.")
            val order = api(OrderQueries.byId(fields), JSONObject().put("id", id))
                .optJSONObject("order") ?: throw notFound()
            return order
        }
        val digits = number!!.trim().removePrefix("#")
        if (digits.contains('"') || digits.contains('\\')) throw invalid("orderNumber must not contain quotes or backslashes.")
        val variables = JSONObject().put("first", 5).put("query", "name:\"#$digits\"")
        val nodes = orderConnection(
            api(OrderQueries.byNumber(fields), variables),
        ).optJSONArray("nodes") ?: JSONArray()
        for (i in 0 until nodes.length()) {
            val node = nodes.getJSONObject(i)
            if (sameOrderNumber(node.optString("name"), number)) return node
        }
        throw notFound()
    }

    /** The `customer.orders` connection of [data], or `REQUEST_FAILED` when the answer has none. */
    private fun orderConnection(data: JSONObject): JSONObject =
        data.optJSONObject("customer")?.optJSONObject("orders")
            ?: throw CustomerAuth.Failure("REQUEST_FAILED", "Orders query returned no customer orders.")

    /** `first` (default 10) as an integer from 1 to 50. */
    private fun readFirst(options: JSONObject): Int {
        if (!options.has("first") || options.isNull("first")) return DEFAULT_PAGE_SIZE
        val value = options.get("first")
        val int = when (value) {
            is Int -> value
            is Long -> value.toInt().takeIf { it.toLong() == value }
            is Double -> value.toInt().takeIf { it.toDouble() == value }
            else -> null
        }
        if (int == null || int !in 1..MAX_PAGE_SIZE) throw invalid("first must be a whole number from 1 to $MAX_PAGE_SIZE.")
        return int
    }

    /** `INVALID_OPTIONS` unless [text] is a date (`2026-06-30`) or a timestamp with an offset (`2026-06-30T12:00:00Z`). */
    private fun requireDate(text: String) {
        try {
            if (text.contains('T')) {
                require(TIMESTAMP.matches(text))
                OffsetDateTime.parse(text)
            } else {
                LocalDate.parse(text)
            }
        } catch (error: RuntimeException) {
            throw invalid("filter dates must be ISO 8601, such as 2026-06-30.")
        }
    }

    /** The string at [key], trimmed; null when absent, null or (unless [allowBlank]) blank. A non-string is `INVALID_OPTIONS`. */
    private fun JSONObject.optionalText(key: String, allowBlank: Boolean = true): String? {
        if (!has(key) || isNull(key)) return null
        val text = (opt(key) as? String)?.trim() ?: throw invalid("$key must be a string.")
        if (text.isEmpty()) {
            if (allowBlank) return null
            throw invalid("$key must not be empty.")
        }
        return text
    }

    /** An `INVALID_OPTIONS` failure. */
    private fun invalid(message: String) = CustomerAuth.Failure("INVALID_OPTIONS", message)

    /** An `ORDER_NOT_FOUND` failure. */
    private fun notFound() = CustomerAuth.Failure("ORDER_NOT_FOUND", "The customer has no such order.")

    /** Constants and the pure helpers tests reach; the queries are in [OrderQueries], the mappings in [OrderMapping]. */
    companion object {
        /** A timestamp with seconds and an offset, the one shape both platforms accept. */
        private val TIMESTAMP = Regex("""\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d+)?(Z|[+-]\d{2}:\d{2})""")

        /** Orders per page when `first` is absent. */
        const val DEFAULT_PAGE_SIZE = 10

        /** Largest allowed `first`. */
        const val MAX_PAGE_SIZE = 50

        /** `CustomerOrderSortKey` to Shopify's `OrderSortKeys`. */
        private val SORT_KEYS = mapOf("processedAt" to "PROCESSED_AT", "total" to "TOTAL_PRICE", "orderNumber" to "ORDER_NUMBER")

        /**
         * Shopify's search string for the options, or null when there is nothing to search. The search
         * text is quoted (with `\` and `"` escaped) so that a customer typing `OR` or `name:x` searches
         * for that text; dates become `processed_at` comparisons.
         */
        fun buildQuery(search: String?, processedAfter: String?, processedBefore: String?): String? {
            val parts = mutableListOf<String>()
            search?.trim()?.takeIf { it.isNotEmpty() }?.let { parts += "\"" + it.replace("\\", "\\\\").replace("\"", "\\\"") + "\"" }
            processedAfter?.let { parts += "processed_at:>=$it" }
            // A bare date means the start of that day to Shopify, so "on or before" 06-30 is "before" 07-01.
            processedBefore?.let {
                parts += if (it.contains('T')) "processed_at:<=$it" else "processed_at:<${LocalDate.parse(it).plusDays(1)}"
            }
            return parts.takeIf { it.isNotEmpty() }?.joinToString(" ")
        }

        /** `OrderStatus` of an order node; see [OrderMapping.orderStatus]. */
        fun orderStatus(order: JSONObject): String = OrderMapping.orderStatus(order)

        /** `FulfillmentStatus` of one shipment; see [OrderMapping.shipmentStatus]. */
        fun shipmentStatus(status: String?, latestEvent: String?): String = OrderMapping.shipmentStatus(status, latestEvent)

        /** `PARTIALLY_PAID` as `partiallyPaid`; see [OrderMapping.camelCase]. */
        fun camelCase(screaming: String): String = OrderMapping.camelCase(screaming)

        /** Whether two order numbers are the same after dropping `#`, trimming and ignoring case. */
        fun sameOrderNumber(a: String, b: String): Boolean =
            a.trim().removePrefix("#").equals(b.trim().removePrefix("#"), ignoreCase = true)

    }
}
