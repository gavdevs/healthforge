package com.loosewire.healthforge.workout

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import com.loosewire.healthforge.HealthForgeClient
import com.loosewire.healthforge.HealthForgeHttpException
import com.loosewire.healthforge.ReadCache
import com.loosewire.healthforge.normalizeServerUrl
import kotlinx.coroutines.flow.first
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer

/**
 * The offline half of the write path (plan §8.4, ROW-SPEC rule 4).
 *
 * A set is written to this store **before** the network is touched, and the
 * queue after it drains in order. A row therefore reads `kept here` until a
 * server response says otherwise — the phone never claims `saved` on its own.
 *
 * The queue's identity is `(exercisePosition, setPosition)`: re-editing the same
 * row replaces its entry in place rather than appending, so a row edited five
 * times is one write. Each entry carries a `seq`; a confirmed flush removes only
 * the entry whose `seq` it confirmed, so an edit made while a write was in
 * flight survives that write's success.
 */

@Serializable
internal data class DraftAttachment(
    val attachment: String,
    val equipmentId: Int? = null,
    val label: String? = null,
)

@Serializable
internal data class DraftSet(
    val exercisePosition: Int,
    val setPosition: Int,
    val exerciseName: String,
    val exerciseId: Int? = null,
    val targetSets: Int? = null,
    val targetReps: String? = null,
    val targetLoad: String? = null,
    val targetRpe: Double? = null,
    val notes: String? = null,
    val reps: Int,
    /** null on a band set; 0 is a measured bodyweight */
    val kg: Double? = null,
    val rir: Double? = null,
    val romMm: Double? = null,
    val doubled: Boolean = false,
    val orientation: String? = null,
    val spacers: Int? = null,
    val platformId: Int? = null,
    val ropeLoops: Int? = null,
    val bands: List<Int> = emptyList(),
    val attachments: List<DraftAttachment> = emptyList(),
    /** assigned by the store; identifies one edit of this row */
    val seq: Long = 0,
) {
    internal val key: Pair<Int, Int> get() = exercisePosition to setPosition
}

@Serializable
internal data class WorkoutSessionDraft(
    val ref: String,
    val date: String,
    val title: String,
    val planId: Int? = null,
    val weekIndex: Int? = null,
    val sessionIndex: Int? = null,
    val startedAt: Long? = null,
    /** ordered: the first entry is the next write */
    val writes: List<DraftSet> = emptyList(),
) {
    internal fun queuedCount(): Int = writes.size

    internal fun has(exercisePosition: Int, setPosition: Int): Boolean =
        writes.any { it.exercisePosition == exercisePosition && it.setPosition == setPosition }
}

/**
 * What a drain confirmed, and what it could not send. [refused] is the row the
 * server answered and refused (an HTTP status); null means silence — the
 * write is still only queued, and the server has not said no.
 */
internal data class FlushResult(
    val confirmed: Int,
    val remaining: Int,
    val refused: Pair<Int, Int>? = null,
) {
    internal val clean: Boolean get() = remaining == 0
}

/**
 * The session draft on the phone's own DataStore. Unlike a cached read, a draft
 * is never evicted and never silently lost: a storage failure surfaces to the
 * caller instead of being swallowed.
 */
internal class WorkoutDrafts(
    private val dataStore: DataStore<Preferences>,
    origin: String,
    ref: String,
) {
    private val entry = stringPreferencesKey(
        "healthforge_workout_session:${normalizeServerUrl(origin)}:$ref",
    )

    suspend fun read(): WorkoutSessionDraft? =
        dataStore.data.first()[entry]?.let { WorkoutJson.decodeFromString(WorkoutSessionDraft.serializer(), it) }

    suspend fun write(draft: WorkoutSessionDraft) {
        dataStore.edit {
            it[entry] = WorkoutJson.encodeToString(WorkoutSessionDraft.serializer(), draft)
        }
    }

    /** Keep a bootstrap even with nothing queued: it is the session's own record. */
    suspend fun bootstrap(draft: WorkoutSessionDraft) = write(draft)

    suspend fun clear() {
        dataStore.edit { it.remove(entry) }
    }

    /**
     * Queue one set. An existing entry for the same row is replaced in place —
     * the queue's order is the order the rows were first edited, not the order
     * of their last keystroke.
     */
    suspend fun enqueue(current: WorkoutSessionDraft, set: DraftSet): WorkoutSessionDraft {
        val seq = (current.writes.maxOfOrNull { it.seq } ?: 0L) + 1
        val stamped = set.copy(seq = seq)
        val index = current.writes.indexOfFirst { it.key == set.key }
        val writes = if (index >= 0) {
            current.writes.toMutableList().also { it[index] = stamped }
        } else {
            current.writes + stamped
        }
        val next = current.copy(writes = writes)
        write(next)
        return next
    }

    /**
     * Remove exactly the edit that was confirmed; a newer edit of the row stays
     * queued. The session's bootstrap survives an empty queue: it is the phone's
     * record of a session that is still open, and only close/abandon clear it.
     */
    suspend fun removeConfirmed(current: WorkoutSessionDraft, set: DraftSet): WorkoutSessionDraft {
        val writes = current.writes.filterNot { it.seq == set.seq && it.key == set.key }
        val next = current.copy(writes = writes)
        write(next)
        return next
    }

    /**
     * Drain in order. The first failure stops the drain — a later write for
     * another row may depend on the session still being open — and every
     * unconfirmed entry, including the one that failed, stays queued.
     */
    suspend fun flush(
        current: WorkoutSessionDraft,
        send: suspend (DraftSet) -> Unit,
    ): Pair<WorkoutSessionDraft, FlushResult> {
        var draft = current
        var confirmed = 0
        for (set in current.writes.toList()) {
            val latest = draft.writes.firstOrNull { it.seq == set.seq } ?: continue
            try {
                send(latest)
            } catch (cancelled: kotlinx.coroutines.CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                // A refusal is the server's answer; silence leaves `refused` null.
                val refused = latest.key.takeIf { failure is HealthForgeHttpException }
                return draft to FlushResult(confirmed, draft.writes.size, refused)
            }
            draft = removeConfirmed(draft, latest)
            confirmed++
        }
        return draft to FlushResult(confirmed, draft.writes.size)
    }
}

