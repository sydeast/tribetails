package com.tribetails.auntieos.web.screens.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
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
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.KinChoice
import com.tribetails.auntieos.web.data.KinRosterState
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieSelectField
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ReadStatusBanner
import com.tribetails.auntieos.web.ui.components.rememberLiveRead
import kotlinx.coroutines.launch
import kotlinx.datetime.TimeZone
import kotlin.time.Clock
import kotlin.time.ExperimentalTime


/**
 * Admin-direct "schedule a visit" dialog. Wires the Stage-1 createKinCareSession
 * callable (§A.9): unlike the Bookings create flow (which files a request needing
 * approval), this puts a SCHEDULED visit straight on the calendar. Fail-loud on any
 * write error; never fabricates a kinfolk/service.
 *
 * #1574, operator ruling 2026-11-05: a past-dated visit is allowed only as
 * already Completed, never Scheduled. A window that has ended turns the button
 * into "Record completed visit" and sends `recordAsCompleted`; one under way can
 * be neither and says so. Same split as the web dialog and the server.
 */
@OptIn(ExperimentalTime::class)
@Composable
fun NewVisitDialog(
    client: FirestoreClient,
    localZone: TimeZone,
    onDismiss: () -> Unit,
    /** The visit was written; [summary] says so, and (#1841) who the server told. */
    onCreated: (summary: String) -> Unit,
    /** Now, in epoch ms. A parameter so a test can stand at a known instant. */
    nowMs: () -> Long = { Clock.System.now().toEpochMilliseconds() },
) {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()

    // #898: a stream, not collectAsState directly, so a failed read (first load or a
    // later dropped poll) shows a visible error instead of an empty "no kinfolk" hint.
    val kinfolkRead = rememberLiveRead { client.kinfolkStream() }
    val settingsState by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)

    val kinfolk = kinfolkRead.data.orEmpty()
        .sortedBy { it.displayName.lowercase() }
    // #1703: KinCare types come from Business-Settings serviceRates and nowhere
    // else, so every visit made here can be priced at invoice time.
    val serviceTypes = rateCardServiceTypes((settingsState as? FirestoreResult.Data)?.value?.serviceRates)

    var selectedKinfolk by remember { mutableStateOf<Kinfolk?>(null) }
    var serviceType by remember { mutableStateOf("") }
    var date by remember { mutableStateOf("") }
    var time by remember { mutableStateOf("") }
    var durationText by remember { mutableStateOf("30") }
    var notes by remember { mutableStateOf("") }
    var creating by remember { mutableStateOf(false) }
    // #1841 (operator ruling 2026-11-12): "Send the household a confirmation",
    // on by default, never offered for a visit recorded as completed, and the
    // form says what will happen, from the server's dry run.
    var sendConfirmation by remember { mutableStateOf(true) }
    var confirmPreview by remember {
        mutableStateOf<com.tribetails.auntieos.web.screens.HouseholdNoticePreview>(
            com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking,
        )
    }
    // #1822 (operator ruling 2026-11-12): every visit covers every Kin. The form
    // names the household's Kin from the server's roster and offers nothing to
    // tick, unless the "Visits: choose Kin" flag is on, when each Kin is a tick
    // box and all start ticked.
    var kinRoster by remember { mutableStateOf<KinRosterState>(KinRosterState.Idle) }
    var kinChoice by remember { mutableStateOf(KinChoice()) }
    androidx.compose.runtime.LaunchedEffect(selectedKinfolk?._id) {
        val id = selectedKinfolk?._id.orEmpty()
        // Another household's Kin are not this one's.
        kinChoice = KinChoice()
        kinRoster = if (id.isBlank()) KinRosterState.Idle else KinRosterState.Loading
        if (id.isNotBlank()) {
            kinRoster = when (val r = client.getHouseholdKinRoster(id)) {
                is WriteResult.Ok -> KinRosterState.Ready(r.value)
                is WriteResult.Err -> KinRosterState.Failed
            }
        }
    }
    androidx.compose.runtime.LaunchedEffect(selectedKinfolk?._id) {
        val id = selectedKinfolk?._id.orEmpty()
        confirmPreview = com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Checking
        if (id.isNotBlank()) {
            confirmPreview = client.previewHouseholdNotice(id, com.tribetails.auntieos.web.screens.HouseholdNoticeKeys.CONFIRM).asPreview()
        }
    }
    var error by remember { mutableStateOf<String?>(null) }

    val durationMinutes = durationText.trim().toIntOrNull() ?: 0
    // #2023: 1 to 1440 minutes, the range the server takes, and the form says so.
    val durationOk = newVisitMinutesOk(durationText)
    // #1574: read on every recomposition, so the button changes the moment the
    // typed window crosses into the past. Null while the date or time is incomplete.
    val draftTiming = buildRescheduleTimes(date, time, durationMinutes, localZone)
        ?.let { timingOf(it, localZone, nowMs()) }
    val canCreate = selectedKinfolk != null && serviceType in serviceTypes &&
        date.length == 10 && time.length == 5 && durationOk &&
        draftTiming != VisitWindowTiming.UNDERWAY && !kinChoice.noneChosen(kinRoster)

    Box(
        modifier = Modifier.fillMaxSize().background(Color.Black.copy(alpha = 0.45f)),
        contentAlignment = Alignment.Center,
    ) {
        Box(
            modifier = Modifier
                .width(480.dp)
                .clip(RoundedCornerShape(18.dp))
                .background(c.background)
                .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(18.dp))
                .padding(20.dp),
        ) {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(14.dp),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.Top,
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(
                            text = "Schedule a visit",
                            style = AuntieTheme.typography.mono.copy(letterSpacing = 1.6.sp, fontSize = 11.sp),
                            color = c.primary,
                        )
                        Spacer(Modifier.height(4.dp))
                        Text(
                            text = "New visit",
                            style = AuntieTheme.typography.headlineMedium,
                            color = c.textPrimary,
                        )
                    }
                    GhostButton(label = "Close", onClick = onDismiss)
                }

                DenPanel(title = "Details") {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        ReadStatusBanner(kinfolkRead, "kinfolk")
                        when {
                            kinfolkRead.snapshot.loading -> Text("Loading kinfolk...", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            kinfolkRead.snapshot.failed -> Unit // ReadStatusBanner above already says why
                            kinfolk.isEmpty() -> Text("No kinfolk on file to schedule for.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            else -> AuntieSelectField(
                                label = "Kinfolk *",
                                options = kinfolk,
                                selected = selectedKinfolk ?: kinfolk.first(),
                                onSelect = { selectedKinfolk = it },
                                optionLabel = { it.displayName.ifBlank { "Unnamed Kinfolk" } },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        KinCoveredField(
                            roster = kinRoster,
                            choice = kinChoice,
                            onToggle = { id -> kinChoice = kinChoice.toggle(id, kinRoster.kin) },
                        )
                        when {
                            settingsState is FirestoreResult.Loading ->
                                Text("Loading KinCare types...", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            settingsState is FirestoreResult.Error ->
                                Text(
                                    "Couldn't load KinCare types: ${(settingsState as FirestoreResult.Error).message}",
                                    style = AuntieTheme.typography.bodySmall,
                                    color = c.error,
                                )
                            serviceTypes.isEmpty() ->
                                Text(NO_KINCARE_TYPES_MESSAGE, style = AuntieTheme.typography.bodySmall, color = c.error)
                            else -> AuntieSelectField(
                                label = "Service *",
                                options = serviceTypes,
                                selected = serviceType,
                                onSelect = { serviceType = it },
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        Row(horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            BottomBorderField(date, { date = it }, label = "Date (YYYY-MM-DD)", modifier = Modifier.weight(1f))
                            BottomBorderField(time, { time = it }, label = "Time (HH:MM)", modifier = Modifier.weight(1f))
                        }
                        BottomBorderField(durationText, { durationText = it }, label = "Duration (minutes)", keyboardType = KeyboardType.Number, modifier = Modifier.fillMaxWidth())
                        if (!durationOk) {
                            Text(NEW_VISIT_MINUTES_MESSAGE, style = AuntieTheme.typography.bodySmall, color = c.error)
                        }
                        MultilineField(notes, { notes = it }, label = "Notes", minLines = 2, modifier = Modifier.fillMaxWidth())
                        com.tribetails.auntieos.web.screens.newVisitConfirmationLine(
                            offered = draftTiming != VisitWindowTiming.ENDED,
                            householdPicked = selectedKinfolk != null,
                            sendConfirmation = sendConfirmation,
                            preview = confirmPreview,
                            household = selectedKinfolk?.displayName.orEmpty(),
                        )?.let { line ->
                            com.tribetails.auntieos.web.ui.components.AuntieCheckbox(
                                checked = sendConfirmation,
                                onCheckedChange = { sendConfirmation = it },
                                label = "Send the household a confirmation",
                            )
                            if (line.isNotEmpty()) Text(line, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                    }
                }

                // #2023: a dim Schedule visit button names what it is waiting for.
                newVisitMissingLine(
                    householdPicked = selectedKinfolk != null,
                    servicePicked = serviceType in serviceTypes,
                    datePicked = date.length == 10,
                    timePicked = time.length == 5,
                )?.let { Text(it, style = AuntieTheme.typography.bodySmall, color = c.textDim) }

                when (draftTiming) {
                    VisitWindowTiming.ENDED -> AuntieBanner(tone = AuntieBannerTone.Info, title = "Already happened") {
                        Text(RECORD_COMPLETED_HINT, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    VisitWindowTiming.UNDERWAY ->
                        Text(VISIT_UNDERWAY_MESSAGE, style = AuntieTheme.typography.bodySmall, color = c.error)
                    else -> Unit
                }

                error?.let { err ->
                    AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't schedule the visit") {
                        Text(err, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }

                PrimaryButton(
                    label = when {
                        draftTiming == VisitWindowTiming.ENDED -> if (creating) "Recording" else "Record completed visit"
                        creating -> "Scheduling"
                        else -> "Schedule visit"
                    },
                    enabled = canCreate && !creating,
                    onClick = {
                        val kf = selectedKinfolk
                        val times = buildRescheduleTimes(date, time, durationMinutes, localZone)
                        val sendTiming = times?.let { timingOf(it, localZone, nowMs()) }
                        if (kf == null || times == null) {
                            error = "Pick a kinfolk and enter a valid date (YYYY-MM-DD), time (HH:MM), and duration."
                        } else if (sendTiming == VisitWindowTiming.UNDERWAY) {
                            error = VISIT_UNDERWAY_MESSAGE
                        } else {
                            scope.launch {
                                creating = true
                                error = null
                                val r = client.createKinCareSession(
                                    kinfolkId = kf._id,
                                    // Empty is every Kin: the server stores the whole roster.
                                    kinIds = kinChoice.kinIdsToSend(kinRoster),
                                    serviceType = serviceType,
                                    startTime = times.first,
                                    endTime = times.second,
                                    serviceDurationMinutes = durationMinutes,
                                    notes = notes.trim(),
                                    recordAsCompleted = sendTiming == VisitWindowTiming.ENDED,
                                    // #1841: only for a visit still ahead.
                                    notifyHousehold = sendTiming != VisitWindowTiming.ENDED && sendConfirmation,
                                )
                                creating = false
                                when (r) {
                                    is WriteResult.Ok -> onCreated(
                                        newVisitSummary(sendTiming == VisitWindowTiming.ENDED, r.value.notice, kf.displayName),
                                    )
                                    is WriteResult.Err -> error = r.message
                                }
                            }
                        }
                    },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
        }
    }
}

/**
 * #1841: the toast after New visit: what was written and, from the server, who
 * was told. A visit recorded as completed is never announced, so its summary
 * claims nothing about the household; an older server's answer neither.
 */
internal fun newVisitSummary(
    recorded: Boolean,
    notice: com.tribetails.auntieos.web.screens.HouseholdNotice?,
    household: String,
): String =
    if (recorded) "Visit recorded as completed."
    else com.tribetails.auntieos.web.screens.withHouseholdLine(
        "Visit scheduled.",
        com.tribetails.auntieos.web.screens.householdNoticeResultLine(notice, household),
    )

/**
 * "Kin covered" on New visit (#1822). Names the household's Kin; a tick box per
 * Kin only while Kin can be chosen. Draws nothing until a household is picked.
 */
@Composable
internal fun KinCoveredField(roster: KinRosterState, choice: KinChoice, onToggle: (String) -> Unit) {
    if (roster is KinRosterState.Idle) return
    val c = AuntieTheme.colors
    Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Kin covered", style = AuntieTheme.typography.labelSmall, color = c.textDim)
        when {
            roster is KinRosterState.Loading ->
                Text("Loading this household's Kin...", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            roster is KinRosterState.Failed ->
                Text(
                    "The Kin of this household could not be loaded. The visit still covers every Kin in the home.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.error,
                )
            roster.kin.isEmpty() ->
                Text("No Kin on this household yet.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            !roster.canChoose -> {
                Text("All Kin in this home", style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                Text(
                    roster.kin.joinToString(", ") { it.label },
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
            else -> {
                roster.kin.forEach { k ->
                    com.tribetails.auntieos.web.ui.components.AuntieCheckbox(
                        checked = choice.isSelected(k.id),
                        onCheckedChange = { onToggle(k.id) },
                        label = k.label,
                    )
                }
                if (choice.noneChosen(roster)) {
                    Text("Tick at least one Kin.", style = AuntieTheme.typography.bodySmall, color = c.error)
                }
            }
        }
    }
}

/** #2023: the longest visit the server takes (`createKinCareSession`: 24 hours). */
internal const val NEW_VISIT_MAX_MINUTES = 24 * 60
internal const val NEW_VISIT_MINUTES_MESSAGE = "Enter a whole number of minutes from 1 to $NEW_VISIT_MAX_MINUTES."

/** #2023: a whole number of minutes from 1 to [NEW_VISIT_MAX_MINUTES]; "-5", "99999" and "2.5" are not. */
internal fun newVisitMinutesOk(text: String): Boolean =
    text.trim().toIntOrNull()?.let { it in 1..NEW_VISIT_MAX_MINUTES } ?: false

/** #2023: "Pick a household and a service to schedule.", or null when nothing is missing. */
internal fun newVisitMissingLine(
    householdPicked: Boolean,
    servicePicked: Boolean,
    datePicked: Boolean,
    timePicked: Boolean,
): String? {
    val missing = listOfNotNull(
        "a household".takeIf { !householdPicked },
        "a service".takeIf { !servicePicked },
        "a date".takeIf { !datePicked },
        "a start time".takeIf { !timePicked },
    )
    if (missing.isEmpty()) return null
    val list = if (missing.size == 1) missing[0] else missing.dropLast(1).joinToString(", ") + " and " + missing.last()
    return "Pick $list to schedule."
}
