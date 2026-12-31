package com.kinfolk.portal.screens.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.text.SpanStyle
import androidx.compose.ui.text.buildAnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.withStyle
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.kinfolk.portal.components.GlassCard
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinCalendarBadge
import com.kinfolk.portal.components.KinField
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.KinLoading
import com.kinfolk.portal.components.KinSpinner
import com.kinfolk.portal.components.KinTintPill
import com.kinfolk.portal.components.ScreenHeader
import com.kinfolk.portal.nav.isWideShell
import com.kinfolk.portal.portal.BOOKINGS_POLL_MS
import com.kinfolk.portal.portal.Booking
import com.kinfolk.portal.portal.BookingStatus
import com.kinfolk.portal.portal.BookingsResult
import com.kinfolk.portal.portal.CancelRequestStatus
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.portal.VisitStage
import com.kinfolk.portal.portal.isUnderWay
import com.kinfolk.portal.portal.label
import com.kinfolk.portal.portal.liveVisitOrNull
import com.kinfolk.portal.portal.pendingChangeLabel
import com.kinfolk.portal.portal.stage
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkGradients
import com.kinfolk.portal.theme.KinfolkShapes
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import com.kinfolk.portal.util.bookingCalendarBadge
import com.kinfolk.portal.util.bookingSortMs
import com.kinfolk.portal.util.bookingWhenLabel
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch
import kotlin.time.Clock

/**
 * Schedule list, styled per ui-ideas/mytribe-schedule-2026-05-31.html: page
 * head ("Your schedule" + Request a Booking CTA), grouped glass section cards
 * (Upcoming bookings / Past Visits / Visit Replays) with calendar-tile rows
 * and tinted status chips, and the "Good to know" aside. Wide (>= 880dp,
 * shell breakpoint): two columns 1.6fr/1fr like Home; narrow: one column.
 *
 * Detail drill-downs stay lifted into nav: tapping a visit emits
 * [onOpenKinCare] (visitId, batchId), an envelope emits [onOpenEnvelope]
 * (batchId), and "Request a Booking" emits [onOpenWizard]. The list
 * re-fetches via [reloadSignal] (the host bumps it from the back-stack dirty
 * flag), mirroring the old "reload on back" semantics.
 */
/**
 * #1281, #1345: what the booking wizard leaves for the screen it returns to
 * (Schedule or Home). [bookings] is the list
 * read right after the booking went in (null when that read failed), and
 * [notice] is the confirmation to show in words.
 */
