package com.loosewire.healthforge

import android.Manifest
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.checkPermission
import com.thelightphone.sdk.rememberPermissionRequestLauncher
import com.thelightphone.sdk.shared.LightResult
import com.thelightphone.sdk.shared.LightServiceMethod
import com.thelightphone.sdk.ui.LightBarcodeFormats
import com.thelightphone.sdk.ui.LightCodeScanner
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.withTimeoutOrNull

/**
 * The symbologies on a grocery pack. Deliberately not QR: a shopping code is a
 * product number, and advertising QR codes are not food.
 */
private val GROCERY_FORMATS = listOf(
    LightBarcodeFormats.EAN_13,
    LightBarcodeFormats.EAN_8,
    LightBarcodeFormats.UPC_A,
    LightBarcodeFormats.UPC_E,
    LightBarcodeFormats.ITF,
)

private const val TITLE = "Scan barcode"

/**
 * How long to wait for LightOS to answer the camera-permission RPC. The SDK's
 * own call already gives up on binding after 5 s ("Unable to bind to server"),
 * so this ceiling only catches a bound-but-hung server.
 */
private const val PERMISSION_TIMEOUT_S = 6

private const val NO_SERVER_REASON = "No LightOS server answered the camera check."

/** What LightOS said about the camera, with the failure kept as its own state. */
internal sealed interface CameraCheck {
    data object Granted : CameraCheck
    data object Denied : CameraCheck

    /**
     * The RPC could not answer. This is **not** a permission decision, and it is
     * never collapsed into one: [reason] is the one line shown instead of a
     * viewfinder that would be black on real hardware.
     */
    data class Unavailable(val reason: String) : CameraCheck
}

/**
 * The one line for a permission RPC that failed. A missing LightOS server and a
 * server that answered with an error are different facts and read differently.
 */
internal fun cameraCheckFailureFor(message: String?): String {
    val text = message?.trim().orEmpty()
    return when {
        text.isEmpty() -> "The camera check failed without an answer."
        text.contains("unable to bind", ignoreCase = true) ||
            text.contains("not connected", ignoreCase = true) -> NO_SERVER_REASON
        else -> "The camera check failed: $text"
    }
}

/**
 * The camera, on the food path.
 *
 * The SDK's full-screen scanner owns the preview, the viewfinder and the decode
 * (CameraX + ML Kit live inside the SDK, so the tool adds no dependency). This
 * screen asks the permission question first and renders the answer:
 *
 * - granted → the scanner, with no prompt;
 * - denied → the scanner, which asks LightOS's own permission component and
 *   re-checks on the way back (the SDK's documented flow);
 * - unavailable → an honest one-line state naming why, with an explicit "use
 *   the camera anyway" for a build whose platform grant came from elsewhere
 *   (a stock AVD). A failed or slow RPC is never treated as "granted" behind
 *   the user's back — on real hardware that would be a black viewfinder.
 *
 * The decode is handed back with `goBack(value)`: the scanner pops first and the
 * caller pushes the next screen, the order the SDK's own docs require.
 */
internal class ScanScreen(activity: SealedLightActivity) : NativeScreen<String>(activity) {

    @Composable
    override fun Content() {
        // The decode arrives on the analyser thread; holding it in state and
        // navigating from a LaunchedEffect is what the scanner's docs prescribe.
        var scanned by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(scanned) {
            scanned?.let { value -> goBack(value) }
        }

        // null = the question is still being asked. Every other outcome is
        // rendered; nothing falls through to a camera that may not open.
        var check by remember { mutableStateOf<CameraCheck?>(null) }
        var usingPlatformGrant by remember { mutableStateOf(false) }
        LaunchedEffect(Unit) { check = probeCamera() }

        val serverRequest = rememberPermissionRequestLauncher(Manifest.permission.CAMERA)

        val permissionCheck: suspend () -> Result<Boolean> = {
            if (usingPlatformGrant) {
                Result.success(true)
            } else {
                when (val answer = probeCamera()) {
                    CameraCheck.Granted -> {
                        check = answer
                        Result.success(true)
                    }
                    CameraCheck.Denied -> {
                        check = answer
                        // The scanner then launches LightOS's own permission
                        // component and asks again when the user comes back.
                        Result.success(false)
                    }
                    is CameraCheck.Unavailable -> {
                        check = answer
                        Result.failure(IllegalStateException(answer.reason))
                    }
                }
            }
        }

        when (val current = check) {
            null -> Frame(title = TITLE) {
                BodyText("Checking the camera…", secondary = true)
            }

            is CameraCheck.Unavailable -> {
                if (usingPlatformGrant) {
                    Scanner(permissionCheck, serverRequest, onScanned = { value -> if (scanned == null) scanned = value })
                } else {
                    Frame(title = TITLE) {
                        Heading("Camera check unavailable")
                        BodyText(current.reason, secondary = true)
                        BodyText(
                            "The camera key needs LightOS with a current BrightControl. " +
                                "If the viewfinder stays dark below, this build holds no camera permission.",
                            secondary = true,
                        )
                        Rule()
                        ActionButton("Use the camera anyway") { usingPlatformGrant = true }
                    }
                }
            }

            else -> Scanner(permissionCheck, serverRequest, onScanned = { value -> if (scanned == null) scanned = value })
        }
    }

    @Composable
    private fun Scanner(
        permissionCheck: suspend () -> Result<Boolean>,
        serverRequest: com.thelightphone.sdk.PermissionRequestLauncher?,
        onScanned: (String) -> Unit,
    ) {
        LightCodeScanner(
            onBack = { goBack(null) },
            title = TITLE,
            checkCameraPermission = permissionCheck,
            launchCameraPermissionRequest = { serverRequest?.launch() },
            formats = GROCERY_FORMATS,
            onScannedBarcode = { decoded -> onScanned(decoded.value) },
        )
    }

    /**
     * Ask LightOS for the camera permission. A denial is a denial; an RPC that
     * throws, times out or answers with an error is [CameraCheck.Unavailable],
     * never a silent "yes".
     */
    private suspend fun probeCamera(): CameraCheck {
        val answer = withTimeoutOrNull(PERMISSION_TIMEOUT_S * 1_000L) {
            try {
                when (val result = checkPermission(Manifest.permission.CAMERA)) {
                    is LightResult.Success ->
                        if (result.data.permissionResult == LightServiceMethod.GetPermission.Result.Granted) {
                            CameraCheck.Granted
                        } else {
                            CameraCheck.Denied
                        }
                    is LightResult.Error -> CameraCheck.Unavailable(cameraCheckFailureFor(result.extra))
                }
            } catch (cancelled: CancellationException) {
                throw cancelled
            } catch (error: Exception) {
                CameraCheck.Unavailable(cameraCheckFailureFor(error.message))
            }
        }
        return answer
            ?: CameraCheck.Unavailable("LightOS did not answer the camera check within $PERMISSION_TIMEOUT_S s.")
    }
}
