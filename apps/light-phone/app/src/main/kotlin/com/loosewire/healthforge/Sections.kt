package com.loosewire.healthforge

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.gridUnitsAsDp
import com.thelightphone.sdk.ui.lightClickable

// The five sections. Each is a wheel-scrolled list inside one frame: no cards,
// no boxes, no chrome of its own — a 1dp rule separates, nothing fills.

@Composable
internal fun TodaySection(ws: Workspace) {
    val state by ws.store.state.collectAsState()
    Heading(prettyDate(state.date))
    val day = state.day
    if (day == null) {
        BodyText(
            if (state.loading) "Reading the day…" else "No day loaded yet.",
            secondary = true,
        )
        FooterNotice(state)
        return
    }

    val totals = day.totals
    MetricLine("Calories", totals.kcal, state.goalKcal(), "kcal", kcal = true, emphasise = true)
    MetricLine("Protein", totals.proteinG, state.goalProtein(), "g")
    MetricLine("Carbs", totals.carbsG, state.goalCarbs(), "g")
    MetricLine("Fat", totals.fatG, state.goalFat(), "g")
    BodyText(
        if (day.goalSource == "plan") "Goals from " + (day.planName ?: "the active plan")
        else "Goals from settings",
        secondary = true,
    )

    Rule()
    val water = state.water
    if (water == null) {
        KeyValueRow("Water", "—")
    } else {
        KeyValueRow("Water", volumeText(water.ml) + " / " + volumeText(water.goalMl))
        Meter(if (water.goalMl > 0) (water.ml / water.goalMl).toFloat() else 0f)
        BodyText(water.entries.size.toString() + " glasses today", secondary = true)
    }

    val weight = state.weight
    val latest = weight?.latest
    if (latest != null && latest.date == state.date) {
        KeyValueRow("Weight", TrpcProtocol.number(latest.kg, 1) + " kg today")
    } else if (latest != null) {
        KeyValueRow("Weight", TrpcProtocol.number(latest.kg, 1) + " kg on " + prettyDate(latest.date))
    } else {
        KeyValueRow("Weight", "No weigh-in yet")
    }
    weight?.trend?.rateKgPerWeek?.let { rate ->
        BodyText(
            (if (rate <= 0) "-" else "+") + TrpcProtocol.number(Math.abs(rate), 2) + " kg/week trend",
            secondary = true,
        )
    }

    Rule()
    Heading("Workout")
    val workouts = state.workouts
    val plan = workouts?.plan
    if (plan == null) {
        BodyText("No workout plan pushed.", secondary = true)
    } else {
        KeyValueRow(plan.name ?: "Coach's block", plan.status)
        val completion = workouts.completion
        if (completion.weekIndex != null) {
            KeyValueRow(
                "This week",
                completion.done.toString() + " of " + completion.planned + " done",
            )
        }
        workouts.sessions.take(4).forEach { session ->
            LightText(
                (if (session.done) "✓ " else "· ") + session.title +
                    (if (session.isToday) " — today" else ""),
                if (session.done) LightTextVariant.Detail else LightTextVariant.ParagraphWide,
                lighten = session.done,
                maxLines = 1,
                overflow = TextOverflow.Ellipsis,
            )
        }
    }
    FooterNotice(state)
}

