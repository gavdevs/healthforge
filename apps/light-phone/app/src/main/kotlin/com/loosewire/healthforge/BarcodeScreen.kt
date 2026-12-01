package com.loosewire.healthforge

import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.setValue
import com.thelightphone.sdk.SealedLightActivity
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.launch

/**
 * One scanned code, asked once: the server resolves it (its own cache, then the
 * live sources it keeps) and this screen shows the three honest outcomes.
 *
 * - found: pop with the food; the caller pushes the **existing** grams screen,
 *   so a scan and a search end in exactly the same place.
 * - not found: say so in one line and offer the only real next move — type the
 *   label in as a custom food — or scan again.
 * - the lookup itself failed: the server's own words, a retry, and no pretence
 *   that the product does not exist.
 *
 * The label fields live on the screen instance, not in `remember`: the SDK
 * disposes a screen's composition while a screen it pushed (the text editor) is
 * on top, and remembered state would silently reset on the way back.
 */
internal class BarcodeScreen(
    activity: SealedLightActivity,
    rawBarcode: String,
    private val client: HealthForgeClient,
) : NativeScreen<BarcodeOutcome>(activity) {

    private val code: String? = gtin13(rawBarcode)

    private var step by mutableStateOf<Step>(if (code == null) Step.Invalid else Step.Looking)
    private var name by mutableStateOf("")
    private var brand by mutableStateOf("")
    private var kcal by mutableStateOf("")
    private var protein by mutableStateOf("")
    private var carbs by mutableStateOf("")
    private var fat by mutableStateOf("")
    private var saving by mutableStateOf(false)
    private var errorLine by mutableStateOf<String?>(null)
    private var asked by mutableStateOf(false)

    override fun willShow() {
        if (asked) return
        asked = true
        val barcode = code ?: return
        scope.launch { look(barcode) }
    }

    private suspend fun look(barcode: String) {
        step = Step.Looking
        errorLine = null
        step = try {
            val answer = client.lookupBarcode(barcode)
            val food = answer.food
            if (answer.found && food != null) Step.Found(food, answer.via)
            else Step.Missing(answer.note)
        } catch (cancelled: CancellationException) {
            throw cancelled
        } catch (error: Exception) {
            Step.Failed(error.message ?: "The lookup failed.")
        }
    }

    @Composable
    override fun Content() {
        val current = step
        Frame(title = if (current == Step.Draft) "New food" else "Barcode", backLabel = "Back") {
            when (current) {
                Step.Looking -> BodyText("Looking up " + (code ?: "that code") + "…", secondary = true)

                is Step.Found -> {
                    // The grams screen is the next screen, never a second
                    // logging path: hand the food up and let the caller push it.
                    LaunchedEffect(current) {
                        goBack(BarcodeOutcome.Food(foodHitOf(current.food), barcodeStatus(current.via)))
                    }
                }

                is Step.Missing -> {
                    Heading("No food for that barcode")
                    BodyText(current.note ?: "No source knows this product.", secondary = true)
                    Rule()
                    ActionButton("Create a custom food") {
                        errorLine = null
                        step = Step.Draft
                    }
                    ActionButton("Scan again") { goBack(BarcodeOutcome.Rescan) }
                    BodyText(code.orEmpty(), secondary = true)
                }

                is Step.Failed -> {
                    Heading("Lookup failed")
                    BodyText(current.message, secondary = true)
                    Rule()
                    ActionButton("Try again") {
                        val barcode = code
                        if (barcode == null) step = Step.Invalid
                        else scope.launch { look(barcode) }
                    }
                    ActionButton("Scan again") { goBack(BarcodeOutcome.Rescan) }
                }

                Step.Invalid -> {
                    Heading("Not a barcode")
                    BodyText(
                        "A product code is 8 to 14 digits. That scan was not one, so nothing was sent.",
                        secondary = true,
                    )
                    Rule()
                    ActionButton("Scan again") { goBack(BarcodeOutcome.Rescan) }
                }

                Step.Draft -> LabelDraft()
            }
        }
    }

    /** The label, typed in — the one honest way to add a food nobody carries. */
    @Composable
    private fun LabelDraft() {
        BodyText("Name and kcal per 100 g come off the label; the rest can wait.", secondary = true)
        TapRow("Name", name.ifBlank { "required" }) { edit("Name", name) { name = it } }
        TapRow("Brand", brand.ifBlank { "—" }) { edit("Brand", brand) { brand = it } }
        TapRow("kcal / 100 g", kcal.ifBlank { "required" }) { edit("kcal per 100 g", kcal) { kcal = it } }
        TapRow("Protein / 100 g", protein.ifBlank { "—" }) { edit("Protein per 100 g", protein) { protein = it } }
        TapRow("Carbs / 100 g", carbs.ifBlank { "—" }) { edit("Carbs per 100 g", carbs) { carbs = it } }
        TapRow("Fat / 100 g", fat.ifBlank { "—" }) { edit("Fat per 100 g", fat) { fat = it } }
        Rule()
        val kcalValue = numberOrNull(kcal)
        val ready = name.isNotBlank() && kcalValue != null
        ActionButton(
            if (saving) "Saving…" else "Save and weigh",
            enabled = ready && !saving,
        ) {
            kcalValue?.let { save(it) }
        }
        errorLine?.let { BodyText(it, secondary = true) }
    }

    private fun save(kcalPer100: Double) {
        if (saving) return
        saving = true
        errorLine = null
        scope.launch {
            try {
                val food = client.createCustomFood(
                    name = name.trim(),
                    brand = brand.trim().ifBlank { null },
                    kcal = kcalPer100,
                    proteinG = numberOrNull(protein),
                    carbsG = numberOrNull(carbs),
                    fatG = numberOrNull(fat),
                )
                goBack(BarcodeOutcome.Food(foodHitOf(food), "custom food · from the label"))
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                saving = false
                errorLine = error.message ?: "Could not save that food."
            }
        }
    }

    private fun edit(title: String, current: String, onValue: (String) -> Unit) {
        navigateTo({ TextEditorScreen(it, title, current) }, { text -> onValue(text.trim()) })
    }

    /** "12,5" and "12.5" both mean 12.5; a non-number is no value at all. */
    private fun numberOrNull(text: String): Double? =
        text.trim().replace(',', '.').toDoubleOrNull()?.takeIf { it >= 0 && it.isFinite() }

    private sealed interface Step {
        data object Looking : Step
        data class Found(val food: FoodCard, val via: String?) : Step
        data class Missing(val note: String?) : Step
        data class Failed(val message: String) : Step
        data object Invalid : Step
        data object Draft : Step
    }
}
