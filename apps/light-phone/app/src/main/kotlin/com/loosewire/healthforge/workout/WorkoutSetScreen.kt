package com.loosewire.healthforge.workout

import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.loosewire.healthforge.NativeScreen
import com.loosewire.healthforge.Rule as AppRule
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.gridUnitsAsDp
import java.util.Locale
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Set (§5.3 + §12 + §13): one decision, `What load, how many reps?`.
 *
 * Order is the spec's: load kind → **one Stack setup block** → band rows →
 * attachments → reps → RIR → estimate → the 4 u commit row. There is no ROM
 * control and no cadence control: the sweep is remembered from this session's
 * own sets and then from history, and the estimate line says so. Setup belongs
 * to the set, so a second band adds a row and no controls.
 */
internal class WorkoutSetScreen(
    activity: SealedLightActivity,
    private val env: WorkoutEnv,
    private val ref: String,
    private val exercisePosition: Int,
    private val setPosition: Int,
) : NativeScreen<Boolean>(activity) {

    private var session by mutableStateOf<WorkoutSessionTreeView?>(null)
    private var bands by mutableStateOf<List<EquipmentView>>(emptyList())
    private var history by mutableStateOf<WorkoutHistoryView?>(null)
    private var loading by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var busy by mutableStateOf(false)

    // the row's own state, on the screen rather than in `remember`: the SDK
    // disposes this composition while a pushed screen covers it
    private var loadKind by mutableStateOf("bands")
    private var stack by mutableStateOf<List<Int>>(emptyList())
    private var doubled by mutableStateOf(false)
    private var orientation by mutableStateOf<String?>(null)
    private var spacers by mutableStateOf(0)
    private var ropeLoops by mutableStateOf(0)
    private var attachments by mutableStateOf<List<DraftAttachment>>(emptyList())
    private var reps by mutableStateOf(8)
    private var rir by mutableStateOf(2.0)
    private var kg by mutableStateOf<Double?>(null)
    private var rememberedRomMm by mutableStateOf<Double?>(null)
    private var romRemembered by mutableStateOf(false)
    private var estimate by mutableStateOf<Estimate?>(null)
    private var unsent by mutableStateOf(false)
    private var saved by mutableStateOf(false)
    private var saveError by mutableStateOf(false)
    private var initialised by mutableStateOf(false)

    override fun willShow() = load()

    private fun load() {
        if (loading) return
        loading = true
        scope.launch {
            try {
                val tree = env.api.session(ref)
                if (tree == null) {
                    failed = true
                    return@launch
                }
                session = tree
                failed = false
                bands = runCatching { env.api.equipment() }.getOrDefault(emptyList())
                    .filter { it.kind == "band" }
                    .sortedWith(
                        compareBy<EquipmentView> { it.ratedLbfMin ?: Double.MAX_VALUE }
                            .thenBy { it.label.lowercase(Locale.ROOT) },
                    )
                history = runCatching { env.api.history(limit = 5) }.getOrNull()
                if (!initialised) {
                    seed(tree)
                    initialised = true
                }
                refreshEstimate()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (session == null) failed = true
            } finally {
                loading = false
            }
        }
    }

    /** Seed the form from the stored row, then from what this phone remembers. */
    private fun seed(tree: WorkoutSessionTreeView) {
        val exercise = tree.exercises.firstOrNull { it.position == exercisePosition } ?: return
        val set = exercise.sets.firstOrNull { it.position == setPosition }
        if (set != null) {
            if (set.bands.isNotEmpty()) {
                loadKind = "bands"
                stack = set.bands.sortedBy { it.position }.map { it.equipmentId }
                doubled = set.setup.doubled
                orientation = set.setup.orientation
                spacers = set.setup.spacers ?: 0
                ropeLoops = set.setup.ropeLoops ?: 0
            } else if (set.kg != null) {
                loadKind = "mass"
                kg = set.kg
            }
            attachments = set.attachments.sortedBy { it.position }
                .map { DraftAttachment(it.attachment, it.equipmentId, it.label) }
            set.reps?.let { reps = it }
            set.rir?.let { rir = it }
        }
        if (set?.reps == null) repsFromTarget(exercise.targetReps)?.let { reps = it }

        val remembered = rememberedRom(tree, exercise)
        rememberedRomMm = remembered
        romRemembered = remembered != null
    }

    /**
     * ROM is remembered, not typed (§12): this session's newest non-null sweep
     * for the movement, else the newest matching set in the last five sessions —
     * matched by `exerciseId` first, by name when the library id is null.
     */
    private fun rememberedRom(
        tree: WorkoutSessionTreeView,
        exercise: WorkoutExerciseView,
    ): Double? {
        tree.exercises
            // the same slot first, then the same movement under another slot
            .filter {
                it.position == exercise.position ||
                    (exercise.exerciseId != null && it.exerciseId == exercise.exerciseId) ||
                    it.name.equals(exercise.name, ignoreCase = true)
            }
            .flatMap { it.sets }
            .filter { it.romMm != null }
            .maxByOrNull { it.position }
            ?.romMm
            ?.let { return it }

        for (row in history?.rows.orEmpty()) {
            val match = row.exercises.firstOrNull {
                (exercise.exerciseId != null && it.exerciseId == exercise.exerciseId) ||
                    (exercise.exerciseId == null && it.name.equals(exercise.name, ignoreCase = true))
            } ?: continue
            match.sets.filter { it.romMm != null }.maxByOrNull { it.position }?.romMm?.let { return it }
        }
        return null
    }

    private fun refreshEstimate() {
        if (loadKind != "bands" || stack.isEmpty()) {
            estimate = null
            return
        }
        val rom = rememberedRomMm
        if (rom == null) {
            estimate = Estimate.RomMissing
            return
        }
        scope.launch {
            try {
                val read = env.api.bandForce(
                    BandForceQuery(
                        stack = stack.map { BandForceItem(it, doubled) },
                        romIn = mmToInches(rom),
                        reps = reps,
                    ),
                )
                estimate = estimateOf(read, mmToInches(rom))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                estimate = Estimate.SpecMissing
            }
        }
    }

    // ---- edits ----

    private fun chooseKind(index: Int) {
        val kind = if (index == 0) "bands" else "mass"
        if (kind == loadKind) return
        loadKind = kind
        // one kind of load: switching clears the other kind's data in the draft
        if (kind == "bands") {
            kg = null
        } else {
            stack = emptyList()
            doubled = false
            orientation = null
            spacers = 0
            ropeLoops = 0
            attachments = emptyList()
        }
        refreshEstimate()
    }

    private fun chooseDoubled(index: Int) {
        doubled = index == 1
        refreshEstimate()
    }

    /**
     * Bodyweight is `kg: 0`, a real measurement. Choosing Load asks for a value:
     * nothing is invented, so the stepper shows `—` and Save stays blocked until
     * the owner steps it.
     */
    private fun chooseMass(index: Int) {
        kg = if (index == 0) 0.0 else kg?.takeIf { it > 0 }
    }

    private fun toggleBand(id: Int) {
        stack = if (id in stack) stack - id else stack + id
        refreshEstimate()
    }

    private fun addAttachment() {
        attachments = attachments + DraftAttachment("bar")
    }

    private fun cycleAttachment(index: Int) {
        val current = attachments.getOrNull(index) ?: return
        val at = ATTACHMENT_TOKENS.indexOf(current.attachment).let { if (it < 0) 0 else it }
        val token = ATTACHMENT_TOKENS[(at + 1) % ATTACHMENT_TOKENS.size]
        attachments = attachments.toMutableList().also {
            it[index] = current.copy(
                attachment = token,
                label = if (token == "other") (current.label ?: "other") else null,
            )
        }
    }

    private fun removeAttachment(index: Int) {
        attachments = attachments.filterIndexed { i, _ -> i != index }
    }

    private fun loadComplete(): Boolean = if (loadKind == "bands") stack.isNotEmpty() else kg != null

    private fun toDraft(): DraftSet? {
        val exercise = session?.exercises?.firstOrNull { it.position == exercisePosition } ?: return null
        val bandSet = loadKind == "bands"
        return DraftSet(
            exercisePosition = exercisePosition,
            setPosition = setPosition,
            exerciseName = exercise.name,
            exerciseId = exercise.exerciseId,
            targetSets = exercise.targetSets,
            targetReps = exercise.targetReps,
            targetLoad = exercise.targetLoad,
            targetRpe = exercise.targetRpe,
            notes = exercise.notes,
            reps = reps,
            kg = if (bandSet) null else (kg ?: 0.0),
            rir = rir,
            romMm = if (bandSet) rememberedRomMm else null,
            doubled = bandSet && doubled,
            orientation = if (bandSet) orientation else null,
            spacers = if (bandSet) spacers else null,
            platformId = null,
            ropeLoops = if (bandSet) ropeLoops else null,
            bands = if (bandSet) stack else emptyList(),
            attachments = if (bandSet) attachments else emptyList(),
        )
    }

    /**
     * Persist to the phone first, then the wire. Only a 2xx moves the words on;
     * a refusal leaves the write queued and the row reads `kept here`.
     */
    private fun save() {
        if (busy || !loadComplete()) return
        val write = toDraft() ?: return
        val drafts = env.drafts(ref)
        busy = true
        scope.launch {
            try {
                val stored = drafts.read() ?: WorkoutSessionDraft(
                    ref = ref,
                    date = session?.date ?: "",
                    title = session?.title ?: "",
                    startedAt = session?.startedAt,
                )
                var current = drafts.enqueue(stored, write)
                unsent = true
                saveError = false
                saved = false
                val queued = current.writes.first { it.key == write.key }
                try {
                    env.api.upsertSet(queued.toWrite(ref))
                    current = drafts.removeConfirmed(current, queued)
                    unsent = false
                    saved = true
                    // let the confirmed word render before the screen completes
                    kotlinx.coroutines.delay(SAVED_HOLD_MS)
                    goBack(true)
                } catch (cancelled: CancellationException) {
                    throw cancelled
                } catch (_: Exception) {
                    unsent = true
                    saveError = true
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                saveError = true
            } finally {
                busy = false
            }
        }
    }

    // ---- rendering ----

    @Composable
    override fun Content() {
        val tree = session
        Frame(
            exerciseName(tree),
            backLabel = tree?.title ?: "Session",
            footer = {
                CommitRow(
                    "SAVE SET",
                    enabled = !busy && tree != null && loadComplete(),
                    status = when {
                        saveError -> "not saved · retry"
                        unsent -> "kept here · unsent"
                        saved -> "saved"
                        else -> null
                    },
                    action = ::save,
                )
            },
        ) {
            when {
                tree == null && failed -> WorkoutRow(
                    "Couldn't load this set",
                    "Retry",
                    navigates = true,
                    action = ::load,
                )
                tree == null -> {
                    SkeletonRow()
                    SkeletonRow()
                    SkeletonRow()
                }
                else -> Form(tree)
            }
        }
    }

    private fun exerciseName(tree: WorkoutSessionTreeView?): String =
        tree?.exercises?.firstOrNull { it.position == exercisePosition }?.name ?: "Set"

    @Composable
    private fun Form(tree: WorkoutSessionTreeView) {
        val exercise = tree.exercises.firstOrNull { it.position == exercisePosition }
        WorkoutSectionLabel("Load")
        OptionCells(listOf("Bands", "Mass"), if (loadKind == "bands") 0 else 1, ::chooseKind)

        if (loadKind == "bands") BandsForm() else MassForm()

        WorkoutSectionLabel("Reps")
        StepperRow(
            "Reps",
            reps.toString(),
            onMinus = { reps = (reps - 1).coerceAtLeast(0); refreshEstimate() },
            onPlus = { reps = (reps + 1).coerceAtMost(500); refreshEstimate() },
            meta = exercise?.targetReps?.let { "target $it" },
        )

        WorkoutSectionLabel("Reserve (RIR)")
        StepperRow(
            "RIR",
            minutesText(rir),
            onMinus = { rir = (rir - 1).coerceAtLeast(0.0) },
            onPlus = { rir = (rir + 1).coerceAtMost(10.0) },
            meta = "0 is failure",
        )

        if (loadKind == "bands" && stack.isNotEmpty()) {
            val current = estimate
            if (current == null) {
                // still asking the model: the row keeps its final height, no spinner
                SkeletonRow()
            } else {
                EstimateRow(
                    estimateLine(
                        current,
                        rememberedRomIn = rememberedRomMm?.let(::mmToInches),
                        remembered = romRemembered,
                    ),
                )
            }
        }
    }

    @Composable
    private fun BandsForm() {
        WorkoutSectionLabel("Stack setup")
        AppRule()
        OptionCells(listOf("single", "doubled"), if (doubled) 1 else 0, ::chooseDoubled)
        WorkoutRow("Orientation", "")
        OptionCells(
            listOf("longways", "shortways", "n/a", "unknown"),
            orientationIndex(),
            ::chooseOrientation,
        )
        StepperRow(
            "Spacers",
            spacers.toString(),
            onMinus = { spacers = (spacers - 1).coerceAtLeast(0) },
            onPlus = { spacers = (spacers + 1).coerceAtMost(8) },
        )
        StepperRow(
            "Ropes",
            ropeLoops.toString(),
            onMinus = { ropeLoops = (ropeLoops - 1).coerceAtLeast(0) },
            onPlus = { ropeLoops = (ropeLoops + 1).coerceAtMost(8) },
        )
        WorkoutRow("Platform", "— not set")

        WorkoutSectionLabel("Bands")
        if (bands.isEmpty()) WorkoutRow("No bands owned", "—")
        bands.forEach { band ->
            MarkRow(
                band.label,
                band.ratedLbfMin?.let { "from ${poundText(it)}" } ?: "—",
                marked = band.id in stack,
                action = { toggleBand(band.id) },
            )
        }

        WorkoutSectionLabel("Attachments")
        attachments.forEachIndexed { index, attachment ->
            Row(Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())) {
                Row(Modifier.weight(2f)) {
                    WorkoutRow(
                        attachmentWord(attachment.attachment, attachment.label)
                            .replaceFirstChar { it.uppercase() },
                        "",
                        enabled = false,
                    )
                }
                ActionCell("change", modifier = Modifier.weight(1f)) { cycleAttachment(index) }
                ActionCell("remove", modifier = Modifier.weight(1f)) { removeAttachment(index) }
            }
        }
        WorkoutRow("+ Add attachment", "", navigates = true, action = ::addAttachment)
    }

    @Composable
    private fun MassForm() {
        WorkoutSectionLabel("Mass")
        OptionCells(
            listOf("Bodyweight", "Load"),
            if (kg == 0.0) 0 else 1,
            ::chooseMass,
        )
        // bodyweight is a measurement (kg 0); the stepper belongs to a load
        if (kg != 0.0) {
            StepperRow(
                "Load",
                kg?.takeIf { it > 0 }?.let { poundText(lbFromKg(it)) } ?: "—",
                onMinus = { kg = stepKg(kg, -1) },
                onPlus = { kg = stepKg(kg, 1) },
                meta = kg?.takeIf { it > 0 }
                    ?.let { String.format(Locale.ROOT, "%.1f kg stored", it) },
            )
        }
    }

    private companion object {
        const val SAVED_HOLD_MS = 600L
    }

    private fun orientationIndex(): Int = when (orientation) {
        "longways" -> 0
        "shortways" -> 1
        "not_applicable" -> 2
        else -> 3
    }

    private fun chooseOrientation(index: Int) {
        orientation = when (index) {
            0 -> "longways"
            1 -> "shortways"
            2 -> "not_applicable"
            else -> "unknown"
        }
    }
}

/** One 5 lb step on a kg-stored mass; null behaves as bodyweight. */
internal fun stepKg(kg: Double?, direction: Int): Double {
    val lb = kg?.let(::lbFromKg) ?: 0.0
    val stepped = (lb + direction * 5.0).coerceAtLeast(0.0)
    return Math.round(stepped * 0.45359237 * 10.0) / 10.0
}