@Composable
internal fun LogSection(ws: Workspace) {
    val state by ws.store.state.collectAsState()
    val search by ws.search.state.collectAsState()
    val query by ws.query.collectAsState()

    TapRow("Search", if (query.isBlank()) "foods" else query) {
        ws.editText("Search foods", query) { text -> ws.startSearch(text) }
    }
    Rule()

    if (query.isBlank()) {
        Heading("Recent foods")
        if (state.recents.isEmpty()) {
            BodyText("Nothing yet — search for the first thing you log.", secondary = true)
        }
        state.recents.take(8).forEach { food ->
            HitRow(
                name = food.name,
                brand = food.brand,
                detail = (food.per100g.kcal?.let { kcalText(it) + " kcal/100 g" } ?: "no kcal") +
                    " · " + food.provenance,
            ) {
                ws.openFood(
                    FoodHit(
                        name = food.name,
                        brand = food.brand,
                        kcalPer100 = food.per100g.kcal,
                        proteinPer100 = food.per100g.proteinG,
                        carbsPer100 = food.per100g.carbsG,
                        fatPer100 = food.per100g.fatG,
                        provenance = food.provenance,
                        foodId = food.id,
                        source = food.source,
                        sourceRef = food.sourceRef,
                    ),
                )
            }
        }
    } else {
        Heading(if (search.loading) "Searching" else search.hits.size.toString() + " results")
        search.hits.take(20).forEach { hit ->
            HitRow(hit.name, hit.brand, hit.detail) { ws.openFood(hit) }
        }
        search.note?.let { BodyText(it, secondary = true) }
        if (!search.loading && search.hits.isEmpty()) {
            BodyText("Nothing matched. Try a shorter word.", secondary = true)
        }
    }

    // What is already in the day, so the Log screen is never a blank page and a
    // mis-logged portion is visible where you would go to log the next one.
    val logged = state.day?.meals?.values?.flatten().orEmpty()
    if (logged.isNotEmpty()) {
        Rule()
        Heading("Logged today")
        logged.take(8).forEach { entry ->
            KeyValueRow(
                entry.name + " · " + mealLabel(entry.mealType),
                (entry.grams?.let { TrpcProtocol.number(it) + " g · " } ?: "") + kcalText(entry.kcal) + " kcal",
            )
        }
        if (logged.size > 8) {
            BodyText("and " + (logged.size - 8) + " more", secondary = true)
        }
    }
    FooterNotice(state)
}

@Composable
internal fun QuickSection(ws: Workspace) {
    val state by ws.store.state.collectAsState()
    val water = state.water
    Heading("Water")
    if (water == null) {
        BodyText("Water is not loaded yet.", secondary = true)
    } else {
        KeyValueRow("Today", volumeText(water.ml) + " / " + volumeText(water.goalMl), emphasised = true)
        Meter(if (water.goalMl > 0) (water.ml / water.goalMl).toFloat() else 0f)
        Row(
            Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(0.25f.gridUnitsAsDp()),
        ) {
            listOf(250, 500, 750).forEach { ml ->
                androidx.compose.foundation.layout.Box(Modifier.weight(1f)) {
                    ActionButton(ml.toString() + " ml") { ws.store.logWater(ml) }
                }
            }
        }
        BodyText(water.entries.size.toString() + " glasses logged today", secondary = true)
    }

    Rule()
    Heading("Weight")
    val latest = state.weight?.latest
    TapRow("Weigh in", latest?.let { TrpcProtocol.number(it.kg, 1) + " kg" } ?: "not logged") {
        ws.editText("Weight (kg)", latest?.let { TrpcProtocol.number(it.kg, 1) } ?: "") { text ->
            val kg = text.trim().replace(',', '.').toDoubleOrNull()
            if (kg != null && kg in 20.0..400.0) ws.store.logWeight(kg)
        }
    }
    state.weight?.entries?.takeLast(4)?.reversed()?.forEach { entry ->
        KeyValueRow(prettyDate(entry.date), TrpcProtocol.number(entry.kg, 1) + " kg")
    }
    FooterNotice(state)
}

@Composable
internal fun RecipesSection(ws: Workspace) {
    val state by ws.store.state.collectAsState()
    Heading("Chef recipes")
    if (state.recipes.isEmpty()) {
        BodyText("No recipes imported yet — they arrive from mealforge.", secondary = true)
        BodyText("Map one in the web app's Recipes section and it appears here.", secondary = true)
    }
    state.recipes.forEach { recipe ->
        val mapped = recipe.matchState == "mapped"
        HitRow(
            name = recipe.title,
            brand = null,
            detail = recipeMeta(recipe),
        ) {
            if (mapped) ws.openRecipe(recipe)
        }
    }

    val fromRecipes = state.day?.meals?.values?.flatten()
        ?.filter { it.provenance == "recipe" }.orEmpty()
    if (fromRecipes.isNotEmpty()) {
        Rule()
        Heading("From recipes today")
        fromRecipes.forEach { entry ->
            KeyValueRow(
                entry.name,
                (entry.grams?.let { TrpcProtocol.number(it) + " g · " } ?: "") + kcalText(entry.kcal) + " kcal",
            )
        }
    }

    Rule()
    BodyText("A mapped recipe logs by weight, the way the scale reads it.", secondary = true)
    BodyText("Portion size is the pot's cooked weight over its servings.", secondary = true)
    FooterNotice(state)
}

