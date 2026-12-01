package com.loosewire.healthforge

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import androidx.compose.ui.text.style.TextOverflow
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant

/** What the grams screen is about to log. */
internal sealed interface AmountTarget {
    val title: String

    /**
     * [status] is the one line that says where a scanned food came from
     * ("cached · instant", "FatSecret", "custom food · from the label"); a
     * search result has none, because it needs none.
     */
    data class Food(val hit: FoodHit, val status: String? = null) : AmountTarget {
        override val title: String get() = hit.name
    }

    data class Recipe(val recipe: RecipeCard) : AmountTarget {
        override val title: String get() = recipe.title
    }
}

/**
 * Grams first, always: the scale is the source of truth, meal type second. The
 * per-100 g line is the food's own numbers, so the estimate shown is arithmetic
 * on what the server stored — never a guess.
 */
internal class AmountScreen(
    activity: SealedLightActivity,
    private val target: AmountTarget,
    private val onLog: (Double, String) -> Unit,
) : NativeScreen<Unit>(activity) {

    // The gram input and the meal choice live on the screen instance, not in
    // `remember`: the SDK disposes the composition of a screen while a screen it
    // pushed (the text editor) is on top, so composition state would be silently
    // reset to its initial value on the way back.
    private var gramsInput by mutableStateOf("100")
    private var mealType by mutableStateOf(defaultMealType())

    @Composable
    override fun Content() {
        val gramsText = gramsInput
        val grams = gramsText.trim().replace(',', '.').toDoubleOrNull()
        val valid = grams != null && grams > 0 && grams <= 100_000

        Frame(
            title = target.title,
            backLabel = "Back",
        ) {
            when (val subject = target) {
                is AmountTarget.Food -> {
                    val hit = subject.hit
                    val kcal = hit.kcalPer100?.let { kcalText(it) + " kcal" } ?: "no kcal stored"
                    BodyText(
                        hit.brand ?: hit.provenance,
                        secondary = true,
                    )
                    // Where a scan's answer came from, before the numbers.
                    subject.status?.let { BodyText(it, secondary = true) }
                    BodyText(
                        kcal + " · " +
                            (hit.proteinPer100?.let { "P " + TrpcProtocol.number(it, 1) } ?: "P —") + " · " +
                            (hit.carbsPer100?.let { "C " + TrpcProtocol.number(it, 1) } ?: "C —") + " · " +
                            (hit.fatPer100?.let { "F " + TrpcProtocol.number(it, 1) } ?: "F —") +
                            " per 100 g",
                        secondary = true,
                    )
                    Rule()
                    TapRow("Grams", gramsText.ifBlank { "0" } + " g") {
                        editGrams(gramsText) { gramsInput = it }
                    }
                    val estimate = hit.kcalPer100?.let { per100 ->
                        if (grams != null) kcalText(per100 * grams / 100.0) + " kcal" else null
                    }
                    if (estimate != null) {
                        KeyValueRow("This portion", estimate, emphasised = true)
                    }
                }

                is AmountTarget.Recipe -> {
                    val recipe = subject.recipe
                    BodyText(
                        recipe.servings.toString() + " servings · " +
                            recipe.mappedCount + "/" + recipe.lineCount + " lines mapped",
                        secondary = true,
                    )
                    recipe.cookedWeightGrams?.let {
                        BodyText("Pot weighed " + TrpcProtocol.number(it) + " g cooked", secondary = true)
                    }
                    Rule()
                    TapRow("Grams", gramsText.ifBlank { "0" } + " g") {
                        editGrams(gramsText) { gramsInput = it }
                    }
                    BodyText("Weigh your plate, not the portion list.", secondary = true)
                }
            }

            Rule()
            BodyText("Meal", secondary = true)
            PillRow(
                labels = MEAL_TYPES.map(::mealLabel),
                selectedIndex = MEAL_TYPES.indexOf(mealType).coerceAtLeast(0),
                onSelect = { index -> mealType = MEAL_TYPES[index] },
            )
            ActionButton(
                if (grams != null) "Log " + TrpcProtocol.number(grams) + " g" else "Enter grams",
                enabled = valid,
            ) {
                grams?.let { onLog(it, mealType) }
                goBack(null)
            }
            if (!valid && gramsText.isNotBlank()) {
                LightText(
                    "Grams must be a number between 1 and 100000.",
                    LightTextVariant.Detail,
                    lighten = true,
                    maxLines = 2,
                    overflow = TextOverflow.Ellipsis,
                )
            }
        }
    }

    private fun editGrams(current: String, onValue: (String) -> Unit) {
        navigateTo({ TextEditorScreen(it, "Grams", current) }, { text ->
            val cleaned = text.trim().replace(',', '.')
            if (!cleaned.isNullOrBlank()) onValue(cleaned)
        })
    }
}