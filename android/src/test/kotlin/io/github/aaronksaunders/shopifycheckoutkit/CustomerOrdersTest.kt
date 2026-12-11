// JVM tests for the order calls (CustomerOrders.kt): option validation, the GraphQL variables and
// search query built from the options, mapping of Shopify's order JSON (statuses, money, tracking),
// lookup by order number, and the failure codes. The Customer Account API
// is a scripted lambda that records every request, so nothing touches the network or Android.
// Mirrors ios/Tests/.../CustomerOrdersTests.swift.
//
// It also covers the production-readiness fields: confirmation number and cancel reason, refunds,
// discounts, shipping method, billing address, payment, returnable, truncation flags, per-line discount
// and the shipment event timeline.
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*CustomerOrdersTest'`.
package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Tests of [CustomerOrders]. */
class CustomerOrdersTest {
    /** One recorded request to the Customer Account API. */
    private data class Request(val query: String, val variables: JSONObject)

    /** Requests made, in order. */
    private val requests = mutableListOf<Request>()

    /** Replies handed out in order; the last one repeats. */
    private val replies = mutableListOf<JSONObject>()

    /** The class under test, wired to [replies] and [requests]. */
    private val orders = CustomerOrders { query, variables ->
        requests += Request(query, variables)
        replies[minOf(requests.size, replies.size) - 1]
    }

    /** `{value: {amount, currencyCode}}` helper. */
    private fun money(amount: String, code: String = "USD") =
        JSONObject().put("amount", amount).put("currencyCode", code)

    /** A summary-shaped order node as Shopify returns it; override fields with [extra]. */
    private fun node(
        n: Int,
        financial: String? = "PAID",
        fulfillment: String = "FULFILLED",
        cancelledAt: String? = null,
        extra: JSONObject = JSONObject(),
    ): JSONObject = JSONObject()
        .put("id", "gid://shopify/Order/$n")
        .put("name", "#$n")
        .put("processedAt", "2026-06-30T12:00:00Z")
        .put("totalPrice", money("24.50"))
        .put("financialStatus", financial ?: JSONObject.NULL)
        .put("fulfillmentStatus", fulfillment)
        .put("cancelledAt", cancelledAt ?: JSONObject.NULL)
        .put("statusPageUrl", "https://shop.example/status/$n")
        .put("lineItems", JSONObject().put("nodes", JSONArray().put(JSONObject().put("image", JSONObject().put("url", "https://img/$n.png")))))
        .also { base -> extra.keys().forEach { base.put(it, extra.get(it)) } }

    /** A `customer.orders` reply holding [nodes]. */
    private fun page(vararg nodes: JSONObject, next: String? = null) = JSONObject().put(
        "customer",
        JSONObject().put(
            "orders",
            JSONObject()
                .put("pageInfo", JSONObject().put("hasNextPage", next != null).put("endCursor", next ?: JSONObject.NULL))
                .put("nodes", JSONArray(nodes.toList())),
        ),
    )

    /** Runs [block] and returns the [CustomerAuth.Failure] code it threw; fails when it did not throw. */
    private fun failureCode(block: () -> Unit): String {
        try {
            block()
        } catch (failure: CustomerAuth.Failure) {
            return failure.code
        }
        fail("expected a failure")
        return ""
    }

    @Test
    fun `list sends defaults and maps a summary`() {
        replies += page(node(1001), next = "cursor-1")
        val result = orders.list(JSONObject())
        val sent = requests.single()
        assertEquals(10, sent.variables.getInt("first"))
        assertEquals("PROCESSED_AT", sent.variables.getString("sortKey"))
        assertTrue(sent.variables.getBoolean("reverse"))
        assertFalse(sent.variables.has("after"))
        assertFalse(sent.variables.has("query"))
        assertTrue(result.getBoolean("hasNextPage"))
        assertEquals("cursor-1", result.getString("endCursor"))
        val order = result.getJSONArray("orders").getJSONObject(0)
        assertEquals("gid://shopify/Order/1001", order.getString("id"))
        assertEquals("#1001", order.getString("name"))
        assertEquals("24.50", order.getJSONObject("total").getString("amount"))
        assertEquals("USD", order.getJSONObject("total").getString("currencyCode"))
        assertEquals("fulfilled", order.getString("status"))
        assertFalse(order.getBoolean("cancelled"))
        assertEquals("https://img/1001.png", order.getString("thumbnailUrl"))
    }

