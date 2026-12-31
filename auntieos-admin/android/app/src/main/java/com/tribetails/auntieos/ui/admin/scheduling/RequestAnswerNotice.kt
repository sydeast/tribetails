package com.tribetails.auntieos.ui.admin.scheduling

import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableLongStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.runtime.staticCompositionLocalOf
import com.tribetails.auntieos.data.contracts.HouseholdNoticeDto
import com.tribetails.auntieos.data.repository.CallableWarmer
import com.tribetails.auntieos.data.repository.ManageSeriesResult
import com.tribetails.auntieos.data.repository.WarmableCallable
import com.tribetails.auntieos.domain.HouseholdNoticeKeys
import com.tribetails.auntieos.domain.HouseholdNoticePreview
import com.tribetails.auntieos.domain.CANNOT_ACCEPT_TITLE
import com.tribetails.auntieos.domain.PassedCount
import com.tribetails.auntieos.domain.RequestedVisitTime
import com.tribetails.auntieos.domain.countPassed
import com.tribetails.auntieos.domain.householdNoticeConfirmLine
import com.tribetails.auntieos.domain.passedMoveAdvice
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.theme.AuntieTheme
import java.time.Clock
import java.time.Instant
import java.time.LocalTime
import java.time.ZoneId
import kotlinx.coroutines.delay

/**
 * #2919, #2907: what answering a household's request tells them, and whether
 * it can still be accepted at all. Shared by the Visit requests and Change
 * requests cards on Schedule, the Kin removal card and the Notifications row,
 * so no two of them can say different things. The web twin is
 * `components/VisitRequestsSection.tsx`.
 */

/** The clock "has this passed" is judged on. A test stands it at a known instant. */
val LocalRequestClock = staticCompositionLocalOf<Clock> { Clock.systemUTC() }

/** How often an open screen looks at the clock again, so a request passes while it is being read. */
private const val CLOCK_TICK_MS = 30_000L

@Composable
internal fun rememberRequestNowMs(): Long {
    val clock = LocalRequestClock.current
    var now by remember(clock) { mutableLongStateOf(clock.millis()) }
    LaunchedEffect(clock) {
        while (true) {
            delay(CLOCK_TICK_MS)
            now = clock.millis()
        }
    }
    return now
}

/** #2907: how many of the visits in this request can no longer go on the calendar. */
fun IncomingSeries.passedCount(nowMs: Long, zone: ZoneId): PassedCount = countPassed(
    visits.map { RequestedVisitTime(visitStartMs(it.startTime, zone), it.requestedDate) },
    nowMs,
    Instant.ofEpochMilli(nowMs).atZone(zone).toLocalDate().toString(),
)

/**
 * #2907: whether a start time the Admin picked for one of this request's
 * nights has itself gone by, which the server refuses.
 */
fun IncomingSeries.pickedNightPassed(picks: Map<String, LocalTime>, nowMs: Long, zone: ZoneId): Boolean =
    pendingNights.any { night ->
        val time = picks[seriesNightKey(this, night.visitId)] ?: return@any false
        val date = runCatching { java.time.LocalDate.parse(night.requestedDate) }.getOrNull() ?: return@any false
        date.atTime(time).atZone(zone).toInstant().toEpochMilli() < nowMs
    }

/** A visit that is booked, so the household hears about a change to it. */
private fun onSchedule(status: String?): Boolean = status == "confirmed" || status == "approved"

/** #2907: why this ask cannot be accepted any more, or null when it can. Only a move can run out of time. */
fun VisitRequestRow.passedAdvice(nowMs: Long): String? {
    val move = this as? VisitRequestRow.Reschedule ?: return null
    val proposed = move.dto.proposedStartTimeMs ?: return null
    return if (proposed < nowMs) passedMoveAdvice(onSchedule(move.dto.status)) else null
}

/**
 * #2919: the notice this answer sends, or null when it sends none. The server
 * tells a household about a move only when the visit was already booked, and
 * leaves a declined move for them to read on the booking.
 */
