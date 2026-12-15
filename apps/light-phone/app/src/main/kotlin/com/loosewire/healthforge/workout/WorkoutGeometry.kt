package com.loosewire.healthforge.workout

import com.loosewire.healthforge.TrpcProtocol
import java.util.Locale
import kotlin.math.roundToInt
import kotlin.math.roundToLong

/**
 * The ROW-SPEC, as arithmetic (docs/plans/workouts-rebuild.md §7).
 *
 * Everything a screen renders that can be decided without a device lives here,
 * because these are the values the tests can hold: row heights in whole grid
 * units, the honest-duration rule, the estimate line's three states, and the
 * wording of a stack or an attachment list. A number never appears without its
 * unit, a missing value is an em dash and never a zero, and a model output is
 * always prefixed `est.`.
 */

/** single-line row: 2 u */
internal const val ROW_UNITS = 2

/** a row carrying its 18 dp metadata line: 3 u */
internal const val ROW_TWO_LINE_UNITS = 3

/** the commit/primary row: 4 u */
internal const val COMMIT_UNITS = 4

/** the pinned status line: 2 u, outside the scroll pane */
internal const val STATUS_UNITS = 2

/** The three row heights are the only ones the phone has. */
internal fun rowUnits(lines: Int): Int = if (lines <= 1) ROW_UNITS else ROW_TWO_LINE_UNITS

// ---- durations (§5.4) ----

/**
 * The honest-duration rule: measured when the owner has three recorded sessions
 * of that kind, estimated from the prescription otherwise, an em dash when there
 * is nothing to defend. Never a bare number, never a zero.
 */
internal fun doorDuration(door: WorkoutDoorView): String {
    val minutes = door.durationMin ?: return "—"
    val text = minutesText(minutes) + " min"
    return if (door.durationBasis == "estimated") "est. $text" else text
}

internal fun minutesText(minutes: Double): String {
    val whole = minutes.roundToInt()
    return when {
        minutes == whole.toDouble() -> whole.toString()
        else -> String.format(Locale.ROOT, "%.1f", minutes).trimEnd('0').trimEnd('.')
    }
}

/** `<n> min left` measured, `est. <n> min left` below three, nothing to defend otherwise. */
internal fun timeLeftLine(
    history: List<WorkoutSessionTreeView>,
    title: String,
    setsTotal: Int,
): String? {
    val measured = history
        .asSequence()
        .filter { it.title == title }
        .mapNotNull { it.durationMin }
        .take(10)
        .toList()
    medianMinutes(measured)?.let { return "$it min left" }
    val estimate = estimatedSessionMinutes(setsTotal) ?: return null
    return "est. $estimate min left"
}

/** Median of the last 10, and null below three: the honest-duration rule's n = 3. */
internal fun medianMinutes(values: List<Double>): Int? {
    if (values.size < 3) return null
    val sorted = values.sorted()
    val middle = sorted.size / 2
    return if (sorted.size % 2 == 1) {
        sorted[middle].roundToInt()
    } else {
        ((sorted[middle - 1] + sorted[middle]) / 2.0).roundToInt()
    }
}

/** sets × 2.5 min, rounded to the nearest 5, floored at 5. Null with no prescription. */
internal fun estimatedSessionMinutes(sets: Int?): Int? {
    if (sets == null || sets <= 0) return null
    return maxOf(5, (sets * 2.5 / 5.0).roundToInt() * 5)
}

// ---- the clock (§5.2) ----

/**
 * A real clock, `mm:ss`, clamped at zero: an unsynced device with a start in the
 * future reads `0:00` rather than a negative span, and there is always a colon,
 * so the value is never a bare number.
 */
internal fun elapsedLine(startedAtMs: Long?, nowMs: Long): String {
    val start = startedAtMs ?: return "0:00"
    val seconds = ((nowMs - start) / 1000).coerceAtLeast(0)
    return clockSpan(seconds)
}

internal fun clockSpan(seconds: Long): String {
    val safe = seconds.coerceAtLeast(0)
    return String.format(Locale.ROOT, "%d:%02d", safe / 60, safe % 60)
}

/** `1:12` — the rest block's remaining span. */
internal fun restSpan(seconds: Int): String = clockSpan(seconds.toLong().coerceAtLeast(0))

