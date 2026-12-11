// JVM tests for the customer profile read (CustomerProfile.kt): the GraphQL selection, mapping of the
// customer's name, email, phone and saved addresses (default address first, at most 20, truncation
// flag), the display-name fallbacks, and the failure codes. The Customer Account API is a scripted
// lambda, so nothing touches the network or Android. Mirrors ios/Tests/.../CustomerOrdersTests.swift
// (profile section).
//
// Run: `cd android && ./gradlew testDebugUnitTest --tests '*CustomerProfileTest'`.
package io.github.aaronksaunders.shopifycheckoutkit

import org.json.JSONArray
import org.json.JSONObject
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Assert.fail
import org.junit.Test

/** Tests of [CustomerProfileReader]. */
class CustomerProfileTest {
    /** Queries sent, in order. */
    private val queries = mutableListOf<String>()

    /** The `data` the fake API answers with. */
    private var data = JSONObject()

    /** The class under test, wired to [data] and [queries]. */
    private val reader = CustomerProfileReader { query, _ ->
        queries += query
        data
    }

    /** A saved address node with [n] as id and street number. */
    private fun address(n: Int) = JSONObject().put("id", "gid://shopify/CustomerAddress/$n")
        .put("firstName", "Ada").put("lastName", "L").put("company", JSONObject.NULL)
        .put("address1", "$n Main").put("address2", "").put("city", "Town").put("province", "Iowa")
        .put("zoneCode", "IA").put("zip", "51503").put("country", "United States").put("countryCode", "US")
        .put("phoneNumber", "+15551230000")

