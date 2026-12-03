package com.loosewire.healthforge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull

class BodyWeightTest {
    @Test
    fun boundsAreTheSamePhysicalRangeInBothUnits() {
        val metric = WeightDraft(UnitsDisplay.Metric, null)
        assertEquals(20.0, metric.parse("20"))
        assertEquals(400.0, metric.parse("400"))
        assertNull(metric.parse("19.999"))
        assertNull(metric.parse("400.001"))

        val imperial = WeightDraft(UnitsDisplay.Imperial, null)
        assertNotNull(imperial.parse("44.093"))
        assertNotNull(imperial.parse("881.849"))
        assertNull(imperial.parse("44.092"))
        assertNull(imperial.parse("881.850"))
        assertNull(imperial.parse(""))
        assertNull(imperial.parse("NaN"))
        assertEquals(79.9456552125, assertNotNull(imperial.parse("176,25")), 0.00000001)
    }

    @Test
    fun displayRoundingDoesNotChangeAnUntouchedPrefill() {
        val kg = 81.23456789
        for (display in UnitsDisplay.entries) {
            val draft = WeightDraft(display, kg)
            assertEquals(kg, draft.parse(draft.initial))
        }
        val lowerBound = WeightDraft(UnitsDisplay.Imperial, 20.0)
        assertEquals("44.1", lowerBound.initial)
        assertEquals(20.0, lowerBound.parse(lowerBound.initial))
    }
}
