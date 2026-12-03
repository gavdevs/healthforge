package com.loosewire.healthforge

import kotlinx.serialization.Serializable

// Wire models for the HealthForge tRPC surface. Every field the phone does not
// render is either defaulted or ignored (ignoreUnknownKeys), so a server that
// grows a field never breaks an installed client.

@Serializable
data class MacroTotals(
    val kcal: Double = 0.0,
    val proteinG: Double = 0.0,
    val carbsG: Double = 0.0,
    val fatG: Double = 0.0,
    val fiberG: Double = 0.0,
    val sugarG: Double = 0.0,
    val sodiumMg: Double = 0.0,
)

/** diary.getDay's goals: an empty object until goals exist in settings or a plan. */
@Serializable
data class DayGoals(
    val kcal: Double? = null,
    val proteinG: Double? = null,
    val carbsG: Double? = null,
    val fatG: Double? = null,
)

@Serializable
data class DiaryEntry(
    val id: Int,
    val mealType: String = "snack",
    val grams: Double? = null,
    val portionName: String? = null,
    val name: String = "",
    val brand: String? = null,
    val provenance: String = "user",
    val nutrientCount: Int = 0,
    val kcal: Double = 0.0,
    val proteinG: Double = 0.0,
    val carbsG: Double = 0.0,
    val fatG: Double = 0.0,
)

@Serializable
data class ReportedTotals(
    val kcal: Double? = null,
    val proteinG: Double? = null,
    val carbsG: Double? = null,
    val fatG: Double? = null,
)

@Serializable
data class CarbDetails(
    val totalCarbsG: Double? = null,
    val fiberG: Double? = null,
    val sugarAlcoholG: Double? = null,
    val beforeSugarAlcoholsG: Double? = null,
    val netCarbsG: Double? = null,
)

@Serializable
data class CoverageDay(
    val rows: List<CoverageRow> = emptyList(),
    val referenceCount: Int = 0,
    val carriedCount: Int = 0,
    val honestyNote: String = "",
)

@Serializable
data class CoverageRow(
    val key: String = "",
    val name: String = "",
    val unit: String = "",
    val kind: String = "",
    val amount: Double = 0.0,
    val pct: Double = 0.0,
    val carried: Boolean = false,
)

@Serializable
data class DiaryDay(
    val date: String,
    val goals: DayGoals = DayGoals(),
    val goalSource: String = "settings",
    val planName: String? = null,
    val meals: Map<String, List<DiaryEntry>> = emptyMap(),
    val totals: MacroTotals = MacroTotals(),
    val entryCount: Int = 0,
    val carbDetails: CarbDetails? = null,
    val mealCarbDetails: Map<String, CarbDetails> = emptyMap(),
    val reportedTotals: ReportedTotals? = null,
    val mealReportedTotals: Map<String, ReportedTotals> = emptyMap(),
) {
    /** Where the day's goal numbers came from, in the app's words. */
    val goalLabel: String
        get() = if (goalSource == "plan" && planName != null) planName else "settings"

    val empty: Boolean
        get() = entryCount == 0 && meals.values.none { it.isNotEmpty() }

    // Older snapshots don't say which nutrients a logged food reported.
    // Their legacy sums aren't proof of a complete total, even if nonzero.
    val loggedTotals: ReportedTotals
        get() = reportedTotals ?: if (empty) EMPTY_LOGGED_TOTALS else UNAVAILABLE_TOTALS

    val loggedCarbs: Double?
        get() = if (carbDetails != null) carbDetails.totalCarbsG else loggedTotals.carbsG
}

private val EMPTY_LOGGED_TOTALS = ReportedTotals(kcal = 0.0, proteinG = 0.0, carbsG = 0.0, fatG = 0.0)
private val UNAVAILABLE_TOTALS = ReportedTotals()

@Serializable
data class MacroTargets(
    val kcal: Double = 0.0,
    val proteinG: Double = 0.0,
    val carbsG: Double = 0.0,
    val fatG: Double = 0.0,
)

@Serializable
data class NutritionPlan(
    val id: Int,
    val name: String? = null,
    val status: String = "active",
    val weekStart: String = "",
    val targets: MacroTargets = MacroTargets(),
    val proteinFloorG: Double? = null,
    val rateGoalKgPerWeek: Double? = null,
    val rationale: String = "",
    val pushedBy: String = "coach",
    val createdAt: Long = 0L,
    val completedAt: Long? = null,
)

@Serializable
data class PlansActive(
    val plan: NutritionPlan? = null,
)

@Serializable
data class PlannedExercise(
    val name: String = "",
    val sets: Int = 0,
    val repTarget: String = "",
    val loadScheme: String? = null,
    val rpeTarget: Double? = null,
    val exerciseId: Int? = null,
    val notes: String? = null,
)

@Serializable
data class WorkoutPlan(
    val id: Int,
    val name: String? = null,
    val status: String = "active",
    val startDate: String = "",
    val rationale: String = "",
    val pushedBy: String = "coach",
    val createdAt: Long = 0L,
    val completedAt: Long? = null,
)