fun VisitRequestRow.answerNoticeKey(decision: String): String? = when (this) {
    is VisitRequestRow.Cancel ->
        if (decision == "accept") HouseholdNoticeKeys.CANCEL else HouseholdNoticeKeys.CANCEL_DECLINED
    is VisitRequestRow.Reschedule ->
        HouseholdNoticeKeys.CHANGED.takeIf { decision == "accept" && onSchedule(dto.status) }
}

/** The notice answering a whole new request sends. */
fun seriesNoticeKey(decline: Boolean): String =
    if (decline) HouseholdNoticeKeys.REQUEST_DECLINED else HouseholdNoticeKeys.CONFIRM

/**
 * #2919: the household's copy of a whole-request answer. A server from before
 * it sends no `notice`, and its `householdNotified = true` only meant the send
 * did not throw, so nothing is claimed from it. Its `false` was a failed send.
 */
fun answerNotice(notice: HouseholdNoticeDto?, householdNotified: Boolean): HouseholdNoticeDto? =
    notice ?: if (householdNotified) null
    else HouseholdNoticeDto(told = false, reason = "dispatch_failed", name = null, channels = emptyList())

/** [answerNotice] for `manageBookingSeries`. */
fun ManageSeriesResult.answerNotice(): HouseholdNoticeDto? = answerNotice(notice, householdNotified)

private val NO_NOTICE = HouseholdNoticePreview.Ready(
    willNotify = false, reason = "not_a_household_notice", name = null, channels = emptyList(),
)

/** Asks the server who [key] would reach in [familyId]. Any failure is "could not be asked". */
private suspend fun askWhoIsTold(familyId: String, key: String): HouseholdNoticePreview = runCatching {
    com.tribetails.auntieos.AuntieOSApp.instance.visitNotifier.previewHousehold(familyId, key).getOrThrow()
}.getOrElse {
    if (it is kotlinx.coroutines.CancellationException) throw it
    HouseholdNoticePreview.Unknown
}

/** How the confirm asks who will be told. A test answers for the server here. */
val LocalHouseholdNoticeAsk =
    staticCompositionLocalOf<suspend (familyId: String, key: String) -> HouseholdNoticePreview> { ::askWhoIsTold }

/**
 * #2919: the confirm step's line about the household, from the server's own dry
 * run: who will be told and how, or that nobody will be and why. [key] null is
 * an answer that sends no notice. Draws nothing when the server could not be
 * asked, so the step never claims what it does not know.
 */
@Composable
internal fun WhoWillBeTold(
    familyId: String,
    key: String?,
    household: String,
    /** Drawn above the line, and only with it, where the notice goes out later than this step. */
    heading: String? = null,
) {
    val ask = LocalHouseholdNoticeAsk.current
    var preview by remember(familyId, key) {
        mutableStateOf(if (key == null) NO_NOTICE else HouseholdNoticePreview.Checking)
    }
    LaunchedEffect(familyId, key) {
        if (key != null) preview = if (familyId.isBlank()) HouseholdNoticePreview.Unknown else ask(familyId, key)
    }
    householdNoticeConfirmLine(preview, household)?.let {
        if (heading != null) {
            Text(text = heading, style = AuntieTheme.typography.titleSmall, color = AuntieTheme.colors.textPrimary)
        }
        Text(text = it, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
    }
}

/** #2907: why a request can no longer be accepted and what to do instead. */
@Composable
internal fun CannotAcceptBanner(advice: String) {
    AuntieBanner(tone = AuntieBannerTone.Warning, title = CANNOT_ACCEPT_TITLE) {
        Text(text = advice, style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textDim)
    }
}

/** The callable that answers this ask. */
val VisitRequestRow.answeredBy: WarmableCallable
    get() = when (this) {
        is VisitRequestRow.Cancel -> WarmableCallable.ResolveCancellation
        is VisitRequestRow.Reschedule -> WarmableCallable.ResolveReschedule
    }

/** How the queue wakes a callable. A test records the calls here. */
val LocalCallableWarmer = staticCompositionLocalOf { CallableWarmer.shared }

/** #2907: wakes the service behind an answer as the place that sends it opens. */
@Composable
internal fun WarmOnOpen(targets: Set<WarmableCallable>, enabled: Boolean = true) {
    val warmer = LocalCallableWarmer.current
    LaunchedEffect(targets, enabled) {
        if (enabled) targets.forEach { warmer.warm(it) }
    }
}
