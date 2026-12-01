package com.loosewire.healthforge

import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking

/**
 * The scan path without a camera: the GTIN rule the phone shares with the
 * server, and the exact wire shapes `foods.lookupBarcode` and
 * `foods.createCustom` answer with (captured from a running instance).
 */
class BarcodeTest {
    private lateinit var server: StubServer

    @BeforeTest
    fun start() {
        server = StubServer { _, path, body ->
            val route = path.removePrefix("/trpc/").substringBefore('?')
            when (route) {
                "foods.lookupBarcode" ->
                    if ("3017620422003" in path) 200 to cacheHitBody
                    else if ("2000000000011" in path) 200 to missBody
                    else 200 to liveHitBody
                "foods.createCustom" ->
                    if ("P13" in body) 200 to customFoodBody else 400 to ""
                else -> 404 to """{"error":{"message":"No procedure found on path \"${'$'}route\"","code":-32004}}"""
            }
        }
    }

    @AfterTest
    fun stop() {
        server.close()
    }

    @Test
    fun aTwelveDigitUpcIsPaddedToTheGtin13TheServerStores() {
        assertEquals("0051500255162", gtin13("051500255162"))
        assertEquals("0051500255162", gtin13("0-51500-25516-2"))
    }

    @Test
    fun aThirteenDigitCodeIsAlreadyCanonical() {
        assertEquals("3017620422003", gtin13("3017620422003"))
    }

    @Test
    fun anEightDigitCodeGetsTheServersOwnLeftPadding() {
        // EAN-8 and UPC-E are 8 digits; the server pads them identically, so a
        // wrong-looking match cannot come from the phone inventing a rule.
        assertEquals("0000001234578", gtin13("01234578"))
    }

    @Test
    fun aFourteenDigitGtinIsTrimmedToItsLastThirteen() {
        assertEquals("3017620422003", gtin13("03017620422003"))
    }

    @Test
    fun anythingThatIsNotEightToFourteenDigitsIsNotABarcode() {
        assertNull(gtin13(""))
        assertNull(gtin13("1234567"))
        assertNull(gtin13("123456789012345"))
        assertNull(gtin13("no digits here"))
    }

    @Test
    fun aCachedAnswerSaysItCostNoNetwork() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val answer = client.lookupBarcode("3017620422003")
            assertTrue(answer.found)
            assertEquals("cache", answer.via)
            assertEquals("cached · instant", barcodeStatus(answer.via))
            assertEquals("Nutella", answer.food?.name)
            assertEquals(539.0, answer.food?.per100g?.kcal)
            val (method, path, _) = server.received.single()
            assertEquals("GET", method)
            assertTrue(path.startsWith("/trpc/foods.lookupBarcode?input="))
            assertTrue("3017620422003" in path)
        }
    }

    @Test
    fun aLiveAnswerKeepsItsSourceAndItsNullNutrients() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val answer = client.lookupBarcode("5901234123457")
            assertTrue(answer.found)
            assertEquals("off", answer.via)
            assertEquals("Open Food Facts", barcodeStatus(answer.via))
            assertEquals(197.0, answer.food?.per100g?.kcal)
            // a label without fibre is a real row, not a decode failure
            assertNull(answer.food?.per100g?.fiberG)
            assertEquals(1, answer.food?.portions?.size)
        }
    }

    @Test
    fun aMissIsAnAnswerWithANoteAndAttemptsNotAnError() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val answer = client.lookupBarcode("2000000000011")
            assertTrue(!answer.found)
            assertNull(answer.via)
            assertTrue("no product for that barcode" in (answer.note ?: ""))
            assertEquals(listOf("off"), answer.attempts.map { it.source })
            assertTrue(!answer.attempts.single().available)
            assertTrue("404" in (answer.attempts.single().reason ?: ""))
        }
    }

    @Test
    fun aCustomFoodIsPostedAsTheServerSchemaExpects() = runBlocking {
        HealthForgeClient(server.baseUrl).use { client ->
            val food = client.createCustomFood(
                name = "P13 label test",
                brand = "Loosewire",
                kcal = 250.0,
                proteinG = 3.0,
                carbsG = null,
                fatG = null,
            )
            // a custom row has no source ref: the model must survive null
            assertNull(food.sourceRef)
            assertEquals("user", food.provenance)
            assertEquals(250.0, food.per100g.kcal)
            val (method, path, body) = server.received.single()
            assertEquals("POST", method)
            assertEquals("/trpc/foods.createCustom", path)
            assertEquals(
                """{"name":"P13 label test","brand":"Loosewire","per100g":{"kcal":250.0,"proteinG":3.0}}""",
                body,
            )
        }
    }

    private companion object {
        /** captured from a live instance: second scan of 3017620422003 */
        val cacheHitBody = """
            {"result":{"data":{"barcode":"3017620422003","gtin13":"3017620422003","found":true,
            "via":"cache","food":{"id":1,"source":"off","sourceRef":"3017620422003",
            "barcode":"3017620422003","name":"Nutella","brand":"Ferrero, Nutella",
            "provenance":"label","nutrientCount":10,
            "per100g":{"kcal":539,"proteinG":6.3,"carbsG":57.5,"fatG":30.9,"fiberG":0,"sugarG":56.3,"sodiumMg":42.8},
            "portions":[],"isFavorite":false,"verified":false},
            "draft":null,"attempts":[],"note":null}}}
        """.trimIndent()

        /** captured from a live instance: OFF answers a German sauce */
        val liveHitBody = """
            {"result":{"data":{"barcode":"5901234123457","gtin13":"5901234123457","found":true,
            "via":"off","food":{"id":3,"source":"off","sourceRef":"5901234123457",
            "barcode":"5901234123457","name":"Sauce chiltepin","brand":"La lumbre",
            "provenance":"label","nutrientCount":9,
            "per100g":{"kcal":197,"proteinG":2.8,"carbsG":6,"fatG":18,"fiberG":null,"sugarG":4.2,"sodiumMg":840},
            "portions":[{"name":"serving, 1 serving (100 g)","grams":100}],
            "isFavorite":false,"verified":false},
            "draft":null,
            "attempts":[{"source":"off","available":true,"reason":null}],"note":null}}}
        """.trimIndent()

        /** captured from a live instance: an in-store code no source carries */
        val missBody = """
            {"result":{"data":{"barcode":"2000000000011","gtin13":"2000000000011","found":false,
            "via":null,"food":null,"draft":null,
            "attempts":[{"source":"off","available":false,
            "reason":"Open Food Facts is unavailable right now: OFF product endpoints all failed (last: HTTP 404)"}],
            "note":"no product for that barcode in FatSecret or Open Food Facts — add it as a custom food from its label, or log a quick entry with the numbers you know"}}}
        """.trimIndent()

        /** captured from a live instance: createCustom answers a user row */
        val customFoodBody = """
            {"result":{"data":{"id":4,"source":"user","sourceRef":null,"barcode":null,
            "name":"P13 label test","brand":"Loosewire","provenance":"user","nutrientCount":2,
            "per100g":{"kcal":250,"proteinG":3,"carbsG":null,"fatG":null,"fiberG":null,"sugarG":null,"sodiumMg":null},
            "portions":[],"isFavorite":false,"verified":false}}}
        """.trimIndent()
    }
}
