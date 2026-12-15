package com.loosewire.healthforge.workout

import androidx.compose.foundation.layout.Column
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
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

/**
 * Session (§5.2): one decision, `What is next?`.
 *
 * The header is the title, a real ticking clock and the honest time left; the
 * rest block exists only while resting and names the set that is coming; every
 * exercise is a two-line row and every set is a row carrying its own save state.
 * The footer holds the one-line status plus the three ways out.
 *
 * Nothing on this screen reads `saved` on the phone's own word: a write the
 * server never answered reads `kept here`, one it refused `not saved · retry`,
 * and only a server response moves a row to the set's logged value.
 */
internal class WorkoutSessionScreen(
    activity: SealedLightActivity,
    private val env: WorkoutEnv,
    private val ref: String,
) : NativeScreen<String>(activity) {

    private var session by mutableStateOf<WorkoutSessionTreeView?>(null)
    private var draft by mutableStateOf<WorkoutSessionDraft?>(null)
    private var history by mutableStateOf<WorkoutHistoryView?>(null)
    private var now by mutableStateOf(System.currentTimeMillis())
    private var loading by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    /** when the cached tree on screen was saved; null once a read is fresh */
    private var savedAt by mutableStateOf<Long?>(null)
    /** the server could not be reached: the cached tree is what is readable */
    private var offline by mutableStateOf(false)
    /** the row the server answered and refused — a different fact from silence */
    private var refused by mutableStateOf<Pair<Int, Int>?>(null)
    private var discardArmed by mutableStateOf(false)
    private var finishOpen by mutableStateOf(false)
    /** When the current rest ends (epoch ms); null when not resting. */
    private var restEndsAt by mutableStateOf<Long?>(null)
    private var busy by mutableStateOf(false)

    override fun willShow() {
        cameraKeyAction = null
        load()
        scope.launch {
            while (true) {
                now = System.currentTimeMillis()
                delay(1_000)
            }
        }
    }

    /**
     * Cache first, then the wire. The cached tree is what keeps every row
     * readable — and a set enterable — with the server unreachable (§6, task
     * 5.3); only an empty cache leaves the `Couldn't load` retry row.
     */
    private fun load() {
        if (loading) return
        loading = true
        scope.launch {
            try {
                val drafts = env.drafts(ref)
                val stored = draft ?: drafts.read()
                draft = stored
                if (session == null) {
                    env.cachedSession(ref)?.let {
                        session = it.value
                        savedAt = it.savedAt
                        offline = true
                    }
                }
                if (stored != null && stored.writes.isNotEmpty()) flushQueue(drafts, stored)
                val fresh = env.api.session(ref)
                if (fresh == null) {
                    failed = session == null
                } else {
                    env.saveSession(ref, fresh)
                    session = fresh
                    savedAt = null
                    offline = false
                    failed = false
                }
                history = runCatching { env.api.history(limit = 10) }.getOrNull()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                // no answer: the cached tree stays, and the footer says offline
                if (session == null) failed = true else offline = true
            } finally {
                loading = false
            }
        }
    }

    /**
     * Drain in order; the first failure stops the drain. A refusal names its
     * row, and only that row reads `not saved · retry`; silence leaves every
     * unconfirmed write `kept here`, because the server has not said no.
     */
    private suspend fun flushQueue(drafts: WorkoutDrafts, stored: WorkoutSessionDraft) {
        val (after, result) = drafts.flush(stored) { set ->
            env.api.upsertSet(set.toWrite(ref))
        }
        draft = after
        refused = result.refused
    }

    // ---- actions ----

    private fun pause() {
        val current = session ?: return
        if (busy) return
        busy = true
        scope.launch {
            try {
                env.api.pause(ref, current.version)
                goBack("paused")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                reread()
            } finally {
                busy = false
            }
        }
    }

    private fun finish(feltRpe: Double?) {
        val current = session ?: return
        if (busy) return
        busy = true
        scope.launch {
            try {
                // a receipt must not claim sets that never landed: drain first, and
                // if a write is still unconfirmed, say so instead of closing over it
                val drafts = env.drafts(ref)
                val queued = draft ?: drafts.read()
                if (queued != null && queued.writes.isNotEmpty()) {
                    flushQueue(drafts, queued)
                    if (draft?.writes?.isNotEmpty() == true) {
                        finishOpen = false
                        return@launch
                    }
                }
                env.api.close(ref, current.version, feltRpe)
                drafts.clear()
                goBack("complete")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                reread()
                finishOpen = false
            } finally {
                busy = false
            }
        }
    }

    private fun abandon() {
        val current = session ?: return
        if (busy) return
        busy = true
        scope.launch {
            try {
                env.api.abandon(ref, current.version)
                env.drafts(ref).clear()
                goBack("abandoned")
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                reread()
                discardArmed = false
            } finally {
                busy = false
            }
        }
    }

    /** A stale CAS: render what is really stored rather than retrying blind. */
    private suspend fun reread() {
        val stored = runCatching { env.api.session(ref) }.getOrNull() ?: return
        env.saveSession(ref, stored)
        session = stored
        savedAt = null
        offline = false
    }

    private fun openSet(exercisePosition: Int, setPosition: Int) {
        navigateTo({ WorkoutSetScreen(it, env, ref, exercisePosition, setPosition) }, { saved ->
            if (saved == true) restEndsAt = System.currentTimeMillis() + DEFAULT_REST_SECONDS * 1_000
            load()
        })
    }

    // ---- rendering ----

    @Composable
    override fun Content() {
        val current = session
        Frame(
            current?.title ?: "Session",
            backLabel = "Today",
            footer = { Footer(current) },
        ) {
            when {
                current == null && failed -> WorkoutRow(
                    "Couldn't load this session",
                    "Retry",
                    navigates = true,
                    action = ::load,
                )
                current == null -> {
                    SkeletonRow()
                    SkeletonRow()
                    SkeletonRow()
                }
                else -> SessionBody(current)
            }
        }
    }

    @Composable
    private fun SessionBody(current: WorkoutSessionTreeView) {
        val left = timeLeftLine(history?.rows.orEmpty(), current.title, current.setsTotal)
        val clock = elapsedLine(current.startedAt, now)
        StatementRow(if (left != null) "$clock · $left" else clock)

        val endsAt = restEndsAt
        if (endsAt != null) {
            // a real countdown: the block exists only while resting, and it ends
            // on its own rather than waiting to be dismissed
            val remainingSeconds = (((endsAt - now) / 1_000).toInt()).coerceAtLeast(0)
            if (remainingSeconds == 0) {
                restEndsAt = null
            } else {
                StatementRow(restLine(remainingSeconds, current.next, current))
                Row(Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())) {
                    ActionCell("−15 s", modifier = Modifier.weight(1f)) {
                        restEndsAt = endsAt - 15_000
                    }
                    ActionCell("+15 s", modifier = Modifier.weight(1f)) {
                        restEndsAt = endsAt + 15_000
                    }
                    ActionCell("skip", modifier = Modifier.weight(1f)) { restEndsAt = null }
                }
            }
        }

        if (current.exercises.isEmpty()) StatementRow("Nothing logged yet")

        val queued = draft?.writes.orEmpty().associateBy { it.key }
        current.exercises.forEach { exercise ->
            AppRule()
            WorkoutRow(
                exercise.name,
                exerciseMeta(exercise),
                meta = exercise.sets.firstNotNullOfOrNull { it.bandSummary }
                    ?.let(::shortBandSummary)
                    ?: exercise.targetLoad,
            )
            exercise.sets.forEach { set ->
                val isNext = current.next?.let {
                    it.exercisePosition == exercise.position && it.setPosition == set.position
                } == true
                val row = setRowFacts(
                    set = set,
                    queued = queued[exercise.position to set.position],
                    next = isNext,
                    refused = refused == (exercise.position to set.position),
                    target = targetLine(exercise),
                )
                WorkoutRow(
                    row.label,
                    row.value,
                    meta = row.meta,
                    navigates = true,
                    emphasis = isNext,
                    action = { openSet(exercise.position, set.position) },
                )
            }
        }
    }

    @Composable
    private fun Footer(current: WorkoutSessionTreeView?) {
        // one footer lambda is one Box: children stack unless a Column holds them,
        // and here the status line would be drawn over the action cells
        Column(Modifier.fillMaxWidth()) {
            StatusLine(
                sessionStatusLine(
                    refused = refused != null,
                    offline = offline,
                    queued = draft?.writes?.size ?: 0,
                    savedAt = savedAt,
                    loading = loading,
                    nowMs = now,
                ),
            )
            if (current == null) return@Column
            when {
                finishOpen -> FinishCells()
                discardArmed -> Row(Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())) {
                    ActionCell("Discard · tap again", modifier = Modifier.weight(1f)) { abandon() }
                    ActionCell("keep", modifier = Modifier.weight(1f)) { discardArmed = false }
                }
                else -> Row(Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())) {
                    ActionCell("Not today", modifier = Modifier.weight(1f)) { pause() }
                    ActionCell("Finish", modifier = Modifier.weight(1f)) { finishOpen = true }
                    ActionCell("Discard", modifier = Modifier.weight(1f)) { discardArmed = true }
                }
            }
        }
    }

    @Composable
    private fun FinishCells() {
        StatementRow("How hard was that? 0–10 · skip")
        Row(Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())) {
            for (value in 0..10) {
                ActionCell(value.toString(), modifier = Modifier.weight(1f)) {
                    finish(value.toDouble())
                }
            }
            ActionCell("skip", modifier = Modifier.weight(1.5f)) { finish(null) }
        }
    }

    private companion object {
        const val DEFAULT_REST_SECONDS = 60
    }
}

