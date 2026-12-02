package com.tribetails.auntieos.web.screens.schedule

import com.tribetails.auntieos.web.ui.AdminTime
import com.tribetails.auntieos.web.screens.HouseholdNotice
import com.tribetails.auntieos.web.screens.HouseholdNoticeKeys
import com.tribetails.auntieos.web.screens.HouseholdNoticePreview
import com.tribetails.auntieos.web.screens.householdNoticeConfirmLine
import com.tribetails.auntieos.web.screens.householdNoticeResultLine
import com.tribetails.auntieos.web.screens.withHouseholdLine
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxHeight
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tribetails.auntieos.web.data.AuthClient
import com.tribetails.auntieos.web.data.BookingNote
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.staffByline
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.data.StaffMember
import com.tribetails.auntieos.web.data.StaffingRecordIds
import com.tribetails.auntieos.web.data.assignedAuntieLabel
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.LocalRouteToast
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ServicePill
import com.tribetails.auntieos.web.ui.components.ToastKind
import com.tribetails.auntieos.web.ui.components.answersWithin
import com.tribetails.auntieos.web.util.nowIso
import com.tribetails.auntieos.web.screens.BookingServicePill
import com.tribetails.auntieos.web.screens.LocalServiceCatalog
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.flow.flowOf
import kotlinx.coroutines.launch
import kotlin.time.Clock
import kotlin.time.Duration.Companion.minutes
import kotlin.time.ExperimentalTime
import kotlin.time.Instant
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toInstant
import kotlinx.datetime.toLocalDateTime

private const val NOTE_CUTOFF_MS: Long = 3L * 60L * 60L * 1000L

/** #898: the assignment-lookup retry button, so a render test can find it without ambiguity. */
const val ASSIGN_LOAD_RETRY_TAG = "assign-load-retry"
/** #2227: the kinfolk-facing notes' Try again, for a render test. */
const val NOTES_LOAD_RETRY_TAG = "notes-load-retry"
internal const val KINFOLK_NOTES_FAILED = "Could not load the Kinfolk-facing notes."
internal const val KINFOLK_NOTES_NO_RECORD =
    "This visit is not part of a booking request, so it has no Kinfolk-facing notes to show."

/** #2555: shown while an older visit's staffing record is being made. */
internal const val STAFFING_RECORD_PENDING_LINE = "Setting up staffing for this visit..."

/**
 * #2555: true when the owner opening this visit should ask the server for its
 * staffing record: it has none yet, is not cancelled, and has an id. The
 * caller checks the owner claim; an Auntie never asks.
 */
internal fun staffingRecordNeeded(
    sessionId: String,
    kinfolkId: String,
    batchId: String?,
    visitId: String?,
    status: String,
): Boolean {
    val linked = kinfolkId.isNotBlank() && !batchId.isNullOrBlank() && !visitId.isNullOrBlank()
    val cancelled = status.trim().uppercase() in setOf("CANCELLED", "CANCELED", "REJECTED")
    return sessionId.isNotBlank() && !linked && !cancelled
}

