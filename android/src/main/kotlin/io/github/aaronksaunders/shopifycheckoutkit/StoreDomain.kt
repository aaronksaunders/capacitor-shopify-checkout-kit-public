package io.github.aaronksaunders.shopifycheckoutkit

/**
 * The one rule for the `storeDomain` of `configureStorefront` and `configureCustomerAccounts`: only a
 * `<store>.myshopify.com` host is accepted, because the plugin sends the Storefront token and the signed-in
 * customer's access token to it, and JavaScript (including an injected script) chooses it. Mirrors
 * `StoreDomain.swift` and `storeDomainOf` in `src/web.ts`; keep the three in step.
 */
internal object StoreDomain {
    /** One label of letters, digits and hyphens (not starting with a hyphen) under `myshopify.com`. */
    private val MYSHOPIFY = Regex("""[a-z0-9][a-z0-9-]*\.myshopify\.com""")

    /**
     * [value] trimmed and lower-cased when the whole of it then matches, else `null`. Host names are not case
     * sensitive, so `My-Shop.MyShopify.com` is accepted and used as `my-shop.myshopify.com`.
     */
    fun normalize(value: String?): String? = value?.trim()?.lowercase()?.takeIf { MYSHOPIFY.matches(it) }
}
