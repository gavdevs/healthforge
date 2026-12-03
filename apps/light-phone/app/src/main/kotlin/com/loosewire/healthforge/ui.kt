package com.loosewire.healthforge

import android.view.KeyEvent
import androidx.compose.foundation.ScrollState
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.remember
import androidx.compose.runtime.SideEffect
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.drawscope.DrawScope
import androidx.compose.ui.graphics.painter.Painter
import androidx.compose.ui.res.painterResource
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.selected
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextOverflow
import androidx.compose.ui.unit.dp
import com.thelightphone.sdk.SealedLightActivity
import com.thelightphone.sdk.SimpleLightScreen
import com.thelightphone.sdk.ui.LightBarButton
import com.thelightphone.sdk.ui.LightBottomBar
import com.thelightphone.sdk.ui.LightIcons
import com.thelightphone.sdk.ui.LightText
import com.thelightphone.sdk.ui.LightTextVariant
import com.thelightphone.sdk.ui.LightTheme
import com.thelightphone.sdk.ui.LightThemeColors
import com.thelightphone.sdk.ui.LightThemeTokens
import com.thelightphone.sdk.ui.LightTopBar
import com.thelightphone.sdk.ui.LightTopBarCenter
import com.thelightphone.sdk.ui.gridUnitsAsDp
import com.thelightphone.sdk.ui.lightClickable
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.cancel
import kotlinx.coroutines.cancelChildren

/**
 * The hardware wheel. LightOS delivers each notch as a key event (317 = up,
 * 318 = down); claiming both actions is what keeps an unclaimed notch from
 * becoming a brightness step and an unclaimed press from becoming the torch.
 * Those two codes exist only on LightOS's input stack — a stock AVD reports
 * them as KEYCODE_UNKNOWN, so they cannot be injected there.
 */
internal object Wheel {
    const val PREVIOUS = 317
    const val NEXT = 318
    const val NOTCH_PX = 150f

    fun delta(keyCode: Int): Float? = when (keyCode) {
        PREVIOUS -> -NOTCH_PX
        NEXT -> NOTCH_PX
        else -> null
    }
}

/**
 * The camera/shutter key. The pinned keyboard library maps **two** codes to the
 * one physical key — `ShutterPressed` (27, Android's `KEYCODE_CAMERA`) on a full
 * press and `ShutterHalfPressed` (80) on a half press — and `LightActivity`
 * forwards every code in `LightDeviceKeys.mapping` to LightOS when the active
 * screen does not claim it. Claiming only 27 would leave the half press opening
 * LightOS's own camera underneath this app, which is the failure the claim
 * exists to prevent. Both are consumed; only the full press acts.
 */
internal object CameraKey {
    const val PRESSED = 27
    const val HALF_PRESSED = 80

    /** Every code the one physical key can arrive as. */
    val CLAIMED = setOf(PRESSED, HALF_PRESSED)

    fun isClaimed(keyCode: Int): Boolean = keyCode in CLAIMED
}

enum class MainSection(val label: String) {
    Today("Today"),
    Log("Log"),
    Body("Body"),
    Plan("Plan"),
}

/** The SDK discards a screen's composition when another screen covers it. */
internal class PaneScrolls {
    private val states = mutableMapOf<Any, ScrollState>()

    operator fun get(key: Any): ScrollState = states.getOrPut(key) { ScrollState(0) }
}

internal typealias EditNativeText = (String, String, (String) -> Unit) -> Unit

/**
 * Every framed screen has one scroll pane, with physical wheel notches routed
 * to that pane rather than forwarded to LightOS.
 */
abstract class NativeScreen<R>(activity: SealedLightActivity) : SimpleLightScreen<R>(activity) {
    protected val scope = CoroutineScope(SupervisorJob() + Dispatchers.Main.immediate)
    private val scrolls = PaneScrolls()
    private var wheelScroll: ScrollState? = null

    /**
     * What this screen does with the camera key. Null means "nothing", which is
     * still an answer: see [onKeyDown].
     */
    protected var cameraKeyAction: (() -> Unit)? = null

    override fun willHide() {
        scope.coroutineContext.cancelChildren()
    }

    override fun onAppPause() {
        willHide()
    }

    override fun onScreenDestroy() {
        willHide()
        scope.cancel()
    }