data class ScheduleHandoff(val bookings: BookingsResult?, val notice: String)
@Composable
fun ScheduleScreen(
    familyName: String,
    kinfolkId: String,
    portalApi: PortalApi,
    firestoreClient: com.kinfolk.portal.firebase.FirestoreClient,
    onOpenKinCare: (visitId: String, batchId: String?) -> Unit = { _, _ -> },
    onOpenEnvelope: (batchId: String) -> Unit = {},
    onOpenWizard: () -> Unit = {},
    onOpenRecurring: () -> Unit = {},
    reloadSignal: Int = 0,
    /** #1281: see [ScheduleHandoff]. Taken once, then [onHandoffTaken] clears it. */
    handoff: ScheduleHandoff? = null,
    onHandoffTaken: () -> Unit = {},
    /** #2122: how often [KeepBookingsCurrent] re-reads; see there. */
    pollMs: Long = BOOKINGS_POLL_MS,
) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    // #1281: seeded from the wizard's handoff, so Schedule opens on the new
    // booking rather than on a load. The reload below still runs, behind it.
    var data by remember { mutableStateOf(handoff?.bookings) }
    var notice by remember { mutableStateOf(handoff?.notice) }
    var visits by remember { mutableStateOf<com.kinfolk.portal.portal.VisitsResult?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var showRequest by remember { mutableStateOf(false) }

    suspend fun reload() {
        try {
            data = portalApi.getMyBookings(kinfolkId)
            error = null
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            error = t.message ?: "Could not load schedule"
        }
        // GPS-aware visit list lives on AuntieOS-side `kin_care_sessions` and is
        // best-effort — failures don't block the upcoming/recent bookings render.
        try {
            visits = portalApi.getMyVisits(kinfolkId, limit = 10)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) { /* leave null; replay simply hides */ }
    }

    // #1832: while a visit is under way or about due, the list keeps itself
    // current. Quiet on purpose: a dropped re-read leaves the screen as it is.
    KeepBookingsCurrent(data, pollMs = pollMs) {
        try {
            data = portalApi.getMyBookings(kinfolkId)
            error = null
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) { /* keep what is on screen; the next turn tries again */ }
        try {
            visits = portalApi.getMyVisits(kinfolkId, limit = 10)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) { /* replays only */ }
    }

    // Re-fetch on first load and whenever a mutating detail returns (the host
    // bumps reloadSignal off the back-stack dirty flag), reproducing the old
    // reload-on-back behavior after a saved note or new booking.
    LaunchedEffect(kinfolkId, reloadSignal) { reload() }
    LaunchedEffect(handoff) {
        if (handoff != null) {
            handoff.bookings?.let { data = it }
            notice = handoff.notice
            onHandoffTaken()
        }
    }
    LaunchedEffect(notice) {
        if (notice != null) {
            delay(SAVE_NOTICE_MS)
            notice = null
        }
    }

    BoxWithConstraints(modifier = Modifier.fillMaxSize()) {
        val wide = isWideShell(maxWidth.value)
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
            verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
        ) {
            // Page head: serif greeting + the primary booking CTA (mockup pagehead).
            Row(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Column(modifier = Modifier.weight(1f)) {
                    Text("SCHEDULE", style = type.sansMeta.copy(color = KinfolkBrand.KinfolkOrange))
                    Spacer(Modifier.height(KinfolkSpacing.xs))
                    Text(
                        buildAnnotatedString {
                            append("Your ")
                            withStyle(SpanStyle(color = KinfolkBrand.PackPink)) { append("schedule") }
                        },
                        style = type.heritageDisplay.copy(fontWeight = FontWeight.Normal),
                    )
                }
                KinButton(label = "Request a Booking", onClick = onOpenWizard)
            }
            notice?.let { text -> SaveNoticeRow(text = text, onDismiss = { notice = null }) }

            val mainColumn: @Composable () -> Unit = {
                // #1832: the live card is getMyBookings' live visit, the same
                // one Home shows. It used to be an ARRIVED row found in
                // getMyVisits, which named no Kin, could not be opened, showed
                // nothing while the Auntie was on the way and outlived her
                // leaving. It sits above the lists, as on the web portal.
                data?.liveVisitOrNull()?.let { live ->
                    LiveVisitCard(
                        booking = live,
                        firestoreClient = firestoreClient,
                        onOpen = { onOpenKinCare(live.id, live.batchId) },
                    )
                }

                UpcomingCard(
                    data = data,
                    error = error,
                    envelopeOn = true,
                    onOpenKinCare = onOpenKinCare,
                    onOpenEnvelope = onOpenEnvelope,
                    // Nulling data first puts the card back into its waiting
                    // state, so the cue is visible while the retry runs rather
                    // than the tap looking like it did nothing.
                    onReload = { scope.launch { data = null; reload() } },
                )

                PastVisitsCard(data = data, onOpenKinCare = onOpenKinCare)

                // Visit replays — surfaced separately because they come from
                // AuntieOS-side `kin_care_sessions` (GPS source of truth), not the
                // family-scoped bookings collection. Only renders with a route.
                val replayCandidates = visits?.visits.orEmpty().filter { it.gpsRoute.isNotEmpty() }
                if (replayCandidates.isNotEmpty()) {
                    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m)) {
                        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                            SectLabel("KINCARE REPLAYS")
                            replayCandidates.forEach { v ->
                                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                                    Text(v.serviceLabel ?: "KinCare", style = type.heritageTitle)
                                    // #2214: the departure on the business's clock, never the raw
                                    // stored time and never the scheduled start.
                                    com.kinfolk.portal.util.replayDepartedLabel(
                                        v.departedAtIso,
                                        com.kinfolk.portal.screens.messages.BUSINESS_TIME_ZONE,
                                    )?.let { Text(it, style = type.sansLabel) }
                                    com.kinfolk.portal.components.RouteMap(
                                        route           = v.gpsRoute,
                                        distanceMeters  = v.gpsDistanceMeters,
                                        durationSeconds = v.gpsDurationSeconds,
                                    )
                                }
                            }
                        }
                    }
                }
            }

            // "Good to know" aside. The recurring-visit action (16.3) is REAL: it
            // opens the live wizard. Recurring visits are not a contract; the
            // Auntie confirms each visit. #1464: the "Message Auntie" button that
            // used to sit here is gone; Messages is a bar tab and each booking
            // keeps its own message link.
            val asideColumn: @Composable () -> Unit = {
                GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.l)) {
                    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                        Text("Good to know", style = type.heritageSection)
                        KinGhostButton(
                            label = "Set up a recurring KinCare",
                            onClick = onOpenRecurring,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        Text(
                            "Your Auntie confirms each week of a recurring KinCare before it is booked.",
                            style = type.sansMeta,
                        )
                    }
                }
            }

            if (wide) {
                Row(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                    horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.l),
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(modifier = Modifier.weight(1.6f), verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                        mainColumn()
                    }
                    Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m)) {
                        asideColumn()
                    }
                }
            } else {
                Column(
                    modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                    verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
                ) {
                    mainColumn()
                    asideColumn()
                }
            }
            Spacer(Modifier.height(KinfolkSpacing.l))
        }
    }

    if (showRequest) {
        RequestBookingDialog(
            onDismiss = { showRequest = false },
            onSubmit = { service, notes ->
                showRequest = false
                scope.launch {
                    try {
                        portalApi.requestBooking(
                            kinfolkId = kinfolkId,
                            serviceType = service,
                            startTimeMs = Clock.System.now().toEpochMilliseconds() + 24 * 60 * 60 * 1000L,
                            notes = notes.takeIf { it.isNotBlank() },
                        )
                        reload()
                    } catch (c: CancellationException) {
                        throw c
                    } catch (t: Throwable) {
                        error = t.message ?: "Could not submit request"
                    }
                }
            },
        )
    }
}

