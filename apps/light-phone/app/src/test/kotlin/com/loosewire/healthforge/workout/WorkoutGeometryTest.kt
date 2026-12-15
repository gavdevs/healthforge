package com.loosewire.healthforge.workout

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The ROW-SPEC as arithmetic: row heights in whole units, the honest-duration
 * rule, the estimate's three states, and the words a stack or an attachment list
 * reads in. Each assertion is a line the screen renders.
 */
class WorkoutGeometryTest {

    @Test
    fun rowHeightsAreWholeUnitsAndLinesDecideTheHeight() {
        assertEquals(2, ROW_UNITS)
        assertEquals(3, ROW_TWO_LINE_UNITS)
        assertEquals(4, COMMIT_UNITS)
        assertEquals(2, STATUS_UNITS)

        assertEquals(2, rowUnits(1))
        assertEquals(3, rowUnits(2))
        assertEquals(3, rowUnits(5), "a third line never makes a fourth unit")
    }

    private fun door(kind: String, minutes: Double?, basis: String?) = WorkoutDoorView(
        kind = kind,
        title = kind,
        durationMin = minutes,
        durationBasis = basis,
    )

    @Test
    fun doorDurationsAreHonestAndTheOrderIsSmallestFirst() {
        assertEquals("42 min", doorDuration(door("planned", 42.0, "measured")))
        assertEquals("est. 42 min", doorDuration(door("planned", 42.0, "estimated")))
        assertEquals("—", doorDuration(door("planned", null, null)))

        val ordered = doorOrder(
            listOf(
                door("finisher", 52.0, "estimated"),
                door("planned", 42.0, "measured"),
                door("one-set", 5.0, "estimated"),
            ),
        )
        assertEquals(listOf("one-set", "planned", "finisher"), ordered.map { it.kind })

        val many = doorOrder(
            listOf(
                door("finisher", 52.0, "estimated"),
                door("planned", 60.0, "measured"),
                door("one-set", 5.0, "estimated"),
                door("planned", 42.0, "measured"),
            ),
        )
        assertEquals(3, many.size, "at most three doors")
        assertEquals(42.0, many[1].durationMin, "a tie on kind puts the shorter door first")
    }

    @Test
    fun estimateLineHasItsThreeStatesAndSaysWhenTheStrokeWasRemembered() {
        val value = estimateLine(Estimate.Value(21, 35, 208))
        assertEquals("est. 21–35 lbf · 208 J", value)
        assertEquals(
            "est. 21–35 lbf · 208 J · per 11.8 in stroke — remembered",
            estimateLine(Estimate.Value(21, 35, 208), rememberedRomIn = 11.8, remembered = true),
        )
        assertEquals("no estimate — ROM missing", estimateLine(Estimate.RomMissing))
        assertEquals("no estimate — band spec missing", estimateLine(Estimate.SpecMissing))
    }

    @Test
    fun estimateOfConvertsTheWireIntervalAndItsWork() {
        val read = BandForceRead(
            forceModel = "neo_hookean_v1",
            romIn = 20.0,
            reps = 8,
            stackForceBottomLbf = 20.6,
            stackForceTopLbf = 35.4,
            meanForceLbf = 28.0,
            workPerSetInLbf = 230.0,
            workTotalInLbf = 1840.0,
            estimated = true,
            note = "estimated",
        )
        val estimate = estimateOf(read, 20.0)
        assertTrue(estimate is Estimate.Value)
        estimate as Estimate.Value
        assertEquals(21, estimate.loLbf)
        assertEquals(35, estimate.hiLbf)
        assertEquals(208, estimate.joules)

        assertEquals(Estimate.RomMissing, estimateOf(null, null))
        assertEquals(Estimate.SpecMissing, estimateOf(null, 20.0))
    }

    @Test
    fun aStackAndAnAttachmentListReadInTheOwnersWords() {
        assertEquals("White single", bandSummary(listOf("White"), doubled = false))
        assertEquals("White + Yellow doubled", bandSummary(listOf("White", "Yellow"), doubled = true))
        assertEquals("—", bandSummary(emptyList(), doubled = false))

        assertEquals(
            "bar + door anchor",
            attachmentSummary(listOf("bar" to null, "door_anchor" to null)),
        )
        assertEquals("mat", attachmentSummary(listOf("other" to "mat")))
        assertEquals("—", attachmentSummary(emptyList()))
    }

