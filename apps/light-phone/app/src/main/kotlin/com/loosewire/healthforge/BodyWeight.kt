package com.loosewire.healthforge

import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable

internal const val KG_PER_LB = 0.45359237
private const val MIN_KG = 20.0
private const val MAX_KG = 400.0

@Serializable
enum class UnitsDisplay(val label: String, val weightUnit: String) {
    @SerialName("us") Imperial("Imperial", "lb"),
    @SerialName("metric") Metric("Metric", "kg");

    private fun displayValue(kg: Double): Double = if (this == Imperial) kg / KG_PER_LB else kg

    fun number(kg: Double, decimals: Int = 1): String = TrpcProtocol.number(displayValue(kg), decimals)
    fun weight(kg: Double): String = "${number(kg)} $weightUnit"
    fun weeklyRate(kgPerWeek: Double): String = "${if (kgPerWeek > 0) "+" else ""}${number(kgPerWeek, 2)} $weightUnit/week"

    internal fun parseWeight(text: String): Double? {
        val value = text.trim().replace(',', '.').toDoubleOrNull() ?: return null
        val kg = if (this == Imperial) value * KG_PER_LB else value
        return kg.takeIf { it in MIN_KG..MAX_KG }
    }

    internal val invalidWeight: String
        get() = if (this == Imperial) {
            "Expected ≈${number(MIN_KG, 3)}–${number(MAX_KG, 3)} lb"
        } else {
            "Expected ${number(MIN_KG, 0)}–${number(MAX_KG, 0)} kg"
        }
}

/** The unit and the exact initial measurement belong to this draft, not to live settings. */
internal class WeightDraft(val display: UnitsDisplay, private val initialKg: Double?) {
    val initial = initialKg?.let { display.number(it) }.orEmpty()

    fun parse(text: String): Double? =
        if (initialKg != null && text.trim().replace(',', '.') == initial) initialKg else display.parseWeight(text)
}
