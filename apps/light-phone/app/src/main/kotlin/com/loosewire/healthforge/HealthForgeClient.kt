package com.loosewire.healthforge

import io.ktor.client.HttpClient
import io.ktor.client.engine.okhttp.OkHttp
import io.ktor.client.plugins.HttpTimeout
import io.ktor.client.request.get
import io.ktor.client.request.post
import io.ktor.client.request.setBody
import io.ktor.client.statement.bodyAsText
import io.ktor.http.ContentType
import io.ktor.http.contentType
import java.net.URI
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.decodeFromJsonElement
import kotlinx.serialization.json.encodeToJsonElement
import kotlinx.serialization.json.put

/**
 * The server answered and refused: any HTTP status outside 2xx. Distinct from a
 * transport failure on purpose — a refusal is a fact about the write, silence is
 * only the absence of an answer.
 */
class HealthForgeHttpException(val status: Int, message: String?) :
    IllegalStateException(message ?: "HealthForge HTTP $status")

/**
 * A server origin, validated to be nothing more than http(s)://host[:port].
 *
 * It is deliberately strict: the origin is persisted and every request is built
 * from it, so a stray path, query or embedded credential must never slip in.
 */
fun normalizeServerUrl(value: String): String {
    val uri = try {
        URI(value.trim())
    } catch (_: java.net.URISyntaxException) {
        throw IllegalArgumentException("Enter an http:// or https:// server origin.")
    }
    require(uri.scheme == "http" || uri.scheme == "https") {
        "Enter an http:// or https:// server origin."
    }
    require(!uri.host.isNullOrBlank()) { "Enter an http:// or https:// server origin." }
    require(uri.rawUserInfo == null && uri.rawQuery == null && uri.rawFragment == null) {
        "Server URL must not contain credentials, a query or a fragment."
    }
    require(uri.path.isNullOrEmpty() || uri.path == "/") {
        "Enter the server origin, without /trpc or another path."
    }
    return uri.toString().trimEnd('/')
}

/**
 * The tRPC client. Reads are GETs so a retry is always safe; every write is a
 * POST whose input is explicit — nothing here retries a mutation.
 */
class HealthForgeClient(baseUrl: String) : AutoCloseable {
    private val base = normalizeServerUrl(baseUrl)
    private val json = Json { ignoreUnknownKeys = true }
    private val http = HttpClient(OkHttp) {
        expectSuccess = false
        // Retry on connection failure is ON: OkHttp only replays a request whose
        // body was never written, so a mutation is still never sent twice — but a
        // read on a pooled keep-alive connection the server has already closed
        // (the tRPC server's Keep-Alive is 5 s) is transparently re-issued instead
        // of surfacing as "unexpected end of stream".
        engine { config { retryOnConnectionFailure(true) } }
        install(HttpTimeout) {
            connectTimeoutMillis = 8_000
            requestTimeoutMillis = 15_000
            socketTimeoutMillis = 15_000
        }
    }

    // ---- reads ----

    suspend fun day(date: String): DiaryDay = decode(query("diary.getDay", buildJsonObject {
        put("date", date)
    }))

    suspend fun coverage(date: String): CoverageDay = decode(query("coverage.day", buildJsonObject {
        put("date", date)
    }))

    suspend fun activePlan(): NutritionPlan? {
        val data = query("plans.active")
        val plans = decode<PlansActive>(data)
        return plans.plan
    }

    suspend fun workouts(): WorkoutView = decode(query("workouts.active", buildJsonObject {
        put("allSessions", true)
    }))

    suspend fun water(date: String): DayWater = decode(query("trackers.waterDay", buildJsonObject {
        put("date", date)
    }))

    suspend fun weightSeries(days: Int = 30): WeightSeries =
        decode(query("weight.series", buildJsonObject { put("days", days) }))

    suspend fun unitsDisplay(): UnitsDisplay = decode(query("settings.getUnitsDisplay"))

    suspend fun setUnitsDisplay(display: UnitsDisplay): UnitsDisplay =
        decode(mutate("settings.setUnitsDisplay", buildJsonObject {
            put("display", json.encodeToJsonElement(UnitsDisplay.serializer(), display))
        }))

    suspend fun searchLocal(query: String): List<FoodCard> {
        if (query.isBlank()) return emptyList()
        return decode<LocalSearch>(query("foods.searchLocal", buildJsonObject {
            put("query", query.trim())
        })).results
    }

    suspend fun searchLive(query: String): List<LiveSourceBlock> {
        if (query.isBlank()) return emptyList()
        return decode(query("foods.searchLive", buildJsonObject { put("query", query.trim()) }))
    }

    suspend fun recents(limit: Int = 12): List<FoodCard> =
        decode(query("foods.recents", buildJsonObject { put("limit", limit) }))

    suspend fun recipes(): List<RecipeCard> = decode<RecipeList>(query("recipes.list")).recipes