    @Test
    fun `last page has no endCursor and no thumbnail without an image`() {
        val bare = node(5, extra = JSONObject().put("lineItems", JSONObject().put("nodes", JSONArray())))
        replies += page(bare)
        val result = orders.list(JSONObject())
        assertFalse(result.getBoolean("hasNextPage"))
        assertFalse(result.has("endCursor"))
        assertFalse(result.getJSONArray("orders").getJSONObject(0).has("thumbnailUrl"))
    }

    @Test
    fun `list sends sort, cursor and search as variables`() {
        replies += page()
        orders.list(
            JSONObject().put("first", 25).put("after", "abc").put("sortBy", "total").put("reverse", false)
                .put("search", "blue shirt"),
        )
        val v = requests.single().variables
        assertEquals(25, v.getInt("first"))
        assertEquals("abc", v.getString("after"))
        assertEquals("TOTAL_PRICE", v.getString("sortKey"))
        assertFalse(v.getBoolean("reverse"))
        assertEquals("\"blue shirt\"", v.getString("query"))
    }

    @Test
    fun `sortBy orderNumber maps to ORDER_NUMBER`() {
        replies += page()
        orders.list(JSONObject().put("sortBy", "orderNumber"))
        assertEquals("ORDER_NUMBER", requests.single().variables.getString("sortKey"))
    }

    @Test
    fun `search is quoted so operators are matched as text`() {
        assertEquals("\"a \\\"b\\\" OR name:\\\\x\"", CustomerOrders.buildQuery("a \"b\" OR name:\\x", null, null))
    }

    @Test
    fun `blank search is ignored and date filters are added with search`() {
        assertNull(CustomerOrders.buildQuery("   ", null, null))
        assertEquals(
            "\"shirt\" processed_at:>=2026-01-01 processed_at:<=2026-06-30T12:00:00Z",
            CustomerOrders.buildQuery("shirt", "2026-01-01", "2026-06-30T12:00:00Z"),
        )
    }

    @Test
    fun `invalid options reject INVALID_OPTIONS without a request`() {
        val bad = listOf(
            JSONObject().put("first", 0),
            JSONObject().put("first", 51),
            JSONObject().put("first", 2.5),
            JSONObject().put("first", "ten"),
            JSONObject().put("sortBy", "date"),
            JSONObject().put("after", ""),
            JSONObject().put("filter", JSONObject().put("processedAfter", "yesterday")),
            JSONObject().put("filter", JSONObject().put("processedAfter", "2026-02-30")),
            JSONObject().put("filter", JSONObject().put("processedAfter", "2026-06-30T12:00Z")),
            JSONObject().put("reverse", "yes"),
        )
        for (options in bad) assertEquals(options.toString(), "INVALID_OPTIONS", failureCode { orders.list(options) })
        assertTrue(requests.isEmpty())
    }

    @Test
    fun `reverse null counts as absent and date-only processedBefore covers that whole day`() {
        replies += page()
        orders.list(JSONObject().put("reverse", JSONObject.NULL))
        assertTrue(requests.single().variables.getBoolean("reverse"))
        assertEquals("processed_at:<2026-07-01", CustomerOrders.buildQuery(null, null, "2026-06-30"))
        assertEquals("processed_at:<2027-01-01", CustomerOrders.buildQuery(null, null, "2026-12-31"))
    }

    @Test
    fun `order number with quotes or backslashes is rejected before any request`() {
        assertEquals("INVALID_OPTIONS", failureCode { orders.detail(JSONObject().put("orderNumber", "10\"42")) })
        assertEquals("INVALID_OPTIONS", failureCode { orders.detail(JSONObject().put("orderNumber", "10\\42")) })
        assertTrue(requests.isEmpty())
    }

    @Test
    fun `status mapping covers cancelled, refunded, partial, open and unknown`() {
        fun status(order: JSONObject) = CustomerOrders.orderStatus(order)
        assertEquals("cancelled", status(node(1, cancelledAt = "2026-01-01T00:00:00Z")))
        assertEquals("refunded", status(node(1, financial = "REFUNDED", fulfillment = "FULFILLED")))
        assertEquals("partiallyFulfilled", status(node(1, fulfillment = "PARTIALLY_FULFILLED")))
        for (open in listOf("UNFULFILLED", "OPEN", "IN_PROGRESS", "ON_HOLD", "SCHEDULED", "PENDING_FULFILLMENT", "RESTOCKED")) {
            assertEquals(open, "unfulfilled", status(node(1, fulfillment = open)))
        }
        assertEquals("unknown", status(node(1, fulfillment = "SOMETHING_NEW")))
    }

