package com.loosewire.healthforge

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

@Serializable
enum class DisplayUnits(val mass: String, val force: String) {
    @SerialName("us") IMPERIAL("lb", "lbf"),
    @SerialName("metric") METRIC("kg", "kgf");

    fun fromKg(kg: Double): Double = if (this == IMPERIAL) kg / KG_PER_LB else kg

    /** Coach prescriptions are free text. Convert explicit loads, not reps, RPE or setup numbers. */
    fun workoutText(text: String): String = load.replace(text) { match ->
        val (first, separator, last, originalUnit) = match.destructured
        val unit = originalUnit.lowercase().removeSuffix("s")
        val target = if (unit.endsWith('f')) force else mass
        if (unit == target) return@replace match.value
        fun convert(value: String): String {
            val load = value.toDouble()
            return TrpcProtocol.number(if (this == IMPERIAL) fromKg(load) else load * KG_PER_LB, 2)
                .trimEnd('0').trimEnd('.')
        }
        val range = if (last.isEmpty()) "" else separator + convert(last)
        "${convert(first)}$range $target"
    }

    companion object {
        private const val KG_PER_LB = 0.45359237
        private const val NUMBER = "(?:\\d+(?:\\.\\d+)?|\\.\\d+)"
        private val load = Regex(
            "(?<![\\d.,])($NUMBER)(?:(\\s*[-–—/]\\s*|\\s+to\\s+)($NUMBER))?\\s*(kgf?|lbf|lbs?)\\b",
            RegexOption.IGNORE_CASE,
        )
    }
}
