package com.loosewire.healthforge.workout

import kotlinx.serialization.Serializable
import kotlinx.serialization.json.Json

/**
 * The session-tree wire contract, field for field with
 * `packages/shared/src/schemas/{sessions,workouts}.ts` (W9).
 *
 * Two rules govern this file:
 *
 * 1. every field the server can send as `null` is nullable here, with `= null`
 *    as the only default — a missing `durationMin`, `workJ` or `feltRpe` decodes
 *    to `null` and never to `0`;
 * 2. a field the server always sends is required, so a shape change fails the
 *    read loudly instead of silently reading as an absence.
 *
 * `ignoreUnknownKeys` matters because this phone ships against a server that may
 * already carry fields a later card adds: an unknown key is ignored, not fatal.
 */
internal val WorkoutJson: Json = Json { ignoreUnknownKeys = true }

// ---- Today (§5.1) ----

@Serializable
internal data class WorkoutNextSet(val exercisePosition: Int, val setPosition: Int)

@Serializable
internal data class WorkoutResumeView(
    val ref: String,
    val title: String,
    val status: String,
    val elapsedMin: Double? = null,
    val setsLogged: Int,
    val setsTotal: Int,
    val next: WorkoutNextSet? = null,
)

@Serializable
internal data class WorkoutDoorView(
    val kind: String,
    val title: String,
    val weekIndex: Int? = null,
    val sessionIndex: Int? = null,
    val exercises: Int? = null,
    val sets: Int? = null,
    /** null = nothing to defend; the row reads an em dash */
    val durationMin: Double? = null,
    /** null exactly when `durationMin` is null */
    val durationBasis: String? = null,
)

@Serializable
internal data class WorkoutPlanLabel(
    val id: Int,
    val name: String? = null,
    val weekIndex: Int? = null,
    val weekLabel: String? = null,
)

@Serializable
internal data class WorkoutWeekCell(val date: String, val weekday: String, val state: String)

@Serializable
internal data class WorkoutIfThen(val date: String, val weekday: String, val title: String)

@Serializable
internal data class WorkoutLapse(val date: String, val days: Int)

@Serializable
internal data class WorkoutEquipmentCounts(val bands: Int, val plates: Int, val other: Int)

@Serializable
internal data class WorkoutTodayView(
    val date: String,
    val plan: WorkoutPlanLabel? = null,
    val resume: WorkoutResumeView? = null,
    val doors: List<WorkoutDoorView> = emptyList(),
    val week: List<WorkoutWeekCell> = emptyList(),
    val ifThen: WorkoutIfThen? = null,
    val lapse: WorkoutLapse? = null,
    /** completed sessions on record — a count, so 0 is the honest answer */
    val sessionCount: Int,
    val equipment: WorkoutEquipmentCounts,
    val empty: Boolean,
)

// ---- the session tree (§5.2, §5.4) ----

@Serializable
internal data class WorkoutSetBandView(
    val equipmentId: Int,
    val label: String? = null,
    val position: Int,
)

@Serializable
internal data class WorkoutSetAttachmentView(
    val attachment: String,
    val equipmentId: Int? = null,
    val label: String? = null,
    val position: Int,
)

@Serializable
internal data class WorkoutSetSetupView(
    val doubled: Boolean,
    val orientation: String? = null,
    val spacers: Int? = null,
    val platformId: Int? = null,
    val ropeLoops: Int? = null,
)

@Serializable
internal data class WorkoutSetForceView(
    /** newtons at the bottom / top of the sweep */
    val loN: Double,
    val hiN: Double,
    /** reps × the modelled work of one rep, joules */
    val workJ: Double,
    val lambdaLo: Double? = null,
    val lambdaHi: Double? = null,
    val method: String,
    val computedAt: Long? = null,
)

@Serializable
internal data class WorkoutSetCadence(
    val downS: Double? = null,
    val pauseS: Double? = null,
    val upS: Double? = null,
)

@Serializable
internal data class WorkoutSetView(
    val position: Int,
    val state: String,
    val reps: Int? = null,
    val kg: Double? = null,
    val rir: Double? = null,
    val rpe: Double? = null,
    /** the sweep, mm — remembered from the last time, null when nothing is known */
    val romMm: Double? = null,
    val cadence: WorkoutSetCadence? = null,
    val setup: WorkoutSetSetupView,
    val attachments: List<WorkoutSetAttachmentView> = emptyList(),
    val bands: List<WorkoutSetBandView> = emptyList(),
    /** a band set's load in words ("White single"); null on a mass set */
    val bandSummary: String? = null,
    val attachmentSummary: String? = null,
    val force: WorkoutSetForceView? = null,
    val forceBasis: String? = null,
    val setupVariance: Boolean,
    val legacyBandSetup: String? = null,
)

@Serializable
internal data class WorkoutExerciseView(
    val position: Int,
    val exerciseId: Int? = null,
    val name: String,
    val targetSets: Int? = null,
    val targetReps: String? = null,
    val targetLoad: String? = null,
    val targetRpe: Double? = null,
    val notes: String? = null,
    val sets: List<WorkoutSetView> = emptyList(),
    val setsLogged: Int,
    val setsTotal: Int,
)

