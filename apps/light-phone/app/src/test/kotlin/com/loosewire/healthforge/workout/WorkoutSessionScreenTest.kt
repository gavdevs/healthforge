package com.loosewire.healthforge.workout

import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * The Session's rows and footer as one decision, taken from the store rather
 * than from whatever this screen last saw. The bug under test: a set queued on
 * the Set screen while the server was down stayed invisible — `2 · NEXT`, no
 * `kept here` — because the tree was rendered against a stale in-memory draft.
 */
class WorkoutSessionScreenTest {

    private val now = 1_700_000_000_000L

    private fun set(position: Int, state: String, reps: Int? = null) = WorkoutSetView(
        position = position,
        state = state,
        reps = reps,
        setup = WorkoutSetSetupView(doubled = false),
        setupVariance = false,
    )

    /** One exercise whose set 2 is the next set and is not logged yet. */
    private fun tree() = WorkoutSessionTreeView(
        ref = "0123456789abcdef0123456789abcdef",
        date = "2026-12-14",
        title = "Upper A",
        status = "active",
        version = 3,
        startedAt = now - 22 * 60_000,
        legacy = false,
        exercises = listOf(
            WorkoutExerciseView(
                position = 0,
                name = "Z Press",
                targetSets = 2,
                targetReps = "8–12",
                sets = listOf(set(0, "logged", reps = 8), set(1, "pending")),
                setsLogged = 1,
                setsTotal = 2,
            ),
        ),
        setsLogged = 1,
        setsTotal = 2,
        next = WorkoutNextSet(0, 1),
    )

    private fun draft(setPosition: Int = 1) = WorkoutSessionDraft(
        ref = "0123456789abcdef0123456789abcdef",
        date = "2026-12-14",
        title = "Upper A",
        startedAt = now - 22 * 60_000,
        writes = listOf(
            DraftSet(
                exercisePosition = 0,
                setPosition = setPosition,
                exerciseName = "Z Press",
                reps = 9,
                bands = listOf(3),
                seq = 1,
            ),
        ),
    )

    private fun row(view: SessionView, setPosition: Int) =
        view.groups.single().rows.single { it.setPosition == setPosition }

    @Test
    fun aQueuedSetIsVisibleAsKeptHereAndNeverAsNext() {
        val view = sessionView(
            tree = tree(),
            stored = draft(),
            refused = null,
            offline = true,
            savedAt = now - 60_000,
            loading = false,
            nowMs = now,
        )
        assertEquals("2", row(view, 1).label, "a queued row drops the NEXT label")
        assertEquals("kept here", row(view, 1).value)
        assertEquals("offline · 1 set kept here", view.statusLine)
    }

    @Test
    fun aRefusedWriteNamesItsRowAndTheFooter() {
        val view = sessionView(
            tree = tree(),
            stored = draft(),
            refused = 0 to 1,
            offline = true,
            savedAt = now - 60_000,
            loading = false,
            nowMs = now,
        )
        assertEquals("2", row(view, 1).label, "a refusal keeps the position on one line")
        assertEquals("not saved · retry", row(view, 1).value)
        assertEquals("not saved · retry", view.statusLine)
    }

    @Test
    fun anEmptyStoreLeavesTheRowNextAndTheFooterOnTheReadsAge() {
        val view = sessionView(
            tree = tree(),
            stored = draft().copy(writes = emptyList()),
            refused = null,
            offline = true,
            savedAt = now - 3 * 3_600_000,
            loading = false,
            nowMs = now,
        )
        assertEquals("2 · NEXT", row(view, 1).label)
        assertEquals("", row(view, 1).value)
        assertEquals("target 8–12", row(view, 1).meta)
        assertEquals("offline · 3 h ago read", view.statusLine)
    }
}
