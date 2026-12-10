import Foundation

/// The signed-in customer's orders, read from the Customer Account API: `getCustomerOrders`, `getCustomerOrder`
/// and `getOrderTracking` of `src/definitions.ts`, which is the contract. Android has the same logic in
/// `CustomerOrders.kt`; both are checked against the same expectations (see `CustomerOrdersTests`).
///
/// `api` sends one GraphQL request with the customer's access token and returns its `data` (see
/// `CustomerAccount.customerApi`), so the struct is unit tested without a network. Every failure is a
/// `CustomerAuth.Failure`: `INVALID_OPTIONS` for bad input (checked before any request), `ORDER_NOT_FOUND`,
/// `REQUEST_FAILED` for an answer without the expected shape, and whatever `api` throws (`NOT_SIGNED_IN`,
/// `SESSION_EXPIRED`, `REQUEST_FAILED`) passes through unchanged.
struct CustomerOrders {
    /// Sends a GraphQL query to the Customer Account API and returns its `data`.
    let api: @Sendable (_ query: String, _ variables: [String: Any]) async throws -> [String: Any]

    /// Orders per page when `first` is absent.
    static let defaultPageSize = 10
    /// Largest allowed `first`.
    static let maxPageSize = 50

    // MARK: Calls

    /// One page of orders. `options` is the JSON of `CustomerOrdersOptions`.
    func list(_ options: [String: Any]) async throws -> [String: Any] {
        let first = try Self.readFirst(options)
        let after = try Self.text(options, "after", allowBlank: false)
        guard let sortKey = Self.sortKeys[try Self.text(options, "sortBy") ?? "processedAt"] else {
            throw Self.invalid("sortBy must be processedAt, total or orderNumber.")
        }
        var reverse = true
        if let value = options["reverse"], !(value is NSNull) {
            guard let flag = Self.boolean(value) else { throw Self.invalid("reverse must be true or false.") }
            reverse = flag
        }
        let filter = options["filter"] as? [String: Any]
        let processedAfter = try filter.flatMap { try Self.text($0, "processedAfter") }
        let processedBefore = try filter.flatMap { try Self.text($0, "processedBefore") }
        if let processedAfter { try Self.requireDate(processedAfter) }
        if let processedBefore { try Self.requireDate(processedBefore) }
        let query = Self.buildQuery(search: try Self.text(options, "search"),
                                    processedAfter: processedAfter, processedBefore: processedBefore)
        var variables: [String: Any] = ["first": first, "sortKey": sortKey, "reverse": reverse]
        if let after { variables["after"] = after }
        if let query { variables["query"] = query }
        let connection = try Self.orderConnection(try await api(Self.listQuery, variables))
        var orders: [[String: Any]] = []
        for node in connection["nodes"] as? [[String: Any]] ?? [] {
            orders.append(Self.summary(node))
        }
        let pageInfo = connection["pageInfo"] as? [String: Any]
        let cursor = pageInfo?["endCursor"] as? String
        let hasNext = (pageInfo?["hasNextPage"] as? Bool ?? false) && cursor != nil
        var result: [String: Any] = ["orders": orders, "hasNextPage": hasNext]
        if hasNext { result["endCursor"] = cursor }
        return result
    }

    /// One order in full, looked up as described by `lookup` (`CustomerOrderLookup`).
    func detail(_ lookup: [String: Any]) async throws -> [String: Any] {
        Self.mapDetail(try await fetch(lookup, fields: Self.detailFields))
    }

    /// The tracking view of one order: status, shipments and the latest estimate of undelivered ones.
    func tracking(_ lookup: [String: Any]) async throws -> [String: Any] {
        let order = try await fetch(lookup, fields: Self.trackingFields)
        let shipments = Self.shipments(order)
        var result: [String: Any] = [
            "orderId": order["id"] as? String ?? "", "name": order["name"] as? String ?? "",
            "status": Self.orderStatus(order), "statusPageUrl": order["statusPageUrl"] as? String ?? "",
            "fulfillments": shipments
        ]
        let estimates = shipments.filter { $0["status"] as? String != "delivered" && $0["status"] as? String != "failed" }
            .compactMap { $0["estimatedDeliveryAt"] as? String }
        // Shopify sends UTC timestamps in one format, so the lexical maximum is the latest.
        if let latest = estimates.max() { result["estimatedDeliveryAt"] = latest }
        return result
    }

