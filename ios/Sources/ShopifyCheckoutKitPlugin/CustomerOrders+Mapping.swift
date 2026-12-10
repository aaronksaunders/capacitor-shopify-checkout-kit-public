import Foundation

/// Mapping of Customer Account API order nodes to the JSON of `src/definitions.ts` (summaries, details, shipments).
/// Split from `CustomerOrders.swift` to keep each file small; see there for the behaviour contract.
extension CustomerOrders {
    /// The JSON of `CustomerOrderAddress` for an address node, or nil when it has none of the fields.
    static func address(_ node: Any?) -> [String: Any]? {
        guard let source = node as? [String: Any] else { return nil }
        var result: [String: Any] = [:]
        for (shopifyField, field) in addressFields { result[field] = source[shopifyField] as? String }
        return result.isEmpty ? nil : result
    }

    /// The shipments of `order`, oldest first, in the JSON of `OrderFulfillment`.
    static func shipments(_ order: [String: Any]) -> [[String: Any]] {
        let nodes = (order["fulfillments"] as? [String: Any])?["nodes"] as? [[String: Any]] ?? []
        return nodes.sorted { ($0["createdAt"] as? String ?? "") < ($1["createdAt"] as? String ?? "") }.map { node in
            let tracking = (node["trackingInformation"] as? [[String: Any]])?.first
            var shipment: [String: Any] = [
                "id": node["id"] as? String ?? "",
                "status": shipmentStatus(status: node["status"] as? String, latestEvent: node["latestShipmentStatus"] as? String)
            ]
            shipment["estimatedDeliveryAt"] = node["estimatedDeliveryAt"] as? String
            shipment["carrier"] = tracking?["company"] as? String
            shipment["trackingNumber"] = tracking?["number"] as? String
            shipment["trackingUrl"] = tracking?["url"] as? String
            shipment["isPickedUp"] = node["isPickedUp"] as? Bool ?? false
            shipment["events"] = events(node)
            return shipment
        }
    }

    /// The shipment events of one fulfillment node, oldest first, in the JSON of `FulfillmentEvent`. Events without
    /// a timestamp are dropped; a status the plugin does not know becomes `unknown`.
    static func events(_ fulfillment: [String: Any]) -> [[String: Any]] {
        let nodes = (fulfillment["events"] as? [String: Any])?["nodes"] as? [[String: Any]] ?? []
        return nodes.compactMap { event -> [String: String]? in
            guard let happenedAt = event["happenedAt"] as? String else { return nil }
            return ["status": eventStatuses[event["status"] as? String ?? ""] ?? "unknown", "happenedAt": happenedAt]
        }.sorted { ($0["happenedAt"] ?? "") < ($1["happenedAt"] ?? "") }
    }

    /// Shopify's `FulfillmentEventStatus` as the plugin's `FulfillmentEventStatus`.
    static let eventStatuses: [String: String] = [
        "LABEL_PURCHASED": "labelPurchased", "LABEL_PRINTED": "labelPrinted", "READY_FOR_PICKUP": "readyForPickup",
        "PICKED_UP": "pickedUp", "CARRIER_PICKED_UP": "carrierPickedUp", "IN_TRANSIT": "inTransit",
        "OUT_FOR_DELIVERY": "outForDelivery", "ATTEMPTED_DELIVERY": "attemptedDelivery", "DELIVERED": "delivered",
        "DELAYED": "delayed", "FAILURE": "failure", "CONFIRMED": "confirmed"
    ]

    /// Shopify's `OrderCancelReason` as the plugin's `OrderCancelReason`; anything else is `other`.
    static let cancelReasons: [String: String] = [
        "CUSTOMER": "customer", "DECLINED": "declined", "FRAUD": "fraud", "INVENTORY": "inventory", "STAFF": "staff"
    ]

    /// `SNAKE_UPPER` as `lowerCamel` (`PARTIALLY_PAID` becomes `partiallyPaid`).
    static func camelCase(_ value: String) -> String {
        let parts = value.lowercased().split(separator: "_").map(String.init)
        return (parts.first ?? "") + parts.dropFirst().map { $0.prefix(1).uppercased() + $0.dropFirst() }.joined()
    }

    /// The discounts of `node`, in the JSON of `OrderDiscount`: code discounts by their code, the others by their
    /// title; duplicates and unnamed or unknown kinds are dropped.
    static func discounts(_ node: [String: Any]) -> [[String: String]] {
        let applications = (node["discountApplications"] as? [String: Any])?["nodes"] as? [[String: Any]] ?? []
        var seen = Set<String>()
        var result: [[String: String]] = []
        for application in applications {
            let kind: String
            let title: String?
            switch application["__typename"] as? String {
            case "DiscountCodeApplication": (kind, title) = ("code", application["code"] as? String)
            case "AutomaticDiscountApplication": (kind, title) = ("automatic", application["title"] as? String)
            case "ManualDiscountApplication": (kind, title) = ("manual", application["title"] as? String)
            case "ScriptDiscountApplication": (kind, title) = ("script", application["title"] as? String)
            default: continue
            }
            let trimmed = title?.trimmingCharacters(in: .whitespacesAndNewlines)
            guard let trimmed, !trimmed.isEmpty, seen.insert("\(kind)\u{0}\(trimmed)").inserted else { continue }
            result.append(["kind": kind, "title": trimmed])
        }
        return result
    }

    /// The refunds of `node`, oldest first, in the JSON of `OrderRefund`.
    static func refunds(_ node: [String: Any]) -> [[String: Any]] {
        let list = node["refunds"] as? [[String: Any]] ?? []
        return list.sorted { ($0["createdAt"] as? String ?? "") < ($1["createdAt"] as? String ?? "") }.compactMap { refund in
            // A refund without an amount is left out rather than reported as 0.
            guard let amount = money(refund["totalRefunded"]) else { return nil }
            var result: [String: Any] = ["id": refund["id"] as? String ?? "", "amount": amount]
            result["createdAt"] = refund["createdAt"] as? String
            result["returnName"] = refund["returnName"] as? String
            return result
        }
    }