    @Test
    fun `a cancelled order reports cancelled true`() {
        replies += page(node(7, cancelledAt = "2026-02-01T00:00:00Z"))
        val order = orders.list(JSONObject()).getJSONArray("orders").getJSONObject(0)
        assertTrue(order.getBoolean("cancelled"))
        assertEquals("cancelled", order.getString("status"))
    }

    /** A full order node with two lines and two fulfillments. */
    private fun fullOrder(): JSONObject {
        val lines = JSONArray()
            .put(
                JSONObject().put("title", "Shirt").put("variantTitle", "L / Blue").put("quantity", 2)
                    .put("price", money("10.00")).put("totalPrice", money("20.00"))
                    .put("image", JSONObject().put("url", "https://img/shirt.png"))
                    .put("productId", "gid://shopify/Product/7").put("variantId", "gid://shopify/ProductVariant/70")
                    .put("sku", "SHIRT-L-BLUE"),
            )
            // A deleted product: the API answers null ids, and an empty SKU counts as none.
            .put(
                JSONObject().put("title", "Mug").put("variantTitle", JSONObject.NULL).put("quantity", 1)
                    .put("productId", JSONObject.NULL).put("variantId", JSONObject.NULL).put("sku", ""),
            )
        val fulfillments = JSONArray()
            .put(
                JSONObject().put("id", "gid://shopify/Fulfillment/2").put("createdAt", "2026-07-02T00:00:00Z")
                    .put("status", "SUCCESS").put("latestShipmentStatus", "IN_TRANSIT")
                    .put("estimatedDeliveryAt", "2026-07-05T00:00:00Z")
                    .put(
                        "trackingInformation",
                        JSONArray().put(JSONObject().put("company", "UPS").put("number", "1Z").put("url", "https://ups/1Z")),
                    ),
            )
            .put(
                JSONObject().put("id", "gid://shopify/Fulfillment/1").put("createdAt", "2026-07-01T00:00:00Z")
                    .put("status", "SUCCESS").put("latestShipmentStatus", "DELIVERED")
                    .put("estimatedDeliveryAt", "2026-07-03T00:00:00Z")
                    .put("trackingInformation", JSONArray()),
            )
        return node(
            1042,
            fulfillment = "PARTIALLY_FULFILLED",
            extra = JSONObject()
                .put("lineItems", JSONObject().put("nodes", lines))
                .put("subtotal", money("20.00")).put("totalShipping", money("5.00")).put("totalTax", JSONObject.NULL)
                .put(
                    "shippingAddress",
                    JSONObject().put("name", "Ada").put("address1", "1 Main").put("address2", JSONObject.NULL)
                        .put("city", "Town").put("zip", "10001").put("country", "United States")
                        .put("phoneNumber", JSONObject.NULL),
                )
                .put("fulfillments", JSONObject().put("nodes", fulfillments)),
        )
    }

    /** A reply for `order(id)`. */
    private fun byId(order: JSONObject?) = JSONObject().put("order", order ?: JSONObject.NULL)