    /// Fetches the raw order node selected by `fields` for `lookup`: by GID through `order(id:)`, or by number
    /// through a `name:` search whose exact match is taken (a search for 1042 also finds 10420).
    private func fetch(_ lookup: [String: Any], fields: String) async throws -> [String: Any] {
        let id = try Self.text(lookup, "orderId", allowBlank: false)
        let number = try Self.text(lookup, "orderNumber", allowBlank: false)
        guard (id == nil) != (number == nil) else { throw Self.invalid("Give exactly one of orderId and orderNumber.") }
        if let id {
            guard id.hasPrefix("gid://shopify/Order/") else { throw Self.invalid("orderId must be a gid://shopify/Order/ ID.") }
            let data = try await api("query($id: ID!) { order(id: $id) { \(fields) } }", ["id": id])
            guard let order = data["order"] as? [String: Any] else { throw Self.notFound }
            return order
        }
        guard let number else { throw Self.invalid("Give exactly one of orderId and orderNumber.") }
        let digits = number.hasPrefix("#") ? String(number.dropFirst()) : number
        guard !digits.contains("\"") && !digits.contains("\\") else {
            throw Self.invalid("orderNumber must not contain quotes or backslashes.")
        }
        let data = try await api(
            "query($first: Int!, $query: String) { customer { orders(first: $first, query: $query) { nodes { \(fields) } } } }",
            ["first": 5, "query": "name:\"#\(digits)\""])
        let nodes = try Self.orderConnection(data)["nodes"] as? [[String: Any]] ?? []
        if let match = nodes.first(where: { Self.sameOrderNumber($0["name"] as? String ?? "", number) }) { return match }
        throw Self.notFound
    }

    // MARK: Options

    /// `first` (default 10) as an integer from 1 to 50.
    static func readFirst(_ options: [String: Any]) throws -> Int {
        guard let value = options["first"], !(value is NSNull) else { return defaultPageSize }
        guard let number = value as? NSNumber, CFGetTypeID(number) != CFBooleanGetTypeID(),
              number.doubleValue == number.doubleValue.rounded(), (1...maxPageSize).contains(number.intValue) else {
            throw invalid("first must be a whole number from 1 to \(maxPageSize).")
        }
        return number.intValue
    }

    /// A real boolean (not a number), or nil.
    static func boolean(_ value: Any) -> Bool? {
        guard let number = value as? NSNumber, CFGetTypeID(number) == CFBooleanGetTypeID() else { return nil }
        return number.boolValue
    }

    /// `INVALID_OPTIONS` unless `text` is a date (`2026-06-30`) or a timestamp with an offset (`2026-06-30T12:00:00Z`).
    static func requireDate(_ text: String) throws {
        let valid: Bool
        if text.contains("T") {
            let plain = ISO8601DateFormatter()
            let fractional = ISO8601DateFormatter()
            fractional.formatOptions = [.withInternetDateTime, .withFractionalSeconds]
            valid = plain.date(from: text) != nil || fractional.date(from: text) != nil
        } else {
            let formatter = DateFormatter()
            formatter.locale = Locale(identifier: "en_US_POSIX")
            formatter.timeZone = TimeZone(identifier: "UTC")
            formatter.dateFormat = "yyyy-MM-dd"
            formatter.isLenient = false
            valid = text.count == 10 && formatter.date(from: text) != nil
        }
        if !valid { throw invalid("filter dates must be ISO 8601, such as 2026-06-30.") }
    }

    /// The string at `key`, trimmed; nil when absent, null or (unless `allowBlank`) blank. A non-string is `INVALID_OPTIONS`.
    static func text(_ options: [String: Any], _ key: String, allowBlank: Bool = true) throws -> String? {
        guard let value = options[key], !(value is NSNull) else { return nil }
        guard let string = (value as? String)?.trimmingCharacters(in: .whitespacesAndNewlines) else {
            throw invalid("\(key) must be a string.")
        }
        if string.isEmpty {
            if allowBlank { return nil }
            throw invalid("\(key) must not be empty.")
        }
        return string
    }

    /// An `INVALID_OPTIONS` failure.
    static func invalid(_ message: String) -> CustomerAuth.Failure {
        CustomerAuth.Failure(code: "INVALID_OPTIONS", message: message)
    }

    /// An `ORDER_NOT_FOUND` failure.
    static let notFound = CustomerAuth.Failure(code: "ORDER_NOT_FOUND", message: "The customer has no such order.")

}
