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
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.gridUnitsAsDp
import com.thelightphone.sdk.ui.lightClickable

@Composable
internal fun LogSection(ws: Workspace, state: TodayState, openRecipes: () -> Unit) {
    val search by ws.search.state.collectAsState()
    val query by ws.query.collectAsState()

    TapRow("Search", if (query.isBlank()) "foods" else query) {
        ws.editText("Search foods", query) { text -> ws.startSearch(text) }
    }
    // The kitchen path: point the camera at the pack, skip the wheel entirely.
    TapRow("Scan a barcode", "camera key") { ws.openScanner() }
    // Same chain without the camera: a crumpled pack still has its number.
    TapRow("Type a barcode", "digits") { ws.typeBarcode() }
    TapRow("Recipes", "›", openRecipes)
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
                ws.openFood(foodHitOf(food))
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
}

@Composable
internal fun BodySection(ws: Workspace, state: TodayState) {
    Heading("Weight")
    val display = state.unitsDisplay
    Row(
        Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(0.25f.gridUnitsAsDp()),
    ) {
        UnitsDisplay.entries.forEach { choice ->
            ActionButton(
                choice.label,
                enabled = !state.savingUnits,
                selected = choice == display,
                modifier = Modifier.weight(1f),
            ) { ws.store.setUnitsDisplay(choice) }
        }
    }
    if (state.savingUnits) BodyText("Saving units…", secondary = true)
    if (display == null) {
        BodyText("Connect to load the saved weight units.", secondary = true)
    } else {
        val latest = state.weight?.latest
        TapRow("Weigh in (${display.weightUnit})", latest?.let { display.weight(it.kg) } ?: "not logged") {
            ws.editWeight(WeightDraft(display, latest?.kg)) { kg -> ws.store.logWeight(kg, display) }
        }
        val trend = state.weight?.trend
        trend?.points?.lastOrNull()?.let { KeyValueRow("Trend", display.weight(it.trendKg)) }
        trend?.rateKgPerWeek?.let { KeyValueRow("Weekly change", display.weeklyRate(it)) }
        state.weight?.entries?.takeLast(4)?.asReversed()?.forEach { entry ->
            KeyValueRow(prettyDate(entry.date), display.weight(entry.kg))
        }
    }

    Rule()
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
    WorkoutBlock(state.workouts, detailed = false)
}

@Composable
internal fun RecipesSection(ws: Workspace, state: TodayState) {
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
}

@Composable
internal fun PlanSection(state: TodayState, openWorkout: OpenWorkout) {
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
        val display = state.unitsDisplay
        if (display != null) plan.rateGoalKgPerWeek?.let {
            KeyValueRow("Rate goal", display.weeklyRate(it))
        }
        BodyText(plan.rationale, secondary = true)
    }

    Rule()
    WorkoutBlock(state, openWorkout)

    Rule()
    BodyText("Coach's chat stays in BrightHermes.", secondary = true)
}

@Composable
private fun WorkoutBlock(state: TodayState, openWorkout: OpenWorkout? = null) {
    val workouts = state.workouts
    val plan = workouts?.plan
    Heading(if (openWorkout != null) "Workout block" else "Workout")
    if (state.workoutCached) BodyText("Cached workout plan · may be out of date", secondary = true)
    if (workouts == null) {
        BodyText(workoutUnavailable(state.loading), secondary = true)
    } else if (plan == null) {
        BodyText("No active workout plan.", secondary = true)
    } else {
        KeyValueRow(plan.name ?: "Coach's block", plan.status)
        val completion = workouts.completion
        completion.weekIndex?.let { KeyValueRow("Week ${it + 1}", "${completion.done} of ${completion.planned} logged") }
        val sessions = workouts.sessions.sortedBy { it.date }
        if (openWorkout != null) {
            sessions.forEach { session ->
                BodyText(workoutDateLabel(session, state.date), secondary = true)
                TapRow(session.title, workoutProgress(session)) {
                    openWorkout(WorkoutKey(plan.id, session.weekIndex, session.sessionIndex), session)
                }
            }
            if (plan.rationale.isNotBlank()) BodyText(state.unitsDisplay.workoutText(plan.rationale), secondary = true)
        } else {
            sessions.asReversed().asSequence().filter {
                it.weekIndex == completion.weekIndex && (it.date == state.date || (!it.done && it.date < state.date))
            }.take(2).forEach { session ->
                KeyValueRow(session.title, workoutDateLabel(session, state.date))
            }
        }
    }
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
internal fun FooterNotice(state: TodayState) {
    val age = state.savedAt?.let { TrpcProtocol.ago(it, nowMs()) }
    val line = when {
        state.error != null -> state.error
        state.loading -> "Updating…"
        state.stale -> state.status ?: if (age != null) "Saved day · $age" else "Showing saved data"
        state.notice != null -> state.notice
        state.status != null -> state.status
        age != null -> "Updated $age"
        else -> return
    }
    LightText(
        line, LightTextVariant.Detail, lighten = true, maxLines = 1,
        overflow = TextOverflow.Ellipsis, modifier = Modifier.heightIn(min = 21.dp),
    )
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