    @Test
    fun `detail by id maps lines, totals, address and fulfillments oldest first`() {
        replies += byId(fullOrder())
        val order = orders.detail(JSONObject().put("orderId", "gid://shopify/Order/1042"))
        assertEquals("gid://shopify/Order/1042", requests.single().variables.getString("id"))
        val lines = order.getJSONArray("lineItems")
        assertEquals(2, lines.length())
        assertEquals("L / Blue", lines.getJSONObject(0).getString("variantTitle"))
        assertEquals("20.00", lines.getJSONObject(0).getJSONObject("totalPrice").getString("amount"))
        assertEquals("https://img/shirt.png", lines.getJSONObject(0).getString("imageUrl"))
        assertEquals("gid://shopify/Product/7", lines.getJSONObject(0).getString("productId"))
        assertEquals("gid://shopify/ProductVariant/70", lines.getJSONObject(0).getString("variantId"))
        assertEquals("SHIRT-L-BLUE", lines.getJSONObject(0).getString("sku"))
        assertFalse(lines.getJSONObject(1).has("productId"))
        assertFalse(lines.getJSONObject(1).has("variantId"))
        assertFalse(lines.getJSONObject(1).has("sku"))
        assertFalse(lines.getJSONObject(1).has("variantTitle"))
        assertFalse(lines.getJSONObject(1).has("price"))
        assertEquals("5.00", order.getJSONObject("shipping").getString("amount"))
        assertFalse(order.has("tax"))
        assertEquals("1 Main", order.getJSONObject("shippingAddress").getString("address1"))
        assertFalse(order.getJSONObject("shippingAddress").has("address2"))
        assertEquals("United States", order.getJSONObject("shippingAddress").getString("country"))
        val shipments = order.getJSONArray("fulfillments")
        assertEquals("gid://shopify/Fulfillment/1", shipments.getJSONObject(0).getString("id"))
        assertEquals("delivered", shipments.getJSONObject(0).getString("status"))
        assertEquals("inTransit", shipments.getJSONObject(1).getString("status"))
        assertEquals("UPS", shipments.getJSONObject(1).getString("carrier"))
        assertEquals("1Z", shipments.getJSONObject(1).getString("trackingNumber"))
        assertEquals("https://ups/1Z", shipments.getJSONObject(1).getString("trackingUrl"))
        assertEquals("partiallyFulfilled", order.getString("status"))
    }

    @Test
    fun `detail rejects ORDER_NOT_FOUND for a missing order`() {
        replies += byId(null)
        assertEquals("ORDER_NOT_FOUND", failureCode { orders.detail(JSONObject().put("orderId", "gid://shopify/Order/9")) })
    }

    @Test
    fun `lookup needs exactly one of orderId and orderNumber`() {
        val both = JSONObject().put("orderId", "gid://shopify/Order/1").put("orderNumber", "1")
        assertEquals("INVALID_OPTIONS", failureCode { orders.detail(both) })
        assertEquals("INVALID_OPTIONS", failureCode { orders.detail(JSONObject()) })
        assertEquals("INVALID_OPTIONS", failureCode { orders.tracking(JSONObject().put("orderId", "  ")) })
        assertEquals("INVALID_OPTIONS", failureCode { orders.detail(JSONObject().put("orderId", "not-a-gid")) })
        assertTrue(requests.isEmpty())
    }

    @Test
    fun `detail by number searches the name and takes the exact match`() {
        val wrong = node(10420)
        val right = fullOrder()
        replies += page(wrong, right)
        val order = orders.detail(JSONObject().put("orderNumber", "#1042"))
        assertEquals("name:\"#1042\"", requests.single().variables.getString("query"))
        assertEquals("gid://shopify/Order/1042", order.getString("id"))
        replies.clear()
        requests.clear()
        replies += page(node(10420))
        assertEquals("ORDER_NOT_FOUND", failureCode { orders.detail(JSONObject().put("orderNumber", "1042")) })
    }

    @Test
    fun `order number matching ignores the hash and case and trims`() {
        assertTrue(CustomerOrders.sameOrderNumber("#EN1042", " en1042 "))
        assertTrue(CustomerOrders.sameOrderNumber("#1042", "1042"))
        assertFalse(CustomerOrders.sameOrderNumber("#10420", "1042"))
    }

    @Test
    fun `tracking returns status, shipments and the latest estimate of undelivered ones`() {
        replies += byId(fullOrder())
        val tracking = orders.tracking(JSONObject().put("orderId", "gid://shopify/Order/1042"))
        assertEquals("gid://shopify/Order/1042", tracking.getString("orderId"))
        assertEquals("#1042", tracking.getString("name"))
        assertEquals("partiallyFulfilled", tracking.getString("status"))
        assertEquals(2, tracking.getJSONArray("fulfillments").length())
        // The delivered shipment's 07-03 estimate is ignored; the in-transit one's 07-05 counts.
        assertEquals("2026-07-05T00:00:00Z", tracking.getString("estimatedDeliveryAt"))
        assertFalse(requests.single().query.contains("lineItems(first: 50)"))
    }

    @Test
    fun `tracking without shipments has an empty list and no estimate`() {
        replies += byId(node(3, fulfillment = "UNFULFILLED", extra = JSONObject().put("fulfillments", JSONObject().put("nodes", JSONArray()))))
        val tracking = orders.tracking(JSONObject().put("orderId", "gid://shopify/Order/3"))
        assertEquals(0, tracking.getJSONArray("fulfillments").length())
        assertFalse(tracking.has("estimatedDeliveryAt"))
    }

