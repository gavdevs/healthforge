package com.loosewire.healthforge

import java.net.URLEncoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive

/** The two tRPC wire rules the client depends on, kept testable in isolation. */
object TrpcProtocol {
    private val json = Json { ignoreUnknownKeys = true }

    /** `/trpc/<procedure>?input=<url-encoded json>`; no input means no query. */
    fun queryPath(procedure: String, input: String?): String {
        val path = "/trpc/$procedure"
        if (input == null) return path
        return "$path?input=" + URLEncoder.encode(input, "UTF-8").replace("+", "%20")
    }

    /** Unwrap tRPC's HTTP envelope: `error.message` on failure, else `result.data`. */
    fun resultData(body: String): JsonElement {
        val envelope = json.parseToJsonElement(body) as? JsonObject
            ?: error("HealthForge returned an invalid response.")
        val failure = envelope["error"] as? JsonObject
        if (failure != null) {
            val raw = (failure["message"] as? JsonPrimitive)?.contentOrNull
                ?: (failure["data"] as? JsonPrimitive)?.contentOrNull
            error(summariseError(raw ?: "HealthForge request failed."))
        }
        val result = envelope["result"] as? JsonObject
            ?: error("HealthForge returned no result.")
        return result["data"] ?: error("HealthForge returned no result data.")
    }

    /**
     * tRPC serialises zod issues as a JSON array inside the message text. The
     * phone shows one line: use the first issue's message, else the first line.
     */
    fun summariseError(message: String): String {
        val trimmed = message.trim()
        if (!trimmed.startsWith("[")) return trimmed
        val issues = runCatching { json.parseToJsonElement(trimmed) as JsonArray }.getOrNull()
            ?: return trimmed.lineSequence().first()
        val first = issues.firstOrNull() as? JsonObject
        val text = (first?.get("message") as? JsonPrimitive)?.contentOrNull
        return text ?: trimmed.lineSequence().first()
    }

    /** Compact human number: 1480.0 -> "1480", 79.94 -> "79.9". */
    fun number(value: Double, decimals: Int = 0): String {
        if (!value.isFinite()) return "0"
        val text = if (decimals <= 0) {
            Math.round(value).toString()
        } else {
            String.format(java.util.Locale.ROOT, "%.${decimals}f", value)
        }
        return text
    }

    /** Seconds-since epoch millis -> "just now" / "4 min ago" / "2 h ago". */
    fun ago(savedAtMs: Long, nowMs: Long): String {
        val seconds = ((nowMs - savedAtMs) / 1000).coerceAtLeast(0)
        return when {
            seconds < 60 -> "just now"
            seconds < 3600 -> "${seconds / 60} min ago"
            seconds < 86_400 -> "${seconds / 3600} h ago"
            else -> "${seconds / 86_400} d ago"
        }
    }
}
