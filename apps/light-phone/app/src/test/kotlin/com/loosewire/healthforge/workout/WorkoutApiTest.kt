package com.loosewire.healthforge.workout

import com.loosewire.healthforge.HealthForgeClient
import com.loosewire.healthforge.StubServer
import java.net.URLDecoder
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * The wire: the GET path and encoded input the server expects, and the exact
 * POST bodies for the writes. A replayed set write must send the same position
 * and the same body — idempotency is the server's, so the phone must not vary
 * a byte of it.
 */
class WorkoutApiTest {

    private fun ok(data: String) = 200 to """{"result":{"data":$data}}"""

    private val todayBody = """
        {"date":"2026-12-14","plan":null,"resume":null,
         "doors":[{"kind":"one-set","title":"One set","weekIndex":null,"sessionIndex":null,
                   "exercises":1,"sets":1,"durationMin":5,"durationBasis":"estimated"}],
         "week":[],"ifThen":null,"lapse":null,"sessionCount":0,
         "equipment":{"bands":0,"plates":0,"other":0},"empty":true}
    """

    private val sessionBody = """
        {"ref":"ref-0123456789","date":"2026-12-14","title":"Upper A","status":"active",
         "version":2,"planId":null,"weekIndex":null,"sessionIndex":null,
         "startedAt":1700000000000,"endedAt":null,"durationMin":null,"elapsedMin":4,
         "feltRpe":null,"notes":null,"legacy":false,"exercises":[],
         "setsLogged":0,"setsTotal":0,"next":null,"workJ":null,"tonnageKg":null}
    """

    private fun inputOf(path: String): JsonObject {
        val raw = path.substringAfter("input=", "")
        return Json.parseToJsonElement(URLDecoder.decode(raw.replace("%20", "+"), "UTF-8")).jsonObject
    }

