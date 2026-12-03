package com.loosewire.healthforge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.widthIn
import androidx.compose.runtime.Composable
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.unit.dp
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.gridUnitsAsDp
import com.thelightphone.sdk.ui.lightClickable
import kotlin.math.abs
import kotlin.math.roundToLong

@Composable
internal fun TodaySection(
    state: TodayState,
    openCarbohydrate: () -> Unit,
    openMicronutrients: () -> Unit,
    openWorkout: OpenWorkout,
) {
    Heading(prettyDate(state.date), Modifier.padding(bottom = 8.dp))
    TodayWorkout(state, openWorkout)
    Rule(Modifier.padding(vertical = 4.dp))
    val day = state.day
    if (day == null) {
        BodyText(if (state.loading) "Reading the day…" else "No day loaded yet.", secondary = true)
        return
    }
    val totals = day.loggedTotals
    val goal = day.goals.kcal?.takeIf { it > 0 }
    LabelRow("Calories", totals.kcal, percent = planPercent(totals.kcal, goal), hero = true)
    val calorieCaption = if (goal != null) {
        val remaining = totals.kcal?.let { goal - it }
        kcalText(goal) + " plan" + when {
            remaining == null -> ""
            remaining < 0 -> " · ${kcalText(abs(remaining))} over"
            else -> " · ${kcalText(remaining)} left"
        }
    } else {
        "No calorie goal"
    }
    LightText(
        calorieCaption, LightTextVariant.Detail, lighten = true, align = TextAlign.End,
        modifier = Modifier.fillMaxWidth().padding(bottom = 8.dp),
    )
    if (goal != null && totals.kcal != null) Meter((totals.kcal / goal).toFloat()) else Rule()

    Heading("% of plan", Modifier.padding(top = 4.dp, bottom = 3.dp))
    LabelRow("Protein", totals.proteinG, "g", planPercent(totals.proteinG, day.goals.proteinG))
    LabelRow(
        "Carbohydrate", day.loggedCarbs, "g", planPercent(day.loggedCarbs, day.goals.carbsG),
        onOpen = openCarbohydrate,
    )
    LabelRow("Fat", totals.fatG, "g", planPercent(totals.fatG, day.goals.fatG))

    Spacer(Modifier.height(12.dp))
    Rule()
    Row(
        Modifier.fillMaxWidth().heightIn(min = 48.dp).lightClickable(role = Role.Button, onClick = openMicronutrients),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        BodyText("Micronutrients")
        BodyText("›", secondary = true)
    }

    // Keep the default label short; these cues are below the detail entries.
    Spacer(Modifier.height(16.dp))
    BodyText(
        if (day.goalSource == "plan") "Goals from ${day.planName ?: "the active plan"}" else "Goals from settings",
        secondary = true,
    )
    if (day.empty) BodyText("Nothing logged yet — use Log or the camera key to add food.", secondary = true)
}

@Composable
internal fun CarbohydrateSection(state: TodayState) {
    val day = state.day
    if (day == null) {
        BodyText("No day loaded yet.", secondary = true)
        return
    }
    Heading("% of plan")
    Spacer(Modifier.height(4.dp))
    Rule()
    val carbs = day.carbDetails
    val net = carbs?.netCarbsG
    val subtotal = carbs?.beforeSugarAlcoholsG
    val showSubtotal = net == null && subtotal != null
    LabelRow("Total carbs", day.loggedCarbs, "g", planPercent(day.loggedCarbs, day.goals.carbsG))
    LabelRow("Fiber", carbs?.fiberG, "g", indent = true)
    LabelRow("Sugar alcohols", carbs?.sugarAlcoholG, "g", missing = "Not reported", indent = true)
    Rule()
    LabelRow(if (showSubtotal) "Before sugar alcohols" else "Net carbs", net ?: subtotal, "g")
    BodyText(
        when {
            net != null -> "Total carbs minus fiber and any sugar alcohols included in total carbs."
            showSubtotal -> "Subtotal only: the amount of included sugar alcohols was not reported."
            else -> "Net carbs need both total carbs and fiber."
        },
        secondary = true,
        modifier = Modifier.padding(top = 8.dp),
    )
}

@Composable
internal fun MicronutrientsSection(state: TodayState) {
    val coverage = state.coverage
    if (coverage == null) {
        BodyText(
            if (state.loading) "Reading daily values…" else "Daily values are unavailable from this server for this day.",
            secondary = true,
        )
        return
    }
    Heading("% of daily value · ${coverage.carriedCount} of ${coverage.referenceCount} tracked")
    Spacer(Modifier.height(4.dp))
    Rule()
    for (row in coverage.rows) {
        if (row.kind == "limit") CoverageLine(row)
    }
    for (row in coverage.rows) {
        if (row.kind != "limit") CoverageLine(row)
    }
    if (coverage.honestyNote.isNotBlank()) {
        BodyText(coverage.honestyNote, secondary = true, modifier = Modifier.padding(top = 8.dp))
    }
}

@Composable
private fun CoverageLine(row: CoverageRow) {
    LabelRow(
        row.name, row.amount.takeIf { row.carried }, row.unit, row.pct.takeIf { row.carried },
        missing = "Not tracked", showPercent = row.carried,
    )
}

private fun planPercent(amount: Double?, target: Double?): Double? =
    if (amount != null && target != null && target > 0) amount / target * 100 else null

@Composable
private fun LabelRow(
    name: String,
    amount: Double?,
    unit: String = "",
    percent: Double? = null,
    hero: Boolean = false,
    indent: Boolean = false,
    missing: String = "Unavailable",
    showPercent: Boolean = true,
    onOpen: (() -> Unit)? = null,
) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = if (hero) 40.dp else 44.dp)
            .let { if (onOpen != null) it.lightClickable(role = Role.Button, onClick = onOpen) else it },
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LightText(
            if (onOpen != null) "$name ›" else name,
            LightTextVariant.ParagraphWide,
            modifier = Modifier.weight(1f).padding(start = if (indent) 1f.gridUnitsAsDp() else 0.dp, end = 4.dp),
        )
        Row(
            Modifier.widthIn(min = 5f.gridUnitsAsDp()).padding(end = if (showPercent) 4.dp else 0.dp),
            horizontalArrangement = Arrangement.spacedBy(3.dp, Alignment.End),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            if (amount == null) {
                BodyText(missing, secondary = true)
            } else {
                LightText(
                    if (hero) kcalText(amount) else TrpcProtocol.number(amount, 1),
                    if (hero) LightTextVariant.Heading else LightTextVariant.ParagraphWide,
                    maxLines = 1,
                )
                if (unit.isNotEmpty()) BodyText(unit, secondary = true)
            }
        }
        if (showPercent) {
            LightText(
                if (percent != null) "${percent.roundToLong()}%" else "—",
                LightTextVariant.Detail,
                lighten = percent == null,
                align = TextAlign.End,
                maxLines = 1,
                modifier = Modifier.widthIn(min = 2.5f.gridUnitsAsDp()),
            )
        }
    }
}
