package com.loosewire.healthforge.workout

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import com.loosewire.healthforge.NativeScreen
import com.loosewire.healthforge.todayDateKey
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.LightBarButton
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.gridUnitsAsDp
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * Today (§5.1): one decision, `What am I starting?`.
 *
 * The order is fixed: the lapse line (only when there is one), then **a resume
 * row instead of the doors** while a session is open, otherwise at most three
 * doors smallest first, then the week strip, the if–then row and the History row
 * — and nothing else. The strip carries marks, never verdicts.
 */
internal class WorkoutTodayScreen(
    activity: SealedLightActivity,
    private val env: WorkoutEnv,
) : NativeScreen<Unit>(activity) {

    private var view by mutableStateOf<WorkoutTodayView?>(null)
    private var fromCache by mutableStateOf(false)
    private var savedAt by mutableStateOf<Long?>(null)
    private var loading by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var busy by mutableStateOf(false)

    override fun willShow() {
        load()
    }

    private fun load() {
        if (loading) return
        loading = true
        failed = false
        val date = todayDateKey()
        scope.launch {
            try {
                if (view == null) {
                    env.cachedToday(date)?.let {
                        view = it.value
                        fromCache = true
                        savedAt = it.savedAt
                    }
                }
                val fresh = env.api.today(date)
                env.saveToday(date, fresh)
                view = fresh
                fromCache = false
                savedAt = null
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (view == null) failed = true
            } finally {
                loading = false
            }
        }
    }

    /** Door 01: one movement, one set, and the session's own address. */
    private fun startOneSet() {
        if (busy) return
        navigateTo({ WorkoutPickerScreen(it, env) }, ::openOneSet)
    }

    private fun openOneSet(exercise: ExerciseView?) {
        // backing out of the picker starts nothing: the door stays closed
        if (exercise == null) return
        val date = todayDateKey()
        val title = "One set"
        val name = exercise.name
        val ref = mintWorkoutRef()
        busy = true
        scope.launch {
            try {
                env.api.open(
                    ref = ref,
                    date = date,
                    title = title,
                    exercises = listOf(
                        WorkoutExerciseInput(
                            position = 0,
                            name = name,
                            exerciseId = exercise.id,
                            targetSets = 1,
                        ),
                    ),
                )
                bootstrapDraft(ref, date, title, null)
                openSession(ref)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            } finally {
                busy = false
            }
        }
    }

    private fun openDoor(door: WorkoutDoorView) {
        if (busy) return
        val date = todayDateKey()
        val ref = mintWorkoutRef()
        val planId = view?.plan?.id
        val slot = if (planId != null && door.weekIndex != null && door.sessionIndex != null) {
            WorkoutSlot(planId, door.weekIndex, door.sessionIndex)
        } else {
            null
        }
        busy = true
        scope.launch {
            try {
                env.api.open(ref = ref, date = date, title = door.title, slot = slot)
                bootstrapDraft(ref, date, door.title, slot)
                openSession(ref)
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            } finally {
                busy = false
            }
        }
    }

    private suspend fun bootstrapDraft(ref: String, date: String, title: String, slot: WorkoutSlot?) {
        env.drafts(ref).bootstrap(
            WorkoutSessionDraft(
                ref = ref,
                date = date,
                title = title,
                planId = slot?.planId,
                weekIndex = slot?.weekIndex,
                sessionIndex = slot?.sessionIndex,
                startedAt = System.currentTimeMillis(),
            ),
        )
    }

    private fun openSession(ref: String) {
        navigateTo({ WorkoutSessionScreen(it, env, ref) })
    }

    @Composable
    override fun Content() {
        val current = view
        Frame(
            "Workouts",
            right = if (loading) null else LightBarButton.Text("Refresh", onClick = ::load),
            footer = { StatusLine(todayStatusLine(fromCache, savedAt, failed)) },
        ) {
            when {
                current == null && failed -> WorkoutRow(
                    "Couldn't load today",
                    "Retry",
                    navigates = true,
                    action = ::load,
                )
                current == null -> {
                    SkeletonRow()
                    SkeletonRow()
                    SkeletonRow()
                }
                else -> TodayBody(current)
            }
        }
    }

    @Composable
    private fun TodayBody(current: WorkoutTodayView) {
        current.lapse?.let { lapse -> StatementRow(lapseLine(lapse)) }
        val resume = current.resume
        if (resume != null) {
            // two facts, two lines: the session, then where in it you are
            WorkoutRow(
                resumeLabel(resume),
                "",
                meta = resumeMeta(resume),
                navigates = true,
                emphasis = true,
                action = { openSession(resume.ref) },
            )
        } else if (current.empty) {
            StatementRow(todayEmptyLine())
            DoorRow(doorOrder(current.doors).firstOrNull())
        } else {
            doorOrder(current.doors).forEach { door -> DoorRow(door) }
        }

        WeekStrip(current.week)
        StatementRow("today ○ · a gap is a gap, not a debt")

        current.ifThen?.let { ifThen -> WorkoutRow(ifThenLine(ifThen.weekday, ifThen.title), "") }

        WorkoutRow(
            "History",
            "${current.sessionCount} sessions",
            navigates = true,
            action = { navigateTo({ WorkoutHistoryScreen(it, env) }) },
        )
    }

    @Composable
    private fun DoorRow(door: WorkoutDoorView?) {
        if (door == null) return
        WorkoutRow(
            door.title,
            doorDuration(door),
            navigates = true,
            emphasis = door.kind == "one-set",
            action = { if (door.kind == "one-set") startOneSet() else openDoor(door) },
        )
    }

    /**
     * §5.1's strip: the weekday letters above the seven marks, then the marks
     * themselves — the letters say which day a mark is, the marks say what it
     * recorded, and neither carries a verdict.
     */
    @Composable
    private fun WeekStrip(week: List<WorkoutWeekCell>) {
        // Both rows use equal-weight cells, so a letter sits over its own mark.
        Row(
            Modifier.fillMaxWidth().height(WEEKDAY_UNITS.toFloat().gridUnitsAsDp()),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            week.forEach { cell ->
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    LightText(
                        cell.weekday,
                        LightTextVariant.Superfine,
                        lighten = true,
                        align = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Clip,
                    )
                }
            }
        }
        Row(
            Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp()),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            week.forEach { cell ->
                Box(Modifier.weight(1f), contentAlignment = Alignment.Center) {
                    LightText(
                        weekMark(cell.state),
                        LightTextVariant.ParagraphWide,
                        lighten = cell.state == "nothing",
                        align = TextAlign.Center,
                        maxLines = 1,
                        overflow = TextOverflow.Clip,
                    )
                }
            }
        }
    }

    private companion object {
        /** the letters sit in a 2 u band above the 2 u mark row */
        const val WEEKDAY_UNITS = 2
    }
}
