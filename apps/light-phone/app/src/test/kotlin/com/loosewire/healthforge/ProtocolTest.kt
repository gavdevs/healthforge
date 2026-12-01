package com.loosewire.healthforge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue

class ProtocolTest {
    @Test
    fun queryPathEncodesInputWithoutPlusForSpaces() {
        val path = TrpcProtocol.queryPath("foods.searchLocal", "{\"query\":\"greek yogurt\"}")
        assertTrue(path.startsWith("/trpc/foods.searchLocal?input="))
        assertTrue("%20" in path)
        assertTrue("+" !in path.removePrefix("/trpc/foods.searchLocal?input="))
        assertTrue("%7B" in path)
    }

    @Test
    fun queryPathWithoutInputHasNoQuery() {
        assertEquals("/trpc/plans.active", TrpcProtocol.queryPath("plans.active", null))
    }

    @Test
    fun resultDataUnwrapsSuccess() {
        val data = TrpcProtocol.resultData("{\"result\":{\"data\":{\"status\":\"ok\"}}}")
        assertEquals("{\"status\":\"ok\"}", data.toString())
    }

    @Test
    fun resultDataRaisesTheServerMessage() {
        val error = assertFailsWith<IllegalStateException> {
            TrpcProtocol.resultData(
                "{\"error\":{\"message\":\"no imported recipe 1\",\"code\":-32600}}",
            )
        }
        assertEquals("no imported recipe 1", error.message)
    }

    @Test
    fun resultDataCollapsesZodIssueArraysToOneLine() {
        val body = """
            {"error":{"message":"[\n  {\n    \"expected\": \"object\",\n    \"code\": \"invalid_type\",\n    \"path\": [],\n    \"message\": \"Invalid input: expected object, received undefined\"\n  }\n]","code":-32600}}
        """.trimIndent()
        val error = assertFailsWith<IllegalStateException> { TrpcProtocol.resultData(body) }
        assertEquals("Invalid input: expected object, received undefined", error.message)
    }

    @Test
    fun resultDataRejectsGarbage() {
        assertFailsWith<IllegalStateException> { TrpcProtocol.resultData("<html>nope</html>") }
    }

    @Test
    fun serverUrlMustBeAPlainOrigin() {
        assertEquals("http://isengard:8091", normalizeServerUrl("http://isengard:8091/"))
        assertEquals("https://health.example", normalizeServerUrl("  https://health.example  "))
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("isengard:8091") }
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("ftp://isengard") }
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("http://isengard:8091/trpc") }
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("http://user:pw@isengard:8091") }
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("http://isengard:8091/?a=1") }
        assertFailsWith<IllegalArgumentException> { normalizeServerUrl("http://") }
    }

    @Test
    fun numbersAndVolumesReadLikeTheScreen() {
        assertEquals("1480", TrpcProtocol.number(1480.4))
        assertEquals("79.9", TrpcProtocol.number(79.94, 1))
        assertEquals("750 ml", volumeText(750.0))
        assertEquals("1.25 L", volumeText(1250.0))
        assertEquals("2 L", volumeText(2000.0))
        assertEquals("2 500", kcalText(2500.0))
        assertEquals("980", kcalText(980.0))
    }

    @Test
    fun mealTypeFollowsTheClock() {
        assertEquals("breakfast", defaultMealType(7))
        assertEquals("lunch", defaultMealType(12))
        assertEquals("dinner", defaultMealType(19))
        assertEquals("snack", defaultMealType(22))
    }

    @Test
    fun agoIsHonestAboutAge() {
        val now = 1_700_000_000_000L
        assertEquals("just now", TrpcProtocol.ago(now - 5_000, now))
        assertEquals("4 min ago", TrpcProtocol.ago(now - 4 * 60_000, now))
        assertEquals("2 h ago", TrpcProtocol.ago(now - 2 * 3_600_000, now))
        assertEquals("1 d ago", TrpcProtocol.ago(now - 26 * 3_600_000, now))
        assertEquals("just now", TrpcProtocol.ago(now + 5_000, now))
    }
}

class WheelTest {
    @Test
    fun theWheelClaimsBothNotchesAndNothingElse() {
        assertEquals(-Wheel.NOTCH_PX, Wheel.delta(Wheel.PREVIOUS))
        assertEquals(Wheel.NOTCH_PX, Wheel.delta(Wheel.NEXT))
        assertNull(Wheel.delta(24))
        assertNull(Wheel.delta(0))
        assertEquals(317, Wheel.PREVIOUS)
        assertEquals(318, Wheel.NEXT)
    }
}
