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
 * Nothing on this screen reads `saved` on the phone's own word: a queued row
 * reads `kept here`, a failed one `not saved · retry`, and only a server
 * response moves a row to the set's logged value.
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
    private var unsent by mutableStateOf(false)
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

    private fun load() {
        if (loading) return
        loading = true
        scope.launch {
            try {
                val drafts = env.drafts(ref)
                val stored = draft ?: drafts.read()
                draft = stored
                if (stored != null && stored.writes.isNotEmpty()) flushQueue(drafts, stored)
                val fresh = env.api.session(ref)
                if (fresh == null) {
                    failed = true
                } else {
                    session = fresh
                    failed = false
                }
                history = runCatching { env.api.history(limit = 10) }.getOrNull()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (session == null) failed = true
            } finally {
                loading = false
            }
        }
    }

    /** Drain in order; the first refusal stops the drain and its row stays unsent. */
    private suspend fun flushQueue(drafts: WorkoutDrafts, stored: WorkoutSessionDraft) {
        val (after, result) = drafts.flush(stored) { set ->
            env.api.upsertSet(set.toWrite(ref))
        }
        draft = after
        unsent = !result.clean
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
                // if a write is still refused, say so instead of closing over it
                val drafts = env.drafts(ref)
                val queued = draft ?: drafts.read()
                if (queued != null && queued.writes.isNotEmpty()) {
                    flushQueue(drafts, queued)
                    if (draft?.writes?.isNotEmpty() == true) {
                        unsent = true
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
        session = runCatching { env.api.session(ref) }.getOrNull() ?: session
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
                    ?: exercise.targetLoad,
            )
            exercise.sets.forEach { set ->
                val queuedWrite = queued[exercise.position to set.position]
                val isNext = current.next?.let {
                    it.exercisePosition == exercise.position && it.setPosition == set.position
                } == true
                WorkoutRow(
                    "${set.position + 1}",
                    setValue(set, queuedWrite, isNext, unsent && queuedWrite != null),
                    meta = if (isNext) "next set" else null,
                    navigates = true,
                    emphasis = isNext,
                    action = { openSet(exercise.position, set.position) },
                )
            }
        }
    }

    @Composable
    private fun Footer(current: WorkoutSessionTreeView?) {
        StatusLine(
            when {
                unsent -> "not saved · retry"
                draft?.writes?.isNotEmpty() == true -> "kept here · unsent"
                loading -> "reading session"
                else -> null
            },
        )
        if (current == null) return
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

/** A set row's value: logged, queued, failed or still pending. */
internal fun setValue(
    set: WorkoutSetView,
    queued: DraftSet?,
    next: Boolean,
    failed: Boolean,
): String = when {
    failed -> "not saved · retry"
    queued != null -> "kept here"
    set.state == "logged" -> setRowValue(
        reps = set.reps ?: 0,
        bandSummary = set.bandSummary,
        kg = set.kg,
        rir = set.rir,
        forceLoLbf = set.force?.loN?.let(::newtonsToLbf),
        forceHiLbf = set.force?.hiN?.let(::newtonsToLbf),
    )
    next -> "NEXT"
    else -> "—"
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