// ---- Section cards ----

@Composable
private fun UpcomingCard(
    data: BookingsResult?,
    error: String?,
    envelopeOn: Boolean,
    onOpenKinCare: (visitId: String, batchId: String?) -> Unit,
    onOpenEnvelope: (batchId: String) -> Unit,
    onReload: () -> Unit,
) {
    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m)) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            SectLabel("UPCOMING BOOKINGS")
            when {
                error != null -> CardEmpty(title = "Couldn't load schedule", message = error)
                data == null -> KinLoading(
                    text = "Loading your schedule\u2026",
                    onSync = onReload,
                )
                data.upcoming.isEmpty() -> CardEmpty(
                    title = "No upcoming bookings",
                    message = "Request your first booking below or wait for your Auntie to confirm one.",
                )
                envelopeOn -> {
                    // #1832: a visit that is under way gets a row of its own at
                    // the top, with its status, even when it belongs to a
                    // multi-visit booking. Folded into an ENVELOPE row it would
                    // show no status and open the booking, not the visit.
                    val (underWay, ahead) = data.upcoming.partition { it.isUnderWay() }
                    var index = 0
                    underWay.forEach { b ->
                        if (index > 0) RowDivider()
                        VisitRow(b, index++, onClick = { onOpenKinCare(b.id, b.batchId) })
                    }
                    // Group the rest by their parent envelope. A batch with
                    // a single visit drills straight into KinCareDetail; multi-visit
                    // batches open the BookingEnvelopeScreen. KinCares with no
                    // batchId (legacy/back-compat) fall back to one row each.
                    // #1928: a cancelled visit still ahead keeps a row of its own,
                    // with its Cancelled pill, even inside a multi-visit booking;
                    // folded into the booking's row it would show no status.
                    val groups = ahead.groupBy { if (it.status == BookingStatus.Cancelled) "cancelled:${it.id}" else it.batchId }
                    groups.forEach { (batchId, kinCares) ->
                        if (batchId == null || kinCares.size == 1 || batchId.startsWith("cancelled:")) {
                            kinCares.forEach { b ->
                                if (index > 0) RowDivider()
                                VisitRow(b, index++, onClick = { onOpenKinCare(b.id, b.batchId) })
                            }
                        } else {
                            if (index > 0) RowDivider()
                            EnvelopeRow(kinCares, index++, onClick = { onOpenEnvelope(batchId) })
                        }
                    }
                }
                else -> data.upcoming.forEachIndexed { i, b ->
                    if (i > 0) RowDivider()
                    VisitRow(b, i, onClick = { onOpenKinCare(b.id, b.batchId) })
                }
            }
        }
    }
}

