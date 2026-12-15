package com.loosewire.healthforge.workout

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import com.loosewire.healthforge.NativeScreen
import com.loosewire.healthforge.prettyDate
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.LightBarButton
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * History (§5.4 + §11): one decision, `What did I do?`.
 *
 * Three filter cells, then one row per session newest first — its work when it
 * has one, else its tonnage, else an em dash. A tap expands that session's
 * receipt in place, one at a time. The footer states the read's age when the
 * read is a cached one, and always carries the effort line.
 */
internal class WorkoutHistoryScreen(
    activity: SealedLightActivity,
    private val env: WorkoutEnv,
) : NativeScreen<Unit>(activity) {

    private var view by mutableStateOf<WorkoutHistoryView?>(null)
    /** ref → the server's calibration row; the phone prints, it never derives */
    private var effort by mutableStateOf<Map<String, WorkoutEffortRow>>(emptyMap())
    private var filter by mutableStateOf("all")
    private var expanded by mutableStateOf<Pair<String, String>?>(null)
    private var loading by mutableStateOf(false)
    private var failed by mutableStateOf(false)
    private var fromCache by mutableStateOf(false)
    private var savedAt by mutableStateOf<Long?>(null)

    override fun willShow() = load()

    private fun load() {
        if (loading) return
        loading = true
        scope.launch {
            try {
                if (view == null) {
                    env.cachedHistory()?.let {
                        view = it.value
                        fromCache = true
                        savedAt = it.savedAt
                    }
                }
                val fresh = env.api.history(filter = filter, limit = HISTORY_LIMIT)
                env.saveHistory(fresh)
                view = fresh
                // the calibration is its own read (W8's block reads the same one); a
                // failure here leaves the receipts intact and the Δ an em dash
                effort = runCatching { env.api.effort() }.getOrNull()
                    ?.rows
                    ?.associateBy { it.ref }
                    ?: effort
                fromCache = false
                savedAt = null
                failed = false
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                if (view == null) failed = true
            } finally {
                loading = false
            }
        }
    }

    private fun choose(index: Int) {
        val next = FILTERS[index]
        if (next == filter) return
        filter = next
        expanded = null
        load()
    }

    @Composable
    override fun Content() {
        val current = view
        Frame(
            "History",
            right = if (loading) null else LightBarButton.Text("Refresh", onClick = ::load),
            footer = {
                // one footer lambda is one Box: two children would be drawn on
                // top of each other, so the status line and the effort line sit
                // in a Column at their own heights
                Column(Modifier.fillMaxWidth()) {
                    StatusLine(
                        when {
                            failed && current == null -> "Couldn't load history · Retry"
                            fromCache && savedAt != null -> readAgeLine(savedAt!!, System.currentTimeMillis())
                            else -> null
                        },
                    )
                    // The effort line: the words, then the one calibration number
                    // the open receipt can defend. Missing either half reads an em dash.
                    StatementRow(effortLine(openEffort(current)))
                }
            },
        ) {
            OptionCells(
                listOf("all", "complete", "unfinished"),
                FILTERS.indexOf(filter).coerceAtLeast(0),
                ::choose,
            )
            when {
                current == null && failed -> WorkoutRow(
                    "Couldn't load history",
                    "Retry",
                    navigates = true,
                    action = ::load,
                )
                current == null -> {
                    repeat(5) { SkeletonRow() }
                }
                current.rows.isEmpty() -> StatementRow("No sessions yet — history starts with one set")
                else -> current.rows.forEach { row ->
                    SessionRow(row, expanded == (row.ref to row.date))
                }
            }
        }
    }

    @Composable
    private fun SessionRow(row: WorkoutSessionTreeView, open: Boolean) {
        WorkoutRow(
            prettyDate(row.date) + " · " + row.title,
            rowTaggedValue(row),
            meta = tagsOf(row),
            navigates = true,
            action = {
                expanded = if (open) null else row.ref to row.date
            },
        )
        if (open) {
            if (row.exercises.isEmpty()) {
                StatementRow("Nothing logged yet")
            }
            row.exercises.forEach { exercise ->
                WorkoutRow(
                    exercise.name,
                    "${
                        exercise.sets.count { it.state == "logged" }
                    } of ${exercise.sets.size}",
                )
                exercise.sets.filter { it.state == "logged" }.forEach { set ->
                    WorkoutRow("${set.position + 1}", receiptSetLine(set))
                }
            }
            // The receipt's own effort facts stay in the open receipt; the footer
            // carries the one line and the calibration Δ.
            WorkoutRow("Felt", feltText(effortOf(row.ref, effort)?.felt ?: row.feltRpe))
            WorkoutRow(
                "Strength",
                strengthText(effortOf(row.ref, effort)?.strength),
                meta = "est. 0–100",
            )
            WorkoutRow("Attachments", row.exercises.flatMap { it.sets }
                .flatMap { it.attachments }
                .takeIf { it.isNotEmpty() }
                ?.joinToString(" + ") { attachmentWord(it.attachment, it.label) }
                ?: "—")
        }
    }

    private fun rowTaggedValue(row: WorkoutSessionTreeView): String = sessionWorkValue(row)

    /** The open receipt's calibration row — the footer's subject. */
    private fun openEffort(view: WorkoutHistoryView?): WorkoutEffortRow? {
        val session = expandedSession(view) ?: return null
        return effortOf(session.ref, effort)
    }

    /** The session whose receipt is open, if any — the footer's calibration subject. */
    private fun expandedSession(view: WorkoutHistoryView?): WorkoutSessionTreeView? {
        val key = expanded ?: return null
        return view?.rows?.firstOrNull { it.ref == key.first && it.date == key.second }
    }

    /** `unfinished`, `legacy` — states of the row, never verdicts on it. */
    private fun tagsOf(row: WorkoutSessionTreeView): String? {
        val tags = mutableListOf<String>()
        if (row.isOpen()) tags += "unfinished"
        if (row.legacy) tags += "legacy"
        return tags.takeIf { it.isNotEmpty() }?.joinToString(" · ")
    }

    private companion object {
        val FILTERS = listOf("all", "complete", "unfinished")
        const val HISTORY_LIMIT = 50
    }
}
