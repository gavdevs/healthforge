package com.loosewire.healthforge.workout

import com.loosewire.healthforge.HealthForgeClient
import com.loosewire.healthforge.TrpcProtocol
import java.util.Locale
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.put

/**
 * The workouts wire surface, on the transport the app already has
 * (`HealthForgeClient.query` / `.mutate`).
 *
 * Reads are GETs, so a retry is always safe. Writes are POSTs whose body is the
 * whole input and which nothing here retries: the server's idempotency is keyed
 * on `ref` + position, so a replay has to be the *same* body — which is why every
 * optional field is either present with its value or absent, never a null.
 */
internal class WorkoutApi(private val client: HealthForgeClient) {

    // ---- reads ----

    suspend fun today(date: String? = null): WorkoutTodayView {
        // no date means the server's own today: send no input at all rather than `{}`
        val data = if (date == null) {
            client.query("workoutSessions.today")
        } else {
            client.query("workoutSessions.today", buildJsonObject { put("date", date) })
        }
        return decode(data)
    }

    /** null when no session has that ref — "not a session" is a fact, not an empty tree. */
    suspend fun session(ref: String): WorkoutSessionTreeView? {
        val data = client.query("workoutSessions.session", buildJsonObject { put("ref", ref) })
        if (data is JsonNull) return null
        return WorkoutJson.decodeFromJsonElement(data)
    }

    suspend fun history(filter: String? = null, limit: Int? = null): WorkoutHistoryView {
        val input = buildJsonObject {
            if (filter != null) put("filter", filter)
            if (limit != null) put("limit", limit)
        }
        return decode(client.query("workoutSessions.history", input))
    }

    /** The calibration read: finished sessions in the window, newest first. */
    suspend fun effort(days: Int? = null): WorkoutEffortView {
        val input = buildJsonObject { if (days != null) put("days", days) }
        return decode(client.query("workoutSessions.effort", input))
    }

    suspend fun equipment(): List<EquipmentView> {
        val data = client.query("equipment.list", buildJsonObject {})
        return WorkoutJson.decodeFromJsonElement(ListSerializer(EquipmentView.serializer()), data)
    }

    suspend fun exercises(): List<ExerciseView> {
        val data = client.query("exercises.list", buildJsonObject {})
        return WorkoutJson.decodeFromJsonElement(ListSerializer(ExerciseView.serializer()), data)
    }

    suspend fun bandForce(query: BandForceQuery): BandForceRead {
        val input = buildJsonObject {
            put("stack", buildJsonArray {
                for (item in query.stack) {
                    add(buildJsonObject {
                        put("equipmentId", item.equipmentId)
                        put("doubled", item.doubled)
                    })
                }
            })
            put("romIn", query.romIn)
            if (query.reps != null) put("reps", query.reps)
        }
        return decode(client.query("equipment.bandForce", input))
    }

    // ---- the session write path ----

    suspend fun open(
        ref: String,
        date: String,
        title: String,
        slot: WorkoutSlot? = null,
        exercises: List<WorkoutExerciseInput> = emptyList(),
    ): SessionWriteView {
        val input = buildJsonObject {
            put("ref", ref)
            put("date", date)
            put("title", title)
            if (slot != null) {
                put("plan", buildJsonObject {
                    put("planId", slot.planId)
                    put("weekIndex", slot.weekIndex)
                    put("sessionIndex", slot.sessionIndex)
                })
            }
            if (exercises.isNotEmpty()) put("exercises", exerciseArray(exercises))
        }
        return decode(client.mutate("workouts.sessions.open", input))
    }

    suspend fun pause(ref: String, version: Int): SessionWriteView =
        transition("workouts.sessions.pause", ref, version)

    suspend fun resume(ref: String, version: Int): SessionWriteView =
        transition("workouts.sessions.resume", ref, version)

    suspend fun close(ref: String, version: Int, feltRpe: Double? = null): SessionWriteView {
        val input = buildJsonObject {
            put("ref", ref)
            put("version", version)
            if (feltRpe != null) put("feltRpe", feltRpe)
        }
        return decode(client.mutate("workouts.sessions.close", input))
    }

    suspend fun abandon(ref: String, version: Int): SessionWriteView {
        val input = buildJsonObject {
            put("ref", ref)
            put("version", version)
            put("confirm", true)
        }
        return decode(client.mutate("workouts.sessions.abandon", input))
    }