    /**
     * One barcode → one best food. The chain order is the server's business
     * (cache first, then its live sources); the phone only reads `via` to
     * say where the answer came from. A miss comes back as `found = false` with
     * a note, not as a thrown error.
     */
    suspend fun lookupBarcode(barcode: String): BarcodeResolution =
        decode(query("foods.lookupBarcode", buildJsonObject { put("barcode", barcode) }))

    // ---- writes ----

    /** cache-on-selection: the authoritative food row the diary can log. */
    suspend fun selectFood(source: String, sourceRef: String): FoodCard =
        decode(mutate("foods.select", buildJsonObject {
            put("source", source)
            put("sourceRef", sourceRef)
        }))

    /**
     * A food typed off a label — the barcode chain's honest next move when no
     * source carries the product. The server owns provenance (`user`) and the
     * derived nutrient count; the phone sends only what the label says.
     */
    suspend fun createCustomFood(
        name: String,
        brand: String?,
        kcal: Double?,
        proteinG: Double?,
        carbsG: Double?,
        fatG: Double?,
    ): FoodCard = decode(
        mutate("foods.createCustom", buildJsonObject {
            put("name", name)
            if (!brand.isNullOrBlank()) put("brand", brand)
            put("per100g", buildJsonObject {
                kcal?.let { put("kcal", it) }
                proteinG?.let { put("proteinG", it) }
                carbsG?.let { put("carbsG", it) }
                fatG?.let { put("fatG", it) }
            })
        }),
    )

    suspend fun logFood(date: String, mealType: String, foodId: Int, grams: Double): JsonElement =
        mutate("diary.logFood", buildJsonObject {
            put("date", date)
            put("mealType", mealType)
            put("foodId", foodId)
            put("quantity", buildJsonObject {
                put("kind", "grams")
                put("grams", grams)
            })
        })

    suspend fun logWater(ml: Int, date: String? = null): WaterEntry =
        decode(mutate("trackers.waterLog", buildJsonObject {
            if (date != null) put("date", date)
            put("ml", ml)
        }))

    suspend fun logWeight(date: String, kg: Double): WeightEntry =
        decode(mutate("weight.log", buildJsonObject {
            put("date", date)
            put("kg", kg)
        }))

    internal suspend fun saveWorkoutReps(key: WorkoutKey, draft: WorkoutDraft): WorkoutLog =
        decode(mutate("workouts.log", buildJsonObject {
            put("planId", key.planId)
            put("weekIndex", key.weekIndex)
            put("sessionIndex", key.sessionIndex)
            put("date", draft.date)
            put("repsEdits", json.encodeToJsonElement(ListSerializer(RepsEdit.serializer()), draft.edits))
        }))

    /**
     * Local engagement instrumentation (engagement delta). One POST, never
     * retried; failures are swallowed because an instrumentation failure must
     * never break the logging it observes. `door` is only ever sent with
     * `door_chosen`; absent seconds stays absent rather than becoming 0.
     */
    suspend fun recordEngagement(
        device: String = "lp3",
        kind: String,
        at: Long,
        door: String? = null,
        secondsToFirstSet: Long? = null,
        setsPlanned: Int? = null,
        setsCompleted: Int? = null,
    ): Boolean = runCatching {
        mutate("engagement.record", buildJsonObject {
            put("device", device)
            put("at", at)
            put("kind", kind)
            if (door != null) put("door", door)
            when {
                secondsToFirstSet != null -> put("secondsToFirstSet", secondsToFirstSet)
                // an unmeasured set posts null explicitly (never 0); other
                // kinds simply do not carry the field
                kind == "set_logged" -> put("secondsToFirstSet", JsonNull)
            }
            if (setsPlanned != null) put("setsPlanned", setsPlanned)
            if (setsCompleted != null) put("setsCompleted", setsCompleted)
        })
        true
    }.getOrDefault(false)

    // ---- transport ----

    internal suspend fun query(procedure: String, input: JsonObject? = null): JsonElement {
        val response = http.get(base + TrpcProtocol.queryPath(procedure, input?.toString()))
        return answered(response.status.value, response.bodyAsText())
    }

    internal suspend fun mutate(procedure: String, input: JsonObject): JsonElement {
        val response = http.post("$base/trpc/$procedure") {
            contentType(ContentType.Application.Json)
            setBody(input.toString())
        }
        return answered(response.status.value, response.bodyAsText())
    }

    /**
     * A refusal is an answer: any status outside 2xx raises
     * [HealthForgeHttpException], carrying the server's own message when the
     * body has one. Silence — a refused connection, a timeout, a DNS failure —
     * stays whatever the transport threw, because the two facts differ: the
     * phone did not lose the write, but the server has not said no.
     */
    private fun answered(status: Int, body: String): JsonElement {
        if (status !in 200..299) {
            throw HealthForgeHttpException(status, TrpcProtocol.failureMessage(body))
        }
        return TrpcProtocol.resultData(body)
    }

    private inline fun <reified T> decode(element: JsonElement): T {
        if (element is JsonNull) error("HealthForge returned no data.")
        return json.decodeFromJsonElement(element)
    }

    override fun close() {
        http.close()
    }
}