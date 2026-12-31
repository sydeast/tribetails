@file:OptIn(kotlin.time.ExperimentalTime::class)

package com.tribetails.auntieos.web.screens.booking

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import com.tribetails.auntieos.web.data.AskDecision
import com.tribetails.auntieos.web.data.CallableWarmer
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.screens.HouseholdNotice
import com.tribetails.auntieos.web.data.WarmableCallable
import com.tribetails.auntieos.web.screens.HouseholdNoticeKeys
import com.tribetails.auntieos.web.screens.HouseholdNoticePreview
import com.tribetails.auntieos.web.screens.householdNoticeConfirmLine
import com.tribetails.auntieos.web.screens.schedule.CANNOT_ACCEPT_TITLE
import com.tribetails.auntieos.web.screens.schedule.PassedCount
import com.tribetails.auntieos.web.screens.schedule.RequestedVisitTime
import com.tribetails.auntieos.web.screens.schedule.asPreview
import com.tribetails.auntieos.web.screens.schedule.countPassed
import com.tribetails.auntieos.web.screens.schedule.passedMoveAdvice
import com.tribetails.auntieos.web.screens.schedule.visitTimeMs
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.coroutines.delay
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime

/**
 * #2919, #2907: what answering a household's request tells them, and whether
 * it can still be accepted at all. Shared by the Visit requests cards, the move
 * and cancellation asks, the Kin removal confirm and the Notifications row, so
 * no two of them can say different things. The web twin is
 * `components/VisitRequestsSection.tsx`.
 */

/** The clock "has this passed" is judged on. A test stands it at a known instant. */
val LocalRequestNow = staticCompositionLocalOf<() -> Long> { { Clock.System.now().toEpochMilliseconds() } }

/** How often an open screen looks at the clock again, so a request passes while it is being read. */
private const val CLOCK_TICK_MS = 30_000L

@Composable
fun rememberRequestNowMs(): Long {
    val clock = LocalRequestNow.current
    var now by remember(clock) { mutableStateOf(clock()) }
    LaunchedEffect(clock) {
        while (true) {
            delay(CLOCK_TICK_MS)
            now = clock()
        }
    }
    return now
}

/** #2907: how many of the visits in this request can no longer go on the calendar. */
fun BookingSeries.passedCount(nowMs: Long, zone: TimeZone): PassedCount = countPassed(
    visits.map { RequestedVisitTime(visitTimeMs(it.startTime, zone), it.requestedDate.orEmpty()) },
    nowMs,
    Instant.fromEpochMilliseconds(nowMs).toLocalDateTime(zone).date.toString(),
)

/** A visit that is booked, so the household hears about a change to it. */
private fun onSchedule(status: String?): Boolean = status == "confirmed" || status == "approved"

/** #2907: why this ask cannot be accepted any more, or null when it can. Only a move can run out of time. */
fun VisitAsk.passedAdvice(nowMs: Long): String? {
    val move = (this as? VisitAsk.Reschedule)?.ask ?: return null
    val proposed = move.proposedStartTimeMs ?: return null
    return if (proposed < nowMs) passedMoveAdvice(onSchedule(move.status)) else null
}

/**
 * #2919: the notice this answer sends, or null when it sends none. The server
 * tells a household about a move only when the visit was already booked, and
 * leaves a declined move for them to read on the booking.
 */
fun VisitAsk.answerNoticeKey(decision: AskDecision): String? = when (this) {
    is VisitAsk.Cancel ->
        if (decision == AskDecision.ACCEPT) HouseholdNoticeKeys.CANCEL else HouseholdNoticeKeys.CANCEL_DECLINED
    is VisitAsk.Reschedule ->
        HouseholdNoticeKeys.CHANGED.takeIf { decision == AskDecision.ACCEPT && onSchedule(ask.status) }
}

/** The notice answering a whole new request sends. */
fun seriesNoticeKey(decline: Boolean): String =
    if (decline) HouseholdNoticeKeys.REQUEST_DECLINED else HouseholdNoticeKeys.CONFIRM

/**
 * #2919: the household's copy of an answer. A server from before it sends no
 * `notice`, and its `householdNotified: true` only meant the send did not
 * throw, so nothing is claimed from it. Its `false` was a failed send. Null
 * [householdNotified] is a server that said neither.
 */
fun answerNotice(notice: HouseholdNotice?, householdNotified: Boolean?): HouseholdNotice? =
    notice ?: if (householdNotified != false) null
    else HouseholdNotice(told = false, reason = "dispatch_failed", name = null, channels = emptyList())

private val NO_NOTICE = HouseholdNoticePreview.Ready(
    willNotify = false, reason = "not_a_household_notice", name = null, channels = emptyList(),
)

/** How the confirm asks who will be told. A test answers for the server here. */
val LocalHouseholdNoticeAsk = staticCompositionLocalOf<suspend (familyId: String, key: String) -> HouseholdNoticePreview> {
    { familyId, key -> FirestoreClient().previewHouseholdNotice(familyId, key).asPreview() }
}

/**
 * #2919: the confirm step's line about the household, from the server's own dry
 * run: who will be told and how, or that nobody will be and why. [key] null is
 * an answer that sends no notice. Draws nothing when the server could not be
 * asked, so the step never claims what it does not know.
 */
@Composable
fun WhoWillBeTold(familyId: String, key: String?, household: String) {
    val ask = LocalHouseholdNoticeAsk.current
    var preview by remember(familyId, key) {
        mutableStateOf(if (key == null) NO_NOTICE else HouseholdNoticePreview.Checking)
    }
    LaunchedEffect(familyId, key) {
        if (key != null) preview = ask(familyId, key)
    }
    householdNoticeConfirmLine(preview, household)?.let {
        Text(it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
    }
}

/** #2907: why a request can no longer be accepted and what to do instead. */
@Composable
fun CannotAcceptBanner(advice: String) {
    AuntieBanner(tone = AuntieBannerTone.Warning, title = CANNOT_ACCEPT_TITLE) {
        Text(advice, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
    }
}

/** The callable that answers this ask. */
val VisitAsk.answeredBy: WarmableCallable
    get() = when (this) {
        is VisitAsk.Cancel -> WarmableCallable.ResolveCancellation
        is VisitAsk.Reschedule -> WarmableCallable.ResolveReschedule
    }

/** How the queue wakes a callable. A test records the calls here. */
val LocalCallableWarmer = staticCompositionLocalOf { CallableWarmer.shared }

/** #2907: wakes the service behind an answer as the place that sends it opens. */
@Composable
fun WarmOnOpen(targets: Set<WarmableCallable>) {
    val warmer = LocalCallableWarmer.current
    LaunchedEffect(targets) { targets.forEach { warmer.warm(it) } }
}