    /**
     * One set, whole. The body is a PUT's: a field that is not sent is a field
     * that is cleared, so the caller must send the row's complete state. A stack
     * sends no `kg` at all; a mass set sends `kg` (0 for bodyweight) and no stack.
     */
    suspend fun upsertSet(set: WorkoutSetWrite): SessionWriteView {
        val input = buildJsonObject {
            put("ref", set.ref)
            put("exercise", buildJsonObject {
                put("position", set.exercise.position)
                put("name", set.exercise.name)
                set.exercise.exerciseId?.let { put("exerciseId", it) }
                set.exercise.targetSets?.let { put("targetSets", it) }
                set.exercise.targetReps?.let { put("targetReps", it) }
                set.exercise.targetLoad?.let { put("targetLoad", it) }
                set.exercise.targetRpe?.let { put("targetRpe", it) }
                set.exercise.notes?.let { put("notes", it) }
            })
            put("position", set.position)
            put("state", "logged")
            put("reps", set.reps)
            set.kg?.let { put("kg", it) }
            set.rir?.let { put("rir", it) }
            set.romMm?.let { put("romMm", it) }
            val setup = set.setup
            if (setup != null && (setup.doubled || setup.orientation != null ||
                    setup.spacers != null || setup.platformId != null || setup.ropeLoops != null)
            ) {
                put("setup", buildJsonObject {
                    put("doubled", setup.doubled)
                    setup.orientation?.let { put("orientation", it) }
                    setup.spacers?.let { put("spacers", it) }
                    setup.platformId?.let { put("platformId", it) }
                    setup.ropeLoops?.let { put("ropeLoops", it) }
                })
            }
            if (set.bands.isNotEmpty()) {
                put("bands", buildJsonArray {
                    for (equipmentId in set.bands) {
                        add(buildJsonObject { put("equipmentId", equipmentId) })
                    }
                })
            }
            if (set.attachments.isNotEmpty()) {
                put("attachments", buildJsonArray {
                    for (attachment in set.attachments) {
                        add(buildJsonObject {
                            put("attachment", attachment.attachment)
                            attachment.equipmentId?.let { put("equipmentId", it) }
                            attachment.label?.let { put("label", it) }
                        })
                    }
                })
            }
        }
        return decode(client.mutate("workouts.sets.upsert", input))
    }

    private suspend fun transition(procedure: String, ref: String, version: Int): SessionWriteView {
        val input = buildJsonObject {
            put("ref", ref)
            put("version", version)
        }
        return decode(client.mutate(procedure, input))
    }

    private fun exerciseArray(exercises: List<WorkoutExerciseInput>) = buildJsonArray {
        for (exercise in exercises) {
            add(buildJsonObject {
                put("position", exercise.position)
                put("name", exercise.name)
                exercise.exerciseId?.let { put("exerciseId", it) }
                exercise.targetSets?.let { put("targetSets", it) }
                exercise.targetReps?.let { put("targetReps", it) }
                exercise.targetLoad?.let { put("targetLoad", it) }
                exercise.targetRpe?.let { put("targetRpe", it) }
                exercise.notes?.let { put("notes", it) }
            })
        }
    }

    private inline fun <reified T> decode(element: JsonElement): T {
        if (element is JsonNull) error("HealthForge returned no data.")
        return WorkoutJson.decodeFromJsonElement(element)
    }
}

// ---- the write inputs, as the zod schemas describe them ----

internal data class WorkoutSlot(val planId: Int, val weekIndex: Int, val sessionIndex: Int)

internal data class WorkoutExerciseInput(
    val position: Int,
    val name: String,
    val exerciseId: Int? = null,
    val targetSets: Int? = null,
    val targetReps: String? = null,
    val targetLoad: String? = null,
    val targetRpe: Double? = null,
    val notes: String? = null,
)

internal data class WorkoutSetupWrite(
    val doubled: Boolean = false,
    val orientation: String? = null,
    val spacers: Int? = null,
    val platformId: Int? = null,
    val ropeLoops: Int? = null,
)

internal data class WorkoutAttachmentWrite(
    val attachment: String,
    val equipmentId: Int? = null,
    val label: String? = null,
)

internal data class WorkoutSetWrite(
    val ref: String,
    val exercise: WorkoutExerciseInput,
    val position: Int,
    val reps: Int,
    /** null on a band set — a stack has no mass; 0 is a measured bodyweight */
    val kg: Double? = null,
    val rir: Double? = null,
    val romMm: Double? = null,
    val setup: WorkoutSetupWrite? = null,
    val bands: List<Int> = emptyList(),
    val attachments: List<WorkoutAttachmentWrite> = emptyList(),
)

internal data class BandForceQuery(
    val stack: List<BandForceItem>,
    val romIn: Double,
    val reps: Int? = null,
)

internal data class BandForceItem(val equipmentId: Int, val doubled: Boolean)

// ---- small wire helpers the screens share ----

/** The `ref`: 32 hex characters, minted on the phone; the server's resume key. */
internal fun mintWorkoutRef(random: () -> java.util.UUID = { java.util.UUID.randomUUID() }): String =
    random().toString().replace("-", "").lowercase(Locale.ROOT)

/** `304 mm` → `11.97 in`: the server stores millimetres; the owner reads inches. */
internal fun mmToInches(mm: Double): Double = mm / 25.4

/** `12 in` → `304.8 mm`: what `romMm` stores. */
internal fun inchesToMm(inches: Double): Double = inches * 25.4

/** Imperial is primary: `lb` and `lbf`, one decimal only when it carries one. */
internal fun lbText(lbf: Double): String = TrpcProtocol.number(lbf, decimalsFor(lbf)) + " lb"

private fun decimalsFor(value: Double): Int = if (value == Math.rint(value)) 0 else 1

/** JSON array helper for tests and callers that need the raw element. */
internal fun jsonArrayOf(elements: List<JsonElement>): JsonArray = JsonArray(elements)

/** The stored session's tree, tolerating a bare object body in a test stub. */
internal fun JsonElement.asObjectOrNull(): JsonObject? = this as? JsonObject