@OptIn(ExperimentalTime::class)
@Composable
fun BookingDetailModal(
    session: KinCareSession,
    onDismiss: () -> Unit,
    client: FirestoreClient,
    /**
     * #1158: the business's zone (`NewBookingMath.businessTimeZone`), never the
     * machine's. The "When" line, the reschedule prefill and build, and the note
     * lock all read it, the same clock the Schedule grid is drawn on.
     */
    zone: TimeZone,
    nowMs: () -> Long = { Clock.System.now().toEpochMilliseconds() },
) {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()
    val localZone = zone
    val bookingId = session.sourceBookingId.ifBlank { session._id }
    // 1025: a landed reschedule used to call onDismiss() with nothing
    // confirming it, closing this modal in the same breath (the same gap
    // #854/#1007 closed elsewhere on desktop and #1024 closed on admin web's
    // own BookingDetailModal.tsx). Route-level, not local: onDismiss() disposes
    // this composable's own state in the same step.
    val routeToast = LocalRouteToast.current

    // #2555 (operator ruling 2026-12-01): an older visit with no booking record
    // is given one when the owner opens it, with the owner as its Auntie. The
    // ids it answers stand in for the session's own until the session carries them.
    val ownerAuth = remember { AuthClient() }
    var madeRecord by remember(session._id) { mutableStateOf<StaffingRecordIds?>(null) }
    var staffingPending by remember(session._id) { mutableStateOf(false) }
    var staffingError by remember(session._id) { mutableStateOf<String?>(null) }
    val needsStaffingRecord = staffingRecordNeeded(
        session._id, session.kinfolkId, session.kinCareBatchId, session.kinCareVisitId, session.status,
    )
    LaunchedEffect(session._id, needsStaffingRecord) {
        if (!needsStaffingRecord || madeRecord != null) return@LaunchedEffect
        if (!ownerAuth.isCurrentUserAdmin(forceRefresh = false)) return@LaunchedEffect
        staffingPending = true
        staffingError = null
        when (val r = client.ensureVisitStaffingRecord(session._id)) {
            is WriteResult.Ok -> madeRecord = r.value
            is WriteResult.Err -> staffingError = r.message
        }
        staffingPending = false
    }
    val recordBatchId = session.kinCareBatchId.orEmpty().trim().ifEmpty { madeRecord?.batchId.orEmpty() }
    val recordVisitId = session.kinCareVisitId.orEmpty().trim().ifEmpty { madeRecord?.visitId.orEmpty() }

    // #2227: the kinfolk-facing thread lives under the visit's booking request,
    // so the read needs both of its ids. The save keeps the legacy id, which
    // the server resolves.
    val notesBatchId = recordBatchId
    val notesVisitId = recordVisitId
    val canReadNotes = session.kinfolkId.isNotBlank() && notesBatchId.isNotEmpty() && notesVisitId.isNotEmpty()
    var notesReload by remember(session._id) { mutableStateOf(0) }
    val kinfolkNotes by remember(session.kinfolkId, notesBatchId, notesVisitId, notesReload) {
        // A first read with no answer in 20 s lands on the Try again state.
        if (canReadNotes) client.bookingNotesStream(session.kinfolkId, notesBatchId, internal = false, visitId = notesVisitId)
            .answersWithin(KINFOLK_NOTES_FAILED)
        else flowOf(FirestoreResult.Data(emptyList()))
    }.collectAsState(initial = FirestoreResult.Loading)

    var kinfolkInput by remember { mutableStateOf("") }
    var savingKinfolk by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf<String?>(null) }

    // Reschedule (wires the Stage-1 rescheduleBooking callable, §A.9). Prefilled from
    // the current start; end is recomputed from the service duration. Real write.
    var reschedDate by remember(session._id) { mutableStateOf(businessDatePart(session.startTime, zone)) }
    var reschedTime by remember(session._id) { mutableStateOf(businessTimePart(session.startTime, zone)) }
    var rescheduling by remember { mutableStateOf(false) }
    var reschedError by remember { mutableStateOf<String?>(null) }
    // #1154: the refused move and the override its refusal offers; null offer means the message stands alone.
    var reschedRetry by remember { mutableStateOf<RescheduleAttempt?>(null) }
    // #1576: the Actions panel's write in flight, and the server's refusal when it says no.
    var transitioning by remember(session._id) { mutableStateOf(false) }
    var transitionError by remember(session._id) { mutableStateOf<String?>(null) }
    var confirming by remember(session._id) { mutableStateOf<ScheduleSheetAction?>(null) }

    // Assigned Auntie (assignAuntie callable). Only envelope visits carry the
    // batch/visit ids the callable needs; legacy flat sessions hide the row.
    // Assignment lives on the kinCares visit doc (never mirrored onto
    // kin_care_sessions), so it is read once here rather than off [session].
    val auth = remember { AuthClient() }
    val authUser by auth.authStateStream().collectAsState(initial = null)
    val assignBatchId = recordBatchId
    val assignVisitId = recordVisitId
    val canAssign = session.kinfolkId.isNotBlank() && assignBatchId.isNotBlank() && assignVisitId.isNotBlank()
    var assignedUid by remember(session._id) { mutableStateOf<String?>(null) }
    var assignedName by remember(session._id) { mutableStateOf<String?>(null) }
    var assigning by remember { mutableStateOf(false) }
    var assignError by remember { mutableStateOf<String?>(null) }
    // #898: a failed read here used to leave assignedUid/assignedName at their
    // initial null and render as "Unassigned", indistinguishable from a booking
    // that really has nobody assigned. assignLoadError + assignLoadAttempt let
    // the row say "couldn't check" instead, with a retry.
    var assignLoadError by remember(session._id) { mutableStateOf<String?>(null) }
    var assignLoading by remember(session._id) { mutableStateOf(false) }
    var assignLoadAttempt by remember(session._id) { mutableStateOf(0) }
    LaunchedEffect(session._id, assignLoadAttempt, canAssign) {
        if (canAssign) {
            assignLoading = true
            when (val r = client.kinCareAssignment(session.kinfolkId, assignBatchId, assignVisitId)) {
                is WriteResult.Ok -> {
                    assignedUid = r.value?.assignedAuntieUid
                    assignedName = r.value?.auntieDisplayName
                    assignLoadError = null
                }
                is WriteResult.Err -> assignLoadError = r.message
            }
            assignLoading = false
        }
    }
    // Staff roster for the picker. Loaded once, the first time the operator
    // opens the assign control (not on every modal open), then remembered for
    // the life of the modal. A load error shows inline with a retry.
    var pickerOpen by remember(session._id) { mutableStateOf(false) }
    var staff by remember { mutableStateOf<List<StaffMember>?>(null) }
    // #1607: the notes name their staff writer, so the roster is read for them too.
    // A failed read leaves the byline at "Staff", never a guessed role.
    var noteStaff by remember { mutableStateOf<List<StaffMember>?>(null) }
    LaunchedEffect(session._id) {
        noteStaff = (client.listStaff() as? WriteResult.Ok)?.value
    }
    var staffError by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pickerOpen, staffError) {
        if (pickerOpen && staff == null && staffError == null) {
            when (val r = client.listStaff()) {
                is WriteResult.Ok -> staff = r.value
                is WriteResult.Err -> staffError = r.message
            }
        }
    }
    // Optimistic swap with revert: the row flips immediately, the callable runs,
    // and an Err restores the previous Auntie + surfaces the message inline.
    // On Ok we re-read the doc so the canonical staff display name replaces the
    // optimistic placeholder.
    val changeAssignee: (String?, String?) -> Unit = changeAssignee@{ uid, optimisticName ->
        if (!canAssign || assigning) return@changeAssignee
        val prevUid = assignedUid
        val prevName = assignedName
        assignedUid = uid
        assignedName = optimisticName
        scope.launch {
            assigning = true
            assignError = null
            when (val r = client.assignAuntie(session.kinfolkId, assignBatchId, assignVisitId, uid)) {
                is WriteResult.Ok -> {
                    val canon = (client.kinCareAssignment(session.kinfolkId, assignBatchId, assignVisitId) as? WriteResult.Ok)?.value
                    if (canon != null) {
                        assignedUid = canon.assignedAuntieUid
                        assignedName = canon.auntieDisplayName
                    }
                }
                is WriteResult.Err -> {
                    assignedUid = prevUid
                    assignedName = prevName
                    assignError = r.message
                }
            }
            assigning = false
        }
    }

    val startMs = parseIsoToMs(session.startTime, localZone)
    val locked = startMs != null && nowMs() >= (startMs - NOTE_CUTOFF_MS)

    // Backdrop + side panel
    Box(
        modifier = Modifier
            .fillMaxSize()
            .background(Color.Black.copy(alpha = 0.45f)),
        contentAlignment = Alignment.CenterEnd,
    ) {
        Box(
            modifier = Modifier
                .fillMaxHeight()
                .width(480.dp)
                .clip(RoundedCornerShape(topStart = 18.dp, bottomStart = 18.dp))
                .background(c.background)
                .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(topStart = 18.dp, bottomStart = 18.dp))
                .padding(20.dp),
        ) {
            Column(
                modifier = Modifier
                    .fillMaxSize()
                    .verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                // ── Header: kicker + serif title + close ──
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = "Visit detail",
                            style = AuntieTheme.typography.mono.copy(letterSpacing = 1.6.sp, fontSize = 11.sp),
                            color = c.primary,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            // #1592: the KinCare's name, never the stored `visit_60`.
                            text = if (session.serviceType.isBlank()) "KinCare Visit" else LocalServiceCatalog.current.nameOf(session.serviceType),
                            style = AuntieTheme.typography.headlineMedium,
                            color = c.textPrimary,
                        )
                    }
                    GhostButton(label = "Close", onClick = onDismiss)
                }

                // ── Facts panel ──
                DenPanel(title = "Booking") {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        FactRow("Kinfolk", session.kinfolkName.ifBlank { "Unnamed" })
                        // #2032: which Kin the visit is for, as the visit stores them.
                        FactRow("Kin", com.tribetails.auntieos.web.data.visitKinLine(session.kinIds, session.kinNames))
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("When", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                            Text(
                                text = displayDateTime(session.startTime, localZone),
                                style = AuntieTheme.typography.bodyMedium,
                                color = c.textPrimary,
                            )
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Service", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                            BookingServicePill(session.serviceType)
                        }
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            Text("Status", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                            AuntieStatusPill(label = session.status.ifBlank { "SCHEDULED" }, showDot = true)
                        }
                        if (canAssign) {
                            if (assignLoadError != null) {
                                FactRow("Assigned Auntie", "Couldn't check")
                            } else {
                                // #1857: a name, or the roster's word for that person; "Assigned" only while the roster is unread.
                                FactRow("Assigned Auntie", assignedAuntieLabel(assignedUid, assignedName, staff ?: noteStaff))
                            }
                            assignLoadError?.let { err ->
                                AuntieBanner(
                                    tone = AuntieBannerTone.Error,
                                    title = "Couldn't check the assignment",
                                    trailing = {
                                        GhostButton(
                                            label = if (assignLoading) "Retrying" else "Retry",
                                            enabled = !assignLoading,
                                            onClick = { assignLoadAttempt++ },
                                            modifier = Modifier.testTag(ASSIGN_LOAD_RETRY_TAG),
                                        )
                                    },
                                ) {
                                    Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                }
                            }
                            // #1941: read-only on a cancelled visit, like its actions and reschedule.
                            val visitCancelled = isCancelledVisitStatus(session.status)
                            if (visitCancelled) {
                                Text(
                                    text = CANCELLED_VISIT_ASSIGN_LINE,
                                    style = AuntieTheme.typography.bodySmall,
                                    color = c.textDim,
                                )
                            } else Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                GhostButton(
                                    label = when {
                                        assigning  -> "Saving"
                                        pickerOpen -> "Hide the list"
                                        else       -> "Choose an Auntie"
                                    },
                                    enabled = !assigning,
                                    onClick = { pickerOpen = !pickerOpen },
                                )
                                GhostButton(
                                    label = "Unassign",
                                    enabled = !assigning && assignedUid != null,
                                    onClick = { changeAssignee(null, null) },
                                )
                            }
                            if (pickerOpen && !visitCancelled) {
                                val roster = staff
                                when {
                                    staffError != null -> {
                                        AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't load the roster") {
                                            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                                                Text(staffError!!, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                                GhostButton(label = "Try again", onClick = { staffError = null })
                                            }
                                        }
                                    }
                                    roster == null -> Text(
                                        text = "Loading the roster",
                                        style = AuntieTheme.typography.bodySmall,
                                        color = c.textDim,
                                    )
                                    roster.isEmpty() -> Text(
                                        text = "No staff on the roster yet.",
                                        style = AuntieTheme.typography.bodySmall,
                                        color = c.textDim,
                                    )
                                    else -> Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                                        roster.forEach { member ->
                                            val isMe = member.uid == authUser?.uid
                                            val label = if (isMe) "${member.pickerLabel} (you)" else member.pickerLabel
                                            GhostButton(
                                                label = label,
                                                enabled = !assigning && member.uid != assignedUid,
                                                onClick = {
                                                    pickerOpen = false
                                                    changeAssignee(member.uid, if (isMe) "You" else member.pickerLabel)
                                                },
                                            )
                                        }
                                    }
                                }
                            }
                            assignError?.let { err ->
                                AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't change the Auntie") {
                                    Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                }
                            }
                        } else if (staffingPending) {
                            FactRow("Assigned Auntie", STAFFING_RECORD_PENDING_LINE)
                        } else if (staffingError != null) {
                            FactRow("Assigned Auntie", "Unavailable")
                            Text(staffingError.orEmpty(), style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                    }
                }

                // ── Actions (#1576) ──
                // The same transitions Bookings offers, all through
                // transitionBookingStatus: Mark Completed / Cancel on a visit on
                // the books (scheduled or in the field), Approve / Reject on a
                // request. Nothing on a closed visit.
                val sheetActions = scheduleSheetActions(session.status)
                // #1838/#2027: who a cancel, a move or a note reaches, from the server.
                var cancelPreview by remember(session._id) { mutableStateOf<HouseholdNoticePreview>(HouseholdNoticePreview.Checking) }
                var movePreview by remember(session._id) { mutableStateOf<HouseholdNoticePreview>(HouseholdNoticePreview.Checking) }
                var notePreview by remember(session._id) { mutableStateOf<HouseholdNoticePreview>(HouseholdNoticePreview.Checking) }
                LaunchedEffect(session._id, confirming) {
                    if (confirming == ScheduleSheetAction.Cancel) {
                        cancelPreview = HouseholdNoticePreview.Checking
                        cancelPreview = client.previewHouseholdNotice(session.kinfolkId, HouseholdNoticeKeys.CANCEL, session._id).asPreview()
                    }
                }
                LaunchedEffect(session._id) {
                    movePreview = client.previewHouseholdNotice(session.kinfolkId, HouseholdNoticeKeys.CHANGED, session._id).asPreview()
                    notePreview = client.previewHouseholdNotice(session.kinfolkId, HouseholdNoticeKeys.NOTE).asPreview()
                }
                if (sheetActions.isNotEmpty()) {
                    DenPanel(title = "Actions") {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            val name = session.kinfolkName.ifBlank { "Unnamed" }
                            val pending = confirming
                            if (pending == null) {
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    sheetActions.forEachIndexed { i, action ->
                                        // Asked first, as on the web: every one of these is final.
                                        val onClick: () -> Unit = { transitionError = null; confirming = action }
                                        if (i == 0) {
                                            PrimaryButton(label = action.label, enabled = !transitioning, onClick = onClick)
                                        } else {
                                            GhostButton(label = action.label, enabled = !transitioning, onClick = onClick)
                                        }
                                    }
                                }
                            } else {
                                Text(scheduleSheetConfirmBody(pending, name), style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
                                if (pending == ScheduleSheetAction.Cancel) {
                                    householdNoticeConfirmLine(cancelPreview, name)?.let {
                                        Text(it, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
                                    }
                                }
                                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                                    PrimaryButton(
                                        label = if (transitioning) "Saving" else scheduleSheetConfirmLabel(pending),
                                        enabled = !transitioning,
                                        onClick = {
                                            scope.launch {
                                                transitioning = true
                                                transitionError = null
                                                // #1838: the cancel answers with what the household was told.
                                                var notice: HouseholdNotice? = null
                                                val r: WriteResult<Unit> = when (pending) {
                                                    ScheduleSheetAction.MarkCompleted -> client.completeKinCare(session._id, nowIso())
                                                    ScheduleSheetAction.Cancel -> when (val c2 = client.cancelBookingNotice(session._id)) {
                                                        is WriteResult.Ok -> { notice = c2.value; WriteResult.Ok(Unit) }
                                                        is WriteResult.Err -> c2
                                                    }
                                                    ScheduleSheetAction.Approve -> client.approveBooking(session._id)
                                                    ScheduleSheetAction.Reject -> client.rejectBooking(session._id)
                                                }
                                                transitioning = false
                                                confirming = null
                                                when (r) {
                                                    is WriteResult.Ok -> {
                                                        routeToast.show(
                                                            withHouseholdLine(scheduleSheetActionToast(pending, name), householdNoticeResultLine(notice, name)),
                                                            ToastKind.Success,
                                                        )
                                                        onDismiss()
                                                    }
                                                    // The server's own sentence: a refused Complete names what is missing.
                                                    is WriteResult.Err -> transitionError = r.message
                                                }
                                            }
                                        },
                                    )
                                    GhostButton(label = "Keep it", enabled = !transitioning, onClick = { confirming = null })
                                }
                            }
                            transitionError?.let { err ->
                                AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't change this visit") {
                                    Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                }
                            }
                        }
                    }
                }

                // ── Reschedule (real rescheduleBooking write) ──
                // Only before the visit starts (SCHEDULED). Replaces the old "drag not
                // wired" dead-end for the common case; drag physics stay gated separately.
                val canReschedule = session.status.uppercase().let { it == "SCHEDULED" || it.isBlank() }
                if (canReschedule) {
                    DenPanel(
                        title = "Reschedule",
                        subtitle = "Move this visit to a new date and time.",
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                            Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                                BottomBorderField(reschedDate, { reschedDate = it }, label = "Date (YYYY-MM-DD)", modifier = Modifier.weight(1f))
                                BottomBorderField(reschedTime, { reschedTime = it }, label = "Time (HH:MM)", modifier = Modifier.weight(1f))
                            }
                            // #2027: before the move, who the household notice reaches.
                            householdNoticeConfirmLine(movePreview, session.kinfolkName)?.let {
                                Text(it, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            }
                            PrimaryButton(
                                label = if (rescheduling) "Rescheduling" else "Reschedule visit",
                                enabled = !rescheduling && reschedDate.length == 10 && reschedTime.length == 5,
                                onClick = {
                                    // #1866: a visit booked with no stored length keeps the
                                    // window it holds, not a 30-minute default.
                                    val times = buildRescheduleTimes(
                                        reschedDate, reschedTime,
                                        com.tribetails.auntieos.web.screens.resolveDurationMinutes(session, localZone), localZone,
                                    )
                                    val pastRefusal = times?.let {
                                        rescheduleIntoPastRefusal(it.first, localZone, Clock.System.now().toEpochMilliseconds())
                                    }
                                    if (times == null) {
                                        reschedError = "Enter a valid date (YYYY-MM-DD) and time (HH:MM)."
                                    } else if (pastRefusal != null) {
                                        // #1574: a visit is never moved into the past; said before sending.
                                        reschedError = pastRefusal
                                        reschedRetry = null
                                    } else {
                                        scope.launch {
                                            rescheduling = true
                                            reschedError = null
                                            reschedRetry = null
                                            val attempt = RescheduleAttempt(session._id, times.first, times.second)
                                            when (val out = client.rescheduleOutcome(attempt)) {
                                                is RescheduleOutcome.Done -> {
                                                    routeToast.show(rescheduledToast(session.kinfolkName, out.notice), ToastKind.Success)
                                                    onDismiss()
                                                }
                                                is RescheduleOutcome.Refused -> {
                                                    reschedError = out.message
                                                    reschedRetry = out.offer?.let { attempt.copy(override = it) }
                                                }
                                            }
                                            rescheduling = false
                                        }
                                    }
                                },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            reschedError?.let { err ->
                                AuntieBanner(
                                    tone = AuntieBannerTone.Error,
                                    title = "Couldn't reschedule",
                                    trailing = reschedRetry?.let { retry ->
                                        {
                                            GhostButton(
                                                label = "Move anyway",
                                                enabled = !rescheduling,
                                                onClick = {
                                                    scope.launch {
                                                        rescheduling = true
                                                        reschedRetry = null
                                                        when (val out = client.rescheduleOutcome(retry)) {
                                                            is RescheduleOutcome.Done -> {
                                                                reschedError = null
                                                                routeToast.show(rescheduledToast(session.kinfolkName, out.notice), ToastKind.Success)
                                                                onDismiss()
                                                            }
                                                            // No second offer: the same override is not put to the operator twice.
                                                            is RescheduleOutcome.Refused -> reschedError = out.message
                                                        }
                                                        rescheduling = false
                                                    }
                                                },
                                            )
                                        }
                                    },
                                ) {
                                    Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                }
                            }
                        }
                    }
                }

                // ── Kinfolk-facing note ──
                DenPanel(
                    title = "Kinfolk-facing note",
                    subtitle = "Visible to kinfolk. Editable until 3 hours before the visit.",
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        if (canReadNotes) {
                            NotesList(
                                state = kinfolkNotes,
                                emptyMsg = "No Kinfolk-facing notes yet.",
                                staff = noteStaff,
                                zone = zone,
                                onRetry = { notesReload++ },
                            )
                        } else {
                            Text(
                                when {
                                    staffingPending -> STAFFING_RECORD_PENDING_LINE
                                    staffingError != null -> staffingError.orEmpty()
                                    else -> KINFOLK_NOTES_NO_RECORD
                                },
                                style = AuntieTheme.typography.bodySmall,
                                color = c.textDim,
                            )
                        }
                        MultilineField(
                            value = kinfolkInput,
                            onValueChange = { kinfolkInput = it },
                            label = "Add note",
                            // TODO(copy): kinfolk-facing placeholder example needs user-authored wording.
                            placeholder = "Add a note for the kinfolk",
                            minLines = 3,
                            modifier = Modifier.fillMaxWidth(),
                        )
                        if (locked) {
                            AuntieBanner(tone = AuntieBannerTone.Warning) {
                                Text(
                                    "Notes locked: the visit starts in under 3 hours.",
                                    style = AuntieTheme.typography.bodySmall,
                                    color = c.textDim,
                                )
                            }
                        }
                        // #2027: whether the household is sent a notice about the note, from the server.
                        householdNoticeConfirmLine(notePreview, session.kinfolkName)?.let {
                            Text(it, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                        PrimaryButton(
                            label = if (savingKinfolk) "Saving" else "Save Kinfolk-facing note",
                            enabled = !locked && !savingKinfolk && kinfolkInput.isNotBlank(),
                            onClick = {
                                scope.launch {
                                    savingKinfolk = true
                                    saveError = null
                                    val r = client.addBookingNote(
                                        kinfolkId = session.kinfolkId,
                                        bookingId = bookingId,
                                        body = kinfolkInput.trim(),
                                        internal = false,
                                    )
                                    when (r) {
                                        is WriteResult.Ok -> {
                                            kinfolkInput = ""
                                            // #2027: the staff note notice goes to the office only, and the
                                            // server's dry run for it is what the note callable answers.
                                            routeToast.show(noteSavedToast(notePreview, session.kinfolkName), ToastKind.Success)
                                        }
                                        is WriteResult.Err -> saveError = r.message
                                    }
                                    savingKinfolk = false
                                }
                            },
                            modifier = Modifier.fillMaxWidth(),
                        )
                    }
                }

                // ── Internal notes (#1580): the visit's one list, by session ──
                VisitInternalNotesPanel(client = client, sessionId = session._id, zone = zone)

                // Fail loud: surface any write error inline rather than swallowing it.
                saveError?.let { err ->
                    AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't save note") {
                        Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }
            }
        }
    }
}

