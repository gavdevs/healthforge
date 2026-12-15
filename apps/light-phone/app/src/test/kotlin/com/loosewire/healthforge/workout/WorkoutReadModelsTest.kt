package com.loosewire.healthforge.workout

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * The read DTOs against fixtures shaped exactly like the server's views
 * (`apps/api/src/features/workouts/session-reads.ts`). The rule under test is the
 * one W3's reads promise: a missing measurement is `null`, never `0`.
 */
class WorkoutReadModelsTest {

    private fun today() = WorkoutJson.decodeFromString(
        WorkoutTodayView.serializer(),
        """
        {
          "date": "2026-12-14",
          "plan": {"id": 7, "name": "Cut week 1", "weekIndex": 1, "weekLabel": "Week 2 — accumulation"},
          "resume": {"ref": "legacy:3", "title": "Upper A", "status": "paused",
                     "elapsedMin": 22, "setsLogged": 2, "setsTotal": 18,
                     "next": {"exercisePosition": 1, "setPosition": 2}},
          "doors": [
            {"kind": "one-set", "title": "One set", "weekIndex": null, "sessionIndex": null,
             "exercises": 1, "sets": 1, "durationMin": 5, "durationBasis": "estimated"},
            {"kind": "planned", "title": "Upper A", "weekIndex": 1, "sessionIndex": 0,
             "exercises": 6, "sets": 18, "durationMin": null, "durationBasis": null}
          ],
          "week": [
            {"date": "2026-12-14", "weekday": "Mon", "state": "today"},
            {"date": "2026-12-15", "weekday": "Tue", "state": "nothing"}
          ],
          "ifThen": {"date": "2026-12-20", "weekday": "Sunday", "title": "Upper A"},
          "lapse": {"date": "2026-12-05", "days": 9},
          "sessionCount": 12,
          "equipment": {"bands": 5, "plates": 3, "other": 1},
          "empty": false,
          "aFieldAFutureCardAdded": {"ignored": true}
        }
        """,
    )

    @Test
    fun todayDecodesAndAMissingDurationStaysNull() {
        val view = today()
        assertEquals("2026-12-14", view.date)
        assertEquals(7, view.plan?.id)
        assertEquals(12, view.sessionCount)
        assertEquals(5, view.equipment.bands)

        val planned = view.doors.single { it.kind == "planned" }
        assertNull(planned.durationMin, "a null duration must not decode as 0 minutes")
        assertNull(planned.durationBasis)
        assertEquals(5.0, view.doors.single { it.kind == "one-set" }.durationMin)

        // an unknown key on the server's side is ignored, not fatal
        assertEquals(2, view.doors.size)
    }

    @Test
    fun resumeNextAndEmptyRoundTrip() {
        val view = today()
        assertEquals("legacy:3", view.resume?.ref)
        assertEquals(WorkoutNextSet(exercisePosition = 1, setPosition = 2), view.resume?.next)
        assertEquals(22.0, view.resume?.elapsedMin)

        val empty = WorkoutJson.decodeFromString(
            WorkoutTodayView.serializer(),
            """
            {"date":"2026-12-14","plan":null,"resume":null,"doors":[],"week":[],
             "ifThen":null,"lapse":null,"sessionCount":0,
             "equipment":{"bands":0,"plates":0,"other":0},"empty":true}
            """,
        )
        assertTrue(empty.empty)
        assertNull(empty.resume)
        assertEquals(0, empty.sessionCount)
    }

