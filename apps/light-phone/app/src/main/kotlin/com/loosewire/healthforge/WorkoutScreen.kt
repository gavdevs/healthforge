package com.loosewire.healthforge

import android.view.KeyEvent
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.loosewire.healthforge.workout.WorkoutEntryRow
import com.loosewire.healthforge.workout.workoutEntryOrDefault
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.LightBarButton
import java.time.LocalDate
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.NonCancellable
import kotlinx.coroutines.launch
import kotlinx.coroutines.withContext

internal typealias OpenWorkout = (WorkoutKey, WorkoutSession) -> Unit

/**
 * The diary's one workout row (W9). The per-session list belonged to the retired
 * plan-slot logger: the rebuild starts from Today's own doors, so this row is a
 * fact (`Resume · Upper A`, or how many doors there are) and one way in.
 *
 * [openWorkout] is kept for the old logger's callers; it no longer has a row to
 * open, and W12 deletes both.
 */
@Suppress("UNUSED_PARAMETER")
@Composable
internal fun TodayWorkout(
    state: TodayState,
    openWorkout: OpenWorkout,
    openWorkoutToday: (() -> Unit)? = null,
) {
    if (state.workoutCached) BodyText("Cached workout plan · may be out of date", secondary = true)
    WorkoutEntryRow(workoutEntryOrDefault(openWorkoutToday))
}