@Composable
private fun FactRow(label: String, value: String) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.SpaceBetween,
        verticalAlignment = Alignment.CenterVertically,
    ) {
        Text(label, style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Text(value, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
    }
}

@Composable
private fun NotesList(state: FirestoreResult<List<BookingNote>>, emptyMsg: String, staff: List<StaffMember>?, zone: TimeZone, onRetry: () -> Unit) {
    val c = AuntieTheme.colors
    when (state) {
        is FirestoreResult.Loading -> Text("Loading notes", style = AuntieTheme.typography.bodySmall, color = c.textDim)
        // #2227: plain words and a way out, never the transport's message.
        is FirestoreResult.Error -> AuntieBanner(tone = AuntieBannerTone.Error) {
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                Text(KINFOLK_NOTES_FAILED, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                GhostButton(label = "Try again", onClick = onRetry, modifier = Modifier.testTag(NOTES_LOAD_RETRY_TAG))
            }
        }
        is FirestoreResult.Data<List<BookingNote>> -> {
            if (state.value.isEmpty()) {
                Text(emptyMsg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                    state.value.sortedBy { it.createdAtMs ?: 0L }.forEach { note ->
                        Row(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(10.dp))
                                .background(c.surfaceGlass)
                                .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(10.dp))
                                .padding(10.dp),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(note.body, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary, modifier = Modifier.weight(1f).padding(end = 8.dp))
                            Text(bookingNoteByline(note, staff, zone), style = AuntieTheme.typography.labelSmall, color = c.textDim)
                        }
                    }
                }
            }
        }
    }
}

