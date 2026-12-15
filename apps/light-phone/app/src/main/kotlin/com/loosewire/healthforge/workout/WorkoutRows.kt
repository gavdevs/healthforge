package com.loosewire.healthforge.workout

import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.compositionLocalOf
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.loosewire.healthforge.todayDateKey
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.LightThemeTokens
import com.thelightphone.sdk.ui.gridUnitsAsDp
import com.thelightphone.sdk.ui.lightClickable

/**
 * The ROW-SPEC primitives (§7): one fact per row, label left and value right;
 * a second line is secondary metadata, never a sentence; a row is tappable only
 * when it carries `›` or is a cell; selection is a filled mark or an underline,
 * never colour alone; the one primary action is a 4 u rule and a white uppercase
 * label, not a boxed button.
 *
 * Every vertical size here is a whole grid unit. The only exceptions are the
 * 1 dp rule (which belongs to `Rule`) and the 0 dp spacer.
 */

/**
 * One row: `label` left, `value` right, and an optional metadata line beneath.
 * The chevron is the row's promise that it opens something — a row without one
 * is a fact, not a control.
 */
@Composable
internal fun WorkoutRow(
    label: String,
    value: String,
    meta: String? = null,
    navigates: Boolean = false,
    enabled: Boolean = true,
    emphasis: Boolean = false,
    action: (() -> Unit)? = null,
) {
    val units = rowUnits(if (meta == null) 1 else 2)
    val clickable = action != null && enabled
    val colors = LightThemeTokens.colors
    val content = @Composable {
        Row(
            Modifier.fillMaxWidth().height(units.toFloat().gridUnitsAsDp()),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
                LightText(
                    label,
                    if (emphasis) LightTextVariant.Heading else LightTextVariant.ParagraphWide,
                    lighten = !enabled,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
                if (meta != null) {
                    LightText(
                        meta,
                        LightTextVariant.Detail,
                        lighten = true,
                        maxLines = 1,
                        overflow = TextOverflow.Ellipsis,
                    )
                }
            }
            Spacer(Modifier.width(1f.gridUnitsAsDp()))
            LightText(
                value,
                if (emphasis) LightTextVariant.Heading else LightTextVariant.ParagraphWide,
                lighten = !emphasis,
                align = TextAlign.End,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (navigates && clickable) {
                Spacer(Modifier.width(1f.gridUnitsAsDp()))
                LightText("›", LightTextVariant.ParagraphWide, color = colors.content, maxLines = 1)
            }
        }
    }
    if (clickable) {
        // a row is tappable only when it has somewhere to go; `navigates` drew
        // the chevron above, so this branch has an action
        Box(
            Modifier.fillMaxWidth()
                .semantics { contentDescription = "$label, $value" }
                .lightClickable(role = Role.Button, onClick = { action.invoke() }),
        ) { content() }
    } else {
        content()
    }
}

/**
 * Equal-weight option cells: the selected one is **underlined**, which is the
 * phone's selection mark when a filled box would be a card.
 */
@Composable
internal fun OptionCells(
    options: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(
        modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp()),
        horizontalArrangement = Arrangement.spacedBy(1f.gridUnitsAsDp()),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        options.forEachIndexed { index, option ->
            val selected = index == selectedIndex
            Box(
                Modifier.weight(1f)
                    .semantics {
                        this.selected = selected
                        contentDescription = option
                    }
                    .lightClickable(role = Role.Button) { onSelect(index) },
                contentAlignment = Alignment.Center,
            ) {
                LightText(
                    option,
                    LightTextVariant.ParagraphWide,
                    underline = selected,
                    lighten = !selected,
                    align = TextAlign.Center,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }
}

/** One action in a row of equal-weight cells: still a cell, never a hidden tap. */
@Composable
internal fun ActionCell(
    label: String,
    modifier: Modifier = Modifier,
    enabled: Boolean = true,
    action: () -> Unit,
) {
    Box(
        modifier.height(ROW_UNITS.toFloat().gridUnitsAsDp())
            .semantics { contentDescription = label }
            .lightClickable(enabled = enabled, role = Role.Button, onClick = action),
        contentAlignment = Alignment.Center,
    ) {
        LightText(
            label,
            LightTextVariant.ParagraphWide,
            lighten = !enabled,
            align = TextAlign.Center,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * A counter row: `−  value  +`. The value itself is a fact, not a control; the
 * two cells are the whole touch path.
 */
@Composable
internal fun StepperRow(
    label: String,
    value: String,
    onMinus: () -> Unit,
    onPlus: () -> Unit,
    meta: String? = null,
) {
    Row(
        Modifier.fillMaxWidth().height(rowUnits(if (meta == null) 1 else 2).toFloat().gridUnitsAsDp()),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Column(Modifier.weight(1f), verticalArrangement = Arrangement.Center) {
            LightText(
                label,
                LightTextVariant.ParagraphWide,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
            if (meta != null) {
                LightText(
                    meta,
                    LightTextVariant.Detail,
                    lighten = true,
                    maxLines = 1,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
        Box(Modifier.width(3f.gridUnitsAsDp())) {
            ActionCell("−", action = onMinus)
        }
        Box(Modifier.width(6f.gridUnitsAsDp()), contentAlignment = Alignment.Center) {
            LightText(value, LightTextVariant.ParagraphWide, align = TextAlign.Center, maxLines = 1)
        }
        Box(Modifier.width(3f.gridUnitsAsDp())) {
            ActionCell("+", action = onPlus)
        }
    }
}

/**
 * A mark row: `●` filled means the thing is in the set (the band is in the
 * stack), `○` means it is not. The mark is the whole channel; nothing is
 * carried by colour.
 */
@Composable
internal fun MarkRow(label: String, value: String, marked: Boolean, action: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp())
            .semantics {
                selected = marked
                contentDescription = "$label, ${if (marked) "in the stack" else "not in the stack"}"
            }
            .lightClickable(role = Role.Checkbox, onClick = action),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LightText(
            if (marked) "●" else "○",
            LightTextVariant.ParagraphWide,
            lighten = !marked,
            maxLines = 1,
            modifier = Modifier.width(2f.gridUnitsAsDp()),
        )
        LightText(label, LightTextVariant.ParagraphWide, maxLines = 1, modifier = Modifier.weight(1f))
        LightText(value, LightTextVariant.Detail, lighten = true, align = TextAlign.End, maxLines = 1)
    }
}

/**
 * The one primary action: a 4 u row whose 1 dp rule sits above a white uppercase
 * label. No border, no fill, no radius — it is a rule and a word.
 */
@Composable
internal fun CommitRow(
    label: String,
    enabled: Boolean = true,
    status: String? = null,
    action: () -> Unit,
) {
    val colors = LightThemeTokens.colors
    Column(
        Modifier.fillMaxWidth()
            .height(COMMIT_UNITS.toFloat().gridUnitsAsDp())
            .semantics { contentDescription = if (status != null) "$label, $status" else label }
            .lightClickable(enabled = enabled, role = Role.Button, onClick = action),
    ) {
        Box(Modifier.fillMaxWidth().height(1.dp).background(colors.contentSecondary))
        Row(
            Modifier.fillMaxWidth().weight(1f),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            LightText(
                label.uppercase(),
                LightTextVariant.Heading,
                lighten = !enabled,
                maxLines = 1,
                modifier = Modifier.weight(1f),
            )
            if (status != null) {
                LightText(status, LightTextVariant.Detail, lighten = true, maxLines = 1)
            }
        }
    }
}

/**
 * The pinned status line: exactly 2 u, one line, outside the scroll pane. It is
 * where `kept here`, an offline age and a failed write are reported — never a
 * toast, never a spinner.
 */
@Composable
internal fun StatusLine(text: String?) {
    Row(
        Modifier.fillMaxWidth().height(STATUS_UNITS.toFloat().gridUnitsAsDp()),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        if (text != null) {
            LightText(
                text,
                LightTextVariant.Detail,
                lighten = true,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
}

/** A section heading inside the pane: still a row, still a whole unit. */
@Composable
internal fun WorkoutSectionLabel(text: String) {
    Box(
        Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp()),
        contentAlignment = Alignment.CenterStart,
    ) {
        LightText(
            text.uppercase(),
            LightTextVariant.Detail,
            lighten = true,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** The estimate line: one fact, full width, two lines permitted. */
@Composable
internal fun EstimateRow(text: String) {
    Box(
        Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp()),
        contentAlignment = Alignment.CenterStart,
    ) {
        LightText(
            text,
            LightTextVariant.Detail,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/** A skeleton row is a blank row at its final height: no spinner exists here. */
@Composable
internal fun SkeletonRow(meta: Boolean = false) {
    Box(
        Modifier.fillMaxWidth()
            .height(rowUnits(if (meta) 2 else 1).toFloat().gridUnitsAsDp()),
    )
}

/** The seven-token attachment vocabulary, in reading order. `other` is typed. */
internal val ATTACHMENT_TOKENS = listOf(
    "bar", "handle", "plate", "foot", "door_anchor", "rope", "other",
)

/**
 * A page-level statement — the lapse line, the empty line, the week legend. At
 * most one per screen (§9.2), and it is a row at 2 u like everything else.
 */
@Composable
internal fun StatementRow(text: String) {
    Box(
        Modifier.fillMaxWidth().height(ROW_UNITS.toFloat().gridUnitsAsDp()),
        contentAlignment = Alignment.CenterStart,
    ) {
        LightText(
            text,
            LightTextVariant.Detail,
            lighten = true,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

/**
 * The one row the diary shell and the plan block carry: `Workouts`, whose value
 * is the resume summary while a session is open and otherwise the number of
 * doors. It shows a fact — never the old per-session list — and it opens the new
 * Today screen.
 *
 * [WorkoutEntry] is the single new parameter the two old blocks receive: the
 * environment the row reads its one line from, and the callback that opens
 * `WorkoutTodayScreen`.
 */
internal class WorkoutEntry(val env: WorkoutEnv, val open: () -> Unit)

/**
 * The entry is provided by the home screen rather than passed through every
 * caller: the Today block is invoked from the diary's own section composable,
 * which this card does not own, and the row still has to open the new screen.
 * Nothing else reads this local.
 */
internal val LocalWorkoutEntry = compositionLocalOf<WorkoutEntry?> { null }

/**
 * The current entry, or the one the caller passed explicitly. The default reads
 * the composition local because the Today block's only caller is the diary's
 * own section composable, which this card does not own.
 */
@Composable
internal fun workoutEntryOrDefault(explicit: (() -> Unit)? = null): WorkoutEntry? {
    val provided = LocalWorkoutEntry.current ?: return null
    return if (explicit == null) provided else WorkoutEntry(provided.env, explicit)
}

@Composable
internal fun WorkoutEntryRow(entry: WorkoutEntry? = LocalWorkoutEntry.current) {
    var summary by remember { mutableStateOf<String?>(null) }
    if (entry != null) {
        LaunchedEffect(entry.env.origin) {
            val today = entry.env.cachedToday(todayDateKey())?.value
                ?: runCatching { entry.env.api.today(todayDateKey()) }.getOrNull()
            summary = today?.let(::workoutEntryValue)
        }
    }
    WorkoutRow(
        "Workouts",
        summary ?: "—",
        navigates = entry != null,
        action = entry?.open,
    )
}

/** `Resume · Upper A` while a session is open, else `<n> doors`, else `—`. */
internal fun workoutEntryValue(today: WorkoutTodayView): String {
    today.resume?.let { return "Resume · ${it.title}" }
    val doors = today.doors.size
    return if (doors > 0) "$doors doors" else "—"
}