    @Test
    fun `shipment status prefers the latest event and falls back to the fulfillment status`() {
        fun s(status: String?, event: String?) = CustomerOrders.shipmentStatus(status, event)
        assertEquals("delivered", s("SUCCESS", "DELIVERED"))
        assertEquals("delivered", s("SUCCESS", "PICKED_UP"))
        assertEquals("inTransit", s("SUCCESS", "OUT_FOR_DELIVERY"))
        assertEquals("inTransit", s("SUCCESS", "ATTEMPTED_DELIVERY"))
        assertEquals("pending", s("SUCCESS", "LABEL_PURCHASED"))
        assertEquals("pending", s("SUCCESS", "READY_FOR_PICKUP"))
        assertEquals("failed", s("SUCCESS", "FAILURE"))
        assertEquals("inTransit", s("SUCCESS", null))
        assertEquals("pending", s("OPEN", null))
        assertEquals("failed", s("CANCELLED", null))
        assertEquals("failed", s("ERROR", null))
        assertEquals("failed", s("CANCELLED", "IN_TRANSIT"))
        assertEquals("failed", s("FAILURE", "DELIVERED"))
        assertEquals("unknown", s(null, null))
        assertEquals("unknown", s("WHAT", "WHO"))
    }

    @Test
    fun `an api failure passes through and a reply without customer is REQUEST_FAILED`() {
        val failing = CustomerOrders { _, _ -> throw CustomerAuth.Failure("SESSION_EXPIRED", "gone") }
        assertEquals("SESSION_EXPIRED", failureCode { failing.list(JSONObject()) })
        replies += JSONObject()
        assertEquals("REQUEST_FAILED", failureCode { orders.list(JSONObject()) })
    }

