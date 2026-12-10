package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject

/**
 * Maps the Customer Account API's order JSON to the plugin's `CustomerOrderSummary`, `CustomerOrderDetail` and
 * `OrderFulfillment` shapes of `src/definitions.ts` (pure functions, no I/O). The selections they read are in
 * `OrderQueries`; iOS has the same mapping in `CustomerOrders+Mapping.swift`. A field Shopify did not send is left out,
 * never reported as an empty value.
 */
internal object OrderMapping {
    /** Shopify address field to `CustomerOrderAddress` field. */
    private val ADDRESS_FIELDS = listOf(
        "name" to "name", "address1" to "address1", "address2" to "address2", "city" to "city",
        "province" to "province", "zip" to "zip", "country" to "country", "phoneNumber" to "phone",
    )

    /** Shopify's `OrderCancelReason` to the contract's `OrderCancelReason`; anything else is `other`. */
    private val CANCEL_REASONS = mapOf(
        "CUSTOMER" to "customer", "DECLINED" to "declined", "FRAUD" to "fraud", "INVENTORY" to "inventory",
        "STAFF" to "staff", "OTHER" to "other",
    )

    /** Shopify's `FulfillmentEventStatus` to the contract's; anything else is `unknown`. */
    private val EVENT_STATUSES = mapOf(
        "LABEL_PURCHASED" to "labelPurchased", "LABEL_PRINTED" to "labelPrinted", "READY_FOR_PICKUP" to "readyForPickup",
        "PICKED_UP" to "pickedUp", "CARRIER_PICKED_UP" to "carrierPickedUp", "IN_TRANSIT" to "inTransit",
        "OUT_FOR_DELIVERY" to "outForDelivery", "ATTEMPTED_DELIVERY" to "attemptedDelivery", "DELIVERED" to "delivered",
        "DELAYED" to "delayed", "FAILURE" to "failure", "CONFIRMED" to "confirmed",
    )

    /** Shopify's discount application type to `OrderDiscount.kind`; other types are left out. */
    private val DISCOUNT_KINDS = mapOf(
        "DiscountCodeApplication" to "code", "AutomaticDiscountApplication" to "automatic",
        "ManualDiscountApplication" to "manual", "ScriptDiscountApplication" to "script",
    )

    /**
     * `OrderStatus` of an order node. A cancellation wins, then a full refund, then the fulfilment
     * status (open, in progress, on hold, scheduled, pending and restocked all mean not yet shipped).
     */
    fun orderStatus(order: JSONObject): String = when {
        !order.isNull("cancelledAt") && order.has("cancelledAt") -> "cancelled"
        order.optStringOrNull("financialStatus") == "REFUNDED" -> "refunded"
        else -> when (order.optStringOrNull("fulfillmentStatus")) {
            "FULFILLED" -> "fulfilled"
            "PARTIALLY_FULFILLED" -> "partiallyFulfilled"
            "UNFULFILLED", "OPEN", "IN_PROGRESS", "ON_HOLD", "SCHEDULED", "PENDING_FULFILLMENT", "RESTOCKED" -> "unfulfilled"
            else -> "unknown"
        }
    }

    /**
     * `FulfillmentStatus` of one shipment. A cancelled, errored or failed fulfilment is `failed`
     * whatever its last event was. Otherwise the latest shipment event decides; without a known event
     * the fulfilment's own status does (`SUCCESS` means it left the warehouse, so `inTransit`).
     */
    fun shipmentStatus(status: String?, latestEvent: String?): String = when {
        status == "CANCELLED" || status == "ERROR" || status == "FAILURE" -> "failed"
        else -> eventStatus(status, latestEvent)
    }

    /** [shipmentStatus] for a fulfilment that was not cancelled or failed: the event, then the status. */
    private fun eventStatus(status: String?, latestEvent: String?): String = when (latestEvent) {
        "DELIVERED", "PICKED_UP" -> "delivered"
        "IN_TRANSIT", "OUT_FOR_DELIVERY", "CARRIER_PICKED_UP", "ATTEMPTED_DELIVERY", "DELAYED" -> "inTransit"
        "LABEL_PRINTED", "LABEL_PURCHASED", "CONFIRMED", "READY_FOR_PICKUP" -> "pending"
        "FAILURE" -> "failed"
        else -> when (status) {
            "SUCCESS" -> "inTransit"
            "OPEN", "PENDING" -> "pending"
            "CANCELLED", "ERROR", "FAILURE" -> "failed"
            else -> "unknown"
        }
    }

    /** `OrderPayment.status`: Shopify's `PARTIALLY_PAID` as `partiallyPaid`. */
    fun camelCase(screaming: String): String {
        val words = screaming.lowercase().split('_').filter { it.isNotEmpty() }
        return words.first() + words.drop(1).joinToString("") { it.replaceFirstChar(Char::uppercase) }
    }

