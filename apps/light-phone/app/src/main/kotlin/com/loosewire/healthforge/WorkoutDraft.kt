package com.loosewire.healthforge

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

internal data class WorkoutKey(val planId: Int, val weekIndex: Int, val sessionIndex: Int)
internal data class SetKey(val exerciseIndex: Int, val setIndex: Int)

@Serializable
data class WorkoutLog(val date: String, val exercises: List<WorkoutActualExercise>)

@Serializable
data class WorkoutActualExercise(
    val name: String,
    val exerciseId: Int? = null,
    val exerciseIndex: Int? = null,
    val sets: List<WorkoutActualSet>,
)

@Serializable
data class WorkoutActualSet(val reps: Int, val setIndex: Int? = null)

@Serializable
internal data class RepsEdit(
    val exerciseIndex: Int,
    val setIndex: Int,
    val reps: Int,
    val expectedReps: Int?,
) {
    val key get() = SetKey(exerciseIndex, setIndex)
}

@Serializable
internal data class WorkoutDraft(
    val date: String,
    val edits: List<RepsEdit> = emptyList(),
    val attempted: Boolean = false,
) {
    fun withReps(key: SetKey, reps: Int?, saved: Int?): WorkoutDraft {
        val others = edits.filterNot { it.key == key }
        val changes = if (reps == null || reps == saved) others else
            others + RepsEdit(key.exerciseIndex, key.setIndex, reps, saved)
        return copy(edits = changes, attempted = attempted && changes.isNotEmpty())
    }
}

/** Drafts are not cached reads: never evict them, and surface storage failures. */
internal class WorkoutDrafts(dataStore: DataStore<Preferences>, origin: String, key: WorkoutKey) {
    private val store = dataStore
    private val entry = stringPreferencesKey(
        "healthforge_workout_draft:${normalizeServerUrl(origin)}:${key.planId}:${key.weekIndex}:${key.sessionIndex}",
    )

    suspend fun read(): WorkoutDraft? = store.data.first()[entry]?.let { Json.decodeFromString(it) }

    suspend fun write(draft: WorkoutDraft) {
        store.edit {
            if (draft.edits.isEmpty()) it.remove(entry)
            else it[entry] = Json.encodeToString(WorkoutDraft.serializer(), draft)
        }
    }
}

/** Indexed entries own their slots. Legacy compact entries have no recoverable gaps. */
internal fun WorkoutSession.savedReps(): Map<SetKey, Int> = buildMap {
    val actuals = log?.exercises ?: return@buildMap
    val exercisesByIndex = mutableMapOf<Int, WorkoutActualExercise>()
    for (actual in actuals) {
        val index = actual.exerciseIndex ?: continue
        if (index in exercises.indices) exercisesByIndex.putIfAbsent(index, actual)
    }
    for (actual in actuals) {
        if (actual.exerciseIndex != null) continue
        val id = actual.exerciseId
        val byId = if (id == null) null else exercises.indices.firstOrNull {
            it !in exercisesByIndex && exercises[it].exerciseId == id
        }
        val index = byId ?: exercises.indices.firstOrNull {
            val target = exercises[it]
            it !in exercisesByIndex && (id == null || target.exerciseId == null) &&
                target.name.trim().equals(actual.name.trim(), ignoreCase = true)
        } ?: continue
        exercisesByIndex[index] = actual
    }
    for ((ei, actual) in exercisesByIndex) {
        val count = exercises[ei].sets
        for (set in actual.sets) {
            val index = set.setIndex ?: continue
            if (index in 0 until count) putIfAbsent(SetKey(ei, index), set.reps)
        }
        var slot = 0
        for (set in actual.sets) {
            if (set.setIndex != null) continue
            while (slot < count && SetKey(ei, slot) in this) slot++
            if (slot == count) break
            put(SetKey(ei, slot++), set.reps)
        }
    }
}

internal fun workoutProgress(session: WorkoutSession, savedCount: Int? = null): String {
    if (!session.done) return "Not logged"
    if (session.log == null) return "Completed"
    val count = savedCount ?: session.savedReps().size
    return if (count == session.exercises.sumOf { it.sets }) "Completed" else "Partial · $count saved"
}

internal fun workoutDateLabel(session: WorkoutSession, today: String): String = when {
    session.date == today -> "Today · ${prettyDate(session.date)}"
    session.date < today && !session.done -> "${prettyDate(session.date)} · Overdue"
    else -> prettyDate(session.date)
}

internal fun workoutUnavailable(loading: Boolean): String =
    if (loading) "Reading workout plan…" else "Workout plan unavailable."

internal fun TodayState.todaysWorkouts(): List<WorkoutSession> =
    workouts?.sessions.orEmpty().filter { it.date == date }