/** One set row, already split: label, value, and the metadata line beneath. */
internal data class SetRowFacts(val label: String, val value: String, val meta: String?)

/**
 * A set row at 411 dp. A logged set carries two facts — the load in words and
 * the reserve with its estimate — so it is a two-line row whose label is
 * `1 · 8 reps · White single` and whose metadata line is `2 RIR · est. 35–40
 * lbf`; the empty value column leaves the chevron its room. A queued write or a
 * refusal is the row's state and keeps the position against its two short
 * words, which always fit on one line. A NEXT row is `3 · NEXT` with the plan's
 * target beneath it.
 */
internal fun setRowFacts(
    set: WorkoutSetView,
    queued: DraftSet?,
    next: Boolean,
    refused: Boolean,
    target: String?,
): SetRowFacts {
    val position = "${set.position + 1}"
    return when {
        refused -> SetRowFacts(position, "not saved · retry", null)
        queued != null -> SetRowFacts(position, "kept here", null)
        set.state == "logged" -> SetRowFacts(
            label = "$position · " + setRowLabel(
                reps = set.reps ?: 0,
                bandSummary = set.bandSummary,
                kg = set.kg,
            ),
            value = "",
            meta = setRowMeta(
                rir = set.rir,
                forceLoLbf = set.force?.loN?.let(::newtonsToLbf),
                forceHiLbf = set.force?.hiN?.let(::newtonsToLbf),
            ),
        )
        next -> SetRowFacts("$position · NEXT", "", target)
        else -> SetRowFacts(position, "—", null)
    }
}

/**
 * The Session footer's one line, in the order its facts take: a refusal is the
 * server's answer and wins; then the offline state with what the phone is
 * holding (§6 — queued writes, else the read's age); then a queued write on a
 * reachable server; then the read.
 */
internal fun sessionStatusLine(
    refused: Boolean,
    offline: Boolean,
    queued: Int,
    savedAt: Long?,
    loading: Boolean,
    nowMs: Long,
): String? = when {
    refused -> "not saved · retry"
    offline && queued > 0 -> offlineLine(queued, savedAt, nowMs)
    queued > 0 -> "kept here · unsent"
    offline -> offlineLine(0, savedAt, nowMs) ?: "offline"
    loading -> "reading session"
    else -> null
}

/** `<sets> × <targetReps>` — the exercise's metadata line; only what the plan said. */
internal fun exerciseMeta(exercise: WorkoutExerciseView): String {
    val sets = exercise.targetSets ?: exercise.setsTotal
    val setWord = if (sets == 1) "set" else "sets"
    return when {
        exercise.targetReps != null -> "$sets × ${exercise.targetReps}"
        sets > 0 -> "$sets $setWord"
        else -> "—"
    }
}