    /** [money], but null for a zero amount, so "no discount" and "nothing refunded" are absent rather than 0.00. */
    private fun nonZeroMoney(value: JSONObject?): JSONObject? {
        val result = money(value) ?: return null
        val amount = result.getString("amount").toBigDecimalOrNull() ?: return result
        return if (amount.signum() == 0) null else result
    }

    /** `{amount, currencyCode}` of a Shopify `MoneyV2`, or null when absent. */
    private fun money(value: JSONObject?): JSONObject? {
        val amount = value?.opt("amount")?.takeIf { it != JSONObject.NULL }?.toString() ?: return null
        return JSONObject().put("amount", amount).put("currencyCode", value.optString("currencyCode"))
    }

    /** The shipments of [order], oldest first, in the JSON of `OrderFulfillment`. */
    fun shipments(order: JSONObject): JSONArray {
        val nodes = order.optJSONObject("fulfillments")?.optJSONArray("nodes") ?: JSONArray()
        val sorted = (0 until nodes.length()).map { nodes.getJSONObject(it) }.sortedBy { it.optString("createdAt") }
        val result = JSONArray()
        for (node in sorted) {
            val tracking = node.optJSONArray("trackingInformation")?.optJSONObject(0)
            val shipment = JSONObject().put("id", node.getString("id"))
                .put("status", shipmentStatus(node.optStringOrNull("status"), node.optStringOrNull("latestShipmentStatus")))
                .put("isPickedUp", node.optBoolean("isPickedUp", false)).put("events", events(node))
            node.optStringOrNull("estimatedDeliveryAt")?.let { shipment.put("estimatedDeliveryAt", it) }
            tracking?.optStringOrNull("company")?.let { shipment.put("carrier", it) }
            tracking?.optStringOrNull("number")?.let { shipment.put("trackingNumber", it) }
            tracking?.optStringOrNull("url")?.let { shipment.put("trackingUrl", it) }
            result.put(shipment)
        }
        return result
    }

    /**
     * The carrier events of one fulfilment, oldest first, in the JSON of `FulfillmentEvent`. An event
     * without a time cannot be placed on the timeline and is dropped; an unknown status is `unknown`.
     */
    private fun events(fulfillment: JSONObject): JSONArray {
        val nodes = fulfillment.optJSONObject("events")?.optJSONArray("nodes") ?: JSONArray()
        val sorted = (0 until nodes.length()).map { nodes.getJSONObject(it) }
            .filter { it.optStringOrNull("happenedAt") != null }.sortedBy { it.getString("happenedAt") }
        val result = JSONArray()
        for (event in sorted) {
            result.put(
                JSONObject().put("status", EVENT_STATUSES[event.optStringOrNull("status")] ?: "unknown")
                    .put("happenedAt", event.getString("happenedAt")),
            )
        }
        return result
    }

    /** Maps a full order node to `CustomerOrderDetail`. */
    fun mapDetail(node: JSONObject): JSONObject {
        val result = summary(node)
        val lines = JSONArray()
        val items = node.optJSONObject("lineItems")?.optJSONArray("nodes") ?: JSONArray()
        for (i in 0 until items.length()) {
            val item = items.getJSONObject(i)
            // `name` is the title as bought, with the variant; custom lines have only `title`.
            val title = listOf("name", "title").mapNotNull { item.optStringOrNull(it)?.takeIf { text -> text.isNotBlank() } }.firstOrNull() ?: ""
            val line = JSONObject().put("title", title).put("quantity", item.optInt("quantity"))
            item.optStringOrNull("variantTitle")?.let { line.put("variantTitle", it) }
            money(item.optJSONObject("price"))?.let { line.put("price", it) }
            money(item.optJSONObject("totalPrice"))?.let { line.put("totalPrice", it) }
            item.optJSONObject("image")?.optStringOrNull("url")?.let { line.put("imageUrl", it) }
            nonZeroMoney(item.optJSONObject("totalDiscount"))?.let { line.put("totalDiscount", it) }
            // Null for custom lines and for deleted products or variants; an empty string is treated as absent too.
            for (key in listOf("productId", "variantId", "sku")) {
                item.optStringOrNull(key)?.takeIf { it.isNotEmpty() }?.let { line.put(key, it) }
            }
            lines.put(line)
        }
        result.put("lineItems", lines).put("hasMoreLineItems", hasNextPage(node.optJSONObject("lineItems")))
            .put("hasMoreFulfillments", hasNextPage(node.optJSONObject("fulfillments")))
        money(node.optJSONObject("subtotal"))?.let { result.put("subtotal", it) }
        money(node.optJSONObject("totalShipping"))?.let { result.put("shipping", it) }
        money(node.optJSONObject("totalTax"))?.let { result.put("tax", it) }
        mapAddress(node.optJSONObject("shippingAddress"))?.let { result.put("shippingAddress", it) }
        mapAddress(node.optJSONObject("billingAddress"))?.let { result.put("billingAddress", it) }
        node.optJSONObject("shippingLine")?.let { line ->
            val price = money(line.optJSONObject("originalPrice"))
            val title = line.optStringOrNull("title")
            if (price != null && title != null) result.put("shippingMethod", JSONObject().put("title", title).put("price", price))
        }
        payment(node.optJSONObject("paymentInformation"))?.let { result.put("payment", it) }
        nonZeroMoney(node.optJSONObject("totalRefunded"))?.let { result.put("totalRefunded", it) }
        return result.put("fulfillments", shipments(node)).put("refunds", refunds(node)).put("discounts", discounts(node))
            .put("edited", node.optBoolean("edited", false))
            // Shopify's default for an order that does not say; digital-only orders say false.
            .put("requiresShipping", node.optBoolean("requiresShipping", true))
            .put(
                "returnable",
                (node.optJSONObject("returnInformation")?.optJSONObject("returnableLineItems")?.optJSONArray("nodes")?.length() ?: 0) > 0,
            )
    }

