package com.loosewire.healthforge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json

class WorkoutTest {
    @Test
    fun workoutTargetsFollowTheServerPreferenceWithoutChangingOtherInstructions() = runBlocking {
        var units = "us"
        StubServer { _, _, _ -> 200 to """{"result":{"data":"$units"}}""" }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val store = HealthForgeStore(client, this)
                val note = "3 × 8 at 20–25 kg; band 5 kgf (estimate); then 45 lb at RPE 7, rest 60 s."
                store.refreshUnits { display ->
                    assertEquals(
                        "3 × 8 at 44.09–55.12 lb; band 11.02 lbf (estimate); then 45 lb at RPE 7, rest 60 s.",
                        display.workoutText(note),
                    )
                }
                units = "metric"
                store.refreshUnits { display ->
                    assertEquals(
                        "3 × 8 at 20–25 kg; band 5 kgf (estimate); then 20.41 kg at RPE 7, rest 60 s.",
                        display.workoutText(note),
                    )
                }
                assertEquals(List(2) { "/trpc/settings.getUnitsDisplay" }, server.received.map { it.second })
                assertEquals(
                    "Band load hidden until units are known; anchor at 7.",
                    null.workoutText("Band 5 kgf; anchor at 7."),
                )
            }
        }
    }

    /**
     * The plan view carries no receipt since W12: a session reads its own date,
     * title and prescription, and nothing from the retired archive. A payload that
     * still names a `log` decodes (unknown keys are ignored) and is not consulted —
     * the surfaces read receipts from `workoutSessions.history` instead.
     */
    @Test
    fun aSessionDecodesWithoutAReceiptAndTheRetiredLogKeyIsIgnored() {
        val json = Json { ignoreUnknownKeys = true }
        val decoded = json.decodeFromString(
            WorkoutSession.serializer(),
            """{"weekIndex":0,"sessionIndex":1,"date":"2026-12-02","title":"Upper A","done":true,""" +
                """"isToday":false,"due":true,"log":{"date":"2026-12-02","exercises":[]}}""",
        )
        assertEquals("Upper A", decoded.title)
        assertTrue(decoded.done)
        assertEquals(emptyList(), decoded.exercises)
    }
}
