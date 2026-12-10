package io.github.aaronksaunders.shopifycheckoutkit

/**
 * The GraphQL text of the order calls (`CustomerOrders`), kept apart from the code that sends it and the code that
 * maps the answers (`OrderMapping`) so that a change to the fields selected is one reviewable place. The selections
 * must stay in step with what `OrderMapping` reads and with the iOS queries in `CustomerOrders+Queries.swift`.
 */
internal object OrderQueries {
    /** Fields every order query selects. */
    const val SUMMARY_FIELDS =
        "id name processedAt totalPrice { amount currencyCode } financialStatus fulfillmentStatus cancelledAt " +
            "confirmationNumber cancelReason statusPageUrl"

    /** Shipment fields, shared by detail and tracking. */
    const val FULFILLMENT_FIELDS =
        "fulfillments(first: 20) { pageInfo { hasNextPage } nodes { id createdAt status latestShipmentStatus " +
            "estimatedDeliveryAt isPickedUp trackingInformation { company number url } " +
            "events(first: 20) { nodes { status happenedAt } } } }"

    /** What `getCustomerOrders` selects: the summary and the first line item's image. */
    const val LIST_FIELDS = "$SUMMARY_FIELDS lineItems(first: 1) { nodes { image { url } } }"

    /** Address fields selected for the shipping and billing address. */
    const val ADDRESS_SELECTION = "name address1 address2 city province zip country phoneNumber"

    /** What `getCustomerOrder` selects. */
    const val DETAIL_FIELDS = "$SUMMARY_FIELDS subtotal { amount currencyCode } totalShipping { amount currencyCode } " +
        "totalTax { amount currencyCode } shippingAddress { $ADDRESS_SELECTION } billingAddress { $ADDRESS_SELECTION } " +
        "lineItems(first: 50) { pageInfo { hasNextPage } nodes { name title variantTitle quantity " +
        "price { amount currencyCode } totalPrice { amount currencyCode } totalDiscount { amount currencyCode } " +
        "image { url } productId variantId sku } } $FULFILLMENT_FIELDS " +
        "edited requiresShipping totalRefunded { amount currencyCode } " +
        "refunds { id createdAt returnName totalRefunded { amount currencyCode } } " +
        "discountApplications(first: 20) { nodes { __typename ... on DiscountCodeApplication { code } " +
        "... on AutomaticDiscountApplication { title } ... on ManualDiscountApplication { title } " +
        "... on ScriptDiscountApplication { title } } } " +
        "shippingLine { title originalPrice { amount currencyCode } } " +
        "paymentInformation { paymentStatus totalPaidAmount { amount currencyCode } " +
        "totalOutstandingAmount { amount currencyCode } } " +
        "returnInformation { returnableLineItems(first: 1) { nodes { __typename } } }"

    /** What `getOrderTracking` selects: no line items. */
    const val TRACKING_FIELDS = "$SUMMARY_FIELDS $FULFILLMENT_FIELDS"

    /** The list query. `$query` is Shopify's search syntax, built by [buildQuery]. */
    const val LIST_QUERY =
        "query(\$first: Int!, \$after: String, \$sortKey: OrderSortKeys, \$reverse: Boolean, \$query: String) { " +
            "customer { orders(first: \$first, after: \$after, sortKey: \$sortKey, reverse: \$reverse, query: \$query) { " +
            "pageInfo { hasNextPage endCursor } nodes { $LIST_FIELDS } } } }"

    /** The query for one order by ID, selecting [fields]. */
    fun byId(fields: String): String = "query(\$id: ID!) { order(id: \$id) { $fields } }"

    /** The query for orders matching a `name:` search, selecting [fields]; used to find an order by number. */
    fun byNumber(fields: String): String =
        "query(\$first: Int!, \$query: String) { customer { orders(first: \$first, query: \$query) { nodes { $fields } } } }"
}
