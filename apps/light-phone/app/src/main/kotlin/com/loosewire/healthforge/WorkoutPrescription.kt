package com.loosewire.healthforge

private const val NUMBER = "(?:\\d+(?:\\.\\d+)?|\\.\\d+)"
private val prescriptionLoad = Regex(
    "(?<![\\d.,])($NUMBER)(?:(\\s*[-–—/]\\s*|\\s+to\\s+)($NUMBER))?\\s*(kgf?|lbf|lbs?)\\b",
    RegexOption.IGNORE_CASE,
)

/** Convert explicit loads, not reps, RPE, or setup numbers. Never guess the user's units. */
internal fun UnitsDisplay?.workoutText(text: String): String = prescriptionLoad.replace(text) { match ->
    if (this == null) return@replace "load hidden until units are known"
    val (first, separator, last, originalUnit) = match.destructured
    val unit = originalUnit.lowercase().removeSuffix("s")
    val target = if (unit.endsWith('f')) "${weightUnit}f" else weightUnit
    if (unit == target) return@replace match.value
    fun convert(value: String): String {
        val load = value.toDouble()
        val canonical = if (unit.startsWith("lb")) load * KG_PER_LB else load
        return number(canonical, 2).trimEnd('0').trimEnd('.')
    }
    val range = if (last.isEmpty()) "" else separator + convert(last)
    "${convert(first)}$range $target"
}