/** #1921: how many past bookings show before "All history" is pressed. Same as web. */
internal const val PAST_FIRST_ROWS = 10

/** The past bookings on screen: the newest [PAST_FIRST_ROWS], or every one once the history is open. */
internal fun <T> pastRows(recent: List<T>, allHistory: Boolean): List<T> =
    if (allHistory) recent else recent.take(PAST_FIRST_ROWS)

@Composable
private fun PastVisitsCard(
    data: BookingsResult?,
    onOpenKinCare: (visitId: String, batchId: String?) -> Unit,
) {
    // #1921: the newest PAST_FIRST_ROWS show; "All history" opens every past booking.
    var allHistory by remember { mutableStateOf(false) }
    GlassCard(modifier = Modifier.fillMaxWidth(), contentPadding = PaddingValues(KinfolkSpacing.m)) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                Box(Modifier.weight(1f)) { SectLabel("PAST KINCARE") }
                if (data != null && data.recent.size > PAST_FIRST_ROWS && !allHistory) {
                    val type = LocalKinfolkTypography.current
                    Text(
                        "All history",
                        style = type.sansMeta.copy(color = KinfolkBrand.KinTeal, fontWeight = FontWeight.SemiBold),
                        modifier = Modifier
                            .clip(KinfolkShapes.cardSmall)
                            .clickable(role = Role.Button) { allHistory = true }
                            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.xs)
                            .testTag("past-all-history"),
                    )
                }
            }
            when {
                data == null -> Spacer(Modifier.height(KinfolkSpacing.s))
                data.recent.isEmpty() -> CardEmpty(
                    title = "No past KinCare",
                    message = "Completed KinCare will live here.",
                )
                else -> pastRows(data.recent, allHistory).forEachIndexed { i, b ->
                    if (i > 0) RowDivider()
                    VisitRow(b, i, onClick = { onOpenKinCare(b.id, b.batchId) })
                }
            }
        }
    }
}

// ---- Rows ----

/** Calendar-tile accents cycle orange → purple → teal like the mockup. */
private val VisitAccents = listOf(
    KinfolkBrand.KinfolkOrange,
    KinfolkBrand.FamilyPurple,
    KinfolkBrand.KinTeal,
)

@Composable
private fun VisitRow(b: Booking, index: Int, onClick: (() -> Unit)? = null) {
    val type = LocalKinfolkTypography.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.cardSmall)
            .let { if (onClick != null) it.clickable { onClick() } else it }
            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.s),
        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        KinCalendarBadge(bookingCalendarBadge(b), accent = VisitAccents[index % VisitAccents.size])
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            // #1297: the service's name, never its stored code, and no prefix.
            val title = com.kinfolk.portal.util.visitTitle(b.title, b.serviceLabel) ?: "Booking"
            com.kinfolk.portal.util.serviceEyebrow(b.title, b.serviceLabel)?.let { eyebrow ->
                Text(eyebrow.uppercase(), style = type.sansMeta.copy(fontSize = 10.sp))
            }
            Text(title, style = type.sansBody.copy(fontWeight = FontWeight.SemiBold))
            Text(bookingWhenLabel(b), style = type.sansLabel)
            val parts = listOfNotNull(
                b.auntieDisplayName,
                b.kinNames.takeIf { it.isNotEmpty() }?.joinToString(", "),
                b.notes,
            )
            if (parts.isNotEmpty()) {
                Text(parts.joinToString(" • "), style = type.sansMeta)
            }
            // #438: the ask AND the answer to it. `cancelRequested` is the
            // pending state, so a declined ask clears it and needs its own
            // line. Otherwise the row goes quiet and the household never
            // learns from this screen that the visit is still on.
            val pendingChange = b.pendingChangeLabel()
            if (pendingChange != null) {
                // #1299: the cancellation or the new time, whichever is open.
                Text(
                    pendingChange,
                    style = type.sansMeta.copy(color = KinfolkBrand.NavyMuted),
                )
            } else if (b.cancelRequestStatus == CancelRequestStatus.Declined) {
                Text(
                    "Cancellation declined. This KinCare session is still on.",
                    style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                )
            }
        }
        StatusChip(b.stage())
    }
}