@Serializable
data class WorkoutSession(
    val weekIndex: Int = 0,
    val sessionIndex: Int = 0,
    val date: String = "",
    val title: String = "",
    val exercises: List<PlannedExercise> = emptyList(),
    val done: Boolean = false,
    val isToday: Boolean = false,
    val due: Boolean = false,
    val log: WorkoutLog? = null,
)

@Serializable
data class WorkoutCompletion(
    val weekIndex: Int? = null,
    val planned: Int = 0,
    val done: Int = 0,
    val pct: Int? = null,
)

@Serializable
data class WorkoutView(
    val plan: WorkoutPlan? = null,
    val today: String = "",
    val completion: WorkoutCompletion = WorkoutCompletion(),
    val sessions: List<WorkoutSession> = emptyList(),
)

@Serializable
data class WaterEntry(
    val id: Int,
    val date: String = "",
    val ml: Double = 0.0,
    val createdAtMs: Long = 0L,
)

@Serializable
data class DayWater(
    val date: String = "",
    val ml: Double = 0.0,
    val goalMl: Double = 0.0,
    val entries: List<WaterEntry> = emptyList(),
)

@Serializable
data class WeightEntry(
    val id: Int,
    val date: String = "",
    val kg: Double = 0.0,
    val notes: String? = null,
)

@Serializable
data class WeightTrendPoint(
    val date: String = "",
    val trendKg: Double = 0.0,
    val rawKg: Double? = null,
)

@Serializable
data class WeightTrend(
    val points: List<WeightTrendPoint> = emptyList(),
    val rateKgPerWeek: Double? = null,
)

@Serializable
data class WeightSeries(
    val unit: String = "kg",
    val days: Int = 0,
    val entries: List<WeightEntry> = emptyList(),
    val trend: WeightTrend = WeightTrend(),
    val latest: WeightEntry? = null,
)

/** A food row as foods.searchLocal / recents / select return it. */
@Serializable
data class FoodCard(
    val id: Int = 0,
    val source: String = "",
    /** null on a custom food: the server only keys live sources by a ref. */
    val sourceRef: String? = null,
    val barcode: String? = null,
    val name: String = "",
    val brand: String? = null,
    val provenance: String = "user",
    val nutrientCount: Int = 0,
    val per100g: Per100g = Per100g(),
    val portions: List<Portion> = emptyList(),
    val isFavorite: Boolean = false,
    val verified: Boolean = false,
)

@Serializable
data class Portion(
    val name: String = "",
    val grams: Double = 0.0,
)

/** foods.searchLocal's envelope: `results` are cards, `rows` are raw DB rows. */
@Serializable
data class LocalSearch(
    val barcodeExact: Boolean = false,
    val results: List<FoodCard> = emptyList(),
)

/** One live source's block from foods.searchLive (never throws, flags failures). */
@Serializable
data class LiveSourceBlock(
    val source: String = "",
    val available: Boolean = true,
    val unavailableReason: String? = null,
    val results: List<LiveFood> = emptyList(),
)

@Serializable
data class LiveFood(
    val source: String = "",
    val sourceRef: String = "",
    val name: String = "",
    val brand: String? = null,
    val barcode: String? = null,
    val provenance: String = "label",
    val nutrientCount: Int = 0,
    val per100g: Per100g = Per100g(),
    val cached: Boolean = false,
)

@Serializable
data class Per100g(
    val kcal: Double? = null,
    val proteinG: Double? = null,
    val carbsG: Double? = null,
    val fatG: Double? = null,
    val fiberG: Double? = null,
    val sugarG: Double? = null,
    val sodiumMg: Double? = null,
)

/** One external source's attempt at a barcode; `available` false names why. */
@Serializable
data class BarcodeAttempt(
    val source: String = "",
    val available: Boolean = true,
    val reason: String? = null,
)

/**
 * foods.lookupBarcode's answer: one barcode, one best food. A miss is an answer
 * (`found = false`) carrying a `note` that offers the next move — never an
 * error. `via` names the rung that answered: the local cache (zero network),
 * FatSecret, or Open Food Facts — whatever order the server keeps them in.
 */
@Serializable
data class BarcodeResolution(
    val barcode: String = "",
    val gtin13: String? = null,
    val found: Boolean = false,
    val via: String? = null,
    val food: FoodCard? = null,
    val attempts: List<BarcodeAttempt> = emptyList(),
    val note: String? = null,
)

@Serializable
data class RecipeCard(
    val id: Int,
    val mealforgeRecipeId: Int = 0,
    val title: String = "",
    val servings: Int = 0,
    val cookedWeightGrams: Double? = null,
    val matchState: String = "needs-mapping",
    val lineCount: Int = 0,
    val mappedCount: Int = 0,
)

@Serializable
data class RecipeList(val recipes: List<RecipeCard> = emptyList())