/** Date part ("yyyy-MM-dd") of a stored ISO start, for reschedule prefill. */
internal fun isoDatePart(iso: String): String = if (iso.length >= 10) iso.substring(0, 10) else ""

/** Time part ("HH:mm") of a stored ISO start, for reschedule prefill. */
internal fun isoTimePart(iso: String): String =
    if (iso.length >= 16 && iso[10] == 'T') iso.substring(11, 16) else ""

/**
 * Build the (startIso, endIso) pair for a reschedule from a local date+time, with
 * the end derived from the service duration (default 30m). Returns null on a
 * malformed date/time so the caller can fail loud rather than write garbage. Pure.
 */
@OptIn(ExperimentalTime::class)
internal fun buildRescheduleTimes(date: String, time: String, durationMinutes: Int, zone: TimeZone): Pair<String, String>? {
    if (date.length != 10 || time.length != 5) return null
    val startIso = "${date}T${time}:00"
    val startLdt = runCatchingCancellable { LocalDateTime.parse(startIso) }.getOrNull() ?: return null
    val dur = if (durationMinutes > 0) durationMinutes else 30
    val endLdt = startLdt.toInstant(zone).plus(dur.minutes).toLocalDateTime(zone)
    return startIso to "${endLdt.date}T${pad2(endLdt.hour)}:${pad2(endLdt.minute)}:00"
}