    /** `CustomerOrderAddress` JSON of an address node, or null when it has no field set. */
    private fun mapAddress(source: JSONObject?): JSONObject? {
        if (source == null) return null
        val address = JSONObject()
        for ((from, to) in ADDRESS_FIELDS) source.optStringOrNull(from)?.let { address.put(to, it) }
        return address.takeIf { it.length() > 0 }
    }

    /** Whether the connection [value] says there is a next page; false when it has no `pageInfo`. */
    private fun hasNextPage(value: JSONObject?): Boolean = value?.optJSONObject("pageInfo")?.optBoolean("hasNextPage", false) == true

    /** The refunds of [order], oldest first; a refund without an amount is dropped. */
    private fun refunds(order: JSONObject): JSONArray {
        val nodes = order.optJSONArray("refunds") ?: JSONArray()
        val sorted = (0 until nodes.length()).map { nodes.getJSONObject(it) }.sortedBy { it.optString("createdAt") }
        val result = JSONArray()
        for (node in sorted) {
            val amount = money(node.optJSONObject("totalRefunded")) ?: continue
            val refund = JSONObject().put("id", node.getString("id")).put("amount", amount)
            node.optStringOrNull("createdAt")?.let { refund.put("createdAt", it) }
            node.optStringOrNull("returnName")?.let { refund.put("returnName", it) }
            result.put(refund)
        }
        return result
    }

    /** The discounts of [order] in the JSON of `OrderDiscount`: known kinds only, no blanks, no duplicates. */
    private fun discounts(order: JSONObject): JSONArray {
        val nodes = order.optJSONObject("discountApplications")?.optJSONArray("nodes") ?: JSONArray()
        val seen = linkedSetOf<Pair<String, String>>()
        for (i in 0 until nodes.length()) {
            val node = nodes.getJSONObject(i)
            val kind = DISCOUNT_KINDS[node.optStringOrNull("__typename")] ?: continue
            val title = (if (kind == "code") node.optStringOrNull("code") else node.optStringOrNull("title"))?.trim()
            if (!title.isNullOrEmpty()) seen += kind to title
        }
        val result = JSONArray()
        for ((kind, title) in seen) result.put(JSONObject().put("kind", kind).put("title", title))
        return result
    }

    /** `OrderPayment` JSON of Shopify's `paymentInformation`, or null unless both amounts are present. */
    private fun payment(info: JSONObject?): JSONObject? {
        if (info == null) return null
        val paid = money(info.optJSONObject("totalPaidAmount")) ?: return null
        val outstanding = money(info.optJSONObject("totalOutstandingAmount")) ?: return null
        val result = JSONObject().put("paid", paid).put("outstanding", outstanding)
        info.optStringOrNull("paymentStatus")?.let { result.put("status", camelCase(it)) }
        return result
    }

    /** Maps an order node to `CustomerOrderSummary`; the thumbnail is the first line item's image. */
    fun summary(node: JSONObject): JSONObject {
        val status = orderStatus(node)
        val result = JSONObject().put("id", node.getString("id")).put("name", node.optString("name"))
            .put("processedAt", node.optString("processedAt"))
            .put("total", money(node.optJSONObject("totalPrice")) ?: JSONObject().put("amount", "0").put("currencyCode", ""))
            .put("status", status).put("cancelled", status == "cancelled" || !node.isNull("cancelledAt") && node.has("cancelledAt"))
            .put("statusPageUrl", node.optString("statusPageUrl"))
        node.optStringOrNull("confirmationNumber")?.takeIf { it.isNotEmpty() }?.let { result.put("confirmationNumber", it) }
        // A reason without a cancellation (Shopify can leave a stale one) is ignored; an unknown reason is "other".
        if (!node.isNull("cancelledAt") && node.has("cancelledAt")) {
            node.optStringOrNull("cancelReason")?.let { result.put("cancelReason", CANCEL_REASONS[it] ?: "other") }
        }
        node.optJSONObject("lineItems")?.optJSONArray("nodes")?.optJSONObject(0)?.optJSONObject("image")
            ?.optStringOrNull("url")?.let { result.put("thumbnailUrl", it) }
        return result
    }
}