@Composable
internal fun CoachSection(ws: Workspace) {
    val state by ws.store.state.collectAsState()
    val plan = state.plan
    Heading("Nutrition plan")
    if (plan == null) {
        BodyText("No plan pushed. Coach writes one in chat; it appears here.", secondary = true)
    } else {
        KeyValueRow(plan.name ?: "Coach's plan", prettyDate(plan.weekStart))
        KeyValueRow("Targets", kcalText(plan.targets.kcal) + " kcal")
        KeyValueRow(
            "Macros",
            TrpcProtocol.number(plan.targets.proteinG) + " P · " +
                TrpcProtocol.number(plan.targets.carbsG) + " C · " +
                TrpcProtocol.number(plan.targets.fatG) + " F",
        )
        plan.proteinFloorG?.let { KeyValueRow("Protein floor", TrpcProtocol.number(it) + " g") }
        plan.rateGoalKgPerWeek?.let {
            KeyValueRow("Rate goal", TrpcProtocol.number(it, 2) + " kg/week")
        }
        BodyText(plan.rationale, secondary = true)
    }

    Rule()
    Heading("Workout block")
    val workouts = state.workouts
    if (workouts?.plan == null) {
        BodyText("No workout plan pushed.", secondary = true)
    } else {
        val workout = workouts.plan
        KeyValueRow(workout.name ?: "Coach's block", workout.status)
        val completion = workouts.completion
        KeyValueRow(
            "Week",
            (completion.weekIndex?.plus(1)?.toString() ?: "—") + " · " +
                completion.done + " of " + completion.planned + " done",
        )
        workouts.sessions.forEach { session ->
            LightText(
                (if (session.done) "✓ " else "· ") + prettyDate(session.date) + "  " + session.title,
                LightTextVariant.ParagraphWide,
                lighten = session.done,
                maxLines = 2,
                overflow = TextOverflow.Ellipsis,
            )
            if (session.exercises.isNotEmpty()) {
                BodyText(
                    session.exercises.joinToString(", ") { it.name + " " + it.sets + "×" + it.repTarget },
                    secondary = true,
                )
            }
        }
        if (workout.rationale.isNotBlank()) BodyText(workout.rationale, secondary = true)
    }

    Rule()
    BodyText("Coach's chat stays in BrightHermes. This pane reads what he pushed.", secondary = true)
    FooterNotice(state)
}

@Composable
private fun MetricLine(
    label: String,
    value: Double,
    goal: Double?,
    unit: String,
    kcal: Boolean = false,
    emphasise: Boolean = false,
) {
    fun text(number: Double): String = if (kcal) kcalText(number) else TrpcProtocol.number(number)
    KeyValueRow(
        label,
        if (goal != null) text(value) + " / " + text(goal) + " " + unit else text(value) + " " + unit,
        emphasised = emphasise,
    )
    if (goal != null && goal > 0) Meter((value / goal).toFloat())
}

@Composable
private fun HitRow(name: String, brand: String?, detail: String, action: () -> Unit) {
    Column(
        Modifier.fillMaxWidth()
            .heightIn(min = 44.dp)
            .lightClickable(role = Role.Button, onClick = action)
            .padding(vertical = 0.25f.gridUnitsAsDp()),
    ) {
        LightText(
            if (brand.isNullOrBlank()) name else name + " · " + brand,
            LightTextVariant.ParagraphWide,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
        )
        LightText(
            detail,
            LightTextVariant.Detail,
            lighten = true,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
        )
    }
}

@Composable
private fun FooterNotice(state: TodayState) {
    val line = when {
        state.error != null -> state.error
        state.notice != null -> state.notice
        state.loading -> "Updating…"
        state.status != null -> state.status
        state.savedAt != null -> "Updated " + TrpcProtocol.ago(state.savedAt, nowMs())
        else -> null
    }
    if (line != null) {
        Rule()
        BodyText(line, secondary = true)
    }
}

private fun recipeMeta(recipe: RecipeCard): String {
    val parts = mutableListOf<String>()
    parts += recipe.servings.toString() + " servings"
    parts += recipe.mappedCount.toString() + "/" + recipe.lineCount + " lines mapped"
    if (recipe.matchState == "mapped") {
        val cooked = recipe.cookedWeightGrams
        if (cooked != null) {
            parts += TrpcProtocol.number(cooked) + " g cooked"
            if (recipe.servings > 0) {
                parts += "portion " + TrpcProtocol.number(cooked / recipe.servings) + " g"
            }
        }
        parts += "tap to log"
    } else {
        parts += "map it in the web app"
    }
    return parts.joinToString(" · ")
}