    /// `money`, or nil when the amount is zero (a discount or refund of nothing is absent, not `0.00`).
    static func nonZeroMoney(_ value: Any?) -> [String: Any]? {
        guard let amount = money(value), Double(amount["amount"] as? String ?? "0") ?? 0 != 0 else { return nil }
        return amount
    }

    /// `true` when the connection's `pageInfo.hasNextPage` is set.
    static func hasMore(_ connection: Any?) -> Bool {
        ((connection as? [String: Any])?["pageInfo"] as? [String: Any])?["hasNextPage"] as? Bool ?? false
    }

    /// Maps a full order node to `CustomerOrderDetail`.
    static func mapDetail(_ node: [String: Any]) -> [String: Any] {
        var result = summary(node)
        let items = (node["lineItems"] as? [String: Any])?["nodes"] as? [[String: Any]] ?? []
        result["lineItems"] = items.map { item -> [String: Any] in
            // `name` includes the variant (checked on a live store); `title` is only filled for custom lines.
            let name = (item["name"] as? String).flatMap { $0.isEmpty ? nil : $0 } ?? item["title"] as? String ?? ""
            var line: [String: Any] = ["title": name, "quantity": (item["quantity"] as? NSNumber)?.intValue ?? 0]
            line["totalDiscount"] = nonZeroMoney(item["totalDiscount"])
            line["variantTitle"] = item["variantTitle"] as? String
            line["price"] = money(item["price"])
            line["totalPrice"] = money(item["totalPrice"])
            line["imageUrl"] = (item["image"] as? [String: Any])?["url"] as? String
            // Null for custom lines and for deleted products or variants; an empty string is treated as absent too.
            for key in ["productId", "variantId", "sku"] {
                if let value = item[key] as? String, !value.isEmpty { line[key] = value }
            }
            return line
        }
        result["subtotal"] = money(node["subtotal"])
        result["shipping"] = money(node["totalShipping"])
        result["tax"] = money(node["totalTax"])
        result["shippingAddress"] = address(node["shippingAddress"])
        result["fulfillments"] = shipments(node)
        result["hasMoreLineItems"] = hasMore(node["lineItems"])
        result["hasMoreFulfillments"] = hasMore(node["fulfillments"])
        result["refunds"] = refunds(node)
        result["totalRefunded"] = nonZeroMoney(node["totalRefunded"])
        result["discounts"] = discounts(node)
        if let line = node["shippingLine"] as? [String: Any], let title = line["title"] as? String,
           let price = money(line["originalPrice"]) {
            result["shippingMethod"] = ["title": title, "price": price]
        }
        result["billingAddress"] = address(node["billingAddress"])
        if let payment = node["paymentInformation"] as? [String: Any], let paid = money(payment["totalPaidAmount"]),
           let outstanding = money(payment["totalOutstandingAmount"]) {
            var info: [String: Any] = ["paid": paid, "outstanding": outstanding]
            info["status"] = (payment["paymentStatus"] as? String).map(camelCase)
            result["payment"] = info
        }
        result["edited"] = node["edited"] as? Bool ?? false
        result["requiresShipping"] = node["requiresShipping"] as? Bool ?? true
        let returnable = ((node["returnInformation"] as? [String: Any])?["returnableLineItems"] as? [String: Any])?["nodes"] as? [[String: Any]]
        result["returnable"] = !(returnable ?? []).isEmpty
        return result
    }

    /// Maps an order node to `CustomerOrderSummary`; the thumbnail is the first line item's image.
    static func summary(_ node: [String: Any]) -> [String: Any] {
        let status = orderStatus(node)
        var result: [String: Any] = [
            "id": node["id"] as? String ?? "", "name": node["name"] as? String ?? "",
            "processedAt": node["processedAt"] as? String ?? "",
            "total": money(node["totalPrice"]) ?? ["amount": "0", "currencyCode": ""],
            "status": status, "cancelled": status == "cancelled",
            "statusPageUrl": node["statusPageUrl"] as? String ?? ""
        ]
        result["confirmationNumber"] = (node["confirmationNumber"] as? String).flatMap { $0.isEmpty ? nil : $0 }
        // Only a cancelled order has a reason: Shopify can keep a stale one on an order that was reopened.
        if status == "cancelled" { result["cancelReason"] = (node["cancelReason"] as? String).map { cancelReasons[$0] ?? "other" } }
        let first = ((node["lineItems"] as? [String: Any])?["nodes"] as? [[String: Any]])?.first
        result["thumbnailUrl"] = (first?["image"] as? [String: Any])?["url"] as? String
        return result
    }

    /// `{amount, currencyCode}` of a Shopify `MoneyV2`, or nil when absent.
    static func money(_ value: Any?) -> [String: Any]? {
        guard let dictionary = value as? [String: Any], let amount = dictionary["amount"], !(amount is NSNull) else { return nil }
        return ["amount": "\(amount)", "currencyCode": dictionary["currencyCode"] as? String ?? ""]
    }

    /// The `customer.orders` connection of `data`, or `REQUEST_FAILED` when the answer has none.
    static func orderConnection(_ data: [String: Any]) throws -> [String: Any] {
        guard let connection = (data["customer"] as? [String: Any])?["orders"] as? [String: Any] else {
            throw CustomerAuth.Failure(code: "REQUEST_FAILED", message: "Orders query returned no customer orders.")
        }
        return connection
    }
}