internal class WorkoutScreen(
    activity: SealedLightActivity,
    private val client: HealthForgeClient,
    private val store: HealthForgeStore,
    origin: String,
    private val key: WorkoutKey,
    initial: WorkoutSession,
    cached: Boolean,
    initialDisplay: UnitsDisplay?,
) : NativeScreen<Unit>(activity) {
    private val drafts = WorkoutDrafts(lightContext.dataStore, origin, key)
    private val engagement = EngagementTracker(client)
    private var session by mutableStateOf(initial)
    private var saved by mutableStateOf(initial.savedReps())
    private var draft by mutableStateOf<WorkoutDraft?>(null)
    private var stale by mutableStateOf(cached)
    private var display by mutableStateOf(initialDisplay)
    private var busy by mutableStateOf(false)
    private var saving by mutableStateOf(false)
    private var error by mutableStateOf<String?>(null)
    private var confirmed by mutableStateOf(false)

    override fun willShow() {
        scope.launch { engagement.appOpen() }
        if (draft == null && !busy) runOperation("Could not read workout draft") {
            loadDraft()
            if (display == null) refreshUnits()
        }
    }

    private suspend fun loadDraft() {
        draft = drafts.read() ?: WorkoutDraft(session.log?.date ?: todayDateKey())
        reconcile()
    }

    private suspend fun reconcile() {
        val pending = draft ?: return
        if (!stale && pending.attempted && pending.edits.all { saved[it.key] == it.reps }) {
            persist(pending.copy(edits = emptyList(), attempted = false))
            confirmed = true
        }
    }

    private suspend fun persist(next: WorkoutDraft) = withContext(NonCancellable) {
        drafts.write(next)
        draft = next
    }

    private fun runOperation(message: String, block: suspend () -> Unit) {
        if (busy) return
        busy = true
        error = null
        scope.launch {
            try {
                block()
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (failure: Exception) {
                error = failure.message?.let { "$message: $it" } ?: message
            } finally {
                busy = false
                saving = false
            }
        }
    }

    private fun refresh() = runOperation("Could not refresh workout") {
        if (draft == null) loadDraft()
        val view = client.workouts()
        val latest = view.sessions.firstOrNull {
            view.plan?.id == key.planId && it.weekIndex == key.weekIndex && it.sessionIndex == key.sessionIndex
        } ?: error("This session is no longer in the active plan.")
        show(latest)
        reconcile()
        refreshUnits()
    }

    private suspend fun refreshUnits() = store.refreshUnits { display = it }

    private fun show(latest: WorkoutSession) {
        session = latest
        saved = latest.savedReps()
        stale = false
    }

    private fun save() {
        val current = draft?.takeIf { it.edits.isNotEmpty() } ?: return
        runOperation("Save not confirmed; draft kept") {
            saving = true
            val pending = current.copy(attempted = true)
            persist(pending)
            val log = client.saveWorkoutReps(key, pending)
            show(session.copy(done = true, log = log))
            persist(WorkoutDraft(log.date))
            engagement.setLogged(
                setsPlanned = session.exercises.sumOf { it.sets },
                setsCompleted = log.exercises.sumOf { it.sets.size },
            )
            confirmed = true
        }
    }

    private fun editDate(current: WorkoutDraft) {
        navigateTo({ TextEditorScreen(it, "Workout date (YYYY-MM-DD)", current.date) }, { text ->
            val raw = text.trim()
            val date = runCatching { LocalDate.parse(raw).toString() }.getOrNull()
            if (date == null || date != raw || date.length != 10 || date > todayDateKey()) {
                error = "Use a workout date in YYYY-MM-DD, no later than today."
            } else {
                runOperation("Could not keep workout date") { persist(current.copy(date = date)) }
            }
        })
    }

    private fun editReps(current: WorkoutDraft, set: SetKey, reps: Int?) {
        navigateTo({ RepsEditor(it, set.setIndex + 1, reps) }, { entry ->
            runOperation("Could not keep reps on this phone") {
                persist(current.withReps(set, entry.reps, saved[set]))
                confirmed = false
            }
        })
    }


    @Composable
    override fun Content() {
        val current = draft
        val edits = current?.edits.orEmpty().associateBy { it.key }
        Frame(
            "Workout",
            right = if (busy) null else LightBarButton.Text("Refresh", onClick = ::refresh),
            footer = {
                Column(Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                    BodyText(error ?: when {
                        saving -> "Saving reps…"
                        current == null && busy -> "Reading workout draft…"
                        current?.attempted == true -> "Save unconfirmed · ${edits.size} set edits kept"
                        edits.isNotEmpty() -> "On this phone · ${edits.size} unsent set edits"
                        confirmed -> "Saved · ${workoutProgress(session, saved.size)}"
                        else -> workoutProgress(session, saved.size)
                    }, secondary = true)
                    if (edits.isNotEmpty()) {
                        ActionButton(
                            if (current?.attempted == true) "Retry save" else "Save reps",
                            !busy, modifier = Modifier.fillMaxWidth(), action = ::save,
                        )
                    }
                }
            },
        ) {
            BodyText(session.title)
            BodyText("Scheduled: ${workoutDateLabel(session, todayDateKey())}", secondary = true)
            if (stale) BodyText("Cached workout · may be out of date", secondary = true)
            val loggedDate = session.log?.date
            if (loggedDate != null) KeyValueRow("Workout date", prettyDate(loggedDate))
            else if (current != null && !busy) TapRow("Workout date", prettyDate(current.date)) { editDate(current) }
            session.exercises.forEachIndexed { ei, exercise ->
                Rule()
                BodyText(exercise.name)
                BodyText("Target: ${exercise.sets} × ${exercise.repTarget}", secondary = true)
                exercise.loadScheme?.let { BodyText(display.workoutText(it), secondary = true) }
                exercise.rpeTarget?.let { BodyText("Target RPE: ${it.toString().removeSuffix(".0")}", secondary = true) }
                exercise.notes?.takeIf { it.isNotBlank() }
                    ?.let { BodyText(display.workoutText(it), secondary = true) }
                repeat(exercise.sets) { si ->
                    val set = SetKey(ei, si)
                    val actual = saved[set]
                    val pending = edits[set]
                    val value = when {
                        pending != null -> "${pending.reps} reps · draft"
                        actual != null -> "$actual reps · saved"
                        else -> "—"
                    }
                    val label = "Set ${si + 1} actual"
                    if (current == null || busy) KeyValueRow(label, value)
                    else TapRow(label, value) { editReps(current, set, pending?.reps ?: actual) }
                    if (pending != null && actual != pending.expectedReps && actual != pending.reps) {
                        BodyText("Server: ${actual?.let { "$it reps" } ?: "blank"}. Re-enter to confirm an edit.", secondary = true)
                    }
                }
            }
        }
    }
}

private data class RepsEntry(val reps: Int?)

/** Tap a number or turn the physical wheel. Clearing a row never deletes a saved set. */
private class RepsEditor(activity: SealedLightActivity, private val set: Int, initial: Int?) :
    NativeScreen<RepsEntry>(activity) {
    private var reps by mutableStateOf(initial)

    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        val step = when (keyCode) {
            Wheel.NEXT -> 1
            Wheel.PREVIOUS -> -1
            else -> return super.onKeyDown(keyCode, event)
        }
        reps = ((reps ?: 0) + step).coerceIn(0, 500)
        return true
    }

    @Composable
    override fun Content() {
        Frame(
            "Set $set actual reps",
            footer = {
                ActionButton("Keep reps", modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp)) {
                    goBack(RepsEntry(reps))
                }
            },
        ) {
            KeyValueRow("Actual reps", reps?.toString() ?: "—", emphasised = true)
            BodyText("Use the wheel or enter a number.", secondary = true)
            repeat(3) { row ->
                Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    repeat(3) { column ->
                        val digit = row * 3 + column + 1
                        val next = (reps ?: 0) * 10 + digit
                        ActionButton(digit.toString(), next <= 500, modifier = Modifier.weight(1f)) { reps = next }
                    }
                }
            }
            Row(Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                ActionButton("Clear", reps != null, modifier = Modifier.weight(1f)) { reps = null }
                val zero = (reps ?: 0) * 10
                ActionButton("0", zero <= 500, modifier = Modifier.weight(1f)) { reps = zero }
                ActionButton("Delete", reps != null, modifier = Modifier.weight(1f)) {
                    reps = reps?.takeIf { it >= 10 }?.div(10)
                }
            }
        }
    }
}
