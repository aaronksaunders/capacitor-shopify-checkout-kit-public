import Foundation

/// The one rule for the `storeDomain` of `configureStorefront` and `configureCustomerAccounts`: only a
/// `<store>.myshopify.com` host is accepted, because the plugin sends the Storefront token and the signed-in
/// customer's access token to it, and JavaScript (including an injected script) chooses it. Mirrors
/// `StoreDomain.kt` and `storeDomainOf` in `src/web.ts`; keep the three in step.
enum StoreDomain {
    /// One label of letters, digits and hyphens (not starting with a hyphen) under `myshopify.com`.
    private static let pattern = "[a-z0-9][a-z0-9-]*\\.myshopify\\.com"

    /// `value` trimmed and lower-cased when the whole of it then matches, else nil. Host names are not case
    /// sensitive, so `My-Shop.MyShopify.com` is accepted and used as `my-shop.myshopify.com`.
    static func normalize(_ value: String?) -> String? {
        guard let domain = value?.trimmingCharacters(in: .whitespacesAndNewlines).lowercased(),
              // The match must span the whole string: `^…$` alone would also match before a trailing line break.
              domain.range(of: pattern, options: .regularExpression) == domain.startIndex..<domain.endIndex
        else { return nil }
        return domain
    }
}
