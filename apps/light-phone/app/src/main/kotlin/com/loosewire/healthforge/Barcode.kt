package com.loosewire.healthforge

/**
 * The barcode rule this app shares with the server.
 *
 * GTIN-13 is the canonical form: 8–14 digits arrive from the decoder, shorter
 * codes (a 12-digit UPC-A is the common one) are left-padded, and a 14-digit
 * GTIN is trimmed to its last 13. This is the same arithmetic
 * `toGtin13()` applies in `apps/api/src/features/foodapi/fatsecret.ts`, so the
 * code the phone sends is the code the chain looks up and stores.
 *
 * A UPC-E or EAN-8 code is 8 digits and gets the same left-padding: the server
 * applies that rule to every 8-digit code, so the phone must not invent a
 * different one. A padded short code that no source knows ends in the honest
 * "not found" state, never in a wrong product.
 */
internal fun gtin13(raw: String): String? {
    val digits = raw.filter { it.isDigit() }
    if (digits.length < 8 || digits.length > 14) return null
    return if (digits.length > 13) digits.takeLast(13) else digits.padStart(13, '0')
}

/** What a scan hands back to the screen underneath it. */
internal sealed interface BarcodeOutcome {
    /**
     * A food to weigh. [status] is the one status line the grams screen shows,
     * e.g. "cached · instant" — where the answer came from, in the app's words.
     */
    data class Food(val hit: FoodHit, val status: String) : BarcodeOutcome

    /** Nothing found and the owner wants another try. */
    data object Rescan : BarcodeOutcome
}

/** Which rung of the barcode chain answered, said plainly. */
internal fun barcodeStatus(via: String?): String = when (via) {
    "cache" -> "cached · instant"
    "fatsecret" -> "FatSecret"
    "off" -> "Open Food Facts"
    else -> "live"
}