private fun pad2(n: Int): String = n.toString().padStart(2, '0')

/**
 * Parse a stored ISO timestamp to epoch millis. Prefers a true instant parse
 * (UTC "...Z" or offset). Falls back to interpreting a timezone-less string as
 * the business's wall clock in [zone] (#1158).
 */
@OptIn(ExperimentalTime::class)
private fun parseIsoToMs(iso: String, zone: TimeZone): Long? {
    if (iso.isBlank()) return null
    runCatchingCancellable { return Instant.parse(iso).toEpochMilliseconds() }
    return try {
        LocalDateTime.parse(iso).toInstant(zone).toEpochMilliseconds()
    } catch (c: CancellationException) {
        throw c
    } catch (_: Throwable) {
        null
    }
}

/**
 * Human "Mon, May 27 at 2:00 PM" in the auntie's LOCAL zone. Converts a UTC/offset
 * instant before formatting so the time reads local, not the literal UTC hour. Falls
 * back to the raw input when nothing parses (never fabricates a time).
 */
@OptIn(ExperimentalTime::class)
internal fun displayDateTime(iso: String, zone: TimeZone): String {
    if (iso.isBlank()) return "Not set"
    val ldt = runCatchingCancellable { Instant.parse(iso).toLocalDateTime(zone) }.getOrNull()
        ?: runCatchingCancellable { LocalDateTime.parse(iso) }.getOrNull()
        ?: return iso
    // #1828, #2777: "Nov 10, 2026 22:32", the admin day and 24-hour clock, no weekday.
    return AdminTime.dateTime(ldt)
}

