package com.loosewire.healthforge.workout

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.emptyPreferences
import com.loosewire.healthforge.HealthForgeHttpException
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking

/**
 * The offline queue: a set is kept on the phone before the wire, the queue drains
 * in order, a re-edit replaces rather than appends, and a failed flush leaves
 * every unconfirmed write exactly where it was.
 */
class WorkoutDraftsTest {

    private class MemoryPreferences : DataStore<Preferences> {
        private val state = MutableStateFlow(emptyPreferences())
        override val data = state

        override suspend fun updateData(transform: suspend (Preferences) -> Preferences): Preferences =
            transform(state.value).also { state.value = it }
    }

    private val origin = "http://local.invalid:8091"
    private val ref = "0123456789abcdef0123456789abcdef"

    private fun draft() = WorkoutSessionDraft(
        ref = ref,
        date = "2026-12-14",
        title = "Upper A",
        planId = 7,
        weekIndex = 1,
        sessionIndex = 0,
        startedAt = 1_700_000_000_000L,
    )

    private fun set(position: Int, reps: Int = 8, exercise: Int = 0) = DraftSet(
        exercisePosition = exercise,
        setPosition = position,
        exerciseName = "Z Press",
        reps = reps,
        rir = 2.0,
        doubled = true,
        orientation = "longways",
        spacers = 1,
        ropeLoops = 2,
        bands = listOf(3),
        attachments = listOf(DraftAttachment("bar")),
    )

