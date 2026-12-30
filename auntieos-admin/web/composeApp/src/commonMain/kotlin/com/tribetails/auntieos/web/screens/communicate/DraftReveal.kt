package com.tribetails.auntieos.web.screens.communicate

import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.Stable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableFloatStateOf
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.snapshotFlow
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.geometry.Rect
import androidx.compose.ui.input.pointer.PointerEventPass
import androidx.compose.ui.input.pointer.PointerEventType
import androidx.compose.ui.input.pointer.pointerInput
import androidx.compose.ui.layout.LayoutCoordinates
import androidx.compose.ui.layout.onGloballyPositioned
import androidx.compose.ui.platform.LocalDensity
import androidx.compose.ui.semantics.LiveRegionMode
import androidx.compose.ui.semantics.liveRegion
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.GhostButton
import kotlinx.coroutines.flow.collectLatest
import kotlinx.coroutines.flow.takeWhile

/** #2912: what the line by Generate says while a draft is on the screen. */
internal const val DRAFT_BELOW_COPY = "Your draft is below."

/** How much of the draft is brought into view: its heading and the start of its words. */
private val DRAFT_SHOWN = 420.dp

/**
 * #2912: shows the draft, and keeps it on the screen while what is above it is
 * still loading.
 *
 * #2062 brought the draft into view once. The recipient's details sit above it
 * and arrive later, one by one, and each one pushed the draft down again. So
 * the draft is brought back every time its place changes, until the operator
 * presses or scrolls anywhere.
 */
@Stable
internal class DraftReveal {
    /** Counts up once per draft shown. */
    var turn by mutableIntStateOf(0)
        private set

    /** True from the moment a draft is shown until the operator takes over. */
    var holding by mutableStateOf(false)
        private set

    /** Where the draft sits on the page. Scrolling does not change it; content loading above it does. */
    var top by mutableFloatStateOf(0f)
        private set

    /** The whole page, so a message that opens at the top of it counts too. */
    internal var page: LayoutCoordinates? = null

    internal fun placed(draft: LayoutCoordinates) {
        val on = page?.takeIf { it.isAttached } ?: return
        top = on.localPositionOf(draft, Offset.Zero).y
    }

    fun show() {
        turn += 1
        holding = true
    }

    fun release() {
        holding = false
    }
}

/** The page the draft is on. Lets go of the draft on the first press or scroll anywhere on it. */
internal fun Modifier.draftPage(reveal: DraftReveal): Modifier = onGloballyPositioned { reveal.page = it }.pointerInput(reveal) {
    awaitPointerEventScope {
        while (true) {
            val event = awaitPointerEvent(PointerEventPass.Initial)
            if (event.type == PointerEventType.Press || event.type == PointerEventType.Scroll) reveal.release()
        }
    }
}

/** Marks the draft card [reveal] shows. */
@OptIn(ExperimentalFoundationApi::class)
@Composable
internal fun Modifier.shownBy(reveal: DraftReveal): Modifier {
    val requester = remember { BringIntoViewRequester() }
    val shown = with(LocalDensity.current) { DRAFT_SHOWN.toPx() }
    LaunchedEffect(reveal, reveal.turn) {
        snapshotFlow { reveal.holding to reveal.top }
            .takeWhile { (holding, _) -> holding }
            .collectLatest { requester.bringIntoView(Rect(0f, 0f, 1f, shown)) }
    }
    return this
        .bringIntoViewRequester(requester)
        .onGloballyPositioned(reveal::placed)
}

/** Says where the draft is, beside the button that made it, with a way to get there. */
@Composable
internal fun DraftBelowLine(onShow: () -> Unit, modifier: Modifier = Modifier) {
    Row(
        modifier = modifier,
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space3),
    ) {
        Text(
            text = DRAFT_BELOW_COPY,
            style = AuntieTheme.typography.bodyMedium,
            color = AuntieTheme.colors.textPrimary,
            modifier = Modifier.semantics { liveRegion = LiveRegionMode.Polite },
        )
        GhostButton(label = "Show draft", onClick = onShow)
    }
}