/**
 * #1607: who wrote a note. `authorRole` is "admin" for EVERY staff caller (the
 * server cannot tell an admin from an Auntie by it), so a staff note is named by
 * its writer from the staff roster, and reads "Staff" until that is known; a
 * household's note reads "Kinfolk". Never the raw role, never "Auntie" by default.
 */
internal fun bookingNoteAuthorLabel(note: BookingNote, staff: List<StaffMember>?): String = when (note.authorRole.trim().lowercase()) {
    "admin" -> staff?.firstOrNull { it.uid == note.authorUid && note.authorUid.isNotBlank() }?.let(::staffByline) ?: "Staff"
    "kinfolk" -> "Kinfolk"
    else -> "Unknown"
}

/**
 * #2024: a kinfolk-facing note's byline, "Syd · Nov 10, 2026 21:10": the writer
 * and the time on the business clock, signed the same way as an internal note
 * (`visitNoteByline`). A note whose server time has not landed shows the writer alone.
 */
@OptIn(kotlin.time.ExperimentalTime::class)
internal fun bookingNoteByline(note: BookingNote, staff: List<StaffMember>?, zone: TimeZone): String {
    val whenText = note.createdAtMs?.takeIf { it > 0 }?.let { ms ->
        AdminTime.dateTime(kotlin.time.Instant.fromEpochMilliseconds(ms).toLocalDateTime(zone))
    }
    return listOfNotNull(bookingNoteAuthorLabel(note, staff), whenText).joinToString(" · ")
}