    /** A customer reply with [extra] merged over a complete customer. */
    private fun customer(extra: JSONObject = JSONObject()): JSONObject {
        val base = JSONObject().put("id", "gid://shopify/Customer/1").put("firstName", "Ada").put("lastName", "L")
            .put("displayName", "Ada L").put("emailAddress", JSONObject().put("emailAddress", "ada@example.com"))
            .put("phoneNumber", JSONObject().put("phoneNumber", "+15551230000"))
            .put("defaultAddress", address(2))
            .put(
                "addresses",
                JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false))
                    .put("nodes", JSONArray().put(address(1)).put(address(2)).put(address(3))),
            )
        extra.keys().forEach { base.put(it, extra.get(it)) }
        return base
    }

    /** Reads the profile of [customer]. */
    private fun read(customer: JSONObject?): JSONObject {
        data = JSONObject().put("customer", customer ?: JSONObject.NULL)
        return reader.read()
    }

    @Test
    fun `the query selects name, contact details and up to 20 addresses`() {
        read(customer())
        val query = queries.single()
        for (field in listOf(
            "displayName", "emailAddress { emailAddress }", "phoneNumber { phoneNumber }", "defaultAddress {",
            "addresses(first: 20) { pageInfo { hasNextPage }", "zoneCode", "countryCode",
        )) {
            assertTrue("profile query lacks $field", query.contains(field))
        }
    }

    @Test
    fun `a full customer is mapped with the default address first`() {
        val profile = read(customer())
        assertEquals("gid://shopify/Customer/1", profile.getString("id"))
        assertEquals("Ada", profile.getString("firstName"))
        assertEquals("Ada L", profile.getString("displayName"))
        assertEquals("ada@example.com", profile.getString("email"))
        assertEquals("+15551230000", profile.getString("phone"))
        assertEquals("2 Main", profile.getJSONObject("defaultAddress").getString("address1"))
        val ids = (0 until profile.getJSONArray("addresses").length()).map { profile.getJSONArray("addresses").getJSONObject(it).getString("id") }
        assertEquals(
            listOf("gid://shopify/CustomerAddress/2", "gid://shopify/CustomerAddress/1", "gid://shopify/CustomerAddress/3"),
            ids,
        )
        assertFalse(profile.getBoolean("hasMoreAddresses"))
        val first = profile.getJSONArray("addresses").getJSONObject(0)
        assertEquals("IA", first.getString("zoneCode"))
        assertEquals("US", first.getString("countryCode"))
        assertEquals("+15551230000", first.getString("phone"))
        assertFalse("null and empty fields are absent", first.has("company") || first.has("address2"))
    }

    @Test
    fun `missing optional parts are absent and the name falls back to the email, phone, then empty`() {
        val bare = JSONObject().put("id", "gid://shopify/Customer/2").put("displayName", JSONObject.NULL)
            .put("emailAddress", JSONObject().put("emailAddress", "x@y.z"))
        val profile = read(bare)
        assertEquals("x@y.z", profile.getString("displayName"))
        assertFalse(profile.has("firstName") || profile.has("phone") || profile.has("defaultAddress"))
        assertEquals(0, profile.getJSONArray("addresses").length())
        assertFalse(profile.getBoolean("hasMoreAddresses"))
        val phoneOnly = read(JSONObject().put("id", "c").put("phoneNumber", JSONObject().put("phoneNumber", "+1555")))
        assertEquals("+1555", phoneOnly.getString("displayName"))
        assertEquals("", read(JSONObject().put("id", "c")).getString("displayName"))
    }

    @Test
    fun `hasMoreAddresses follows pageInfo and a default address outside the page still leads`() {
        val more = customer(
            JSONObject().put("defaultAddress", address(99)).put(
                "addresses",
                JSONObject().put("pageInfo", JSONObject().put("hasNextPage", true)).put("nodes", JSONArray().put(address(1))),
            ),
        )
        val profile = read(more)
        assertTrue(profile.getBoolean("hasMoreAddresses"))
        val ids = (0 until profile.getJSONArray("addresses").length()).map { profile.getJSONArray("addresses").getJSONObject(it).getString("id") }
        assertEquals("the default is listed even when it is not on the first page", listOf("gid://shopify/CustomerAddress/99", "gid://shopify/CustomerAddress/1"), ids)
    }

    @Test
    fun `a full page without the default address drops the last saved address to stay at 20`() {
        val nodes = JSONArray().also { list -> (1..20).forEach { list.put(address(it)) } }
        val profile = read(
            customer(
                JSONObject().put("defaultAddress", address(99)).put(
                    "addresses",
                    JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false)).put("nodes", nodes),
                ),
            ),
        )
        val list = profile.getJSONArray("addresses")
        assertEquals(20, list.length())
        assertEquals("gid://shopify/CustomerAddress/99", list.getJSONObject(0).getString("id"))
        assertEquals("gid://shopify/CustomerAddress/19", list.getJSONObject(19).getString("id"))
        assertTrue("one saved address was dropped, so there are more", profile.getBoolean("hasMoreAddresses"))
    }

    @Test
    fun `a default address on the page moves to the front without dropping anything`() {
        val profile = read(customer())
        assertEquals(3, profile.getJSONArray("addresses").length())
        assertEquals("gid://shopify/CustomerAddress/2", profile.getJSONArray("addresses").getJSONObject(0).getString("id"))
        assertFalse(profile.getBoolean("hasMoreAddresses"))
    }

    @Test
    fun `a default address outside a page that has room is added and nothing is dropped`() {
        val profile = read(
            customer(
                JSONObject().put("defaultAddress", address(99)).put(
                    "addresses",
                    JSONObject().put("pageInfo", JSONObject().put("hasNextPage", false)).put("nodes", JSONArray().put(address(1))),
                ),
            ),
        )
        assertEquals(2, profile.getJSONArray("addresses").length())
        assertFalse(profile.getBoolean("hasMoreAddresses"))
    }

    @Test
    fun `a reply without a customer is REQUEST_FAILED and an api failure passes through`() {
        try {
            read(null)
            fail("expected a failure")
        } catch (failure: CustomerAuth.Failure) {
            assertEquals("REQUEST_FAILED", failure.code)
        }
        val failing = CustomerProfileReader { _, _ -> throw CustomerAuth.Failure("NOT_SIGNED_IN", "no") }
        try {
            failing.read()
            fail("expected a failure")
        } catch (failure: CustomerAuth.Failure) {
            assertEquals("NOT_SIGNED_IN", failure.code)
        }
    }
}
