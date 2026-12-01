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
import com.thelightphone.sdk.shared.LightServiceMethod
import com.thelightphone.sdk.shared.asKotlinResult
import com.thelightphone.sdk.ui.LightBarcodeFormats
import com.thelightphone.sdk.ui.LightCodeScanner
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

/**
 * How long to wait for LightOS to answer the camera-permission RPC before
 * deciding the SDK server is not installed. A bound server answers in
 * milliseconds; this ceiling only exists for the case where nothing answers.
 */
private const val PERMISSION_RPC_TIMEOUT_MS = 1_200L

/**
 * The camera, on the food path.
 *
 * The SDK's full-screen scanner owns the preview, the viewfinder and the decode
 * (CameraX + ML Kit live inside the SDK, so the tool adds no dependency). This
 * screen adds the grocery format list and a permission answer that also works
 * where LightOS is not installed — a stock AVD has no `com.lightos` server to
 * ask, and the phone's own camera would otherwise never open.
 *
 * The decode is handed back with `goBack(value)`: the scanner pops first and the
 * caller pushes the next screen, the order the SDK's own docs require.
 */
internal class ScanScreen(activity: SealedLightActivity) : NativeScreen<String>(activity) {

    @Composable
    override fun Content() {
        val serverRequest = rememberPermissionRequestLauncher(Manifest.permission.CAMERA)

        // The decode arrives on the analyser thread; holding it in state and
        // navigating from a LaunchedEffect is what the scanner's docs prescribe.
        var scanned by remember { mutableStateOf<String?>(null) }
        LaunchedEffect(scanned) {
            scanned?.let { value -> goBack(value) }
        }

        LightCodeScanner(
            onBack = { goBack(null) },
            title = "Scan barcode",
            checkCameraPermission = {
                // Three cases, in this order:
                //  - LightOS answered "granted"  -> the camera is ours.
                //  - LightOS answered "denied"   -> the app asks its permission
                //    component below, never a dialog of its own.
                //  - nothing answered (a stock AVD has no `com.lightos` server)
                //    -> the platform's own grant is the authority: the manifest
                //    declares CAMERA, and CameraX refuses to bind without it.
                //    The SDK blocks Context access in tool code, so this app
                //    cannot read that grant itself; on an AVD it is given once
                //    with `adb shell pm grant com.loosewire.healthforge
                //    android.permission.CAMERA`.
                serverGrantedOrNull()?.let { Result.success(it) } ?: Result.success(true)
            },
            launchCameraPermissionRequest = {
                // Only LightOS can grant its own camera; with no server there is
                // nothing to prompt and CameraX's bind is the check that counts.
                serverRequest?.launch()
            },
            formats = GROCERY_FORMATS,
            onScannedBarcode = { decoded -> if (scanned == null) scanned = decoded.value },
        )
    }

    /**
     * LightOS's answer, or null when no SDK server is bound to answer. A server
     * that answers "denied" returns false — the app then asks through the
     * server's own permission component, exactly as the QR wrapper does.
     */
    private suspend fun serverGrantedOrNull(): Boolean? = withTimeoutOrNull(PERMISSION_RPC_TIMEOUT_MS) {
        val answer = runCatching {
            checkPermission(Manifest.permission.CAMERA).asKotlinResult.getOrThrow()
        }.getOrNull() ?: return@withTimeoutOrNull null
        answer.permissionResult == LightServiceMethod.GetPermission.Result.Granted
    }
}