    @Test
    fun aBandSummaryDropsItsLengthForTheRow() {
        // the server ships the equipment label; the row only has room for the colour
        assertEquals("White single", shortBandSummary("White 38 in band single"))
        assertEquals("White doubled", shortBandSummary("White 38 in band doubled"))
        assertEquals(
            "White + Yellow doubled",
            shortBandSummary("White 38 in band + Yellow 38 in band doubled"),
        )
        // already short: nothing to drop, so nothing changes
        assertEquals("White single", shortBandSummary("White single"))
        assertEquals("", shortBandSummary(""))
    }

    @Test
    fun aPoundTotalDropsItsDecimalAtFiveDigits() {
        assertEquals("13,514 lb", poundText(13514.3))
        assertEquals("100 lb", poundText(99.96), "a rounded total is whole")
        assertEquals("45 lb", poundText(45.0))
        assertEquals("99.9 lb", poundText(99.9), "below 100 lb the decimal still carries")
    }

    @Test
    fun anOfflineLineNamesTheQueuedSetsElseTheReadsAge() {
        val now = 1_700_000_000_000L
        assertEquals("offline · 2 sets kept here", offlineLine(2, now - 3_600_000, now))
        assertEquals("offline · 1 set kept here", offlineLine(1, null, now))
        assertEquals("offline · 3 h ago read", offlineLine(0, now - 3 * 3_600_000, now))
        assertNull(offlineLine(0, null, now), "no queue and no read: nothing to describe")
    }

    @Test
    fun elapsedFormattingNeverShowsANegativeOrABareNumber() {
        val start = 1_700_000_000_000L
        assertEquals("22:41", elapsedLine(start, start + 22 * 60_000 + 41_000))
        assertEquals("0:00", elapsedLine(start, start - 90_000), "a future start clamps at zero")
        assertEquals("0:00", elapsedLine(null, start))
        assertTrue(elapsedLine(start, start + 5_000).contains(":"))
    }

    @Test
    fun setRowValuePrintsOnlyWhatTheSetCarries() {
        assertEquals(
            "8 reps · White single · 2 RIR · est. 21–35 lbf",
            setRowValue(reps = 8, bandSummary = "White single", kg = null, rir = 2.0, forceLoLbf = 21.2, forceHiLbf = 35.4),
        )
        assertEquals("8 reps · bodyweight", setRowValue(reps = 8, bandSummary = null, kg = 0.0, rir = null))
        assertEquals("5 reps · 45 lb", setRowValue(reps = 5, bandSummary = null, kg = 20.41165665, rir = null))
        // the two lines the Session row splits the same facts into
        assertEquals("8 reps · White single", setRowLabel(8, "White 38 in band single", null))
        assertEquals("2 RIR · est. 35–40 lbf", setRowMeta(2.0, 35.4, 40.2))
        assertNull(setRowMeta(null, null, null), "a set with neither fact has no second line")
    }

    private fun loggedSet() = WorkoutSetView(
        position = 0,
        state = "logged",
        reps = 8,
        rir = 2.0,
        setup = WorkoutSetSetupView(doubled = false),
        bandSummary = "White 38 in band single",
        force = WorkoutSetForceView(157.5, 169.4, 208.0, method = "linear"),
        setupVariance = false,
    )