    /**
     * The camera key is claimed on every screen, wired or not.
     *
     * `LightActivity` forwards any key this screen does not claim to LightOS
     * (`LightDeviceKeys.mapping` contains 27), and LightOS opens its own camera
     * on the shutter — the phone's camera app appearing underneath this one,
     * with no way back except Home. Claiming the key and doing nothing is the
     * only honest alternative: the key never leaves the app it was pressed in.
     */
    override fun onKeyDown(keyCode: Int, event: KeyEvent): Boolean {
        if (CameraKey.isClaimed(keyCode)) {
            // A half press is a focus gesture, not a shutter: consume it so it
            // never leaves the app, and do nothing.
            if (keyCode == CameraKey.PRESSED && event.repeatCount == 0) cameraKeyAction?.invoke()
            return true
        }
        val delta = Wheel.delta(keyCode) ?: return false
        wheelScroll?.dispatchRawDelta(delta)
        return true
    }

    override fun onKeyUp(keyCode: Int, event: KeyEvent): Boolean =
        CameraKey.isClaimed(keyCode) || Wheel.delta(keyCode) != null

    @Composable
    protected fun Frame(
        title: String,
        modifier: Modifier = Modifier,
        backLabel: String = "Back",
        main: MainSection? = null,
        onMain: ((MainSection) -> Unit)? = null,
        right: LightBarButton? = null,
        scrollKey: Any = main ?: title,
        labelLayout: Boolean = false,
        footer: (@Composable () -> Unit)? = null,
        content: @Composable ColumnScope.() -> Unit,
    ) {
        val scroll = scrolls[scrollKey]
        SideEffect { wheelScroll = scroll }
        LightTheme(colors = LightThemeColors.Dark) {
            Column(modifier.fillMaxSize().background(LightThemeTokens.colors.background)) {
                LightTopBar(
                    leftButton = if (backLabel.isEmpty()) null else LightBarButton.Text(
                        backLabel,
                        onClick = { goBack(null) },
                    ),
                    center = LightTopBarCenter.Text(title),
                    rightButton = right,
                )
                key(scrollKey) {
                    Column(
                        Modifier.weight(1f).fillMaxWidth().verticalScroll(scroll)
                            .padding(horizontal = 1f.gridUnitsAsDp())
                            .padding(bottom = 1f.gridUnitsAsDp()),
                        verticalArrangement = Arrangement.spacedBy(
                            if (labelLayout) 0.dp else 0.5f.gridUnitsAsDp(),
                        ),
                        content = content,
                    )
                }
                if (footer != null) {
                    Box(
                        Modifier.fillMaxWidth().padding(horizontal = 1f.gridUnitsAsDp()),
                        contentAlignment = Alignment.CenterStart,
                    ) { footer() }
                }
                if (main != null && onMain != null) MainNavigation(main, onMain)
            }
        }
    }
}

@Composable
private fun MainNavigation(current: MainSection, onSelect: (MainSection) -> Unit) {
    LightBottomBar(items = MainSection.entries.map { section ->
        val icon = when (section) {
            MainSection.Today -> LightIcons.HOME
            MainSection.Log -> LightIcons.SEARCH
            MainSection.Body -> LightIcons.LIST
            MainSection.Plan -> LightIcons.COMPOSE_MESSAGE
        }
        val source = painterResource(icon.drawableResource)
        val active = section == current
        val colors = LightThemeTokens.colors
        val tint = if (active) colors.content else colors.contentSecondary
        LightBarButton.Icon(
            painter = remember(source, tint) {
                object : Painter() {
                    override val intrinsicSize = source.intrinsicSize
                    override fun DrawScope.onDraw() {
                        with(source) { draw(size, colorFilter = ColorFilter.tint(tint)) }
                    }
                }
            },
            onClick = if (active) null else { { onSelect(section) } },
            contentDescription = section.label,
            sizeUnits = 1.5f,
        )
    })
}

/** The one separator: a 1dp rule. Nothing on this phone is boxed or filled. */
@Composable
internal fun Rule(modifier: Modifier = Modifier) {
    Box(Modifier.fillMaxWidth().height(1.dp).background(LightThemeTokens.colors.contentSecondary).then(modifier))
}

@Composable
internal fun BodyText(text: String, secondary: Boolean = false, modifier: Modifier = Modifier) {
    LightText(
        text,
        if (secondary) LightTextVariant.Detail else LightTextVariant.ParagraphWide,
        lighten = secondary,
        modifier = modifier,
    )
}

@Composable
internal fun Heading(text: String, modifier: Modifier = Modifier) {
    LightText(
        text.uppercase(),
        LightTextVariant.Detail,
        lighten = true,
        maxLines = 1,
        overflow = TextOverflow.Ellipsis,
        modifier = modifier.padding(top = 0.5f.gridUnitsAsDp()),
    )
}

