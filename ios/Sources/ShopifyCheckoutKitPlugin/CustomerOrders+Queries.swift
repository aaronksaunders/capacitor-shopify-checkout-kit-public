import Foundation

/// GraphQL text, search-query building and the pure status rules shared with Android.
/// Split from `CustomerOrders.swift` to keep each file small; see there for the behaviour contract.
extension CustomerOrders {
    /// `CustomerOrderSortKey` to Shopify's `OrderSortKeys`.
    static let sortKeys = ["processedAt": "PROCESSED_AT", "total": "TOTAL_PRICE", "orderNumber": "ORDER_NUMBER"]
    /// Shopify address field to `CustomerOrderAddress` field.
    static let addressFields = [
        ("name", "name"), ("address1", "address1"), ("address2", "address2"), ("city", "city"),
        ("province", "province"), ("zip", "zip"), ("country", "country"), ("phoneNumber", "phone")
    ]
    /// The address fields selected for shipping and billing addresses.
    static let addressSelection = "name address1 address2 city province zip country phoneNumber"
    /// Fields every order query selects.
    static let summaryFields =
        "id name processedAt totalPrice { amount currencyCode } financialStatus fulfillmentStatus cancelledAt statusPageUrl "
        + "confirmationNumber cancelReason"
    /// Shipment fields, shared by detail and tracking.
    static let fulfillmentFields =
        "fulfillments(first: 20) { pageInfo { hasNextPage } nodes { id createdAt status latestShipmentStatus "
        + "estimatedDeliveryAt isPickedUp trackingInformation { company number url } "
        + "events(first: 20) { nodes { status happenedAt } } } }"
    /// What `getCustomerOrder` selects.
    static let detailFields = summaryFields + " subtotal { amount currencyCode } totalShipping { amount currencyCode } "
        + "totalTax { amount currencyCode } shippingAddress { \(addressSelection) } edited requiresShipping "
        + "totalRefunded { amount currencyCode } refunds { id createdAt returnName totalRefunded { amount currencyCode } } "
        + "discountApplications(first: 20) { nodes { __typename ... on DiscountCodeApplication { code } "
        + "... on AutomaticDiscountApplication { title } ... on ManualDiscountApplication { title } "
        + "... on ScriptDiscountApplication { title } } } "
        + "shippingLine { title originalPrice { amount currencyCode } } billingAddress { \(addressSelection) } "
        + "paymentInformation { paymentStatus totalPaidAmount { amount currencyCode } totalOutstandingAmount { amount currencyCode } } "
        + "returnInformation { returnableLineItems(first: 1) { nodes { __typename } } } "
        + "lineItems(first: 50) { pageInfo { hasNextPage } nodes { name title variantTitle quantity price { amount currencyCode } "
        + "totalPrice { amount currencyCode } totalDiscount { amount currencyCode } image { url } productId variantId sku } } "
        + fulfillmentFields
    /// What `getOrderTracking` selects: no line items.
    static let trackingFields = summaryFields + " " + fulfillmentFields
    /// The list query. `$query` is Shopify's search syntax, built by `buildQuery`.
    static let listQuery =
        "query($first: Int!, $after: String, $sortKey: OrderSortKeys, $reverse: Boolean, $query: String) { "
        + "customer { orders(first: $first, after: $after, sortKey: $sortKey, reverse: $reverse, query: $query) { "
        + "pageInfo { hasNextPage endCursor } nodes { " + summaryFields + " lineItems(first: 1) { nodes { image { url } } } } } } }"

