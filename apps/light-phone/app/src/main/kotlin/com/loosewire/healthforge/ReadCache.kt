package com.loosewire.healthforge

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.MutablePreferences
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.edit
import androidx.datastore.preferences.core.stringPreferencesKey
import java.security.MessageDigest
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.flow.first
import kotlinx.serialization.KSerializer
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/** A confirmed read restored from the persisted cache, with when it was saved. */
data class CachedRead<T>(val value: T, val savedAt: Long)

/**
 * Bounded, server-scoped read cache over Android DataStore.
 *
 * The server origin and route are part of every key and every envelope, so
 * pointing the app at another server can never surface the previous one's data.
 * Entries carry a schema marker; corrupt, oversized or incompatible values
 * decode to null and are simply replaced by the next successful read.
 */
class ReadCache(
    private val dataStore: DataStore<Preferences>,
    serverUrl: String,
    private val now: () -> Long = System::currentTimeMillis,
) {
    private val server = normalizeServerUrl(serverUrl)
    private val json = Json { ignoreUnknownKeys = true }

    suspend fun <T> save(route: String, serializer: KSerializer<T>, value: T) {
        try {
            val raw = json.encodeToString(
                CachedEnvelope.serializer(serializer),
                CachedEnvelope(SCHEMA_VERSION, server, route, now(), value),
            )
            if (raw.length > MAX_ENTRY_CHARS) {
                remove(route)
                return
            }
            val key = keyFor(route)
            dataStore.edit { preferences ->
                preferences[key] = raw
                evict(preferences, key)
            }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // A cache write is best effort: the network read already succeeded.
        }
    }

    suspend fun <T> read(route: String, serializer: KSerializer<T>): CachedRead<T>? {
        return try {
            val raw = dataStore.data.first()[keyFor(route)] ?: return null
            if (raw.length > MAX_ENTRY_CHARS) return null
            val envelope = json.decodeFromString(CachedEnvelope.serializer(serializer), raw)
            if (envelope.schema != SCHEMA_VERSION ||
                envelope.server != server ||
                envelope.route != route
            ) return null
            CachedRead(envelope.value, envelope.savedAt)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            null
        }
    }

    suspend fun remove(route: String) {
        try {
            dataStore.edit { it.remove(keyFor(route)) }
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (_: Exception) {
            // Ignore storage failures; the next successful read replaces it.
        }
    }

    private fun evict(preferences: MutablePreferences, keep: Preferences.Key<String>) {
        val entries = mutableListOf<StoredEntry>()
        preferences.asMap().forEach { (key, value) ->
            if (key.name.startsWith(KEY_PREFIX) && value is String) {
                @Suppress("UNCHECKED_CAST")
                val typed = key as Preferences.Key<String>
                entries += StoredEntry(typed, value, savedAtOf(value))
            }
        }
        var count = entries.size
        var chars = entries.sumOf { it.raw.length }
        val candidates = entries
            .filter { it.key != keep }
            .sortedWith(compareBy<StoredEntry> { it.savedAt }.thenBy { it.key.name })
            .toMutableList()
        while ((count > MAX_ENTRIES || chars > MAX_TOTAL_CHARS) && candidates.isNotEmpty()) {
            val victim = candidates.removeAt(0)
            preferences.remove(victim.key)
            count--
            chars -= victim.raw.length
        }
    }

    private fun savedAtOf(raw: String): Long =
        runCatching {
            json.parseToJsonElement(raw).jsonObject["savedAt"]?.jsonPrimitive?.longOrNull
        }.getOrNull() ?: Long.MIN_VALUE

    private fun keyFor(route: String): Preferences.Key<String> =
        stringPreferencesKey(KEY_PREFIX + hash("$server\n$route"))

    private fun hash(value: String): String {
        val digest = MessageDigest.getInstance("SHA-256").digest(value.toByteArray(Charsets.UTF_8))
        val out = StringBuilder(32)
        for (index in 0 until 16) {
            val byte = digest[index].toInt() and 0xff
            out.append(HEX[byte ushr 4]).append(HEX[byte and 0x0f])
        }
        return out.toString()
    }

    private data class StoredEntry(
        val key: Preferences.Key<String>,
        val raw: String,
        val savedAt: Long,
    )

    companion object {
        const val SCHEMA_VERSION = 1
        private const val KEY_PREFIX = "healthforge_read_cache:"
        private const val MAX_ENTRIES = 64
        private const val MAX_TOTAL_CHARS = 256_000
        private const val MAX_ENTRY_CHARS = 128_000
        private const val HEX = "0123456789abcdef"

        fun todayRoute(date: String): String = "today:$date"
        const val RECIPES_ROUTE = "recipes"
        const val RECENTS_ROUTE = "recents"
        const val UNITS_ROUTE = "settings.getUnitsDisplay"
        const val WEIGHT_ROUTE = "weight.series"
        const val WORKOUT_ROUTE = "workout"

        fun localSearchRoute(query: String): String = "local:${query.trim().lowercase()}"

        val recipeListSerializer = ListSerializer(RecipeCard.serializer())
        val foodListSerializer = ListSerializer(FoodCard.serializer())
        val todaySerializer = TodaySnapshot.serializer()
        val planSerializer = NutritionPlan.serializer()
        val workoutSerializer = WorkoutView.serializer()
        val waterSerializer = DayWater.serializer()
        val weightSerializer = WeightSeries.serializer()
        val daySerializer = DiaryDay.serializer()
    }
}

@Serializable
private data class CachedEnvelope<T>(
    val schema: Int,
    val server: String,
    val route: String,
    val savedAt: Long,
    val value: T,
)

/** What the Today screen renders: one cache entry per day, all parts together. */
@Serializable
data class TodaySnapshot(
    val day: DiaryDay,
    val plan: NutritionPlan? = null,
    val workouts: WorkoutView? = null,
    val water: DayWater? = null,
    val weight: WeightSeries? = null,
    /** which parts failed on the fetch that produced this snapshot */
    val missing: List<String> = emptyList(),
    val coverage: CoverageDay? = null,
)
