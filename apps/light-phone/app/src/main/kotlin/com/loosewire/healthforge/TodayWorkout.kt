package com.loosewire.healthforge

import androidx.compose.runtime.Composable
import com.loosewire.healthforge.workout.WorkoutEntryRow
import com.loosewire.healthforge.workout.workoutEntryOrDefault

/**
 * The diary's one workout row (W9). The per-session list belonged to the retired
 * plan-slot logger — W12 deleted that screen, its draft store and its reps editor —
 * so this row is a fact (`Resume · Upper A`, or how many doors there are) and one
 * way in: Today's doors.
 */
@Composable
internal fun TodayWorkout(
    state: TodayState,
    openWorkoutToday: (() -> Unit)? = null,
) {
    if (state.workoutCached) BodyText("Cached workout plan · may be out of date", secondary = true)
    WorkoutEntryRow(workoutEntryOrDefault(openWorkoutToday))
}

/** The one status line the workout block prints when the plan read failed. */
internal fun workoutUnavailable(loading: Boolean): String =
    if (loading) "Reading workout plan…" else "Workout plan unavailable."