/**
 * §6's offline line: what the phone is holding. Queued writes are named first —
 * they are the work that has not left; with none, the age of the read that is on
 * screen. Null when there is no cached tree to describe.
 */
internal fun offlineLine(queued: Int, savedAtMs: Long?, nowMs: Long): String? = when {
    queued > 0 -> "offline · $queued ${if (queued == 1) "set" else "sets"} kept here"
    savedAtMs != null -> "offline · ${TrpcProtocol.ago(savedAtMs, nowMs)} read"
    else -> null
}

/** `Rest 1:12 · next: set 3, 8 reps` — the next set, named rather than counted abstractly. */
internal fun restLine(remainingSeconds: Int, next: WorkoutNextSet?, session: WorkoutSessionTreeView): String {
    val base = "Rest ${restSpan(remainingSeconds)}"
    val nextSet = next ?: return base
    val reps = session.setAt(nextSet.exercisePosition, nextSet.setPosition)?.reps
        ?: repsFromTarget(session.exercises.firstOrNull { it.position == nextSet.exercisePosition }?.targetReps)
    val setNumber = nextSet.setPosition + 1
    return if (reps != null) {
        "$base · next: set $setNumber, $reps reps"
    } else {
        "$base · next: set $setNumber"
    }
}

/** The first whole number in a prescription's reps expression ("8–12" → 8). */
internal fun repsFromTarget(targetReps: String?): Int? {
    val match = Regex("\\d+").find(targetReps ?: return null) ?: return null
    return match.value.toIntOrNull()
}

// ---- the door order (§5.1) ----

/**
 * At most three doors, smallest first: the one-set door always leads, the
 * planned session follows, the finisher variant last. Ties keep the server's
 * order (a stable sort), so two doors of one kind read as the plan gave them.
 */
internal fun doorOrder(doors: List<WorkoutDoorView>): List<WorkoutDoorView> {
    val rank = mapOf("one-set" to 0, "planned" to 1, "finisher" to 2)
    return doors
        .sortedWith(
            compareBy<WorkoutDoorView> { rank[it.kind] ?: 3 }
                .thenBy { it.durationMin ?: Double.MAX_VALUE },
        )
        .take(3)
}

// ---- the estimate (§5.3) ----

/** One in·lbf in joules. */
internal const val JOULES_PER_IN_LBF = 0.1129848290276

/**
 * The estimate's own state: a whole model interval, or the one fact that is
 * missing. There is deliberately no fourth state that shows a number without a
 * basis.
 */
internal sealed interface Estimate {
    data class Value(val loLbf: Int, val hiLbf: Int, val joules: Int) : Estimate
    data object RomMissing : Estimate
    data object SpecMissing : Estimate
}

internal fun estimateOf(force: BandForceRead?, romIn: Double?): Estimate = when {
    force != null -> Estimate.Value(
        loLbf = force.stackForceBottomLbf.roundToInt(),
        hiLbf = force.stackForceTopLbf.roundToInt(),
        joules = (force.workTotalInLbf * JOULES_PER_IN_LBF).roundToInt(),
    )
    romIn == null -> Estimate.RomMissing
    else -> Estimate.SpecMissing
}

/**
 * `est. 21–35 lbf · 208 J`; `no estimate — ROM missing`; `no estimate — band
 * spec missing`. A remembered stroke says so — `· per 11.8 in stroke —
 * remembered` — so the number's basis is never silent.
 */
internal fun estimateLine(
    estimate: Estimate,
    rememberedRomIn: Double? = null,
    remembered: Boolean = false,
): String = when (estimate) {
    is Estimate.Value -> {
        val base = "est. ${estimate.loLbf}–${estimate.hiLbf} lbf · ${estimate.joules} J"
        if (remembered && rememberedRomIn != null && rememberedRomIn > 0) {
            "$base · per ${inchesText(rememberedRomIn)} in stroke — remembered"
        } else {
            base
        }
    }
    Estimate.RomMissing -> "no estimate — ROM missing"
    Estimate.SpecMissing -> "no estimate — band spec missing"
}

/** `11.8 in` — inches carry one decimal only when they need it. */
internal fun inchesText(inches: Double): String {
    val whole = inches.roundToInt()
    return if (Math.abs(inches - whole) < 0.0001) {
        whole.toString()
    } else {
        String.format(Locale.ROOT, "%.1f", inches)
    }
}

