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

/** One row the phone can log: a cached food (id) or a live hit (source+ref). */
data class FoodHit(
    val name: String,
    val brand: String? = null,
    val kcalPer100: Double? = null,
    val proteinPer100: Double? = null,
    val carbsPer100: Double? = null,
    val fatPer100: Double? = null,
    val provenance: String = "user",
    val foodId: Int? = null,
    val source: String = "",
    val sourceRef: String = "",
) {
    val detail: String
        get() {
            val parts = mutableListOf<String>()
            kcalPer100?.let { parts += kcalText(it) + " kcal/100 g" }
            parts += provenance
            if (foodId == null) parts += "not cached"
            return parts.joinToString(" · ")
        }
}

/**
 * A cached server row as the grams screen takes it. Every path (search, recents,
 * a scan, a custom food typed off a label) turns a [FoodCard] into a [FoodHit]
 * here, so the grams screen never learns where the row came from.
 */
internal fun foodHitOf(card: FoodCard) = FoodHit(
    name = card.name,
    brand = card.brand,
    kcalPer100 = card.per100g.kcal,
    proteinPer100 = card.per100g.proteinG,
    carbsPer100 = card.per100g.carbsG,
    fatPer100 = card.per100g.fatG,
    provenance = card.provenance,
    foodId = card.id,
    source = card.source,
    sourceRef = card.sourceRef.orEmpty(),
)

data class SearchState(
    val query: String = "",
    val hits: List<FoodHit> = emptyList(),
    val loading: Boolean = false,
    val note: String? = null,
    val stale: Boolean = false,
)

/**
 * The daily driver's search: the server's local index first (instant, and the
 * only thing that works with no network once cached), then the live sources
 * merged behind it. A source that fails is reported, not thrown.
 */
class FoodSearchStore(
    private val client: HealthForgeClient,
    private val scope: CoroutineScope,
    private val cache: ReadCache? = null,
) {
    private val mutable = MutableStateFlow(SearchState())
    val state: StateFlow<SearchState> = mutable.asStateFlow()
    private var request: Job? = null
    private var generation = 0L

    fun search(query: String): Job? {
        val trimmed = query.trim()
        request?.cancel()
        if (trimmed.isEmpty()) {
            mutable.value = SearchState()
            return null
        }
        val token = ++generation
        mutable.value = SearchState(query = trimmed, loading = true)
        return scope.launch {
            val localResult = runCatching { client.searchLocal(trimmed) }
            val local = localResult.getOrNull()
            val localNote = localResult.exceptionOrNull()
                ?.let { "Local index: " + (it.message ?: "unreachable") }
            if (local != null) {
                cache?.save(ReadCache.localSearchRoute(trimmed), ReadCache.foodListSerializer, local)
            }
            val cached = if (local == null) {
                cache?.read(ReadCache.localSearchRoute(trimmed), ReadCache.foodListSerializer)?.value
            } else null
            publish(token) {
                it.copy(
                    hits = (local ?: cached ?: emptyList()).map(::localHit),
                    loading = true,
                    stale = local == null && cached != null,
                    note = localNote,
                )
            }

            val blocks = runCatching { client.searchLive(trimmed) }.getOrNull()
            if (blocks == null) {
                publish(token) {
                    it.copy(
                        loading = false,
                        note = listOfNotNull(
                            localNote,
                            if (it.hits.isEmpty()) "No network and no cached match"
                            else "Live sources unreachable — cached match only",
                        ).joinToString(" · "),
                        stale = true,
                    )
                }
                return@launch
            }
            val seen = (local ?: cached ?: emptyList())
                .map { it.source to it.sourceRef }
                .toSet()
            val liveHits = blocks
                .filter { it.available }
                .flatMap { block -> block.results.map(::liveHit) }
                .filter { (it.source to it.sourceRef) !in seen }
            val unavailable = blocks.filter { !it.available }.map { it.source.uppercase() }
            publish(token) {
                it.copy(
                    hits = it.hits + liveHits,
                    loading = false,
                    note = listOfNotNull(
                        localNote,
                        unavailable.takeIf { it.isNotEmpty() }?.joinToString(" and ")?.plus(" unavailable"),
                    ).joinToString(" · ").ifEmpty { null },
                )
            }
        }
    }

    fun clear() {
        request?.cancel()
        generation++
        mutable.value = SearchState()
    }

    /** Cache-on-selection: the server writes the picked food and hands back its row. */
    suspend fun resolve(hit: FoodHit): FoodCard? {
        hit.foodId?.let { id -> return FoodCard(id = id, name = hit.name, source = hit.source, sourceRef = hit.sourceRef) }
        if (hit.source.isEmpty() || hit.sourceRef.isEmpty()) return null
        return client.selectFood(hit.source, hit.sourceRef)
    }

    private fun localHit(card: FoodCard) = foodHitOf(card)

    private fun liveHit(food: LiveFood) = FoodHit(
        name = food.name,
        brand = food.brand,
        kcalPer100 = food.per100g.kcal,
        proteinPer100 = food.per100g.proteinG,
        carbsPer100 = food.per100g.carbsG,
        fatPer100 = food.per100g.fatG,
        provenance = food.provenance,
        foodId = null,
        source = food.source,
        sourceRef = food.sourceRef,
    )

    private fun publish(token: Long, update: (SearchState) -> SearchState) {
        if (generation == token) mutable.value = update(mutable.value)
    }
}