@Serializable
internal data class WorkoutSessionTreeView(
    val ref: String,
    val date: String,
    val title: String,
    val status: String,
    /** the CAS token every transition must carry */
    val version: Int,
    val planId: Int? = null,
    val weekIndex: Int? = null,
    val sessionIndex: Int? = null,
    val startedAt: Long? = null,
    val endedAt: Long? = null,
    val durationMin: Double? = null,
    val elapsedMin: Double? = null,
    val feltRpe: Double? = null,
    val notes: String? = null,
    val legacy: Boolean,
    val exercises: List<WorkoutExerciseView> = emptyList(),
    val setsLogged: Int,
    val setsTotal: Int,
    val next: WorkoutNextSet? = null,
    val workJ: Double? = null,
    val tonnageKg: Double? = null,
) {
    internal fun isOpen(): Boolean = status == "active" || status == "paused"

    internal fun setAt(exercisePosition: Int, setPosition: Int): WorkoutSetView? =
        exercises.firstOrNull { it.position == exercisePosition }
            ?.sets?.firstOrNull { it.position == setPosition }
}

@Serializable
internal data class WorkoutHistoryView(
    val filter: String,
    val rows: List<WorkoutSessionTreeView> = emptyList(),
    /** sessions matching the filter, ignoring the limit */
    val total: Int,
)

// ---- the effort read (§5 History, W8's own read) ----
//
// The calibration the web block renders is a server read (`workoutSessions.effort`),
// and the phone states the same numbers: felt is the owner's 0–10, `strength` is the
// modelled half on its own 0–100, and `delta` is felt minus strength/10, signed. The
// phone never derives its own Δ from a force mean — two surfaces calibrating one
// session against different quantities is the class of lie the rebuild forbids.

@Serializable
internal data class WorkoutEffortRow(
    val ref: String,
    val date: String,
    val title: String,
    val felt: Double? = null,
    val strength: Double? = null,
    val hr: Double? = null,
    val strain: Double? = null,
    val delta: Double? = null,
)

@Serializable
internal data class WorkoutEffortView(
    val days: Int,
    val rows: List<WorkoutEffortRow> = emptyList(),
)

// ---- the write path's echo ----
//
// `workouts.sessions.*` answers with the stored `SessionView`; the phone needs
// only its identity (the tree above is what the screens render), so the write
// path decodes these four fields and ignores the rest.

@Serializable
internal data class SessionWriteView(
    val ref: String,
    val title: String,
    val status: String,
    val version: Int,
)

// ---- equipment and the library ----

@Serializable
internal data class BandSpec(
    val minForceN: Double,
    val maxForceN: Double,
    val restLengthMm: Double,
    val maxElongationMm: Double,
)

@Serializable
internal data class EquipmentView(
    val id: Int,
    val label: String,
    val kind: String,
    /** present only for bands — the force spec is the estimate basis */
    val bandSpec: BandSpec? = null,
    val lengthIn: Double? = null,
    val widthIn: Double? = null,
    val thicknessIn: Double? = null,
    /** the published singled rating, lbf */
    val ratedLbfMin: Double? = null,
    val ratedLbfMax: Double? = null,
    val stiffnessLbf: Double? = null,
    val lambdaHi: Double? = null,
    val lambdaLo: Double? = null,
    val lambdaLoBasis: String? = null,
    val forceModel: String? = null,
    val workingLoadLbf: Double? = null,
    val routing: String? = null,
    val handling: String? = null,
    val notes: String? = null,
    val createdAt: Long,
    val updatedAt: Long,
)

@Serializable
internal data class ExerciseView(
    val id: Int,
    val name: String,
    val setup: String? = null,
    val muscleGroups: List<String> = emptyList(),
    val families: List<String> = emptyList(),
    val equipment: List<String> = emptyList(),
)

// ---- the band force read (imperial: lbf, in, in·lbf) ----

@Serializable
internal data class BandForceBandRead(
    val equipmentId: Int,
    val label: String,
    val doubled: Boolean,
    val stiffnessLbf: Double,
    val lambdaHi: Double,
    val lambdaLo: Double,
    val lambdaLoBasis: String? = null,
    val forceModel: String,
    val lambdaBottom: Double,
    val lambdaTop: Double,
    val forceBottomLbf: Double,
    val forceTopLbf: Double,
    val workPerSetInLbf: Double,
)

@Serializable
internal data class BandForceRead(
    val forceModel: String,
    val romIn: Double,
    val reps: Int,
    val bands: List<BandForceBandRead> = emptyList(),
    val stackForceBottomLbf: Double,
    val stackForceTopLbf: Double,
    val meanForceLbf: Double,
    val workPerSetInLbf: Double,
    val workTotalInLbf: Double,
    val estimated: Boolean,
    val note: String,
)