// ---- loads in words (§13) ----

/**
 * `White single`, `White + Yellow doubled` — the stack in the owner's words. The
 * doubling is the set's, not a band's, so one suffix describes the whole stack.
 */
internal fun bandSummary(labels: List<String>, doubled: Boolean): String {
    if (labels.isEmpty()) return "—"
    return labels.joinToString(" + ") + if (doubled) " doubled" else " single"
}

/**
 * The server's `bandSummary` is the equipment label, size and all — `White 38
 * in band single`. The row has no room for the length, and the length is not
 * what the set was: drop the `<n> in band` segment and keep the colour and the
 * doubling. A summary that carries no size is already short and passes through.
 */
internal fun shortBandSummary(summary: String): String {
    if (summary.isEmpty()) return summary
    val short = summary.replace(BAND_SIZE, " ").trim().replace(Regex(" {2,}"), " ")
    return short.ifEmpty { summary }
}

/** `<n> in band` — the equipment label's size phrase, and nothing else. */
private val BAND_SIZE = Regex("""\b\d+(?:\.\d+)?\s*(?:in|inch|inches)\b\.?(?:\s+band\b)?""")

/** `door_anchor` → `door anchor`: the reading form, never the token. */
internal fun attachmentWord(attachment: String, label: String?): String = when (attachment) {
    "other" -> label?.takeIf { it.isNotBlank() } ?: "other"
    else -> attachment.replace('_', ' ')
}

/** `bar + door anchor` — the ordered list, in reading order; an em dash when empty. */
internal fun attachmentSummary(attachments: List<Pair<String, String?>>): String {
    if (attachments.isEmpty()) return "—"
    return attachments.joinToString(" + ") { (attachment, label) -> attachmentWord(attachment, label) }
}

/** 1 kg → lb, the display conversion the phone owns. */
internal const val LB_PER_KG = 2.2046226218487757

internal fun lbFromKg(kg: Double): Double = kg * LB_PER_KG

/**
 * `45 lb`, `99.9 lb`, `13,514 lb`: at or above 100 lb the total is a whole
 * pound and carries its thousands separator, because a five-digit tonnage never
 * needed a tenth; below it a decimal still says something.
 */
internal fun poundText(lb: Double): String {
    val tenths = Math.round(lb * 10) / 10.0
    if (Math.abs(tenths) >= WHOLE_POUNDS_ABOVE) {
        return String.format(Locale.ROOT, "%,d lb", tenths.roundToLong())
    }
    val whole = tenths.roundToInt()
    val text = if (Math.abs(tenths - whole) < 0.0001) whole.toString()
    else String.format(Locale.ROOT, "%.1f", tenths)
    return "$text lb"
}

/** At and above this many pounds a decimal is noise: the total is a whole number. */
private const val WHOLE_POUNDS_ABOVE = 100.0

/**
 * One logged set's row on a single line: `8 reps · White single · 2 RIR · est.
 * 21–35 lbf`. Only what the set carries is printed; a null contributes nothing
 * rather than a zero. The history receipt uses this; the session row splits the
 * same two facts across two lines at 411 dp.
 */
internal fun setRowValue(
    reps: Int,
    bandSummary: String?,
    kg: Double?,
    rir: Double?,
    forceLoLbf: Double? = null,
    forceHiLbf: Double? = null,
): String {
    val label = setRowLabel(reps, bandSummary, kg)
    val meta = setRowMeta(rir, forceLoLbf, forceHiLbf)
    return if (meta == null) label else "$label · $meta"
}

/** `8 reps · White single` — the load in the row's own words, size dropped. */
internal fun setRowLabel(reps: Int, bandSummary: String?, kg: Double?): String {
    val load = when {
        bandSummary != null -> shortBandSummary(bandSummary)
        kg != null && kg > 0 -> poundText(lbFromKg(kg))
        kg != null -> "bodyweight"
        else -> null
    }
    return if (load == null) "$reps reps" else "$reps reps · $load"
}

