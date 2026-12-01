package com.loosewire.healthforge

import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale

/** The device-local day key, the same convention the server stores. */
internal fun todayDateKey(): String = LocalDate.now().toString()

internal fun nowMs(): Long = System.currentTimeMillis()

/** Epoch millis -> a device-local day key. */
internal fun dateKeyOf(epochMs: Long): String =
    Instant.ofEpochMilli(epochMs).atZone(ZoneId.systemDefault()).toLocalDate().toString()

/** The meal a log most likely belongs to at this hour. */
internal fun defaultMealType(hour: Int = java.time.LocalTime.now().hour): String = when {
    hour < 11 -> "breakfast"
    hour < 15 -> "lunch"
    hour < 21 -> "dinner"
    else -> "snack"
}

internal val MEAL_TYPES = listOf("breakfast", "lunch", "dinner", "snack")

internal fun mealLabel(mealType: String): String = when (mealType) {
    "breakfast" -> "Breakfast"
    "lunch" -> "Lunch"
    "dinner" -> "Dinner"
    "snack" -> "Snack"
    else -> mealType.replaceFirstChar { it.uppercase() }
}

/** 1250.0 -> "1.25 L", 750.0 -> "750 ml" — the unit follows the magnitude. */
internal fun volumeText(ml: Double): String {
    if (ml < 1000) return TrpcProtocol.number(ml) + " ml"
    val litres = mLitres(ml)
    return litres + " L"
}

internal fun mLitres(ml: Double): String {
    val text = String.format(Locale.ROOT, "%.2f", ml / 1000.0).trimEnd('0')
    return text.trimEnd('.')
}

/** "1 480" style thousands for kcal, plain otherwise. */
internal fun kcalText(value: Double): String {
    val rounded = Math.round(value).toString()
    if (rounded.length <= 3) return rounded
    return rounded.reversed().chunked(3).joinToString(" ").reversed()
}
