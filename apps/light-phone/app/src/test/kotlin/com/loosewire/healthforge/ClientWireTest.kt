package com.loosewire.healthforge

import java.util.concurrent.atomic.AtomicReference
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNotNull
import kotlin.test.assertFailsWith
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.double
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * The client's wire behaviour against a loopback stub: the path tRPC expects,
 * the method each procedure uses, and that a real payload decodes into the
 * models the screens read.
 */
class ClientWireTest {
    private lateinit var server: StubServer

    @BeforeTest
    fun start() {
        server = StubServer { _, path, _ ->
            val route = path.removePrefix("/trpc/").substringBefore('?')
            when (route) {
                "diary.getDay" -> 200 to dayBody
                "foods.searchLive" -> 200 to liveBody
                "foods.select" -> 200 to selectBody
                "trackers.waterLog" -> 200 to waterLogBody
                "plans.active" -> 200 to plansBody
                else -> 404 to """{"error":{"message":"No procedure found on path \"${'$'}route\"","code":-32004}}"""
            }
        }
    }

    @AfterTest
    fun stop() {
        server.close()
    }

    @Test
    fun todayReadsTheDayThroughAGetWithEncodedInput() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val day = client.day("2026-11-30")
            assertEquals("2026-11-30", day.date)
            assertEquals(1480.0, day.totals.kcal)
            assertEquals(2400.0, day.goals.kcal)
            assertEquals("Cut week 1", day.planName)
            assertEquals("plan", day.goalSource)
            assertEquals(1, day.meals["dinner"]?.size)
            val (method, path, _) = server.received.single()
            assertEquals("GET", method)
            assertTrue(path.startsWith("/trpc/diary.getDay?input="))
            assertTrue("2026-11-30" in path)
        }
    }

    @Test
    fun liveSearchDecodesPerSourceAvailability() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val blocks = client.searchLive("yogurt")
            assertEquals(2, blocks.size)
            assertEquals("usda", blocks[0].source)
            assertTrue(blocks[0].available)
            assertEquals(132.0, blocks[0].results[0].per100g.kcal)
            assertTrue(!blocks[1].available)
            assertEquals("off", blocks[1].source)
            assertTrue("yogurt" in server.received.single().second)
        }
    }

    @Test
    fun writesArePostsWithAnExplicitBody() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val entry = client.logWater(500)
            assertEquals(500.0, entry.ml)
            val (method, path, body) = server.received.single()
            assertEquals("POST", method)
            assertEquals("/trpc/trackers.waterLog", path)
            assertEquals("{\"ml\":500}", body)
        }
    }

    @Test
    fun selectionPostsSourceAndRef() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val food = client.selectFood("usda", "373595")
            assertEquals(7, food.id)
            assertEquals("GREEK YOGURT", food.name)
            assertEquals("{\"source\":\"usda\",\"sourceRef\":\"373595\"}", server.received.single().third)
        }
    }

    @Test
    fun poundsBecomeCanonicalKgAndFoodStillSendsGrams() = runBlocking {
        val weight = assertNotNull(WeightDraft(UnitsDisplay.Imperial, null).parse("180"))
        val weightBody = AtomicReference("")
        val foodBody = AtomicReference("")
        StubServer { _, path, body ->
            when (path) {
                "/trpc/weight.log" -> {
                    weightBody.set(body)
                    200 to """{"result":{"data":{"id":12,"kg":81.6466266}}}"""
                }
                "/trpc/diary.logFood" -> {
                    foodBody.set(body)
                    200 to """{"result":{"data":{}}}"""
                }
                else -> 404 to """{"error":{"message":"Unexpected procedure"}}"""
            }
        }.use { fixture ->
            HealthForgeClient(fixture.baseUrl).use { client ->
                val store = HealthForgeStore(client, this, today = { "2026-11-30" })
                store.logWeight(weight, UnitsDisplay.Imperial).join()
                assertEquals("Logged 180.0 lb", store.state.value.notice)
                store.logFood(7, 125.0, "lunch").join()
                assertEquals("Logged 125 g to Lunch", store.state.value.notice)
                store.stop()
                val kg = Json.parseToJsonElement(weightBody.get()).jsonObject.getValue("kg").jsonPrimitive.double
                assertEquals(81.6466266, kg, 0.000000001)
                val quantity = Json.parseToJsonElement(foodBody.get()).jsonObject.getValue("quantity")
                assertEquals(Json.parseToJsonElement("""{"kind":"grams","grams":125.0}"""), quantity)
            }
        }
    }

    @Test
    fun aMissingPlanDecodesAsNullRatherThanACrash() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            assertNull(client.activePlan())
        }
    }

    @Test
    fun anUnknownProcedureSurfacesTheServersOwnMessage() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val error = assertFailsWith<IllegalStateException> { client.recipes() }
            assertTrue("No procedure found" in (error.message ?: ""))
        }
    }

    /**
     * A refusal and silence are different facts, and the offline write's copy
     * turns on the difference: an HTTP answer outside 2xx is a
     * [HealthForgeHttpException] carrying the server's own message, while a
     * transport failure is whatever the layer below threw — never the refusal
     * type, because the server has said nothing at all.
     */
    @Test
    fun aRefusalIsAnHttpAnswerAndSilenceIsNot() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val refusal = assertFailsWith<HealthForgeHttpException> { client.recipes() }
            assertEquals(404, refusal.status)
            assertTrue("No procedure found" in refusal.message.orEmpty())
            // a caller that only knows the general failure still catches it
            assertTrue(refusal is IllegalStateException)
        }
        // the stub is closed before the request: nothing answers, so nothing refuses
        val gone = StubServer { _, _, _ -> 200 to "{}" }
        val baseUrl = gone.baseUrl
        gone.close()
        HealthForgeClient(baseUrl).use { client ->
            val silence = runCatching { client.recipes() }.exceptionOrNull()
            assertTrue(silence != null, "an unreachable server throws")
            assertFalse(silence is HealthForgeHttpException, "no answer means no refusal")
        }
    }

    private companion object {
        val dayBody = """
            {"result":{"data":{"date":"2026-11-30",
            "goals":{"kcal":2400,"proteinG":150,"carbsG":210,"fatG":70},
            "goalSource":"plan","planName":"Cut week 1",
            "meals":{"breakfast":[],"lunch":[],"dinner":[{"id":9,"date":"2026-11-30","mealType":"dinner",
            "quantityKind":"grams","grams":220,"portionName":null,"name":"Chicken breast","brand":null,
            "provenance":"label","nutrientCount":17,"kcal":242,"proteinG":50.8,"carbsG":0,"fatG":2.7,
            "fiberG":0,"sugarG":0,"sodiumMg":143}],"snack":[]},
            "totals":{"kcal":1480,"proteinG":96,"carbsG":120,"fatG":45,"fiberG":10,"sugarG":20,"sodiumMg":900},
            "mealTotals":{},"microTotals":{},"entryCount":3}}}
        """.trimIndent()

        val liveBody = """
            {"result":{"data":[
            {"source":"usda","available":true,"unavailableReason":null,"results":[
            {"source":"usda","sourceRef":"373595","name":"GREEK YOGURT","brand":"TRADER JOE'S",
            "barcode":"00772914","provenance":"label","nutrientCount":15,
            "per100g":{"kcal":132,"proteinG":4.85,"carbsG":12.3,"fatG":7.05,"fiberG":0,"sugarG":10.1,"sodiumMg":59},
            "portions":[],"cached":false}]},
            {"source":"off","available":false,"unavailableReason":"timeout","results":[]}]}}
        """.trimIndent()

        val selectBody = """
            {"result":{"data":{"id":7,"source":"usda","sourceRef":"373595","barcode":"00772914",
            "name":"GREEK YOGURT","brand":"TRADER JOE'S","provenance":"label","nutrientCount":15,
            "kcal":132,"proteinG":4.85,"carbsG":12.3,"fatG":7.05,"fiberG":0,"sugarG":10.1,
            "sodiumMg":59,"portions":[]}}}
        """.trimIndent()

        val waterLogBody = """
            {"result":{"data":{"id":4,"date":"2026-11-30","ml":500,"createdAtMs":1796093000000}}}
        """.trimIndent()

        val plansBody = """{"result":{"data":{"plan":null,"adherence":[]}}}"""
    }
}