/** `2 RIR · est. 21–35 lbf` — the second line; null when the set carries neither. */
internal fun setRowMeta(rir: Double?, forceLoLbf: Double?, forceHiLbf: Double?): String? {
    val parts = mutableListOf<String>()
    if (rir != null) parts += "${minutesText(rir)} RIR"
    if (forceLoLbf != null && forceHiLbf != null) {
        parts += "est. ${forceLoLbf.roundToInt()}–${forceHiLbf.roundToInt()} lbf"
    }
    return parts.joinToString(" · ").ifEmpty { null }
}

/** `target 8–12 · White single` — what the plan asked for the NEXT set. */
internal fun targetLine(exercise: WorkoutExerciseView): String? {
    val parts = mutableListOf<String>()
    exercise.targetReps?.let { parts += "target $it" }
    exercise.targetLoad?.let { parts += it }
    return parts.joinToString(" · ").ifEmpty { null }
}

/** The interval in lbf from the stored newtons, rounded to whole pounds. */
internal fun newtonsToLbf(newtons: Double): Double = newtons / 4.4482216152605

/** A session row's value: its work, else its tonnage, else an em dash. */
internal fun sessionWorkValue(session: WorkoutSessionTreeView): String {
    session.workJ?.let { return "est. ${it.roundToInt()} J" }
    session.tonnageKg?.let { if (it > 0) return poundText(lbFromKg(it)) }
    return "—"
}

/** `8 reps · White single · 2 RIR · est. 21–35 lbf` for a receipt row. */
internal fun receiptSetLine(set: WorkoutSetView): String = setRowValue(
    reps = set.reps ?: return "—",
    bandSummary = set.bandSummary,
    kg = set.kg,
    rir = set.rir,
    forceLoLbf = set.force?.loN?.let(::newtonsToLbf),
    forceHiLbf = set.force?.hiN?.let(::newtonsToLbf),
)

/** The calibration row for a session, from the server's own effort read. */
internal fun effortOf(ref: String, effort: Map<String, WorkoutEffortRow>): WorkoutEffortRow? =
    effort[ref]

/**
 * `Δ +0.8` — the server's signed calibration, one decimal; `Δ —` when the read
 * has no row or either half is missing. The phone does not compute this itself:
 * felt minus strength/10 is the server's arithmetic, and both surfaces print it.
 */
internal fun deltaText(delta: Double?): String {
    if (delta == null) return "Δ —"
    val magnitude = String.format(Locale.ROOT, "%.1f", kotlin.math.abs(delta))
    return when {
        delta > 0 -> "Δ +$magnitude"
        delta < 0 -> "Δ -$magnitude"
        else -> "Δ $magnitude"
    }
}

/** `32` — the modelled half on its own 0–100, one decimal only when it has one. */
internal fun strengthText(strength: Double?): String {
    if (strength == null) return "—"
    val rounded = Math.round(strength * 10.0) / 10.0
    return if (rounded == Math.floor(rounded)) rounded.toInt().toString()
    else String.format(Locale.ROOT, "%.1f", rounded)
}

/** `7.0` — the owner's felt rating, always one decimal (the web's own format). */
internal fun feltText(felt: Double?): String =
    if (felt == null) "—" else String.format(Locale.ROOT, "%.1f", felt)

/**
 * `Calibration, not a score · Δ +0.8` — the History footer. `Δ —` when the read
 * has no effort row for the open receipt, and just the words when no receipt is open.
 */
internal fun effortLine(row: WorkoutEffortRow?): String {
    val words = "Calibration, not a score"
    if (row == null) return words
    return "$words · ${deltaText(row.delta)}"
}

/** `showing 18:04 · sets stay here` — the offline line names the read's time. */
internal fun showingLine(savedAtMs: Long): String {
    val clock = java.time.Instant.ofEpochMilli(savedAtMs)
        .atZone(java.time.ZoneId.systemDefault())
        .toLocalTime()
    return String.format(Locale.ROOT, "showing %02d:%02d · sets stay here", clock.hour, clock.minute)
}

// ---- Today's own lines (§5.1, Appendix C) ----

/** `Last trained 9 days ago · Wed 2 Dec · one set counts as a session` — ≤ 16 words. */
internal fun lapseLine(lapse: WorkoutLapse): String {
    val days = lapse.days
    val ago = if (days == 1) "1 day ago" else "$days days ago"
    return "Last trained $ago · ${prettyDate(lapse.date)} · one set counts as a session"
}

