package com.loosewire.healthforge

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject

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

    @Test
    fun skippedSlotsStayBlankWhenReopeningSparseActuals() {
        val session = WorkoutSession(
            exercises = listOf(PlannedExercise("Press", 3, "20"), PlannedExercise("Row", 1, "12")),
            done = true,
            log = WorkoutLog("2026-12-01", listOf(
                WorkoutActualExercise("Row", exerciseIndex = 1, sets = listOf(WorkoutActualSet(12, 0))),
                WorkoutActualExercise("Press", exerciseIndex = 0, sets = listOf(
                    WorkoutActualSet(19, 0), WorkoutActualSet(16, 2),
                )),
            )),
        )
        assertEquals(mapOf(SetKey(0, 0) to 19, SetKey(0, 2) to 16, SetKey(1, 0) to 12), session.savedReps())
        assertEquals("Partial · 3 saved", workoutProgress(session))
        val oneSet = session.copy(exercises = session.exercises.takeLast(1), log = session.log?.copy(
            exercises = listOf(WorkoutActualExercise("Row", sets = listOf(WorkoutActualSet(12)))),
        ))
        assertEquals("Completed", workoutProgress(oneSet))
    }

    @Test
    fun clearingAnEditDoesNotGenerateADeletionOrTargetValue() {
        val first = SetKey(0, 0)
        val third = SetKey(0, 2)
        val draft = WorkoutDraft("2026-12-02").withReps(first, 19, 20).withReps(third, 16, null)
        assertEquals(20, draft.edits.first().expectedReps)
        assertEquals(listOf(RepsEdit(0, 2, 16, null)), draft.withReps(first, null, 20).edits)
        assertEquals(listOf(RepsEdit(0, 0, 0, null)), WorkoutDraft(draft.date).withReps(first, 0, null).edits)
    }

    @Test
    fun workoutDateMatchingIgnoresCachedTodayAndDueFlags() {
        val earlier = WorkoutSession(title = "Earlier", date = "2026-12-01", isToday = true)
        val today = WorkoutSession(title = "Current", date = "2026-12-02")
        val later = WorkoutSession(title = "Later", date = "2026-12-03")
        val state = TodayState(date = today.date, workouts = WorkoutView(sessions = listOf(earlier, today, later)))
        assertEquals(listOf(today), state.todaysWorkouts())
        assertTrue(workoutDateLabel(earlier, today.date).endsWith("Overdue"))
        assertFalse(workoutDateLabel(later, today.date).contains("Today"))
        assertTrue(state.copy(date = "2026-12-04").todaysWorkouts().isEmpty())
    }

    @Test
    fun saveSendsOnlyExplicitEditsWithActualDateAndConflictBaselines() = runBlocking {
        StubServer { _, _, _ ->
            200 to """{"result":{"data":{"date":"2026-12-02","exercises":[{"name":"Press","exerciseIndex":0,"sets":[{"setIndex":0,"reps":19,"kg":30},{"setIndex":2,"reps":16,"kg":0}]}]}}}"""
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val log = client.saveWorkoutReps(WorkoutKey(14, 1, 3), WorkoutDraft(
                    "2026-12-02", listOf(RepsEdit(0, 0, 19, 17), RepsEdit(0, 2, 16, null)), attempted = true,
                ))
                assertEquals(listOf(19, 16), log.exercises.single().sets.map { it.reps })
                val (method, path, body) = server.received.single()
                assertEquals("POST", method)
                assertEquals("/trpc/workouts.log", path)
                val payload = Json.parseToJsonElement(body)
                assertEquals(Json.parseToJsonElement("""{"planId":14,"weekIndex":1,"sessionIndex":3,"date":"2026-12-02","repsEdits":[{"exerciseIndex":0,"setIndex":0,"reps":19,"expectedReps":17},{"exerciseIndex":0,"setIndex":2,"reps":16,"expectedReps":null}]}"""), payload)
                assertNull(payload.jsonObject["exercises"])
            }
        }
    }
}