    @Test
    fun aLoggedSetIsATwoLineRowAndAStateStaysOnOneLine() {
        val row = setRowFacts(loggedSet(), queued = null, next = false, refused = false, target = null)
        assertEquals("1 · 8 reps · White single", row.label)
        assertEquals("2 RIR · est. 35–38 lbf", row.meta)
        assertEquals("", row.value, "an empty value column is what leaves the chevron its room")

        assertEquals(
            SetRowFacts("1", "kept here", null),
            setRowFacts(loggedSet(), queued = DraftSet(exercisePosition = 0, setPosition = 0, exerciseName = "Z Press", reps = 8), next = false, refused = false, target = null),
        )
        assertEquals(
            SetRowFacts("1", "not saved · retry", null),
            setRowFacts(loggedSet(), queued = null, next = false, refused = true, target = null),
        )
        assertEquals(
            SetRowFacts("1 · NEXT", "", "target 8–12"),
            setRowFacts(loggedSet().copy(state = "pending"), null, next = true, refused = false, target = "target 8–12"),
        )
        assertEquals(
            SetRowFacts("1", "—", null),
            setRowFacts(loggedSet().copy(state = "pending"), null, next = false, refused = false, target = null),
        )
    }

    @Test
    fun resumeLineNamesThePlaceInTheSession() {
        val resume = WorkoutResumeView(
            ref = "ref-1",
            title = "Upper A",
            status = "active",
            elapsedMin = 22.0,
            setsLogged = 2,
            setsTotal = 18,
            next = WorkoutNextSet(0, 2),
        )
        assertEquals("Resume · Upper A", resumeLabel(resume))
        assertEquals("22 min in · set 3 of 18", resumeMeta(resume))
        // a stored next set names its own row; without one the place is the
        // first row that has not been logged
        assertEquals("22 min in · set 5 of 18", resumeMeta(resume.copy(next = WorkoutNextSet(0, 4))))
        assertEquals("22 min in · set 3 of 18", resumeMeta(resume.copy(next = null, setsLogged = 2)))
    }

    @Test
    fun theTimeLeftIsMeasuredOnlyWithThreeSessionsOfThatTitle() {
        fun session(title: String, minutes: Double?) = WorkoutSessionTreeView(
            ref = "r",
            date = "2026-12-01",
            title = title,
            status = "complete",
            version = 0,
            durationMin = minutes,
            legacy = false,
            setsLogged = 3,
            setsTotal = 3,
        )
        assertTrue(timeLeftLine(emptyList(), "Upper A", 18)!!.startsWith("est. "))
        assertEquals(
            "42 min left",
            timeLeftLine(
                listOf(session("Upper A", 42.0), session("Upper A", 40.0), session("Upper A", 44.0)),
                "Upper A",
                18,
            ),
        )
        assertNull(timeLeftLine(emptyList(), "Upper A", 0), "no prescription, nothing to defend")
    }

    @Test
    fun theWeekIsAMarkAndNotAVerdict() {
        assertEquals("●", weekMark("recorded"))
        assertEquals("○", weekMark("today"))
        assertEquals("—", weekMark("nothing"))
        assertEquals(16, lapseLine(WorkoutLapse("2026-12-05", 9)).split(Regex("\\s+")).size.let { it })
        assertTrue(lapseLine(WorkoutLapse("2026-12-05", 9)).startsWith("Last trained 9 days ago"))
        assertEquals("If Sunday morning → Upper A", ifThenLine("Sunday", "Upper A"))
    }

    @Test
    fun aStaleReadStatesItsAgeWithoutDuplicatingTheWord() {
        val now = 1_700_000_000_000L
        assertEquals("read is 3 h old", readAgeLine(now - 3 * 3_600_000, now))
        assertEquals("read is 4 min old", readAgeLine(now - 4 * 60_000, now))
        assertEquals("read is just now", readAgeLine(now - 1_000, now))
        assertTrue(showingLine(now).startsWith("showing "))
        assertTrue(showingLine(now).endsWith("sets stay here"))
    }