/** §6's empty line — the one statement the screen is allowed. */
internal fun todayEmptyLine(): String = "No plan yet — log one set and the week starts here"

/** A mark, never a verdict: `●` recorded, `○` today, `—` nothing. */
internal fun weekMark(state: String): String = when (state) {
    "recorded" -> "●"
    "today" -> "○"
    else -> "—"
}

/** `If Sunday morning → Upper A` — a hint, not a plan. */
internal fun ifThenLine(weekday: String, title: String): String = "If $weekday morning → $title"

/** The resume row split into the ROW-SPEC's two facts: identity and where you are. */
internal fun resumeLabel(resume: WorkoutResumeView): String = "Resume · ${resume.title}"

internal fun resumeMeta(resume: WorkoutResumeView): String {
    val parts = mutableListOf<String>()
    resume.elapsedMin?.let { parts += "${minutesText(it)} min in" }
    val next = resume.next?.setPosition?.plus(1) ?: (resume.setsLogged + 1)
    val shown = if (resume.setsTotal > 0) next.coerceAtMost(resume.setsTotal) else next
    parts += "set $shown of ${resume.setsTotal}"
    return parts.joinToString(" · ")
}

/**
 * The Today status line: the read's age when it is a cached one, the failed
 * retry when the network refused, and nothing at all when the read is fresh.
 */
internal fun todayStatusLine(fromCache: Boolean, savedAt: Long?, failed: Boolean): String? = when {
    failed -> "Couldn't load today · Retry"
    fromCache && savedAt != null -> showingLine(savedAt)
    else -> null
}

/** `No bands owned` — the read succeeded and the owner holds none. */
internal const val NO_BANDS_LINE = "No bands owned"

/** `Bands unknown · offline` — the read failed and the phone holds nothing to show. */
internal const val BANDS_UNKNOWN_LINE = "Bands unknown · offline"

/** The band rows, lightest first — one order for a fresh read and for a cached one. */
internal fun bandRows(list: List<EquipmentView>): List<EquipmentView> = list
    .filter { it.kind == "band" }
    .sortedWith(
        compareBy<EquipmentView> { it.ratedLbfMin ?: Double.MAX_VALUE }
            .thenBy { it.label.lowercase(Locale.ROOT) },
    )

/**
 * What the BANDS section knows. A failed read is never an empty list: the rows
 * from the last read are shown with the age of that read, and with nothing
 * cached the section says the phone does not know rather than that the owner
 * owns none — a fact the phone cannot establish with the wire down.
 */
internal data class BandsSection(
    /** the section label; a stale list names the age of the read under it */
    val label: String,
    val rows: List<EquipmentView> = emptyList(),
    /** the one row rendered instead of mark rows; null when [rows] is what shows */
    val statement: String? = null,
    /** the statement reports a failed read, so its touch path re-runs the read */
    val retry: Boolean = false,
)

/**
 * [rows] are what the screen holds (fresh or cached), [failed] says the last read
 * did not answer, and [savedAtMs] is the cached read's age when there was one.
 */
internal fun bandsSection(
    rows: List<EquipmentView>,
    failed: Boolean,
    savedAtMs: Long?,
    nowMs: Long,
): BandsSection = when {
    !failed -> BandsSection(
        label = "Bands",
        rows = rows,
        statement = NO_BANDS_LINE.takeIf { rows.isEmpty() },
    )
    // nothing to show: say the phone does not know, and offer the read again
    rows.isEmpty() -> BandsSection(
        label = "Bands",
        statement = BANDS_UNKNOWN_LINE,
        retry = true,
    )
    savedAtMs != null -> BandsSection(
        label = "Bands · last read ${TrpcProtocol.ago(savedAtMs, nowMs)}",
        rows = rows,
    )
    else -> BandsSection(label = "Bands", rows = rows)
}

/** `read is 3 h old` — the age words the History footer uses. */
internal fun readAgeLine(savedAtMs: Long, nowMs: Long): String {
    val ago = TrpcProtocol.ago(savedAtMs, nowMs)
    if (ago == "just now") return "read is just now"
    return "read is ${ago.removeSuffix(" ago")} old"
}

private fun prettyDate(dateKey: String): String = com.loosewire.healthforge.prettyDate(dateKey)
