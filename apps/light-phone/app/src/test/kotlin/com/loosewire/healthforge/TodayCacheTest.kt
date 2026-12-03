package com.loosewire.healthforge

import androidx.datastore.core.DataStore
import androidx.datastore.preferences.core.Preferences
import androidx.datastore.preferences.core.emptyPreferences
import java.util.concurrent.CountDownLatch
import java.util.concurrent.TimeUnit
import java.util.concurrent.atomic.AtomicBoolean
import java.util.concurrent.atomic.AtomicReference
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.runBlocking
import kotlinx.coroutines.withTimeout
import kotlinx.serialization.json.Json

class TodayCacheTest {
    @Test
    fun oldSnapshotsAndUnknownTotalsDoNotTurnIntoMeasuredZero() {
        val legacy = Json.decodeFromString<TodaySnapshot>(
            """{"day":{"date":"2026-12-02","entryCount":1,"totals":{"carbsG":12.5}}}""",
        )
        assertNull(legacy.coverage)
        assertNull(legacy.day.carbDetails)
        assertNull(legacy.day.loggedTotals.kcal)
        assertNull(legacy.day.loggedCarbs)
        assertEquals(0.0, DiaryDay(DATE).loggedCarbs)

        val contemporary = Json.decodeFromString<DiaryDay>(
            """{"date":"$DATE","entryCount":1,"reportedTotals":{"kcal":0,"proteinG":null,"carbsG":26},
                "carbDetails":{"totalCarbsG":26,"fiberG":11,"sugarAlcoholG":0,"netCarbsG":15},
                "mealCarbDetails":{"dinner":{"totalCarbsG":26,"beforeSugarAlcoholsG":15}},
                "mealReportedTotals":{"dinner":{"fatG":0}}}""",
        )
        assertEquals(0.0, contemporary.loggedTotals.kcal)
        assertNull(contemporary.loggedTotals.proteinG)
        assertEquals(26.0, contemporary.loggedCarbs)
        assertEquals(0.0, contemporary.carbDetails?.sugarAlcoholG)
        assertEquals(15.0, contemporary.carbDetails?.netCarbsG)
        assertEquals(15.0, contemporary.mealCarbDetails["dinner"]?.beforeSugarAlcoholsG)
        assertEquals(0.0, contemporary.mealReportedTotals["dinner"]?.fatG)
    }

