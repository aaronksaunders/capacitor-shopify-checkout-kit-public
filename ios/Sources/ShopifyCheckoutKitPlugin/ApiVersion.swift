import Foundation

/// The one rule for the `apiVersion` of `configureStorefront` and `configureCustomerAccounts`: `YYYY-MM` or
/// `unstable`, because JavaScript chooses it and it is part of request URLs. Mirrors `ApiVersion.kt` and
/// `apiVersionOf` in `src/web.ts`; keep the three in step.
enum ApiVersion {
    /// A year and a month, or `unstable`. `[0-9]`, not `\d`, which also matches other scripts' digits.
    private static let pattern = "[0-9]{4}-(0[1-9]|1[0-2])|unstable"

    /// `value` trimmed, or `CustomerAccountConfig.defaultAPIVersion` when it is nil or blank. Fails
    /// `INVALID_OPTIONS` for anything else that does not match as a whole.
    static func parse(_ value: String?) -> Result<String, CustomerAuth.Failure> {
        guard let version = value?.trimmingCharacters(in: .whitespacesAndNewlines), !version.isEmpty else {
            return .success(CustomerAccountConfig.defaultAPIVersion)
        }
        guard version.range(of: pattern, options: .regularExpression) == version.startIndex..<version.endIndex else {
            return .failure(CustomerAuth.Failure(code: "INVALID_OPTIONS", message: "apiVersion must be YYYY-MM or unstable."))
        }
        return .success(version)
    }
}
