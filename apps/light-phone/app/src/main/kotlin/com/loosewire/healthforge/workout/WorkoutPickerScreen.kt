package com.loosewire.healthforge.workout

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.loosewire.healthforge.NativeScreen
import com.thelightphone.sdk.SealedLightActivity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * "Which movement?" — the One set door's one question.
 *
 * The rows are the library as the server ships it (`exercises.list({})`); there
 * is no search field and no second decision, because the door already chose the
 * shape of the session. `Back` returns null and the door is simply not opened.
 */
internal class WorkoutPickerScreen(
    activity: SealedLightActivity,
    private val env: WorkoutEnv,
) : NativeScreen<ExerciseView?>(activity) {

    private var exercises by mutableStateOf<List<ExerciseView>?>(null)
    private var failed by mutableStateOf(false)
    private var loading by mutableStateOf(false)

    override fun willShow() = load()

    private fun load() {
        if (loading) return
        loading = true
        scope.launch {
            try {
                exercises = env.api.exercises().sortedBy { it.name.lowercase(java.util.Locale.ROOT) }
                failed = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                failed = true
            } finally {
                loading = false
            }
        }
    }

    @Composable
    override fun Content() {
        val all = exercises
        Frame("Which movement?", backLabel = "Back") {
            when {
                all == null && failed -> WorkoutRow(
                    "Couldn't load the library",
                    "Retry",
                    navigates = true,
                    action = ::load,
                )
                all == null -> repeat(5) { SkeletonRow() }
                all.isEmpty() -> StatementRow("No movements in the library yet")
                else -> all.forEach { exercise ->
                    WorkoutRow(
                        exercise.name,
                        exercise.equipment.firstOrNull() ?: "",
                        navigates = true,
                        action = { goBack(exercise) },
                    )
                }
            }
        }
    }
}