    /// Shopify's search string for the options, or nil when there is nothing to search. The search text is quoted
    /// (with `\` and `"` escaped) so that a customer typing `OR` or `name:x` searches for that text; dates become
    /// `processed_at` comparisons.
    static func buildQuery(search: String?, processedAfter: String?, processedBefore: String?) -> String? {
        var parts: [String] = []
        if let trimmed = search?.trimmingCharacters(in: .whitespacesAndNewlines), !trimmed.isEmpty {
            parts.append("\"" + trimmed.replacingOccurrences(of: "\\", with: "\\\\")
                .replacingOccurrences(of: "\"", with: "\\\"") + "\"")
        }
        if let processedAfter { parts.append("processed_at:>=\(processedAfter)") }
        if let processedBefore {
            // A bare date means the start of that day to Shopify, so "on or before" 06-30 is "before" 07-01.
            parts.append(processedBefore.contains("T") ? "processed_at:<=\(processedBefore)"
                                                       : "processed_at:<\(nextDay(processedBefore) ?? processedBefore)")
        }
        return parts.isEmpty ? nil : parts.joined(separator: " ")
    }

    /// The day after a `yyyy-MM-dd` date, as `yyyy-MM-dd`; nil when `date` is not one.
    static func nextDay(_ date: String) -> String? {
        var calendar = Calendar(identifier: .gregorian)
        calendar.timeZone = TimeZone(secondsFromGMT: 0) ?? .current
        let formatter = DateFormatter()
        formatter.calendar = calendar
        formatter.locale = Locale(identifier: "en_US_POSIX")
        formatter.timeZone = calendar.timeZone
        formatter.dateFormat = "yyyy-MM-dd"
        guard let day = formatter.date(from: date), let next = calendar.date(byAdding: .day, value: 1, to: day) else { return nil }
        return formatter.string(from: next)
    }

    /// `OrderStatus` of an order node. A cancellation wins, then a full refund, then the fulfilment status (open,
    /// in progress, on hold, scheduled, pending and restocked all mean not yet shipped).
    static func orderStatus(_ order: [String: Any]) -> String {
        if let cancelled = order["cancelledAt"], !(cancelled is NSNull) { return "cancelled" }
        if order["financialStatus"] as? String == "REFUNDED" { return "refunded" }
        switch order["fulfillmentStatus"] as? String {
        case "FULFILLED": return "fulfilled"
        case "PARTIALLY_FULFILLED": return "partiallyFulfilled"
        case "UNFULFILLED", "OPEN", "IN_PROGRESS", "ON_HOLD", "SCHEDULED", "PENDING_FULFILLMENT", "RESTOCKED": return "unfulfilled"
        default: return "unknown"
        }
    }

    /// `FulfillmentStatus` of one shipment. A cancelled, errored or failed fulfilment is `failed` whatever its
    /// last event was. Otherwise the latest shipment event decides; without a known event the fulfilment's own status does (`SUCCESS` means it left the warehouse, so `inTransit`).
    static func shipmentStatus(status: String?, latestEvent: String?) -> String {
        if status == "CANCELLED" || status == "ERROR" || status == "FAILURE" { return "failed" }
        switch latestEvent {
        case "DELIVERED", "PICKED_UP": return "delivered"
        case "IN_TRANSIT", "OUT_FOR_DELIVERY", "CARRIER_PICKED_UP", "ATTEMPTED_DELIVERY", "DELAYED": return "inTransit"
        case "LABEL_PRINTED", "LABEL_PURCHASED", "CONFIRMED", "READY_FOR_PICKUP": return "pending"
        case "FAILURE": return "failed"
        default:
            switch status {
            case "SUCCESS": return "inTransit"
            case "OPEN", "PENDING": return "pending"
            case "CANCELLED", "ERROR", "FAILURE": return "failed"
            default: return "unknown"
            }
        }
    }

    /// Whether two order numbers are the same after dropping `#`, trimming and ignoring case.
    static func sameOrderNumber(_ left: String, _ right: String) -> Bool {
        func normal(_ value: String) -> String {
            let trimmed = value.trimmingCharacters(in: .whitespacesAndNewlines)
            return (trimmed.hasPrefix("#") ? String(trimmed.dropFirst()) : trimmed).lowercased()
        }
        return normal(left) == normal(right)
    }
}