    @Test
    fun readsAreGetsWithTheInputsTheServerDeclares() = runBlocking {
        StubServer { _, path, _ ->
            when (path.substringBefore('?')) {
                "/trpc/workoutSessions.today" -> ok(todayBody)
                "/trpc/workoutSessions.session" -> ok(sessionBody)
                "/trpc/workoutSessions.history" -> ok("""{"filter":"unfinished","rows":[],"total":2}""")
                else -> 404 to """{"error":{"message":"no route"}}"""
            }
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val api = WorkoutApi(client)
                val today = api.today("2026-12-14")
                assertTrue(today.empty)
                assertEquals("2026-12-14", today.date)

                val tree = api.session("ref-0123456789")
                assertEquals(2, tree?.version)

                val history = api.history(filter = "unfinished", limit = 10)
                assertEquals(2, history.total)
            }

            val (todayMethod, todayPath, _) = server.received[0]
            assertEquals("GET", todayMethod)
            assertTrue(todayPath.startsWith("/trpc/workoutSessions.today?input="))
            assertEquals("2026-12-14", inputOf(todayPath)["date"]?.jsonPrimitive?.content)

            val (sessionMethod, sessionPath, _) = server.received[1]
            assertEquals("GET", sessionMethod)
            assertEquals("ref-0123456789", inputOf(sessionPath)["ref"]?.jsonPrimitive?.content)

            val (historyMethod, historyPath, _) = server.received[2]
            assertEquals("GET", historyMethod)
            val historyInput = inputOf(historyPath)
            assertEquals("unfinished", historyInput["filter"]?.jsonPrimitive?.content)
            assertEquals("10", historyInput["limit"]?.jsonPrimitive?.content)
        }
    }

    @Test
    fun anOmittedDateSendsNoInputKeyAtAll() = runBlocking {
        StubServer { _, _, _ -> ok(todayBody) }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                WorkoutApi(client).today()
            }
            val (_, path, _) = server.received.single()
            assertEquals("/trpc/workoutSessions.today", path, "an omitted date sends no input")
        }
    }

    @Test
    fun sessionReadsNullAsNotASessionInsteadOfAnEmptyTree() = runBlocking {
        StubServer { _, _, _ -> ok("null") }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                assertNull(WorkoutApi(client).session("ref-missing"))
            }
        }
    }

    @Test
    fun openPostsTheSlotAndTheSeededExercises() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"active","version":0}""") }
            .use { server ->
                HealthForgeClient(server.baseUrl).use { client ->
                    val api = WorkoutApi(client)
                    api.open(
                        ref = "abcdef01",
                        date = "2026-12-14",
                        title = "Upper A",
                        slot = WorkoutSlot(planId = 7, weekIndex = 1, sessionIndex = 0),
                        exercises = listOf(
                            WorkoutExerciseInput(
                                position = 0,
                                name = "Z Press",
                                exerciseId = 4,
                                targetSets = 3,
                                targetReps = "8",
                            ),
                        ),
                    )
                }
                val (method, path, body) = server.received.single()
                assertEquals("POST", method)
                assertEquals("/trpc/workouts.sessions.open", path)
                val sent = Json.parseToJsonElement(body).jsonObject
                assertEquals("abcdef01", sent["ref"]?.jsonPrimitive?.content)
                assertEquals("2026-12-14", sent["date"]?.jsonPrimitive?.content)
                val plan = sent["plan"]?.jsonObject
                assertEquals("7", plan?.get("planId")?.jsonPrimitive?.content)
                val exercise = sent["exercises"]?.jsonArray?.single()?.jsonObject
                assertEquals("Z Press", exercise?.get("name")?.jsonPrimitive?.content)
                assertEquals("3", exercise?.get("targetSets")?.jsonPrimitive?.content)
                assertTrue("planId" !in (exercise?.keys ?: emptySet<String>()))
            }
    }

    @Test
    fun aBandSetSendsSetupBandsAttachmentsAndRomAndNoKg() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"active","version":1}""") }
            .use { server ->
                HealthForgeClient(server.baseUrl).use { client ->
                    WorkoutApi(client).upsertSet(
                        WorkoutSetWrite(
                            ref = "abcdef01",
                            exercise = WorkoutExerciseInput(
                                position = 0,
                                name = "Z Press",
                                exerciseId = 4,
                                targetSets = 3,
                                targetReps = "8",
                            ),
                            position = 2,
                            reps = 8,
                            rir = 2.0,
                            romMm = 304.0,
                            setup = WorkoutSetupWrite(
                                doubled = true,
                                orientation = "longways",
                                spacers = 1,
                                ropeLoops = 2,
                            ),
                            bands = listOf(3, 5),
                            attachments = listOf(
                                WorkoutAttachmentWrite("bar"),
                                WorkoutAttachmentWrite("door_anchor"),
                                WorkoutAttachmentWrite("other", label = "mat"),
                            ),
                        ),
                    )
                }
                val (method, path, body) = server.received.single()
                assertEquals("POST", method)
                assertEquals("/trpc/workouts.sets.upsert", path)
                val sent = Json.parseToJsonElement(body).jsonObject

                assertEquals("abcdef01", sent["ref"]?.jsonPrimitive?.content)
                assertEquals("2", sent["position"]?.jsonPrimitive?.content)
                assertEquals("logged", sent["state"]?.jsonPrimitive?.content)
                assertEquals("8", sent["reps"]?.jsonPrimitive?.content)
                assertTrue("kg" !in sent.keys, "a stack sends no kg — never a null, never a zero")
                assertEquals("304.0", sent["romMm"]?.jsonPrimitive?.content)

                val setup = sent["setup"]?.jsonObject
                assertEquals("true", setup?.get("doubled")?.jsonPrimitive?.content)
                assertEquals("longways", setup?.get("orientation")?.jsonPrimitive?.content)
                assertEquals("1", setup?.get("spacers")?.jsonPrimitive?.content)
                assertEquals("2", setup?.get("ropeLoops")?.jsonPrimitive?.content)

                assertEquals(
                    listOf("3", "5"),
                    sent["bands"]?.jsonArray?.map { it.jsonObject.getValue("equipmentId").jsonPrimitive.content },
                )
                val attachments = sent["attachments"]?.jsonArray?.map { it.jsonObject }
                assertEquals(3, attachments?.size)
                assertEquals("bar", attachments?.get(0)?.get("attachment")?.jsonPrimitive?.content)
                assertEquals("door_anchor", attachments?.get(1)?.get("attachment")?.jsonPrimitive?.content)
                assertEquals("other", attachments?.get(2)?.get("attachment")?.jsonPrimitive?.content)
                assertEquals("mat", attachments?.get(2)?.get("label")?.jsonPrimitive?.content)
            }
    }

    @Test
    fun aMassSetSendsKgAndNoStack() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"active","version":1}""") }
            .use { server ->
                HealthForgeClient(server.baseUrl).use { client ->
                    WorkoutApi(client).upsertSet(
                        WorkoutSetWrite(
                            ref = "abcdef01",
                            exercise = WorkoutExerciseInput(0, "Deadlift"),
                            position = 0,
                            reps = 5,
                            kg = 20.4,
                        ),
                    )
                }
                val sent = Json.parseToJsonElement(server.received.single().third).jsonObject
                assertEquals("20.4", sent["kg"]?.jsonPrimitive?.content)
                assertTrue("bands" !in sent.keys, "a mass set sends no stack")
                assertTrue("romMm" !in sent.keys)
            }
    }

    @Test
    fun aReplayedUpsertSendsTheSamePositionAndTheSameBody() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"active","version":1}""") }
            .use { server ->
                val write = WorkoutSetWrite(
                    ref = "abcdef01",
                    exercise = WorkoutExerciseInput(0, "Z Press", exerciseId = 4),
                    position = 3,
                    reps = 8,
                    rir = 1.0,
                    romMm = 304.0,
                    setup = WorkoutSetupWrite(doubled = false, orientation = "shortways"),
                    bands = listOf(3),
                    attachments = listOf(WorkoutAttachmentWrite("handle")),
                )
                HealthForgeClient(server.baseUrl).use { client ->
                    val api = WorkoutApi(client)
                    api.upsertSet(write)
                    api.upsertSet(write)
                }
                val bodies = server.received.map { it.third }
                assertEquals(2, bodies.size)
                assertEquals(bodies[0], bodies[1], "a replay must not vary a byte of the body")
                assertEquals(
                    "3",
                    Json.parseToJsonElement(bodies[1]).jsonObject["position"]?.jsonPrimitive?.content,
                )
            }
    }

    @Test
    fun closeCarriesTheCasVersionAndTheFeltAnswer() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"complete","version":4}""") }
            .use { server ->
                HealthForgeClient(server.baseUrl).use { client ->
                    WorkoutApi(client).close("abcdef01", version = 3, feltRpe = 8.0)
                }
                val (method, path, body) = server.received.single()
                assertEquals("POST", method)
                assertEquals("/trpc/workouts.sessions.close", path)
                val sent = Json.parseToJsonElement(body).jsonObject
                assertEquals("abcdef01", sent["ref"]?.jsonPrimitive?.content)
                assertEquals("3", sent["version"]?.jsonPrimitive?.content)
                assertEquals("8.0", sent["feltRpe"]?.jsonPrimitive?.content)
                assertTrue("notes" !in sent.keys)
            }
    }

    @Test
    fun abandonCarriesItsConfirmation() = runBlocking {
        StubServer { _, _, _ -> ok("""{"ref":"abc","title":"Upper A","status":"abandoned","version":3}""") }
            .use { server ->
                HealthForgeClient(server.baseUrl).use { client ->
                    WorkoutApi(client).abandon("abcdef01", version = 2)
                }
                val sent = Json.parseToJsonElement(server.received.single().third).jsonObject
                assertEquals("true", sent["confirm"]?.jsonPrimitive?.content)
                assertEquals("2", sent["version"]?.jsonPrimitive?.content)
            }
    }

    @Test
    fun bandForcePostsTheStackTheRomAndTheReps() = runBlocking {
        StubServer { _, _, _ ->
            ok(
                """
                {"forceModel":"neo_hookean_v1","romIn":20,"reps":8,"bands":[],
                 "stackForceBottomLbf":20.6,"stackForceTopLbf":35.4,"meanForceLbf":28,
                 "workPerSetInLbf":230,"workTotalInLbf":1840,"estimated":true,"note":"estimated"}
                """,
            )
        }.use { server ->
            HealthForgeClient(server.baseUrl).use { client ->
                val read = WorkoutApi(client).bandForce(
                    BandForceQuery(
                        stack = listOf(BandForceItem(3, doubled = true)),
                        romIn = 20.0,
                        reps = 8,
                    ),
                )
                assertEquals(1840.0, read.workTotalInLbf)
            }
            val (method, path, _) = server.received.single()
            assertEquals("GET", method, "bandForce is a read, so a retry is always safe")
            assertTrue(path.startsWith("/trpc/equipment.bandForce?input="))
            val sent = inputOf(path)
            val item = sent["stack"]?.jsonArray?.single()?.jsonObject
            assertEquals("3", item?.get("equipmentId")?.jsonPrimitive?.content)
            assertEquals("true", item?.get("doubled")?.jsonPrimitive?.content)
            assertEquals("20.0", sent["romIn"]?.jsonPrimitive?.content)
            assertEquals("8", sent["reps"]?.jsonPrimitive?.content)
        }
    }

    @Test
    fun theRefIsThirtyTwoLowercaseHexCharacters() {
        val ref = mintWorkoutRef()
        assertEquals(32, ref.length)
        assertTrue(ref.all { it in '0'..'9' || it in 'a'..'f' }, "the ref is letters and digits only")
    }
}