/** left label, right value: the only table this app has. */
@Composable
internal fun KeyValueRow(left: String, right: String, emphasised: Boolean = false) {
    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.Top) {
        LightText(
            left,
            if (emphasised) LightTextVariant.Heading else LightTextVariant.ParagraphWide,
            maxLines = 2,
            overflow = TextOverflow.Ellipsis,
            modifier = Modifier.weight(1f),
        )
        Spacer(Modifier.width(0.5f.gridUnitsAsDp()))
        LightText(
            right,
            if (emphasised) LightTextVariant.Heading else LightTextVariant.ParagraphWide,
            align = TextAlign.End,
            maxLines = 1,
        )
    }
}

/**
 * A value against its target, drawn as the same 1dp rule the rest of the app
 * uses: the unfilled track is secondary, the consumed segment is content.
 */
@Composable
internal fun Meter(fraction: Float, modifier: Modifier = Modifier) {
    val clamped = fraction.coerceIn(0f, 1f)
    Box(modifier.fillMaxWidth().height(1.dp).background(LightThemeTokens.colors.contentSecondary)) {
        Box(
            Modifier.fillMaxHeight().fillMaxWidth(clamped).background(LightThemeTokens.colors.content),
        )
    }
}

@Composable
internal fun ActionButton(
    label: String,
    enabled: Boolean = true,
    selected: Boolean = false,
    modifier: Modifier = Modifier,
    action: () -> Unit,
) {
    val colors = LightThemeTokens.colors
    Box(
        modifier.semantics { this.selected = selected }
            .lightClickable(enabled = enabled, role = Role.Button, onClick = action)
            .heightIn(min = 44.dp)
            .border(1.dp, colors.contentSecondary)
            .background(if (selected) colors.content else colors.background)
            .padding(horizontal = 0.5f.gridUnitsAsDp(), vertical = 0.4f.gridUnitsAsDp()),
        contentAlignment = Alignment.Center,
    ) {
        LightText(
            label,
            LightTextVariant.Detail,
            align = TextAlign.Center,
            lighten = !enabled,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = if (selected) colors.background else null,
        )
    }
}

/** A full-width row of equal-weight pills: the only filter/setting control here. */
@Composable
internal fun PillRow(
    labels: List<String>,
    selectedIndex: Int,
    onSelect: (Int) -> Unit,
    modifier: Modifier = Modifier,
) {
    Row(modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(0.25f.gridUnitsAsDp())) {
        labels.forEachIndexed { index, label ->
            Box(Modifier.weight(1f)) {
                Pill(label, index == selectedIndex) { onSelect(index) }
            }
        }
    }
}

@Composable
internal fun Pill(label: String, selected: Boolean, action: () -> Unit) {
    val colors = LightThemeTokens.colors
    Box(
        Modifier.semantics {
            this.selected = selected
            contentDescription = label
        }
            .lightClickable(role = Role.Button, onClick = action)
            .heightIn(min = 44.dp)
            .fillMaxWidth()
            .border(1.dp, colors.contentSecondary)
            .background(if (selected) colors.content else colors.background)
            .padding(horizontal = 0.25f.gridUnitsAsDp(), vertical = 0.4f.gridUnitsAsDp()),
        contentAlignment = Alignment.Center,
    ) {
        LightText(
            label,
            LightTextVariant.Detail,
            maxLines = 1,
            overflow = TextOverflow.Ellipsis,
            color = if (selected) colors.background else null,
        )
    }
}

/** A tappable line that opens a detail screen: label left, current value right. */
@Composable
internal fun TapRow(label: String, value: String, action: () -> Unit) {
    Row(
        Modifier.fillMaxWidth().heightIn(min = 44.dp)
            .lightClickable(role = Role.Button, onClick = action)
            .padding(vertical = 0.25f.gridUnitsAsDp()),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        LightText(label, LightTextVariant.ParagraphWide, modifier = Modifier.weight(1f))
        LightText(value, LightTextVariant.Detail, lighten = true, align = TextAlign.End, maxLines = 1)
    }
}

internal fun List<String>.orDash(): String = if (isEmpty()) "—" else joinToString(" · ")

/** Seconds-since-epoch millis → "HH:mm" in the device's zone. */
internal fun clockOf(epochMs: Long): String {
    val time = java.time.Instant.ofEpochMilli(epochMs).atZone(java.time.ZoneId.systemDefault())
    return String.format(java.util.Locale.ROOT, "%02d:%02d", time.hour, time.minute)
}

/** "2026-11-30" → "Mon 30 Nov". Falls back to the raw key if it is not a date. */
internal fun prettyDate(dateKey: String): String {
    return runCatching {
        val date = java.time.LocalDate.parse(dateKey)
        date.format(java.time.format.DateTimeFormatter.ofPattern("EEE d MMM", java.util.Locale.UK))
    }.getOrDefault(dateKey)
}