@Composable
private fun EnvelopeRow(kinCares: List<Booking>, index: Int, onClick: () -> Unit) {
    val type = LocalKinfolkTypography.current
    val head = kinCares.firstOrNull()
    val count = kinCares.size
    // #1098: a night still waiting on its start counts, on its own night.
    val next = kinCares.filter { bookingSortMs(it) != null }.minByOrNull { bookingSortMs(it)!! }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.cardSmall)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.xs, vertical = KinfolkSpacing.s),
        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        KinCalendarBadge(next?.let { bookingCalendarBadge(it) }, accent = VisitAccents[index % VisitAccents.size])
        Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            Text(head?.serviceLabel ?: com.kinfolk.portal.util.visitTitle(head?.title, null) ?: "Booking", style = type.sansBody.copy(fontWeight = FontWeight.SemiBold))
            Text("$count KinCare sessions", style = type.sansLabel.copy(color = KinfolkBrand.KinTeal))
            Text("Next ${next?.let { bookingWhenLabel(it) }.orEmpty()}", style = type.sansMeta)
        }
        KinTintPill("ENVELOPE", KinfolkBrand.KinTeal)
    }
}

@Composable
private fun StatusChip(stage: VisitStage) {
    // #1298: the words come from VisitStage.label(); only the colour is this screen's.
    val color = when (stage) {
        VisitStage.Requested -> KinfolkBrand.KinfolkOrange
        VisitStage.Confirmed -> KinfolkBrand.KinfolkOrange
        VisitStage.EnRoute -> KinfolkBrand.PackPink
        VisitStage.Active -> KinfolkBrand.SnuggleCoral
        VisitStage.Completed -> KinfolkBrand.FamilyPurple
        VisitStage.Cancelled, VisitStage.Declined -> KinfolkBrand.NavyMuted
    }
    KinTintPill(stage.label(), color)
}

// ---- Shared bits ----

@Composable
private fun SectLabel(text: String) {
    val type = LocalKinfolkTypography.current
    Text(text, style = type.sansMeta, modifier = Modifier.padding(bottom = KinfolkSpacing.xs))
}

@Composable
private fun RowDivider() {
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = KinfolkSpacing.xs)
            .height(1.dp)
            .background(KinfolkBrand.NavyHairline),
    )
}

/** In-card empty state, mockup `.empty`: centered serif title + muted note. */
@Composable
private fun CardEmpty(title: String, message: String) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(vertical = KinfolkSpacing.l),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text(title, style = type.heritageSection)
        Text(
            message,
            style = type.sansBody.copy(color = KinfolkBrand.NavyMuted),
            modifier = Modifier.padding(horizontal = KinfolkSpacing.m),
        )
    }
}

@Composable
private fun RequestBookingDialog(
    onDismiss: () -> Unit,
    onSubmit: (serviceType: String, notes: String) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    var service by remember { mutableStateOf("Drop-in") }
    var notes by remember { mutableStateOf("") }
    AlertDialog(
        onDismissRequest = onDismiss,
        title = { Text("Request a Booking", style = type.heritageTitle) },
        text = {
            Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                Text(
                    "Tell your Auntie what you need. They'll review and confirm a time.",
                    style = type.sansBody,
                )
                KinField(
                    value = service,
                    onValueChange = { service = it },
                    label = "Service Type",
                )
                KinField(
                    value = notes,
                    onValueChange = { notes = it },
                    label = "Notes (optional)",
                    singleLine = false,
                )
            }
        },
        confirmButton = {
            KinButton(
                label = "Send Request",
                onClick = { onSubmit(service.trim(), notes.trim()) },
                enabled = service.isNotBlank(),
            )
        },
        dismissButton = {
            TextButton(onClick = onDismiss) { Text("Cancel") }
        },
    )
}

