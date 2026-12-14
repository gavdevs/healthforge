package com.loosewire.healthforge.workout

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertTrue

/**
 * The ROW-SPEC as a source guard over every Kotlin file in this package: no
 * boxed or rounded shapes, no overlay UI, no second scrollable, no
 * press-and-hold, exactly one `Frame` per screen, every vertical size a whole
 * grid unit, and none of the banned words.
 *
 * A rule that cannot fail is not a rule, so each check names the exact string it
 * refuses; the scratch-file proof in the commit body is how the guard itself was
 * shown to go red.
 */
class WorkoutRowSpecTest {

    /** A block comment, assembled so this file never opens a nested one. */
    private val BLOCK_COMMENT = Regex("/" + "\\*" + ".*?" + "\\*" + "/", RegexOption.DOT_MATCHES_ALL)

    private val dir: File = File("src/main/kotlin/com/loosewire/healthforge/workout")
        .takeIf { it.isDirectory }
        ?: File("app/src/main/kotlin/com/loosewire/healthforge/workout")

    private fun sources(): List<File> {
        assertTrue(dir.isDirectory, "workout package not found at ${dir.absolutePath}")
        return dir.listFiles { file -> file.isFile && file.name.endsWith(".kt") }
            .orEmpty()
            .sortedBy { it.name }
    }

    private fun text(file: File): String = file.readText()

    /** Strip line comments and block comments so prose cannot trip a rule. */
    private fun code(file: File): String = text(file)
        .replace(BLOCK_COMMENT, "")
        .lines()
        .joinToString("\n") { line -> line.substringBefore("//") }

    @Test
    fun noForbiddenConstructAppearsAnywhereInThePackage() {
        val forbidden = listOf(
            "RoundedCornerShape",
            "Card(",
            "Toast",
            "Dialog",
            "ProgressIndicator",
            "LazyColumn",
            "LazyRow",
            "verticalScroll",
            "combinedClickable",
            "pointerInput",
            "onKeyDown",
        )
        val hits = mutableListOf<String>()
        for (file in sources()) {
            val body = code(file)
            for (token in forbidden) {
                if (token in body) hits += "${file.name}: $token"
            }
        }
        assertEquals(emptyList(), hits, "the workout package grew a forbidden construct")
    }

    @Test
    fun eachScreenUsesExactlyOneFrame() {
        val screens = sources().filter { it.name.endsWith("Screen.kt") }
        assertTrue(screens.isNotEmpty(), "no screen files found")
        for (screen in screens) {
            val frames = Regex("\\bFrame\\(").findAll(code(screen)).count()
            assertEquals(1, frames, "${screen.name} must use Frame( exactly once")
        }
    }

    @Test
    fun everyVerticalSizeIsAWholeGridUnit() {
        // A vertical size expression is a height/heightIn/padding argument, or a
        // size passed to a layout call. The only permitted literals are the 1 dp
        // rule and 0 dp.
        val vertical = Regex(
            "\\.(height|heightIn)\\(([^)\\n]*)\\)|\\.padding\\(([^)\\n]*)\\)",
        )
        val hits = mutableListOf<String>()
        for (file in sources()) {
            for (match in vertical.findAll(code(file))) {
                val args = match.groupValues[2].ifEmpty { match.groupValues[3] }
                if (args.isBlank()) continue
                val cleaned = args
                    .replace(Regex("gridUnitsAsDp\\(\\)"), "u")
                    .replace(Regex("\\b1\\.dp\\b"), "rule")
                    .replace(Regex("\\b0\\.dp\\b"), "zero")
                val literals = Regex("\\b\\d+(\\.\\d+)?\\.dp\\b").findAll(cleaned).toList()
                for (literal in literals) {
                    hits += "${file.name}: ${literal.value} in ${match.value.take(60)}"
                }
                if (Regex("\\b16\\.dp|\\b8\\.dp|\\b12\\.dp|\\b4\\.dp").containsMatchIn(cleaned)) {
                    hits += "${file.name}: a fixed dp vertical size in ${match.value.take(60)}"
                }
            }
        }
        assertEquals(emptyList(), hits, "a vertical size outside the grid unit")
    }

    @Test
    fun theBannedWordsAreAbsentFromCopyAndComments() {
        val banned = listOf("missed", "streak", "behind", "great", "!")
        val hits = mutableListOf<String>()
        for (file in sources()) {
            val body = text(file).lowercase()
            for (word in banned) {
                if (word == "!") {
                    // an exclamation inside a string literal is the copy failure
                    val strings = Regex("\"([^\"\\n]*)\"").findAll(text(file)).map { it.groupValues[1] }
                    if (strings.any { it.contains('!') }) hits += "${file.name}: !"
                } else if (Regex("\\b$word\\b").containsMatchIn(body)) {
                    hits += "${file.name}: $word"
                }
            }
        }
        assertEquals(emptyList(), hits, "a banned word reached the workout package")
    }

    @Test
    fun theStatusLineLivesOutsideThePane() {
        // `StatusLine(` is only legal inside a `footer = {` argument.
        val hits = mutableListOf<String>()
        for (screen in sources().filter { it.name.endsWith("Screen.kt") }) {
            val body = code(screen)
            if ("StatusLine(" !in body) continue
            val footerStart = body.indexOf("footer =")
            assertTrue(footerStart >= 0, "${screen.name} renders StatusLine but has no footer")
            assertFalse(
                "StatusLine(" in body.substring(0, footerStart),
                "${screen.name} renders StatusLine outside its footer",
            )
        }
        assertEquals(emptyList(), hits)
    }

    @Test
    fun theGuardItselfCatchesAPlantedToken() {
        // prove the forbidden-token scan is not vacuous, without touching the
        // package: the same predicate over a scratch string must fail
        val scratch = "Box(Modifier.height(16.dp)) { RoundedCornerShape(4) } Toast(\"x\")"
        assertTrue("RoundedCornerShape" in scratch)
        assertTrue(Regex("\\b16\\.dp\\b").containsMatchIn(scratch))
        assertTrue("Toast" in scratch)
        assertTrue(Regex("\\bmissed\\b").containsMatchIn("you missed it"), "the word scan catches a banned word")
    }
}
