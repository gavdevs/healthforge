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
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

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
    val workoutCached: Boolean = false,
    val water: DayWater? = null,
    val weight: WeightSeries? = null,
    val unitsDisplay: UnitsDisplay? = null,
    val savingUnits: Boolean = false,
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
    val coverage: CoverageDay? = null,
    val unitsDisplay: DisplayUnits = DisplayUnits.IMPERIAL,
) {
    val hasContent: Boolean
        get() = day != null || plan != null || workouts != null || water != null || weight != null ||
            recipes.isNotEmpty() || recents.isNotEmpty()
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
    // A read begun before a confirmed write must not replace it in either state or cache.
    private val unitsLock = Mutex()
    private val mutable = MutableStateFlow(TodayState(date = today()))
    val state: StateFlow<TodayState> = mutable.asStateFlow()
    private var request: Job? = null
    private var stopped = false
    private var generation = 0L

    fun refresh(clearNotice: Boolean = false): Job? = synchronized(lock) {
        if (stopped) return null
        request?.cancel()
        val token = ++generation
        val date = today()
        val previous = state.value
        val current = if (previous.date == date) previous else previous.copy(
            date = date, day = null, coverage = null, water = null, savedAt = null, stale = false,
        )
        mutable.value = current.copy(
            loading = true,
            workoutCached = current.workouts != null,
            error = null,
            notice = if (clearNotice) null else current.notice,
        )
        scope.launch {
            renderCache(date, token)
            fetch(date, token)
        }.also { request = it }
    }

    fun stop() = synchronized(lock) {
        stopped = true
        generation++
        request?.cancel()
        request = null
        mutable.value = state.value.copy(loading = false)
    }

    fun resume() = synchronized(lock) { stopped = false }

    private suspend fun renderCache(date: String, token: Long) {
        val reads = cache ?: return
        reads.read(ReadCache.UNITS_ROUTE, DisplayUnits.serializer())?.let { cached ->
            publish(token) { it.copy(unitsDisplay = cached.value) }
        }
        if (state.value.workouts == null) {
            val workout = reads.read(ReadCache.WORKOUT_ROUTE, ReadCache.workoutSerializer)
            if (workout != null) publish(token) { it.copy(workouts = workout.value, workoutCached = true) }
        }
        if (state.value.day != null) return
        val cached = reads.read(ReadCache.todayRoute(date), ReadCache.todaySerializer)
        val recipes = reads.read(ReadCache.RECIPES_ROUTE, ReadCache.recipeListSerializer)
        val recents = reads.read(ReadCache.RECENTS_ROUTE, ReadCache.foodListSerializer)
        val units = reads.read(ReadCache.UNITS_ROUTE, UnitsDisplay.serializer())
        val weight = reads.read(ReadCache.WEIGHT_ROUTE, ReadCache.weightSerializer)
        publish(token) {
            it.copy(
                day = cached?.value?.day,
                coverage = cached?.value?.coverage,
                plan = cached?.value?.plan ?: it.plan,
                workouts = it.workouts ?: cached?.value?.workouts,
                workoutCached = it.workouts != null || cached?.value?.workouts != null,
                water = cached?.value?.water ?: it.water,
                weight = weight?.value ?: cached?.value?.weight ?: it.weight,
                unitsDisplay = it.unitsDisplay ?: units?.value,
                recipes = recipes?.value ?: it.recipes,
                recents = recents?.value ?: it.recents,
                savedAt = cached?.savedAt,
                stale = cached != null,
            )
        }
    }

    private suspend fun fetch(date: String, token: Long) = coroutineScope {
        launch {
            unitsLock.withLock {
                val display = attempt { client.unitsDisplay() } ?: return@withLock
                cache?.save(ReadCache.UNITS_ROUTE, UnitsDisplay.serializer(), display)
                publish(token) { it.copy(unitsDisplay = display) }
            }
        }
        val dayRead = async { attempt { client.day(date) } }
        // Older servers may not have coverage.day. Its failure isn't a failed diary read.
        val coverageRead = async { attempt { client.coverage(date) } }
        val planRead = async { attempt { client.activePlan().let(::PlansActive) } }
        val workoutsRead = async { attempt { client.workouts() } }
        val unitsRead = async { attempt { client.unitsDisplay() } }
        val waterRead = async { attempt { client.water(date) } }
        val weightRead = async { attempt { client.weightSeries(7) } }
        val recipesRead = async { attempt { client.recipes() } }
        val recentsRead = async { attempt { client.recents(12) } }

        val day = dayRead.await()
        val coverage = coverageRead.await()
        val plan = planRead.await()
        val workouts = workoutsRead.await()
        val units = unitsRead.await()
        val water = waterRead.await()
        val weight = weightRead.await()
        val recipes = recipesRead.await()
        val recents = recentsRead.await()
        val missing = buildList {
            if (day == null) add("day")
            if (plan == null) add("plan")
            if (workouts == null) add("workout")
            if (water == null) add("water")
            if (weight == null) add("weight")
            if (recipes == null) add("recipes")
            if (recents == null) add("recent foods")
        }
        val savedAt = if (day != null) now() else null
        val snapshot = day?.let {
            TodaySnapshot(
                day = it, plan = plan?.plan, workouts = workouts, water = water,
                missing = missing, coverage = coverage,
            )
        }
        if (snapshot != null) cache?.save(ReadCache.todayRoute(date), ReadCache.todaySerializer, snapshot)
        if (workouts != null) cache?.save(ReadCache.WORKOUT_ROUTE, ReadCache.workoutSerializer, workouts)
        if (units != null) cache?.save(ReadCache.UNITS_ROUTE, DisplayUnits.serializer(), units)
        if (recipes != null) cache?.save(ReadCache.RECIPES_ROUTE, ReadCache.recipeListSerializer, recipes)
        if (recents != null) cache?.save(ReadCache.RECENTS_ROUTE, ReadCache.foodListSerializer, recents)
        if (weight != null) cache?.save(ReadCache.WEIGHT_ROUTE, ReadCache.weightSerializer, weight)

        publish(token) {
            val offline = missing.size == 7
            val staleDay = day == null && it.day != null
            it.copy(
                day = day ?: it.day,
                // Publish and persist coverage only alongside the same diary refresh.
                coverage = if (day != null) coverage else it.coverage,
                plan = if (plan != null) plan.plan else it.plan,
                workouts = workouts ?: it.workouts,
                workoutCached = workouts == null && it.workouts != null,
                unitsDisplay = units ?: it.unitsDisplay,
                water = water ?: it.water,
                weight = weight ?: it.weight,
                recipes = recipes ?: it.recipes,
                recents = recents ?: it.recents,
                loading = false,
                stale = staleDay || (offline && it.hasContent),
                savedAt = savedAt ?: it.savedAt,
                status = when {
                    staleDay || (offline && it.hasContent) -> staleness(it.savedAt)
                    !offline && missing.isNotEmpty() -> "Partly offline: " + missing.joinToString(", ")
                    else -> null
                },
                error = if (offline && !it.hasContent) "No data — check the server and network" else null,
            )
        }
    }

    private suspend fun <T : Any> attempt(block: suspend () -> T): T? =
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

    fun logWeight(kg: Double, draftDisplay: UnitsDisplay): Job = write("Could not log weight") { date ->
        val logged = client.logWeight(date, kg)
        refresh()
        "Logged " + draftDisplay.weight(logged.kg)
    }

    fun setUnitsDisplay(display: UnitsDisplay): Job? = synchronized(lock) {
        val current = state.value
        if (stopped || current.savingUnits || current.unitsDisplay == display) return null
        mutable.value = current.copy(savingUnits = true, error = null, notice = null)
        scope.launch {
            try {
                unitsLock.withLock {
                    val confirmed = client.setUnitsDisplay(display)
                    check(confirmed == display)
                    cache?.save(ReadCache.UNITS_ROUTE, UnitsDisplay.serializer(), confirmed)
                    publishCurrent { it.copy(unitsDisplay = confirmed, notice = "${confirmed.label} saved") }
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (_: Exception) {
                publishCurrent { it.copy(error = "Could not confirm units change") }
            } finally {
                publishCurrent { it.copy(savingUnits = false) }
            }
        }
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
                publishCurrent { it.copy(notice = notice) }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                publishCurrent {
                    it.copy(notice = null, error = error.message ?: failure)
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