/**
 * The live visit card: the Auntie is on the way to, or at, this household.
 * Names the Kin on the visit and opens it on tap (#1832).
 *
 * Once she has arrived it subscribes to the visit's
 * `kin_care_sessions/{sessionId}/breadcrumbs` subcollection via gitlive
 * Firestore, so the polyline grows as Auntie sends new GPS pings.
 */
@Composable
private fun LiveVisitCard(
    booking: Booking,
    firestoreClient: com.kinfolk.portal.firebase.FirestoreClient,
    onOpen: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    val arrived = booking.stage() == VisitStage.Active
    val auntie = com.kinfolk.portal.util.auntieName(booking.auntieDisplayName) ?: "Your Auntie"
    val kin = booking.kinNames.joinToString(", ").ifBlank { null }
    val white = Color.White
    Box(
        modifier = Modifier
            .fillMaxWidth()
            .clip(KinfolkShapes.card)
            .background(KinfolkGradients.tribe)
            .testTag(LIVE_VISIT_TAG)
            .clickable(role = Role.Button, onClickLabel = "Open this booking", onClick = onOpen)
            .padding(KinfolkSpacing.l),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Text(
                if (arrived) "KINCARE IN PROGRESS" else "ON THE WAY",
                style = type.sansMeta.copy(color = white),
            )
            Text(
                if (arrived) "$auntie is at your place" else "$auntie is on the way",
                style = type.heritageTitle.copy(color = white),
            )
            Text(
                listOfNotNull(
                    kin?.let { if (arrived) "With $it" else "To $it" },
                    com.kinfolk.portal.util.visitTitle(booking.title, booking.serviceLabel),
                ).joinToString(" \u2022 ").ifBlank { "Your KinCare session" },
                style = type.sansBody.copy(color = white),
            )
            // The live map is the visit's own walk, so it starts on arrival.
            val sessionId = booking.sessionId
            if (arrived && sessionId != null) {
                val live by remember(sessionId) { firestoreClient.breadcrumbsStream(sessionId) }
                    .collectAsState(initial = emptyList())
                Text(
                    liveRouteLine(live.size),
                    style = type.sansLabel.copy(color = white.copy(alpha = 0.88f)),
                )
                if (live.isNotEmpty()) {
                    com.kinfolk.portal.components.RouteMap(route = live)
                }
            }
        }
    }
}

/** #1832: test tag on Schedule's live visit card. */
const val LIVE_VISIT_TAG = "schedule-live-visit"

/** #1281: test tag on Schedule's post-save confirmation line. */
/** The confirmation line a save leaves behind. Schedule and Home both draw it (#1345). */
@Composable
fun SaveNoticeRow(text: String, onDismiss: () -> Unit) {
    val type = LocalKinfolkTypography.current
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .padding(horizontal = KinfolkSpacing.l)
            .testTag(SAVE_NOTICE_TAG),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text("\u2713", style = type.sansBody.copy(color = KinfolkBrand.KinfolkOrange, fontWeight = FontWeight.Bold))
        Text(text, style = type.sansBody.copy(fontWeight = FontWeight.SemiBold), modifier = Modifier.weight(1f))
        TextButton(onClick = onDismiss) { Text("Dismiss") }
    }
}
const val SAVE_NOTICE_TAG = "schedule-save-notice"
/** #1281: how long the post-save confirmation stays up. Matches the web portal. */
const val SAVE_NOTICE_MS = 8_000L
/**
 * #1835: the line over the live map, in a household's words. It read "Waiting
 * for first GPS ping" and then a count of pings. The web portal's Schedule
 * card says the same.
 */
internal fun liveRouteLine(points: Int): String =
    if (points == 0) "The route shows here as your Auntie moves." else "Live route"
