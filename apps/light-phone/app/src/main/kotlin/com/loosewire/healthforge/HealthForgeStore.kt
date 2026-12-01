package com.loosewire.healthforge

import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * One screen's worth of state: the day, the plan, the workout block, the water
 * and the weight trend. `status` is the app's only progress indicator — there is
 * no spinner on a Light screen.
 */
data class TodayState(
    val date: String = "",
    val day: DiaryDay? = null,
    val plan: NutritionPlan? = null,
    val workouts: WorkoutView? = null,
    val water: DayWater? = null,
    val weight: WeightSeries? = null,
    val recipes: List<RecipeCard> = emptyList(),
    val recents: List<FoodCard> = emptyList(),
    val loading: Boolean = false,
    /** the one-line state note: offline, partly offline, or nothing when fresh */
    val status: String? = null,
    /** the last completed write, in the app's words */
    val notice: String? = null,
    val error: String? = null,
    val savedAt: Long? = null,
    val stale: Boolean = false,
) {
    val hasContent: Boolean
        get() = day != null || plan != null || workouts != null || water != null || weight != null

    /** Macros against the day's goals; the goals come from the server, plan-first. */
    fun goalKcal(): Double? = day?.goals?.kcal
    fun goalProtein(): Double? = day?.goals?.proteinG
    fun goalCarbs(): Double? = day?.goals?.carbsG
    fun goalFat(): Double? = day?.goals?.fatG
}

/**
 * Cache-first reader for the Today bundle plus the write paths the phone owns.
 *
 * Reads render the last known payload before the network is consulted; a failed
 * fetch with a payload on screen is reported as a one-line staleness note, never
 * as an error surface. Nothing here polls: the screen drives refresh on show.
 */