    @Test
    fun aDraftRoundTripsWithItsQueueInOrder() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(2, reps = 10))
        current = store.enqueue(current, set(4, reps = 6))

        val restored = assertNotNull(store.read())
        assertEquals(current, restored)
        assertEquals(listOf(0, 2, 4), restored.writes.map { it.setPosition })
        assertEquals(listOf(8, 10, 6), restored.writes.map { it.reps })
    }

    @Test
    fun draftRoundTripsThroughASingleDataStore() = runBlocking {
        val preferences = MemoryPreferences()
        val store = WorkoutDrafts(preferences, origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(1))
        assertEquals(current, WorkoutDrafts(preferences, origin, ref).read())

        assertNull(WorkoutDrafts(preferences, origin, "ffffffffffffffff").read())
        assertNull(WorkoutDrafts(preferences, "http://other.invalid", ref).read())
    }

    @Test
    fun reEditingTheSameRowReplacesItsEntryAndKeepsTheQueueOrder() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0, reps = 8))
        current = store.enqueue(current, set(1, reps = 8))
        current = store.enqueue(current, set(0, reps = 12))

        assertEquals(2, current.writes.size, "a re-edited row is one write, not two")
        assertEquals(listOf(0, 1), current.writes.map { it.setPosition })
        assertEquals(12, current.writes.first().reps)
        assertEquals(3L, current.writes.first().seq, "the replacement carries the newest edit")
        assertEquals(listOf(3L, 2L), current.writes.map { it.seq }, "in-place replacement keeps the queue order")
    }

    @Test
    fun aFailedFlushKeepsTheWholeQueueAndConfirmsNothing() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(1))

        val (after, result) = store.flush(current) { throw IllegalStateException("offline") }
        assertEquals(0, result.confirmed)
        assertEquals(2, result.remaining)
        assertTrue(!result.clean)
        assertEquals(current, after)
        assertEquals(2, store.read()?.writes?.size)
    }

    @Test
    fun aFlushStopsAtTheFirstFailureAndRemovesOnlyWhatWasConfirmed() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(1))
        current = store.enqueue(current, set(2))

        val sent = mutableListOf<Int>()
        val (after, result) = store.flush(current) { queued ->
            if (queued.setPosition == 1) error("500")
            sent += queued.setPosition
        }
        assertEquals(listOf(0), sent, "the drain stops at the refusal")
        assertEquals(1, result.confirmed)
        assertEquals(2, result.remaining)
        assertEquals(listOf(1, 2), after.writes.map { it.setPosition })
        assertEquals(listOf(1, 2), store.read()?.writes?.map { it.setPosition })
    }

    @Test
    fun aCleanFlushRemovesEverythingItSent() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(1))

        val (after, result) = store.flush(current) { }
        assertEquals(2, result.confirmed)
        assertEquals(0, result.remaining)
        assertTrue(result.clean)
        assertTrue(after.writes.isEmpty())
        // the session record survives a drained queue; only close/abandon clear it
        val restored = assertNotNull(store.read())
        assertTrue(restored.writes.isEmpty())
        assertEquals("Upper A", restored.title)
        assertEquals(7, restored.planId)
    }

    @Test
    fun aNewerEditOfTheSameRowSurvivesItsOlderWriteBeingConfirmed() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0, reps = 8))
        val first = current.writes.single()

        // the owner edits the row again while the first write is in flight
        current = store.enqueue(current, set(0, reps = 11))
        val afterConfirm = store.removeConfirmed(current, first)

        assertEquals(1, afterConfirm.writes.size)
        assertEquals(11, afterConfirm.writes.single().reps)
    }

    @Test
    fun theDraftBecomesTheExactUpsertBody() {
        val write = set(2, reps = 9).toWrite(ref).let {
            it.copy(rir = 1.0, romMm = 304.0)
        }
        assertEquals(ref, write.ref)
        assertEquals(2, write.position)
        assertEquals(9, write.reps)
        assertNull(write.kg, "a band set sends no kg at all")
        assertEquals(listOf(3), write.bands)
        assertEquals(true, write.setup?.doubled)
        assertEquals("longways", write.setup?.orientation)
        assertEquals(304.0, write.romMm)
        assertEquals("bar", write.attachments.single().attachment)
    }

    @Test
    fun aFlushNamesTheRowTheServerRefusedAndOnlyThatOne() = runBlocking {
        val store = WorkoutDrafts(MemoryPreferences(), origin, ref)
        var current = draft()
        current = store.enqueue(current, set(0))
        current = store.enqueue(current, set(1))

        // an HTTP answer that refuses: the row it named is the only refused one
        val (after, refused) = store.flush(current) { queued ->
            if (queued.setPosition == 0) throw HealthForgeHttpException(404, "no route")
        }
        assertEquals(0 to 0, refused.refused)
        assertEquals(2, refused.remaining)
        assertEquals(listOf(0, 1), after.writes.map { it.setPosition })

        // silence has no row to name: nothing was refused, the queue is intact
        val (kept, silent) = store.flush(current) { throw java.io.IOException("refused") }
        assertNull(silent.refused, "a transport failure is silence, not a refusal")
        assertEquals(2, silent.remaining)
        assertEquals(current, kept)
    }

    @Test
    fun aSessionTreeRoundTripsThroughTheCacheAndStaysPerRef() = runBlocking {
        val preferences = MemoryPreferences()
        val origin = "http://local.invalid:8091"
        val env = WorkoutEnv(
            client = com.loosewire.healthforge.HealthForgeClient(origin),
            cache = com.loosewire.healthforge.ReadCache(preferences, origin) { 42L },
            dataStore = preferences,
            origin = origin,
        )
        try {
            val tree = WorkoutSessionTreeView(
                ref = ref,
                date = "2026-12-14",
                title = "Upper A",
                status = "active",
                version = 2,
                legacy = false,
                setsLogged = 1,
                setsTotal = 3,
            )
            assertNull(env.cachedSession(ref), "nothing cached yet")
            env.saveSession(ref, tree)

            val cached = assertNotNull(env.cachedSession(ref))
            assertEquals(tree, cached.value)
            assertEquals(42L, cached.savedAt)
            // one entry per session: another ref is another entry, not this one
            assertNull(env.cachedSession("ffffffffffffffffffffffffffffffff"))
        } finally {
            env.client.close()
        }
    }

    @Test
    fun theEquipmentLibraryRoundTripsThroughTheCache() = runBlocking {
        val preferences = MemoryPreferences()
        val origin = "http://local.invalid:8091"
        val env = WorkoutEnv(
            client = com.loosewire.healthforge.HealthForgeClient(origin),
            cache = com.loosewire.healthforge.ReadCache(preferences, origin) { 42L },
            dataStore = preferences,
            origin = origin,
        )
        try {
            val bands = listOf(
                EquipmentView(3, "White single", "band", ratedLbfMin = 21.0, createdAt = 1, updatedAt = 2),
                EquipmentView(4, "Red single", "band", ratedLbfMin = 35.0, createdAt = 1, updatedAt = 2),
            )
            assertNull(env.cachedEquipment(), "nothing cached yet")
            env.saveEquipment(bands)

            val cached = assertNotNull(env.cachedEquipment())
            assertEquals(bands, cached.value, "field for field: the rows are the read")
            assertEquals(42L, cached.savedAt)
            // the two libraries are separate entries, not one shared list
            assertNull(env.cachedExercises())

            val exercises = listOf(ExerciseView(id = 9, name = "Z Press"))
            env.saveExercises(exercises)
            assertEquals(exercises, assertNotNull(env.cachedExercises()).value)
            assertEquals(bands, assertNotNull(env.cachedEquipment()).value, "equipment survives an exercise write")
        } finally {
            env.client.close()
        }
    }
}