    @Test
    fun theBandsSectionNeverCallsAnUnknownListEmpty() {
        val now = 1_700_000_000_000L
        fun band(id: Int, label: String, lbf: Double) = EquipmentView(
            id = id,
            label = label,
            kind = "band",
            ratedLbfMin = lbf,
            createdAt = 0,
            updatedAt = 0,
        )
        val white = band(3, "White single", 21.0)
        val red = band(4, "Red single", 35.0)

        // the read answered with nothing: the owner holds no bands, and that is a fact
        val empty = bandsSection(rows = emptyList(), failed = false, savedAtMs = null, nowMs = now)
        assertEquals("Bands", empty.label)
        assertEquals("No bands owned", empty.statement)
        assertFalse(empty.retry, "nothing failed, so there is nothing to ask again")
        assertTrue(empty.rows.isEmpty())

        // the read failed with no cache: the phone does not know, and says so
        val unknown = bandsSection(rows = emptyList(), failed = true, savedAtMs = null, nowMs = now)
        assertEquals("Bands unknown · offline", unknown.statement)
        assertTrue(unknown.retry, "the touch path must re-run the read")
        assertTrue(unknown.rows.isEmpty())
        assertNotEquals(NO_BANDS_LINE, unknown.statement, "a failed read is not an empty owner")

        // the read failed with a cache: the last read shows, named with its age
        val stale = bandsSection(
            rows = listOf(white, red),
            failed = true,
            savedAtMs = now - 3 * 3_600_000,
            nowMs = now,
        )
        assertEquals("Bands · last read 3 h ago", stale.label)
        assertNull(stale.statement, "the rows are the section, not a statement")
        assertEquals(listOf(white, red), stale.rows)

        // a successful read shows its rows under the plain label
        val fresh = bandsSection(listOf(white, red), failed = false, savedAtMs = null, nowMs = now)
        assertEquals("Bands", fresh.label)
        assertNull(fresh.statement)
        assertEquals(listOf(white, red), fresh.rows)

        // the order is lightest first, for a fresh read and a cached one alike
        assertEquals(listOf(white, red), bandRows(listOf(red, white)))
        assertEquals(emptyList(), bandRows(listOf(white.copy(kind = "plate"))), "only bands are band rows")
    }

    @Test
    fun theCalibrationIsTheServersNumberPrintedNotDerived() {
        // the read's own signed delta, one decimal — 7 felt against strength 32
        assertEquals("Δ +3.8", deltaText(3.8))
        assertEquals("Δ -0.5", deltaText(-0.5))
        assertEquals("Δ 0.0", deltaText(0.0))
        // no effort row for the session (or a half missing) is an em dash, never 0
        assertEquals("Δ —", deltaText(null))
    }

    @Test
    fun strengthIsAnIndexOnItsOwnScale() {
        assertEquals("32", strengthText(32.0))
        assertEquals("48.5", strengthText(48.5))
        assertEquals("—", strengthText(null))
    }

    @Test
    fun feltKeepsOneDecimalAndTheDeltaComesFromTheRow() {
        assertEquals("7.0", feltText(7.0))
        assertEquals("—", feltText(null))
        val row = WorkoutEffortRow(
            ref = "r1",
            date = "2026-12-14",
            title = "Leg day",
            felt = 7.0,
            strength = 32.0,
            delta = 3.8,
        )
        assertEquals("Calibration, not a score · Δ +3.8", effortLine(row))
        assertEquals("Calibration, not a score", effortLine(null))
        assertEquals(row, effortOf("r1", mapOf("r1" to row)))
    }

    @Test
    fun aFivePoundStepStoresOneDecimalOfKg() {
        val once = stepKg(null, 1)
        assertEquals(2.3, once, 0.05, "5 lb stored as kg, one decimal")
        assertEquals(0.0, stepKg(once, -1), 0.01)
        assertEquals(0.0, stepKg(null, -1), 0.001)
    }

    @Test
    fun entryValueIsResumeElseDoorCount() {
        val base = WorkoutTodayView(
            date = "2026-12-14",
            sessionCount = 0,
            equipment = WorkoutEquipmentCounts(0, 0, 0),
            empty = false,
        )
        assertEquals(
            "Resume · Upper A",
            workoutEntryValue(
                base.copy(
                    resume = WorkoutResumeView("r", "Upper A", "active", 5.0, 1, 9, null),
                ),
            ),
        )
        assertEquals("2 doors", workoutEntryValue(base.copy(doors = listOf(door("one-set", 5.0, "estimated"), door("planned", 40.0, "measured")))))
        assertEquals("—", workoutEntryValue(base))
    }
}