class HealthForgeStore(
    private val client: HealthForgeClient,
    private val scope: CoroutineScope,
    private val cache: ReadCache? = null,
    private val today: () -> String = ::todayDateKey,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val lock = Any()
    private val mutable = MutableStateFlow(TodayState(date = today()))
    val state: StateFlow<TodayState> = mutable.asStateFlow()
    private var request: Job? = null
    private var stopped = false
    private var generation = 0L

    fun refresh(): Job? = synchronized(lock) {
        if (stopped) return null
        request?.cancel()
        val token = ++generation
        val date = today()
        mutable.value = state.value.copy(date = date, loading = true, status = null, error = null, notice = null)
        scope.launch {
            renderCache(date, token)
            fetch(date, token)
        }
    }

    fun stop() = synchronized(lock) {
        stopped = true
        generation++
        request?.cancel()
        request = null
        mutable.value = state.value.copy(loading = false, status = null)
    }

    fun resume() = synchronized(lock) { stopped = false }

    private suspend fun renderCache(date: String, token: Long) {
        val cached = cache?.read(ReadCache.todayRoute(date), ReadCache.todaySerializer) ?: return
        val recipes = cache.read(ReadCache.RECIPES_ROUTE, ReadCache.recipeListSerializer)
        val recents = cache.read(ReadCache.RECENTS_ROUTE, ReadCache.foodListSerializer)
        publish(token) {
            it.copy(
                day = cached.value.day,
                plan = cached.value.plan,
                workouts = cached.value.workouts,
                water = cached.value.water,
                weight = cached.value.weight,
                recipes = recipes?.value ?: it.recipes,
                recents = recents?.value ?: it.recents,
                savedAt = cached.savedAt,
                stale = true,
            )
        }
    }

    private suspend fun fetch(date: String, token: Long) {
        val missing = mutableListOf<String>()
        val day = attempt("the day") { client.day(date) }.also { if (it == null) missing += "day" }
        val plan = attemptPlan(missing)
        val workouts = attempt("the workout plan") { client.workouts() }
            .also { if (it == null) missing += "workout" }
        val water = attempt("water") { client.water(date) }.also { if (it == null) missing += "water" }
        val weight = attempt("weight") { client.weightSeries(7) }
            .also { if (it == null) missing += "weight" }
        val recipes = attempt("recipes") { client.recipes() }
            .also { if (it == null) missing += "recipes" }
        val recents = attempt("recent foods") { client.recents(12) }

        val anyData = day != null || workouts != null || water != null || weight != null
        if (!anyData) {
            publish(token) {
                it.copy(
                    loading = false,
                    stale = it.hasContent,
                    status = if (it.hasContent) staleness(it.savedAt) else null,
                    error = if (it.hasContent) null else "No data — check the server and network",
                )
            }
            return
        }

        val snapshot = day?.let {
            TodaySnapshot(day = it, plan = plan, workouts = workouts, water = water, weight = weight, missing = missing)
        }
        if (snapshot != null) cache?.save(ReadCache.todayRoute(date), ReadCache.todaySerializer, snapshot)
        if (recipes != null) cache?.save(ReadCache.RECIPES_ROUTE, ReadCache.recipeListSerializer, recipes)
        if (recents != null) cache?.save(ReadCache.RECENTS_ROUTE, ReadCache.foodListSerializer, recents)

        publish(token) {
            it.copy(
                day = day ?: it.day,
                plan = if (plan == null && it.plan != null && "plan" in missing) it.plan else plan,
                workouts = workouts ?: it.workouts,
                water = water ?: it.water,
                weight = weight ?: it.weight,
                recipes = recipes ?: it.recipes,
                recents = recents ?: it.recents,
                loading = false,
                stale = false,
                savedAt = now(),
                status = if (missing.isEmpty()) null else "Partly offline: " + missing.joinToString(", "),
                error = null,
            )
        }
    }

    private suspend fun attemptPlan(missing: MutableList<String>): NutritionPlan? =
        try {
            client.activePlan()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            missing += "plan"
            null
        }

    private suspend fun <T : Any> attempt(label: String, block: suspend () -> T): T? =
        try {
            block()
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }

    // ---- writes ----

    fun logWater(ml: Int): Job = write("Could not log water") { date ->
        client.logWater(ml, date)
        refresh()
        "Logged $ml ml water"
    }

    fun logWeight(kg: Double): Job = write("Could not log weight") { date ->
        client.logWeight(date, kg)
        refresh()
        "Logged " + TrpcProtocol.number(kg, 1) + " kg"
    }

    fun logFood(foodId: Int, grams: Double, mealType: String): Job =
        write("Could not log that food") { date ->
            client.logFood(date, mealType, foodId, grams)
            refresh()
            "Logged " + TrpcProtocol.number(grams) + " g to " + mealLabel(mealType)
        }

    /**
     * Log a search hit. A cached hit already has its food id; a live hit is
     * cached first (cache-on-selection), so the same food is instant next time.
     */
    fun logHit(hit: FoodHit, grams: Double, mealType: String): Job =
        write("Could not log that food") { date ->
            val foodId = hit.foodId ?: client.selectFood(hit.source, hit.sourceRef).id
            client.logFood(date, mealType, foodId, grams)
            refresh()
            "Logged " + TrpcProtocol.number(grams) + " g of " + hit.name + " to " + mealLabel(mealType)
        }

    /**
     * A mapped recipe is a `recipe`-provenance food on the server (§8); the phone
     * logs it through the ordinary food path. The list does not carry the food id,
     * so resolve it from the local index by its stable sourceRef.
     */
    fun logRecipe(recipe: RecipeCard, grams: Double, mealType: String): Job =
        write("Could not log that recipe") { date ->
            val ref = "mealforge:${recipe.mealforgeRecipeId}"
            val food = client.searchLocal(recipe.title).firstOrNull { it.sourceRef == ref }
                ?: error("This recipe is still needs-mapping in the web app.")
            client.logFood(date, mealType, food.id, grams)
            refresh()
            "Logged " + TrpcProtocol.number(grams) + " g of " + recipe.title
        }

    private fun write(failure: String, block: suspend (String) -> String): Job {
        val date = today()
        return scope.launch {
            publishCurrent { it.copy(notice = "Saving", error = null) }
            try {
                val notice = block(date)
                publishCurrent { it.copy(loading = false, notice = notice) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                publishCurrent {
                    it.copy(loading = false, notice = null, error = error.message ?: failure)
                }
            }
        }
    }

    private fun staleness(savedAt: Long?): String =
        savedAt?.let { "Offline — showing the day saved " + TrpcProtocol.ago(it, now()) }
            ?: "Offline — showing saved data"

    private fun publishCurrent(update: (TodayState) -> TodayState) = synchronized(lock) {
        mutable.value = update(state.value)
    }

    private fun publish(token: Long, update: (TodayState) -> TodayState) = synchronized(lock) {
        if (!stopped && generation == token) mutable.value = update(state.value)
    }
}