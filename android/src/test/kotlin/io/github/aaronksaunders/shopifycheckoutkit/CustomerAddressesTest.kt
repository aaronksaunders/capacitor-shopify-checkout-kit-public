// JVM tests for saved-address writes (CustomerAddresses.kt): input validation, the two mutations' text and
// variables, the mapping of Shopify's userErrors to reject codes, that a successful write answers with the
// refreshed profile, and that nothing is sent for invalid input. The Customer Account API is a scripted lambda, so
// nothing touches the network or Android. Mirrors ios/Tests/.../CustomerAddressTests.swift.
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*CustomerAddressesTest'`.
package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Tests of [CustomerAddressWriter]. */
class CustomerAddressesTest {
    /** Queries sent, in order. */
    private val queries = mutableListOf<String>()

    /** Variables sent, in order. */
    private val variables = mutableListOf<JSONObject>()

    /** Answers to give, in order: the mutation's `data`, then the profile's `data`. */
    private val replies = ArrayDeque<JSONObject>()

    /** The class under test, wired to [replies], [queries] and [variables]. */
    private val writer = CustomerAddressWriter { query, vars ->
        queries += query
        variables += vars
        replies.removeFirst()
    }

    /** A valid address ID. */
    private val addressId = "gid://shopify/CustomerAddress/7"

    /** A profile reply with one saved address, [id], as the default. */
    private fun profile(id: String = addressId): JSONObject {
        val node = JSONObject().put("id", id).put("address1", "1 Main")
        return JSONObject().put(
            "customer",
            JSONObject().put("id", "gid://shopify/Customer/1").put("displayName", "Ada")
                .put("defaultAddress", node)
                .put("addresses", JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false))
                    .put("nodes", JSONArray().put(node))),
        )
    }

    /** A mutation reply whose [field] payload carries [errors] (userErrors as code/message pairs). */
    private fun mutation(field: String, vararg errors: Pair<String, String>): JSONObject {
        val list = JSONArray()
        errors.forEach { list.put(JSONObject().put("code", it.first).put("message", it.second)) }
        return JSONObject().put(field, JSONObject().put("userErrors", list))
    }

    /** The code of the [CustomerAuth.Failure] [block] throws, or fails the test. */
    private fun codeOf(block: () -> Unit): String {
        try {
            block()
        } catch (failure: CustomerAuth.Failure) {
            return failure.code
        }
        fail("expected a failure")
        return ""
    }

    @Test
    fun deleteSendsTheMutationThenReadsTheProfile() {
        replies += mutation("customerAddressDelete")
        replies += profile("gid://shopify/CustomerAddress/9")
        val result = writer.delete(addressId)
        assertEquals(2, queries.size)
        assertTrue(queries[0].contains("customerAddressDelete(addressId: \$id)"))
        assertTrue(queries[0].contains("userErrors { field message code }"))
        assertEquals(addressId, variables[0].getString("id"))
        assertEquals("gid://shopify/CustomerAddress/9", result.getJSONObject("defaultAddress").getString("id"))
    }

    @Test
    fun setDefaultSendsTheUpdateWithDefaultAddressTrue() {
        replies += mutation("customerAddressUpdate")
        replies += profile()
        val result = writer.setDefault(addressId)
        assertTrue(queries[0].contains("customerAddressUpdate(addressId: \$id, defaultAddress: true)"))
        assertEquals(addressId, variables[0].getString("id"))
        assertEquals(addressId, result.getJSONObject("defaultAddress").getString("id"))
    }

    @Test
    fun invalidIdsRejectInvalidOptionsWithoutSendingAnything() {
        for (bad in listOf("", "   ", "gid://shopify/Order/1", "7", "gid://shopify/CustomerAddress", "gid://shopify/CustomerAddress/")) {
            assertEquals(bad, "INVALID_OPTIONS", codeOf { writer.delete(bad) })
            assertEquals(bad, "INVALID_OPTIONS", codeOf { writer.setDefault(bad) })
        }
        assertTrue(queries.isEmpty())
    }

    @Test
    fun aPaddedIdIsTrimmedAndTheTrimmedIdIsSent() {
        replies += mutation("customerAddressDelete")
        replies += profile()
        writer.delete("  $addressId \n")
        assertEquals(addressId, variables[0].getString("id"))
        replies += mutation("customerAddressUpdate")
        replies += profile()
        writer.setDefault("\t$addressId ")
        assertEquals(addressId, variables[2].getString("id"))
    }

    @Test
    fun userErrorsBecomeRejectCodes() {
        replies += mutation("customerAddressDelete", "ADDRESS_ID_DOES_NOT_EXIST" to "gone")
        assertEquals("ADDRESS_NOT_FOUND", codeOf { writer.delete(addressId) })
        replies += mutation("customerAddressDelete", "DELETING_CUSTOMER_DEFAULT_ADDRESS_NOT_ALLOWED" to "no")
        assertEquals("DEFAULT_ADDRESS_DELETE", codeOf { writer.delete(addressId) })
        replies += mutation("customerAddressUpdate", "ADDRESS_ID_DOES_NOT_EXIST" to "gone")
        assertEquals("ADDRESS_NOT_FOUND", codeOf { writer.setDefault(addressId) })
        replies += mutation("customerAddressUpdate", "SOMETHING_ELSE" to "Shopify says no")
        try {
            writer.setDefault(addressId)
            fail("expected a failure")
        } catch (failure: CustomerAuth.Failure) {
            assertEquals("REQUEST_FAILED", failure.code)
            assertTrue(failure.message.orEmpty().contains("Shopify says no"))
        }
        assertEquals("a refused write is not followed by a profile read", 4, queries.size)
    }

    @Test
    fun aMissingPayloadIsRequestFailed() {
        replies += JSONObject()
        assertEquals("REQUEST_FAILED", codeOf { writer.delete(addressId) })
        replies += JSONObject()
        assertEquals("REQUEST_FAILED", codeOf { writer.setDefault(addressId) })
    }

    @Test
    fun failuresOfTheApiPassThrough() {
        val failing = CustomerAddressWriter { _, _ -> throw CustomerAuth.Failure("SESSION_EXPIRED", "again") }
        assertEquals("SESSION_EXPIRED", codeOf { failing.delete(addressId) })
        assertEquals("SESSION_EXPIRED", codeOf { failing.setDefault(addressId) })
    }
}