    @Test
    fun aMissingWorkOrFeltIsNullNotNullZero() {
        val tree = WorkoutJson.decodeFromString(
            WorkoutSessionTreeView.serializer(),
            """
            {
              "ref": "legacy:1", "date": "2026-12-02", "title": "Upper A", "status": "complete",
              "version": 3, "planId": null, "weekIndex": null, "sessionIndex": null,
              "startedAt": 1700000000000, "endedAt": 1700003600000, "durationMin": null,
              "elapsedMin": null, "feltRpe": null, "notes": null, "legacy": true,
              "exercises": [
                {"position": 0, "exerciseId": 4, "name": "Z Press", "targetSets": 3,
                 "targetReps": "8", "targetLoad": null, "targetRpe": null, "notes": null,
                 "setsLogged": 1, "setsTotal": 3,
                 "sets": [
                   {"position": 0, "state": "logged", "reps": 8, "kg": null, "rir": 2,
                    "rpe": null, "romMm": null, "cadence": null,
                    "setup": {"doubled": false, "orientation": null, "spacers": null,
                              "platformId": null, "ropeLoops": null},
                    "attachments": [{"attachment": "bar", "equipmentId": null, "label": null, "position": 0}],
                    "bands": [{"equipmentId": 3, "label": null, "position": 0}],
                    "bandSummary": null, "attachmentSummary": "bar",
                    "force": null, "forceBasis": "rom_missing",
                    "setupVariance": false, "legacyBandSetup": null},
                   {"position": 1, "state": "pending", "reps": null, "kg": null, "rir": null,
                    "rpe": null, "romMm": null, "cadence": null,
                    "setup": {"doubled": false, "orientation": null, "spacers": null,
                              "platformId": null, "ropeLoops": null},
                    "attachments": [], "bands": [], "bandSummary": null,
                    "attachmentSummary": null, "force": null, "forceBasis": null,
                    "setupVariance": false, "legacyBandSetup": null}
                 ]}
              ],
              "setsLogged": 1, "setsTotal": 3,
              "next": {"exercisePosition": 0, "setPosition": 1},
              "workJ": null, "tonnageKg": null
            }
            """,
        )
        assertNull(tree.workJ)
        assertNull(tree.tonnageKg)
        assertNull(tree.feltRpe)
        assertNull(tree.durationMin)
        assertNull(tree.elapsedMin)
        assertEquals(WorkoutNextSet(0, 1), tree.next)

        val logged = tree.exercises.single().sets.first()
        assertNull(logged.force)
        assertNull(logged.force?.workJ, "a missing work value never becomes zero")
        assertEquals("rom_missing", logged.forceBasis)

        val pending = tree.setAt(0, 1)
        assertNull(pending?.reps)
        assertEquals("pending", pending?.state)
    }

    @Test
    fun aWholeForceSnapshotDecodesWithItsIntervalAndWork() {
        val set = WorkoutJson.decodeFromString(
            WorkoutSetView.serializer(),
            """
            {"position": 0, "state": "logged", "reps": 8, "kg": null, "rir": 1, "rpe": null,
             "romMm": 304, "cadence": null,
             "setup": {"doubled": true, "orientation": "longways", "spacers": 1,
                       "platformId": null, "ropeLoops": 2},
             "attachments": [], "bands": [{"equipmentId": 3, "label": "White", "position": 0}],
             "bandSummary": "White doubled", "attachmentSummary": null,
             "force": {"loN": 93.4, "hiN": 155.7, "workJ": 208.0, "lambdaLo": 1.7,
                       "lambdaHi": 3.0, "method": "neo_hookean_v1", "computedAt": 1700000000000},
             "forceBasis": "complete", "setupVariance": false, "legacyBandSetup": null}
            """,
        )
        assertEquals(208.0, set.force?.workJ)
        assertEquals("White doubled", set.bandSummary)
        assertEquals(1, set.setup.spacers)
        assertEquals(2, set.setup.ropeLoops)
    }

    @Test
    fun historyAndEquipmentDecodeInTheServerShape() {
        val history = WorkoutJson.decodeFromString(
            WorkoutHistoryView.serializer(),
            """{"filter":"all","rows":[],"total":12}""",
        )
        assertEquals("all", history.filter)
        assertEquals(12, history.total)

        val equipment = WorkoutJson.decodeFromString(
            EquipmentView.serializer(),
            """
            {"id": 3, "label": "White", "kind": "band",
             "bandSpec": {"minForceN": 66.7, "maxForceN": 155.7,
                          "restLengthMm": 1000, "maxElongationMm": 2500},
             "lengthIn": 40, "widthIn": null, "thicknessIn": null,
             "ratedLbfMin": 15, "ratedLbfMax": 35, "stiffnessLbf": 41.1,
             "lambdaHi": 3, "lambdaLo": 1.7, "lambdaLoBasis": "ratio_half_force",
             "forceModel": "neo_hookean_v1", "workingLoadLbf": null, "routing": null,
             "handling": null, "notes": null,
             "createdAt": 1700000000000, "updatedAt": 1700000000000}
            """,
        )
        assertEquals("band", equipment.kind)
        assertEquals(15.0, equipment.ratedLbfMin)
        assertNull(equipment.widthIn)
    }
}