/**
 * Everything the four screens need to reach the wire, the cache and the draft
 * store. One instance per workspace origin; screens receive it rather than the
 * app's whole state.
 */
internal class WorkoutEnv(
    val client: HealthForgeClient,
    private val cache: ReadCache?,
    private val dataStore: DataStore<Preferences>,
    val origin: String,
) {
    val api: WorkoutApi = WorkoutApi(client)

    fun drafts(ref: String): WorkoutDrafts = WorkoutDrafts(dataStore, origin, ref)

    /** Read-through cache, in the app's existing shape: null when there is none. */
    suspend fun cachedToday(date: String): com.loosewire.healthforge.CachedRead<WorkoutTodayView>? =
        cache?.read(todayRoute(date), WorkoutTodayView.serializer())

    suspend fun saveToday(date: String, view: WorkoutTodayView) {
        cache?.save(todayRoute(date), WorkoutTodayView.serializer(), view)
    }

    suspend fun cachedHistory(): com.loosewire.healthforge.CachedRead<WorkoutHistoryView>? =
        cache?.read(HISTORY_ROUTE, WorkoutHistoryView.serializer())

    suspend fun saveHistory(view: WorkoutHistoryView) {
        cache?.save(HISTORY_ROUTE, WorkoutHistoryView.serializer(), view)
    }

    /**
     * One entry per session, keyed by its ref: the tree is what lets a set be
     * entered and queued while the server is unreachable (§6, task 5.3).
     */
    suspend fun cachedSession(
        ref: String,
    ): com.loosewire.healthforge.CachedRead<WorkoutSessionTreeView>? =
        cache?.read(sessionRoute(ref), WorkoutSessionTreeView.serializer())

    suspend fun saveSession(ref: String, tree: WorkoutSessionTreeView) {
        cache?.save(sessionRoute(ref), WorkoutSessionTreeView.serializer(), tree)
    }

    /**
     * The equipment library, cached on the session tree's terms: with the wire
     * down the rows are the last read. A cached empty list is the server's own
     * answer from that read; a failed read is never turned into one.
     */
    suspend fun cachedEquipment(): com.loosewire.healthforge.CachedRead<List<EquipmentView>>? =
        cache?.read(EQUIPMENT_ROUTE, ListSerializer(EquipmentView.serializer()))

    suspend fun saveEquipment(list: List<EquipmentView>) {
        cache?.save(EQUIPMENT_ROUTE, ListSerializer(EquipmentView.serializer()), list)
    }

    /** The movement library: what keeps `change movement` usable with the wire down. */
    suspend fun cachedExercises(): com.loosewire.healthforge.CachedRead<List<ExerciseView>>? =
        cache?.read(EXERCISES_ROUTE, ListSerializer(ExerciseView.serializer()))

    suspend fun saveExercises(list: List<ExerciseView>) {
        cache?.save(EXERCISES_ROUTE, ListSerializer(ExerciseView.serializer()), list)
    }

    companion object {
        const val TODAY_ROUTE = "workout.today"
        const val HISTORY_ROUTE = "workout.history"
        const val SESSION_ROUTE = "workout.session"

        const val EQUIPMENT_ROUTE = "workout.equipment"
        const val EXERCISES_ROUTE = "workout.exercises"

        /** One cache entry per anchor day, so yesterday's strip never poses as today's. */
        fun todayRoute(date: String): String = "$TODAY_ROUTE:$date"

        /** One cache entry per session, per origin — the cache is server-scoped. */
        fun sessionRoute(ref: String): String = "$SESSION_ROUTE:$ref"
    }
}

/** The queued draft expressed as the wire body (`workouts.sets.upsert`). */
internal fun DraftSet.toWrite(ref: String): WorkoutSetWrite = WorkoutSetWrite(
    ref = ref,
    exercise = WorkoutExerciseInput(
        position = exercisePosition,
        name = exerciseName,
        exerciseId = exerciseId,
        targetSets = targetSets,
        targetReps = targetReps,
        targetLoad = targetLoad,
        targetRpe = targetRpe,
        notes = notes,
    ),
    position = setPosition,
    reps = reps,
    kg = kg,
    rir = rir,
    romMm = romMm,
    setup = WorkoutSetupWrite(
        doubled = doubled,
        orientation = orientation,
        spacers = spacers,
        platformId = platformId,
        ropeLoops = ropeLoops,
    ),
    bands = bands,
    attachments = attachments.map {
        WorkoutAttachmentWrite(it.attachment, it.equipmentId, it.label)
    },
)
