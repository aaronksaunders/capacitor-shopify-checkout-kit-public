package io.github.aaronksaunders.shopifycheckoutkit

/**
 * The one rule for the `apiVersion` of `configureStorefront` and `configureCustomerAccounts`: `YYYY-MM` or
 * `unstable`, because JavaScript chooses it and it is part of request URLs. Mirrors `ApiVersion.swift` and
 * `apiVersionOf` in `src/web.ts`; keep the three in step.
 */
internal object ApiVersion {
    /** A year and a month, or `unstable`. `[0-9]`, not `\d`, which may match other scripts' digits. */
    private val VERSION = Regex("""[0-9]{4}-(0[1-9]|1[0-2])|unstable""")

    /**
     * [value] trimmed, or [CustomerAccountConfig.DEFAULT_API_VERSION] when it is `null` or blank. Throws
     * `INVALID_OPTIONS` for anything else that does not match as a whole.
     */
    fun parse(value: String?): String {
        val version = value?.trim()?.takeIf { it.isNotEmpty() } ?: return CustomerAccountConfig.DEFAULT_API_VERSION
        if (!VERSION.matches(version)) throw CustomerAuth.Failure("INVALID_OPTIONS", "apiVersion must be YYYY-MM or unstable.")
        return version
    }
}