/** #1576: one transition the Schedule's visit sheet offers. The first in a list is the primary button. */
internal enum class ScheduleSheetAction(val label: String) {
    MarkCompleted("Mark Completed"),
    Cancel("Cancel"),
    Approve("Approve"),
    Reject("Reject"),
}

/**
 * #1576: what the visit sheet offers, by status: the web's `actionsFor` in
 * `BookingActions.tsx`. A visit on the books (SCHEDULED, or in the field:
 * ON_MY_WAY / ARRIVED / DEPARTED, which the server completes or cancels from)
 * gets Mark Completed and Cancel; a request (PENDING, or no status yet) gets
 * Approve and Reject (DRAFT or PENDING); a closed or unrecognised status gets
 * nothing, since an action against a status this app does not know would be a guess.
 */
internal fun scheduleSheetActions(status: String): List<ScheduleSheetAction> = when (status.trim().uppercase()) {
    "SCHEDULED", "ON_MY_WAY", "ARRIVED", "DEPARTED" -> listOf(ScheduleSheetAction.MarkCompleted, ScheduleSheetAction.Cancel)
    "DRAFT", "PENDING" -> listOf(ScheduleSheetAction.Approve, ScheduleSheetAction.Reject)
    else -> emptyList()
}

/** The question asked before a transition is sent. Same sentences as the web's `confirmBody`. */
internal fun scheduleSheetConfirmBody(action: ScheduleSheetAction, name: String): String = when (action) {
    ScheduleSheetAction.MarkCompleted -> "$name's visit will be marked Completed and leave the scheduled list."
    ScheduleSheetAction.Cancel -> "$name's visit will be cancelled. This cannot be undone."
    ScheduleSheetAction.Approve -> "$name's request will move to Scheduled and appear on the calendar."
    ScheduleSheetAction.Reject -> "$name's request will be cancelled. This cannot be undone."
}
/** The confirm button. Same words as the web's `confirmLabel`. */
internal fun scheduleSheetConfirmLabel(action: ScheduleSheetAction): String = when (action) {
    ScheduleSheetAction.MarkCompleted -> "Yes, mark it completed"
    ScheduleSheetAction.Cancel -> "Yes, cancel the visit"
    ScheduleSheetAction.Approve -> "Yes, approve it"
    ScheduleSheetAction.Reject -> "Yes, reject it"
}
/** The toast after a transition lands. Same sentences as the web's `confirmedToast`. */
internal fun scheduleSheetActionToast(action: ScheduleSheetAction, name: String): String = when (action) {
    ScheduleSheetAction.MarkCompleted -> "$name's visit is marked Completed."
    ScheduleSheetAction.Cancel -> "$name's visit is cancelled."
    ScheduleSheetAction.Approve -> "$name's request is now Scheduled."
    ScheduleSheetAction.Reject -> "$name's request is cancelled."
}

