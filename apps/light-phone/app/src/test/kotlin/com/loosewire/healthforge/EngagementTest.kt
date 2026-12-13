package com.loosewire.healthforge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull

class EngagementTest {
    @Test
    fun firstSetCarriesTheElapsedSeconds() {
        assertEquals(40L, firstSetSeconds(openedAt = 1_000, now = 41_000, firstSet = true))
        // sub-second time is rounded down, not booleans dressed as seconds
        assertEquals(40L, firstSetSeconds(openedAt = 1_000, now = 41_999, firstSet = true))
    }

    @Test
    fun laterSetsCarryNoReading() {
        assertNull(firstSetSeconds(openedAt = 1_000, now = 41_000, firstSet = false))
    }

    @Test
    fun anUnsetClockPostsNullRatherThanZero() {
        assertNull(firstSetSeconds(openedAt = null, now = 41_000, firstSet = true))
        assertNull(firstSetSeconds(openedAt = 1_000, now = null, firstSet = true))
    }
}
