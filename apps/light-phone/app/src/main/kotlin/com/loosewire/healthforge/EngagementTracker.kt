package com.loosewire.healthforge

import android.os.SystemClock

/**
 * Seconds from the screen becoming visible to the day's first logged set, or
 * null when there is no reading: not the first set, no open time, or no
 * monotonic clock. A measured 0 is honest; null is never 0.
 *
 * Takes its clocks as arguments so the rule is a plain unit test; the tracker
 * below supplies [SystemClock.elapsedRealtime], which needs no permission.
 */
internal fun firstSetSeconds(openedAt: Long?, now: Long?, firstSet: Boolean): Long? {
    if (!firstSet || openedAt == null || now == null) return null
    return (now - openedAt).coerceAtLeast(0) / 1000
}

/**
 * Local engagement instrumentation for the phone. It observes a visibility
 * event and a saved set; it never retries, never blocks a log, and sends no
 * identifier beyond the `lp3` label. A failed POST is swallowed by
 * [HealthForgeClient.recordEngagement].
 */
internal class EngagementTracker(
    private val client: HealthForgeClient,
    private val wallClock: () -> Long = System::currentTimeMillis,
    private val monotonic: () -> Long? = { SystemClock.elapsedRealtime() },
) {
    private var openedAt: Long? = null
    private var firstSetSent = false

    /** The workout/home screen became visible — a new first-set window. */
    suspend fun appOpen() {
        openedAt = monotonic()
        firstSetSent = false
        client.recordEngagement(kind = "app_open", at = wallClock())
    }

    /** A save confirmed; only the first set of this visibility carries seconds. */
    suspend fun setLogged(setsPlanned: Int?, setsCompleted: Int?) {
        val first = !firstSetSent
        val seconds = firstSetSeconds(openedAt, monotonic(), first)
        firstSetSent = true
        client.recordEngagement(
            kind = "set_logged",
            at = wallClock(),
            secondsToFirstSet = seconds,
            setsPlanned = setsPlanned,
            setsCompleted = setsCompleted,
        )
    }
}