    @Test
    fun cachedLabelShowsBeforeTheFirstRequestAndDoesNotMixWithFreshCoverage() = runBlocking {
        val requestStarted = CompletableDeferred<Unit>()
        val releaseResponse = CountDownLatch(1)
        StubServer { _, path, _ ->
            requestStarted.complete(Unit)
            if (!releaseResponse.await(5, TimeUnit.SECONDS)) {
                return@StubServer missingRoute()
            }
            when (path.substringBefore('?')) {
                "/trpc/diary.getDay" -> missingRoute()
                "/trpc/coverage.day" -> ok("""{"rows":[{"key":"sodium","amount":900}]}""")
                else -> optionalReads(path)
            }
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val cache = ReadCache(MemoryPreferences(), server.baseUrl) { SAVED }
                val snapshot = cachedLabel()
                cache.save(ReadCache.todayRoute(DATE), ReadCache.todaySerializer, snapshot)
                val store = HealthForgeStore(client, this, cache, today = { DATE }, now = { NOW })
                val refresh = assertNotNull(store.refresh())
                try {
                    withTimeout(5_000) { requestStarted.await() }
                    assertTrue(store.state.value.loading)
                    assertEquals(snapshot.day, store.state.value.day)
                    assertEquals(snapshot.coverage, store.state.value.coverage)
                } finally {
                    releaseResponse.countDown()
                }
                withTimeout(5_000) { refresh.join() }
                assertTrue(store.state.value.stale)
                assertEquals(SAVED, store.state.value.savedAt)
                assertTrue(store.state.value.status.orEmpty().startsWith("Offline"))
                assertEquals(snapshot.coverage, store.state.value.coverage)
            }
        }
    }

    @Test
    fun unavailableCoverageDoesNotBlockAFreshDayOrRestoreOlderCoverageOnRestart() = runBlocking {
        val hasCoverage = AtomicBoolean(true)
        StubServer { _, path, _ ->
            when (path.substringBefore('?')) {
                "/trpc/diary.getDay" -> ok("""{"date":"$DATE","reportedTotals":{"kcal":329}}""")
                "/trpc/coverage.day" -> if (hasCoverage.get()) {
                    ok("""{"rows":[{"key":"sodium","amount":200,"carried":true}],"carriedCount":1}""")
                } else missingRoute()
                else -> optionalReads(path)
            }
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val cache = ReadCache(MemoryPreferences(), server.baseUrl) { NOW }
                val route = ReadCache.todayRoute(DATE)
                val store = HealthForgeStore(client, this, cache, today = { DATE }, now = { NOW })
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                val initial = assertNotNull(cache.read(route, ReadCache.todaySerializer))
                assertEquals(200.0, initial.value.coverage?.rows?.single()?.amount)
                assertEquals(store.state.value.coverage, initial.value.coverage)

                hasCoverage.set(false)
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                val fresh = store.state.value
                assertFalse(fresh.stale)
                assertNull(fresh.status)
                assertEquals(329.0, fresh.day?.loggedTotals?.kcal)
                assertNull(fresh.coverage)
                val persisted = assertNotNull(cache.read(route, ReadCache.todaySerializer))
                assertEquals(fresh.day, persisted.value.day)
                assertNull(persisted.value.coverage)
            }
        }
    }

    @Test
    fun pausingCancelsTheRefreshAndAResumedDayDoesNotReuseYesterdaysLabel() = runBlocking {
        val requestStarted = CompletableDeferred<Unit>()
        val releaseResponse = CountDownLatch(1)
        val hold = AtomicBoolean(true)
        StubServer { _, _, _ ->
            if (hold.compareAndSet(true, false)) {
                requestStarted.complete(Unit)
                releaseResponse.await(5, TimeUnit.SECONDS)
            }
            missingRoute()
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                var date = DATE
                val cache = ReadCache(MemoryPreferences(), server.baseUrl) { SAVED }
                cache.save(ReadCache.todayRoute(DATE), ReadCache.todaySerializer, cachedLabel())
                val store = HealthForgeStore(client, this, cache, today = { date })
                val first = assertNotNull(store.refresh())
                try {
                    withTimeout(5_000) { requestStarted.await() }
                    store.stop()
                    assertNull(store.refresh())
                    assertFalse(store.state.value.loading)
                    assertNotNull(store.state.value.coverage)
                } finally {
                    releaseResponse.countDown()
                }
                withTimeout(5_000) { first.join() }
                assertTrue(first.isCancelled)
                date = "2026-12-03"
                store.resume()
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                assertEquals(date, store.state.value.date)
                assertNull(store.state.value.day)
                assertNull(store.state.value.coverage)
                assertNull(store.state.value.savedAt)
            }
        }
    }

    @Test
    fun returningFromAnotherSectionAndADetailKeepsEachPaneAtItsOwnOffset() {
        val home = PaneScrolls()
        home[MainSection.Today].dispatchRawDelta(144f)
        home[MainSection.Log].dispatchRawDelta(272f)

        // A pushed SDK screen has its own pane and destroys it when popped.
        val detail = PaneScrolls()
        detail["Micronutrients"].dispatchRawDelta(420f)
        assertEquals(420, detail["Micronutrients"].value)
        assertEquals(144, home[MainSection.Today].value)
        assertEquals(272, home[MainSection.Log].value)
        assertEquals(0, home[MainSection.Body].value)
    }

    @Test
    fun workoutDraftSurvivesReopeningAndIsScopedToServerAndSession() = runBlocking {
        val preferences = MemoryPreferences()
        val session = WorkoutKey(7, 1, 0)
        val origin = "http://local.invalid:8091"
        val draft = WorkoutDraft(DATE).withReps(SetKey(0, 2), 16, null).copy(attempted = true)
        WorkoutDrafts(preferences, origin, session).write(draft)
        val reopened = WorkoutDrafts(preferences, origin, session)
        assertEquals(draft, reopened.read())
        assertNull(WorkoutDrafts(preferences, origin, session.copy(sessionIndex = 1)).read())
        assertNull(WorkoutDrafts(preferences, "http://other.invalid", session).read())
        reopened.write(draft.copy(edits = emptyList()))
        assertNull(reopened.read())
    }

    @Test
    fun workoutCacheIsIndependentOfTheDiaryAndReplacedByAFreshMissingPlan() = runBlocking {
        val missingPlan = AtomicBoolean(false)
        StubServer { _, path, _ ->
            when (path.substringBefore('?')) {
                "/trpc/workouts.active" -> if (missingPlan.get()) ok("""{"plan":null,"today":"$DATE"}""")
                    else missingRoute()
                "/trpc/diary.getDay" -> ok("""{"date":"$DATE"}""")
                else -> optionalReads(path)
            }
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val cache = ReadCache(MemoryPreferences(), server.baseUrl)
                val cached = WorkoutView(plan = WorkoutPlan(id = 7), sessions = listOf(WorkoutSession(date = DATE)))
                cache.save(ReadCache.WORKOUT_ROUTE, ReadCache.workoutSerializer, cached)
                val store = HealthForgeStore(client, this, cache, today = { DATE })
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                assertEquals(cached.sessions, store.state.value.todaysWorkouts())
                assertTrue(store.state.value.workoutCached)
                assertFalse(store.state.value.stale)
                missingPlan.set(true)
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                assertNull(assertNotNull(store.state.value.workouts).plan)
                assertTrue(store.state.value.todaysWorkouts().isEmpty())
                assertFalse(store.state.value.workoutCached)
            }
        }
    }

    @Test
    fun onlyConfirmedUnitsSurviveOfflineRelaunchAndHistoryStaysCanonical() = runBlocking {
        val display = AtomicReference("us")
        val offline = AtomicBoolean(false)
        val pendingWrite = CompletableDeferred<Unit>()
        val respond = CountDownLatch(1)
        StubServer { method, path, body ->
            when (path.substringBefore('?')) {
                "/trpc/settings.setUnitsDisplay" -> {
                    if (offline.get()) return@StubServer missingRoute()
                    val next = when (body) {
                        """{"display":"metric"}""" -> "metric"
                        """{"display":"us"}""" -> "us"
                        else -> return@StubServer missingRoute()
                    }
                    if (method != "POST") return@StubServer missingRoute()
                    if (next == "metric") {
                        pendingWrite.complete(Unit)
                        if (!respond.await(5, TimeUnit.SECONDS)) return@StubServer missingRoute()
                    }
                    display.set(next)
                    ok("\"$next\"")
                }
                else -> if (offline.get()) missingRoute() else when (path.substringBefore('?')) {
                    "/trpc/settings.getUnitsDisplay" -> ok("\"${display.get()}\"")
                    "/trpc/diary.getDay" -> ok("""{"date":"$DATE"}""")
                    "/trpc/weight.series" -> ok("""{"latest":{"id":7,"date":"$DATE","kg":81.23456789}}""")
                    else -> optionalReads(path)
                }
            }
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val preferences = MemoryPreferences()
                val cache = ReadCache(preferences, server.baseUrl)
                val store = HealthForgeStore(client, this, cache, today = { DATE })
                withTimeout(5_000) { assertNotNull(store.refresh()).join() }
                assertEquals(UnitsDisplay.Imperial, store.state.value.unitsDisplay)
                val toMetric = assertNotNull(store.setUnitsDisplay(UnitsDisplay.Metric))
                try {
                    withTimeout(5_000) { pendingWrite.await() }
                    assertEquals(UnitsDisplay.Imperial, store.state.value.unitsDisplay)
                    assertTrue(store.state.value.savingUnits)
                    assertNull(store.state.value.notice)
                } finally {
                    respond.countDown()
                }
                withTimeout(5_000) { toMetric.join() }
                assertEquals(UnitsDisplay.Metric, store.state.value.unitsDisplay)
                assertEquals("Metric saved", store.state.value.notice)
                withTimeout(5_000) { assertNotNull(store.setUnitsDisplay(UnitsDisplay.Imperial)).join() }
                assertEquals(UnitsDisplay.Imperial, store.state.value.unitsDisplay)
                assertEquals("us", display.get())

                offline.set(true)
                withTimeout(5_000) { assertNotNull(store.setUnitsDisplay(UnitsDisplay.Metric)).join() }
                assertEquals("Could not confirm units change", store.state.value.error)
                assertNull(store.state.value.notice)
                assertEquals(UnitsDisplay.Imperial, store.state.value.unitsDisplay)

                // Preference and weight history are independent of today's diary cache key.
                val relaunched = HealthForgeStore(client, this, cache, today = { "2026-12-03" })
                withTimeout(5_000) { assertNotNull(relaunched.refresh()).join() }
                val state = relaunched.state.value
                assertEquals("179.1 lb", state.weight?.latest?.let { state.unitsDisplay?.weight(it.kg) })
                assertEquals(81.23456789, state.weight?.latest?.kg)
                assertTrue(state.stale)
                assertNull(ReadCache(preferences, "http://example.invalid").read(
                    ReadCache.UNITS_ROUTE, UnitsDisplay.serializer(),
                ))
            }
        }
    }

    private fun cachedLabel() = TodaySnapshot(
        day = DiaryDay(DATE, reportedTotals = ReportedTotals(kcal = 1760.0)),
        coverage = CoverageDay(
            rows = listOf(CoverageRow(key = "sodium", amount = 200.0, carried = true)),
            carriedCount = 1,
            referenceCount = 1,
        ),
    )

    private class MemoryPreferences : DataStore<Preferences> {
        private val state = MutableStateFlow(emptyPreferences())
        override val data = state

        override suspend fun updateData(transform: suspend (Preferences) -> Preferences): Preferences =
            transform(state.value).also { state.value = it }
    }

    private companion object {
        const val DATE = "2026-12-02"
        const val SAVED = 1_700_000_000_000L
        const val NOW = SAVED + 60_000L

        fun ok(data: String) = 200 to """{"result":{"data":$data}}"""
        fun missingRoute() = 404 to """{"error":{"message":"No procedure"}}"""
        fun optionalReads(path: String) = when (path.substringBefore('?')) {
            "/trpc/foods.recents" -> ok("[]")
            else -> ok("{}")
        }
    }
}