/** #2027: the toast after a move, from the move's own answer about the household. */
internal fun rescheduledToast(kinfolkName: String, notice: HouseholdNotice?): String =
    withHouseholdLine("${kinfolkName.ifBlank { "Unnamed" }}'s visit is rescheduled.", householdNoticeResultLine(notice, kinfolkName))

/**
 * #2027: the toast after a kinfolk-facing note. The note callable's answer is
 * the server's dry run for `kincare.note.auntie` (the note notice goes to the
 * office only), which is [preview]; this console's note write returns only the
 * note id.
 */
internal fun noteSavedToast(preview: HouseholdNoticePreview, kinfolkName: String): String {
    val ready = preview as? HouseholdNoticePreview.Ready ?: return "Note saved."
    val notice = HouseholdNotice(told = ready.willNotify, reason = ready.reason, name = ready.name, channels = ready.channels)
    return withHouseholdLine("Note saved.", householdNoticeResultLine(notice, kinfolkName))
}

/** A preview call's answer as the confirm's state: the answer, or nothing to say. */
internal fun WriteResult<HouseholdNoticePreview.Ready>.asPreview(): HouseholdNoticePreview =
    (this as? WriteResult.Ok)?.value ?: HouseholdNoticePreview.Unknown


/** #1941: said in place of the Staffing controls on a cancelled visit ([isCancelledVisitStatus]). */
internal const val CANCELLED_VISIT_ASSIGN_LINE = "This visit is cancelled, so its Auntie can no longer change."