    /** An order node with every extra detail field Shopify can send, for the production-readiness tests. */
    private fun richOrder(extra: JSONObject = JSONObject()): JSONObject {
        val line = JSONObject().put("name", "Shirt").put("title", JSONObject.NULL).put("quantity", 1)
            .put("totalDiscount", money("2.00"))
        val base = node(
            2001,
            extra = JSONObject()
                .put("confirmationNumber", "XK7D2P9QA")
                .put("lineItems", JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false)).put("nodes", JSONArray().put(line)))
                .put("fulfillments", JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false)).put("nodes", JSONArray()))
                .put("edited", true).put("requiresShipping", false)
                .put("totalRefunded", money("0.00"))
                .put("refunds", JSONArray())
                .put("discountApplications", JSONObject().put("nodes", JSONArray()))
                .put("returnInformation", JSONObject().put("returnableLineItems", JSONObject().put("nodes", JSONArray()))),
        )
        extra.keys().forEach { base.put(it, extra.get(it)) }
        return base
    }

    /** Maps [order] through `detail` by id. */
    private fun detailOf(order: JSONObject): JSONObject {
        replies += byId(order)
        return orders.detail(JSONObject().put("orderId", "gid://shopify/Order/2001"))
    }

    @Test
    fun `detail selects the production fields`() {
        detailOf(richOrder())
        val query = requests.single().query
        for (field in listOf(
            "confirmationNumber", "cancelReason", "edited", "requiresShipping", "totalRefunded", "refunds {",
            "discountApplications(first: 20)", "... on DiscountCodeApplication { code }", "shippingLine { title originalPrice",
            "billingAddress {", "paymentInformation { paymentStatus totalPaidAmount", "totalOutstandingAmount",
            "returnInformation { returnableLineItems(first: 1)", "lineItems(first: 50) { pageInfo { hasNextPage }",
            "fulfillments(first: 20) { pageInfo { hasNextPage }", "isPickedUp", "events(first: 20) { nodes { status happenedAt } }",
            "totalDiscount", "name title variantTitle",
        )) {
            assertTrue("detail query lacks $field", query.contains(field))
        }
    }

    @Test
    fun `list and tracking select the confirmation number, cancel reason and events`() {
        replies += page(node(1))
        orders.list(JSONObject())
        assertTrue(requests.last().query.contains("confirmationNumber cancelReason"))
        replies.clear()
        replies += byId(richOrder())
        orders.tracking(JSONObject().put("orderId", "gid://shopify/Order/2001"))
        assertTrue(requests.last().query.contains("events(first: 20)"))
        assertFalse("tracking fetches no line items", requests.last().query.contains("lineItems"))
    }

    @Test
    fun `summary maps the confirmation number and a cancel reason only for cancelled orders`() {
        val plain = detailOf(richOrder())
        assertEquals("XK7D2P9QA", plain.getString("confirmationNumber"))
        assertFalse(plain.has("cancelReason"))
        requests.clear(); replies.clear()
        val cancelled = detailOf(richOrder(JSONObject().put("cancelledAt", "2026-07-01T00:00:00Z").put("cancelReason", "INVENTORY")))
        assertEquals("inventory", cancelled.getString("cancelReason"))
        requests.clear(); replies.clear()
        val unknown = detailOf(richOrder(JSONObject().put("cancelledAt", "2026-07-01T00:00:00Z").put("cancelReason", "SOMETHING_NEW")))
        assertEquals("other", unknown.getString("cancelReason"))
        requests.clear(); replies.clear()
        val notCancelled = detailOf(richOrder(JSONObject().put("cancelReason", "FRAUD")))
        assertFalse("a reason without a cancellation is ignored", notCancelled.has("cancelReason"))
        requests.clear(); replies.clear()
        val noNumber = detailOf(richOrder(JSONObject().put("confirmationNumber", JSONObject.NULL)))
        assertFalse(noNumber.has("confirmationNumber"))
    }

    @Test
    fun `a line is titled by its name, falls back to title, and reports a discount only when there is one`() {
        val lines = JSONArray()
            .put(JSONObject().put("name", "Shirt").put("title", JSONObject.NULL).put("quantity", 1).put("totalDiscount", money("2.00")))
            .put(JSONObject().put("name", JSONObject.NULL).put("title", "Custom item").put("quantity", 1).put("totalDiscount", money("0.00")))
            .put(JSONObject().put("name", "").put("title", "Blank name").put("quantity", 1))
        val order = detailOf(richOrder(JSONObject().put("lineItems", JSONObject().put("nodes", lines))))
        val mapped = order.getJSONArray("lineItems")
        assertEquals("Shirt", mapped.getJSONObject(0).getString("title"))
        assertEquals("2.00", mapped.getJSONObject(0).getJSONObject("totalDiscount").getString("amount"))
        assertEquals("Custom item", mapped.getJSONObject(1).getString("title"))
        assertFalse("a zero discount is absent", mapped.getJSONObject(1).has("totalDiscount"))
        assertEquals("Blank name", mapped.getJSONObject(2).getString("title"))
        assertFalse(mapped.getJSONObject(2).has("totalDiscount"))
    }

    @Test
    fun `truncation flags follow pageInfo of lines and fulfillments`() {
        val more = JSONObject().put("hasNextPage", true)
        val order = detailOf(
            richOrder(
                JSONObject()
                    .put("lineItems", JSONObject().put("pageInfo", more).put("nodes", JSONArray()))
                    .put("fulfillments", JSONObject().put("pageInfo", more).put("nodes", JSONArray())),
            ),
        )
        assertTrue(order.getBoolean("hasMoreLineItems"))
        assertTrue(order.getBoolean("hasMoreFulfillments"))
        requests.clear(); replies.clear()
        val whole = detailOf(richOrder())
        assertFalse(whole.getBoolean("hasMoreLineItems"))
        assertFalse(whole.getBoolean("hasMoreFulfillments"))
        requests.clear(); replies.clear()
        val noPageInfo = detailOf(richOrder(JSONObject().put("lineItems", JSONObject().put("nodes", JSONArray()))))
        assertFalse("a reply without pageInfo is not truncated", noPageInfo.getBoolean("hasMoreLineItems"))
    }

    @Test
    fun `refunds are mapped oldest first and the total is absent when nothing was refunded`() {
        val refunds = JSONArray()
            .put(JSONObject().put("id", "gid://shopify/Refund/2").put("createdAt", "2026-07-03T00:00:00Z").put("returnName", "#2001-R1").put("totalRefunded", money("5.00")))
            .put(JSONObject().put("id", "gid://shopify/Refund/1").put("createdAt", "2026-07-02T00:00:00Z").put("returnName", JSONObject.NULL).put("totalRefunded", money("3.00")))
            .put(JSONObject().put("id", "gid://shopify/Refund/3").put("createdAt", JSONObject.NULL).put("totalRefunded", JSONObject.NULL))
        val order = detailOf(richOrder(JSONObject().put("refunds", refunds).put("totalRefunded", money("8.00"))))
        val mapped = order.getJSONArray("refunds")
        assertEquals("a refund without an amount is dropped", 2, mapped.length())
        assertEquals("gid://shopify/Refund/1", mapped.getJSONObject(0).getString("id"))
        assertEquals("3.00", mapped.getJSONObject(0).getJSONObject("amount").getString("amount"))
        assertFalse(mapped.getJSONObject(0).has("returnName"))
        assertEquals("#2001-R1", mapped.getJSONObject(1).getString("returnName"))
        assertEquals("2026-07-03T00:00:00Z", mapped.getJSONObject(1).getString("createdAt"))
        assertEquals("8.00", order.getJSONObject("totalRefunded").getString("amount"))
        requests.clear(); replies.clear()
        val none = detailOf(richOrder())
        assertEquals(0, none.getJSONArray("refunds").length())
        assertFalse(none.has("totalRefunded"))
    }

    @Test
    fun `discounts keep their kind, drop blanks and duplicates`() {
        val nodes = JSONArray()
            .put(JSONObject().put("__typename", "DiscountCodeApplication").put("code", "SAVE10"))
            .put(JSONObject().put("__typename", "DiscountCodeApplication").put("code", "SAVE10"))
            .put(JSONObject().put("__typename", "AutomaticDiscountApplication").put("title", "Summer sale"))
            .put(JSONObject().put("__typename", "ManualDiscountApplication").put("title", "Goodwill"))
            .put(JSONObject().put("__typename", "ScriptDiscountApplication").put("title", "Bundle"))
            .put(JSONObject().put("__typename", "ManualDiscountApplication").put("title", " "))
            .put(JSONObject().put("__typename", "FutureDiscountApplication").put("title", "New"))
        val order = detailOf(richOrder(JSONObject().put("discountApplications", JSONObject().put("nodes", nodes))))
        val mapped = order.getJSONArray("discounts")
        val pairs = (0 until mapped.length()).map { mapped.getJSONObject(it).getString("kind") to mapped.getJSONObject(it).getString("title") }
        assertEquals(listOf("code" to "SAVE10", "automatic" to "Summer sale", "manual" to "Goodwill", "script" to "Bundle"), pairs)
    }

    @Test
    fun `shipping method, billing address, payment, edited, requiresShipping and returnable are mapped`() {
        val order = detailOf(
            richOrder(
                JSONObject()
                    .put("shippingLine", JSONObject().put("title", "Standard").put("originalPrice", money("5.00")))
                    .put("billingAddress", JSONObject().put("name", "Ada").put("address1", "9 Bill St").put("city", "Town").put("phoneNumber", "+15551234567"))
                    .put("paymentInformation", JSONObject().put("paymentStatus", "PAYMENT_DUE").put("totalPaidAmount", money("0.00")).put("totalOutstandingAmount", money("24.50")))
                    .put("edited", true).put("requiresShipping", true)
                    .put("returnInformation", JSONObject().put("returnableLineItems", JSONObject().put("nodes", JSONArray().put(JSONObject().put("__typename", "ReturnableLineItem"))))),
            ),
        )
        assertEquals("Standard", order.getJSONObject("shippingMethod").getString("title"))
        assertEquals("5.00", order.getJSONObject("shippingMethod").getJSONObject("price").getString("amount"))
        assertEquals("9 Bill St", order.getJSONObject("billingAddress").getString("address1"))
        assertEquals("+15551234567", order.getJSONObject("billingAddress").getString("phone"))
        val payment = order.getJSONObject("payment")
        assertEquals("paymentDue", payment.getString("status"))
        assertEquals("0.00", payment.getJSONObject("paid").getString("amount"))
        assertEquals("24.50", payment.getJSONObject("outstanding").getString("amount"))
        assertTrue(order.getBoolean("edited"))
        assertTrue(order.getBoolean("requiresShipping"))
        assertTrue(order.getBoolean("returnable"))
    }

    @Test
    fun `optional order details are absent when Shopify has none and flags default sensibly`() {
        val bare = JSONObject().put("id", "gid://shopify/Order/2001").put("name", "#2001").put("processedAt", "2026-06-30T12:00:00Z")
            .put("totalPrice", money("1.00")).put("fulfillmentStatus", "UNFULFILLED").put("statusPageUrl", "https://s/2001")
        val order = detailOf(bare)
        for (key in listOf("shippingMethod", "billingAddress", "payment", "totalRefunded", "confirmationNumber", "cancelReason")) {
            assertFalse("$key should be absent", order.has(key))
        }
        assertEquals(0, order.getJSONArray("discounts").length())
        assertEquals(0, order.getJSONArray("refunds").length())
        assertFalse(order.getBoolean("edited"))
        assertTrue("an order is assumed to ship unless Shopify says otherwise", order.getBoolean("requiresShipping"))
        assertFalse(order.getBoolean("returnable"))
        assertFalse(order.getBoolean("hasMoreLineItems"))
        assertFalse(order.getBoolean("hasMoreFulfillments"))
    }

    @Test
    fun `payment status is converted to lower camel case`() {
        for ((raw, expected) in listOf("PAID" to "paid", "PARTIALLY_PAID" to "partiallyPaid", "PENDING_PAYMENT" to "pendingPayment", "OVERDUE" to "overdue")) {
            assertEquals(expected, CustomerOrders.camelCase(raw))
        }
    }

    @Test
    fun `a shipment carries its pick-up flag and events oldest first with unknown statuses mapped`() {
        val events = JSONArray()
            .put(JSONObject().put("status", "DELIVERED").put("happenedAt", "2026-07-04T10:00:00Z"))
            .put(JSONObject().put("status", "LABEL_PURCHASED").put("happenedAt", "2026-07-01T10:00:00Z"))
            .put(JSONObject().put("status", "OUT_FOR_DELIVERY").put("happenedAt", "2026-07-04T08:00:00Z"))
            .put(JSONObject().put("status", "FROM_THE_FUTURE").put("happenedAt", "2026-07-02T10:00:00Z"))
            .put(JSONObject().put("status", "IN_TRANSIT").put("happenedAt", JSONObject.NULL))
        val fulfillment = JSONObject().put("id", "gid://shopify/Fulfillment/9").put("createdAt", "2026-07-01T00:00:00Z")
            .put("status", "SUCCESS").put("latestShipmentStatus", "DELIVERED").put("isPickedUp", true)
            .put("trackingInformation", JSONArray()).put("events", JSONObject().put("nodes", events))
        val order = detailOf(richOrder(JSONObject().put("fulfillments", JSONObject().put("nodes", JSONArray().put(fulfillment)))))
        val shipment = order.getJSONArray("fulfillments").getJSONObject(0)
        assertTrue(shipment.getBoolean("isPickedUp"))
        val mapped = shipment.getJSONArray("events")
        val statuses = (0 until mapped.length()).map { mapped.getJSONObject(it).getString("status") }
        assertEquals("an event without a time is dropped", listOf("labelPurchased", "unknown", "outForDelivery", "delivered"), statuses)
        assertEquals("2026-07-01T10:00:00Z", mapped.getJSONObject(0).getString("happenedAt"))
    }

    @Test
    fun `a shipment without events or pick-up info has an empty timeline and is not picked up`() {
        val fulfillment = JSONObject().put("id", "gid://shopify/Fulfillment/9").put("createdAt", "2026-07-01T00:00:00Z").put("status", "SUCCESS")
        val order = detailOf(richOrder(JSONObject().put("fulfillments", JSONObject().put("nodes", JSONArray().put(fulfillment)))))
        val shipment = order.getJSONArray("fulfillments").getJSONObject(0)
        assertFalse(shipment.getBoolean("isPickedUp"))
        assertEquals(0, shipment.getJSONArray("events").length())
    }

    @Test
    fun `tracking shipments carry events too`() {
        val events = JSONArray().put(JSONObject().put("status", "IN_TRANSIT").put("happenedAt", "2026-07-02T10:00:00Z"))
        val fulfillment = JSONObject().put("id", "gid://shopify/Fulfillment/9").put("createdAt", "2026-07-01T00:00:00Z")
            .put("status", "SUCCESS").put("events", JSONObject().put("nodes", events))
        replies += byId(richOrder(JSONObject().put("fulfillments", JSONObject().put("nodes", JSONArray().put(fulfillment)))))
        val tracking = orders.tracking(JSONObject().put("orderId", "gid://shopify/Order/2001"))
        assertEquals("inTransit", tracking.getJSONArray("fulfillments").getJSONObject(0).getJSONArray("events").getJSONObject(0).getString("status"))
    }
}
