package com.tribetails.auntieos.ui.inbox

import com.tribetails.auntieos.domain.AdminTime
import com.composables.icons.lucide.*
import com.composables.icons.lucide.Lucide
import androidx.compose.foundation.ExperimentalFoundationApi
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.*
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.ui.draw.clip
import androidx.compose.foundation.lazy.LazyColumn
import androidx.compose.foundation.rememberScrollState
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.*
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.unit.dp
import androidx.compose.ui.unit.sp
import androidx.lifecycle.viewmodel.compose.viewModel
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.config.LocalFeatureFlags
import com.tribetails.auntieos.data.model.CallLog
import com.tribetails.auntieos.data.model.EmailMessage
import com.tribetails.auntieos.data.model.SmsMessage
import com.tribetails.auntieos.data.model.VoicemailLog
import com.tribetails.auntieos.domain.cutWhole
import com.tribetails.auntieos.ui.components.*
import com.tribetails.auntieos.ui.components.AuntiePullRefresh
import com.tribetails.auntieos.ui.theme.*
import com.tribetails.auntieos.ui.theme.AuntieTheme

// ─────────────────────────────────────────────────────────────────────────────
// Den-redesign port of the web Inbox screen: the kinfolk<->auntie message
// threads (MessagesSection) above the Twilio voicemail / call / SMS / email
// surface. Bulk mark-read covers the MESSAGE THREADS, via markAllThreadsRead.
// The four Twilio channels still have no shared per-entry read model, so they
// keep the per-entry reply / mark path and no bulk control.
//
// Matched to `ui-ideas/auntieos-inbox-2026-05-27.html` in the #755 sweep: the
// channel chips carry their Lucide glyph and light as an orange wash, every
// row is a navy card led by the channel tile in the row's tone, the name is
// followed by the counterpart, the meta pips sit under the preview, and the
// clock is top-right. The four-count StatRow that used to sit under the
// heading is gone: the mock draws no stat cards, and a count "in this view"
// was a claim the filter chips already make.
// ─────────────────────────────────────────────────────────────────────────────

internal enum class Channel(val label: String, val icon: ImageVector) {
    All       ("All",        Lucide.Inbox),
    Voicemail ("Voicemails", Lucide.Voicemail),
    Call      ("Calls",      Lucide.Phone),
    Sms       ("SMS",        Lucide.MessageSquare),
    Email     ("Emails",     Lucide.Mail),
}

internal data class InboxEntry(
    val id: String,
    val channel: Channel,
    val timestamp: String,
    val kinfolkName: String,
    val counterpart: String,
    val preview: String,
    val direction: String,
    val statusHint: String,
    val mediaCount: Int,
    val replyPhone: String,
    val kinfolkId: String?,
    val voicemailId: String,
    val playbackUrl: String,
)

@OptIn(ExperimentalFoundationApi::class)
@Composable
fun InboxScreen(
    viewModel: InboxViewModel = viewModel {
        InboxViewModel(AuntieOSApp.instance.repository)
    },
    onBack: (() -> Unit)? = null,
    // #1927: the household whose conversation opens on arrival.
    openKinfolkId: String = "",
) {
    val voicemails by viewModel.voicemails.collectAsState()
    val calls       by viewModel.calls.collectAsState()
    val sms         by viewModel.sms.collectAsState()
    val emails      by viewModel.emails.collectAsState()
    val isLoading   by viewModel.isLoading.collectAsState()
    val error       by viewModel.error.collectAsState()
    val conversations by viewModel.conversations.collectAsState()
    val conversationsLoading by viewModel.conversationsLoading.collectAsState()
    val selectedConversationId by viewModel.selectedConversationId.collectAsState()
    val thread by viewModel.thread.collectAsState()
    val threadLoading by viewModel.threadLoading.collectAsState()
    val conversationError by viewModel.conversationError.collectAsState()
    val isReplying by viewModel.isReplying.collectAsState()
    val markingUnread by viewModel.markingUnread.collectAsState()
    val bulkReadResult by viewModel.bulkReadResult.collectAsState()
    val bulkReadInFlight by viewModel.bulkReadInFlight.collectAsState()

    var filter by remember { mutableStateOf(Channel.All) }
    var channelSearch by remember { mutableStateOf("") }
    var toastMessage  by remember { mutableStateOf<String?>(null) }
    var toastKind     by remember { mutableStateOf(ToastKind.Info) }
    val context = LocalContext.current
    var selectedEntry by remember { mutableStateOf<InboxEntry?>(null) }
    var replyBody by remember { mutableStateOf("") }
    // #2725: which writing voice the reply teaches. Ruling 2026-12-03: Auntie on
    // a household's thread, None on a thread that names no household. Set again
    // each time a row is opened, so every reply starts there.
    var replyTrains by remember { mutableStateOf(com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE) }
    val isOwner = com.tribetails.auntieos.ui.communicate.rememberIsOwner()

    LaunchedEffect(Unit) { viewModel.refresh() }
    LaunchedEffect(openKinfolkId) { viewModel.showConversation(openKinfolkId) }
    LaunchedEffect(error) {
        error?.let {
            toastMessage = "Couldn't load Inbox: $it"
            toastKind    = ToastKind.Error
            viewModel.clearError()
        }
    }
    LaunchedEffect(Unit) {
        viewModel.actionResult.collect { msg ->
            toastMessage = msg
            toastKind    = ToastKind.Info
        }
    }

    AuntieScreenScaffold(title = "Inbox", onBack = onBack) {
      Box(modifier = Modifier.fillMaxSize()) {
        AuntiePullRefresh(
            isRefreshing = isLoading,
            onRefresh    = { viewModel.refresh() },
            modifier     = Modifier.fillMaxSize(),
        ) {
            LazyColumn(
                modifier = Modifier
                    .fillMaxSize()
                    .padding(horizontal = 16.dp),
                verticalArrangement = Arrangement.spacedBy(20.dp),
                contentPadding = PaddingValues(top = 8.dp, bottom = 24.dp),
            ) {
                item {
                    DenScreenHeading(
                        kicker   = railKicker(RailScreen.INBOX),
                        title    = "Inbox",
                        // Operator-facing UI chrome (no kinfolk-facing copy).
                        subtitle = "Voicemails, calls, SMS, and emails, everywhere kinfolk reach out.",
                    )
                }

                // Stage 2 step 7: two-way kinfolk<->auntie message threads.
                item {
                    MessagesSection(
                        conversations = conversations,
                        loading = conversationsLoading,
                        selectedId = selectedConversationId,
                        thread = thread,
                        threadLoading = threadLoading,
                        error = conversationError,
                        isReplying = isReplying,
                        markingUnread = markingUnread,
                        bulkReadResult = bulkReadResult,
                        bulkReadInFlight = bulkReadInFlight,
                        onOpen = viewModel::openConversation,
                        canChooseVoice = isOwner,
                        onReply = viewModel::sendReply,
                        onMarkAllRead = viewModel::markAllThreadsRead,
                        onMarkUnread = viewModel::markConversationUnread,
                    )
                }

                // Bulk mark-read exists for MESSAGE THREADS (above, via the
                // markAllThreadsRead callable) and for the Notifications screen's
                // own `notifications` collection. It deliberately does NOT exist
                // for the Twilio voicemail/call/SMS/email section below: those
                // four channels have no shared per-entry read model, so a button
                // there would have nothing honest to write (page-specs/20-inbox.md
                // item 6 keeps it dark until `markAllInboxRead` is built).

                item {
                    val all = buildList {
                        addAll(voicemails.map { it.toEntry() })
                        addAll(calls.map { it.toEntry() })
                        addAll(sms.map { it.toEntry() })
                        addAll(emails.map { it.toEntry() })
                    }
                        .sortedByDescending { it.timestamp }
                    val onChannel = all.filter { filter == Channel.All || it.channel == filter }
                    // #2008: the search narrows what the chip already let through.
                    val entries = onChannel.filter { it.matchesInboxSearch(channelSearch) }

                    // "Channels", the web section's name (lib/inboxSections.ts).
                    // "Conversations" collided with the Messages panel's own noun
                    // for a thread.
                    DenPanel(
                        title = "Channels",
                        subtitle = "Voicemails, calls, texts and email, everywhere kinfolk reach out. Open a row to answer it.",
                    ) {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            AuntieSearchField(
                                value = channelSearch,
                                onValueChange = { channelSearch = it },
                                placeholder = "Search channels by name, number or message",
                                leadingIcon = Lucide.Search,
                                onClear = { channelSearch = "" },
                                modifier = Modifier.fillMaxWidth(),
                            )
                            ChannelFilterRow(selected = filter, onSelect = { filter = it })

                            when {
                                isLoading && entries.isEmpty() ->
                                    EmptyHint("Loading conversations…")

                                entries.isEmpty() && channelSearch.isNotBlank() && all.isNotEmpty() ->
                                    InboxNoMatch(
                                        query = channelSearch,
                                        filterLabel = if (filter == Channel.All) null else filter.label,
                                        onClear = { channelSearch = "" },
                                    )

                                entries.isEmpty() ->
                                    EmptyState(filter)

                                else ->
                                    entries.forEach { entry ->
                                        InboxRow(
                                            entry = entry,
                                            onClick = {
                                                selectedEntry = entry
                                                replyBody = ""
                                                replyTrains = com.tribetails.auntieos.ui.communicate.replyTrainsChoice(entry.kinfolkId)
                                            },
                                        )
                                    }
                            }
                        }
                    }
                }
            }
        }

        StatusToast(
            visible   = toastMessage != null,
            message   = toastMessage ?: "",
            kind      = toastKind,
            onDismiss = { toastMessage = null },
            modifier  = Modifier
                .align(Alignment.BottomCenter)
                .padding(bottom = 16.dp, start = 16.dp, end = 16.dp),
        )
      }
    }

    if (selectedEntry != null) {
        val entry = selectedEntry ?: return
        val canReply = entry.channel == Channel.Sms || entry.channel == Channel.Voicemail
        AuntieModal(
            onDismissRequest = { selectedEntry = null },
            title = entry.kinfolkName.ifBlank { displayContact(entry.counterpart).ifBlank { "Inbox thread" } },
            confirmButton = {
                AuntieTextBtn(
                    onClick = {
                        viewModel.sendSmsReply(
                            recipientPhone = entry.replyPhone,
                            body = replyBody,
                            kinfolkId = entry.kinfolkId,
                            voicemailId = entry.voicemailId.takeIf { it.isNotBlank() },
                            trainsVoices = replyTrains.voices,
                        )
                        selectedEntry = null
                    },
                    enabled = canReply && replyBody.isNotBlank() && entry.replyPhone.isNotBlank()
                ) { Text("Send Reply") }
            },
            dismissButton = {
                AuntieTextBtn(onClick = { selectedEntry = null }) { Text("Close") }
            }
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                if (entry.preview.isNotBlank()) {
                    Text(entry.preview, style = AuntieTheme.typography.bodyMedium)
                }
                // Voicemails and call recordings both play in the app. The stored
                // Twilio link needs credentials, so it is never handed to a
                // browser or a player directly (#1573).
                if (recordingKindOf(entry.channel) != null && entry.playbackUrl.isNotBlank()) {
                    RecordingPlayerBlock(entry = entry, load = viewModel::fetchRecording)
                }

                // ── the two no-reply endings, in the BODY not the button bar ──
                //
                // Mark read says somebody listened. Dismiss says this one never
                // needed an answer at all: a robocall, a misdial, ten seconds of
                // somebody's pocket. `dismissed` has been on VoicemailLog and in
                // every reader since launch with no client able to write it, so
                // until now the only way to clear one of those off the waiting
                // count was to call it "read" — which quietly turns that word
                // into "seen and ignored" for every other row too.
                //
                // They moved out of `dismissButton` because a fourth control in
                // that bar (Send Reply / Mark read / Dismiss / Close) does not
                // fit a phone, and because the React sheet puts the same pair in
                // its body. Each is rendered only when it would CHANGE the
                // record — Mark read only from `unread`, Dismiss on anything not
                // already dismissed or already replied (issue #581: see
                // `canDismissVoicemail` below) — so neither is ever a no-op
                // round-trip, and neither invites a tap the Firestore rule on
                // `voicemails/{id}` is going to refuse anyway. The live
                // observeVoicemails listener carries the new state back and the
                // row restyles itself, which is why both close the modal rather
                // than waiting on a result here.
                if (entry.channel == Channel.Voicemail && entry.voicemailId.isNotBlank()) {
                    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        if (entry.statusHint == "unread") {
                            GhostButton(
                                label = "Mark read",
                                onClick = {
                                    viewModel.markVoicemailRead(entry.voicemailId)
                                    selectedEntry = null
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }
                        if (canDismissVoicemail(entry.statusHint)) {
                            GhostButton(
                                label = "Dismiss",
                                onClick = {
                                    viewModel.markVoicemailDismissed(entry.voicemailId)
                                    selectedEntry = null
                                },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }

                if (canReply) {
                    AuntieField(
                        value = replyBody,
                        onValueChange = { replyBody = it },
                        label = "Reply",
                        singleLine = false,
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    com.tribetails.auntieos.ui.communicate.VoiceChoice(
                        value = replyTrains,
                        onChange = { replyTrains = it },
                        visible = isOwner,
                        withNone = com.tribetails.auntieos.ui.communicate.isOutsideThread(entry.kinfolkId),
                    )
                } else {
                    Text(
                        "Reply is currently enabled for SMS and voicemail threads.",
                        style = AuntieTheme.typography.bodySmall,
                        color = AuntieTheme.colors.textDim
                    )
                }
            }
        }
    }
}

@Composable
private fun ChannelFilterRow(selected: Channel, onSelect: (Channel) -> Unit) {
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .horizontalScroll(rememberScrollState())
            .padding(vertical = 4.dp),
        horizontalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Channel.entries.forEach { channel ->
            ChannelChip(
                channel = channel,
                selected = channel == selected,
                onClick = { onSelect(channel) },
            )
        }
    }
}

/**
 * The mock's `.chip`: glyph then word on a navy-3 pill with a hairline, and
 * the selected one an orange WASH with an orange rim and orange text, not a
 * solid fill. Drawn here rather than through [AuntieChip] because that chip
 * has no glyph slot and fills solid orange when selected; the web screen keeps
 * its own `.inbox__tab` for the same reason.
 */
@Composable
private fun ChannelChip(channel: Channel, selected: Boolean, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    val shape = RoundedCornerShape(999.dp)
    val fg = if (selected) c.primary else c.textDim
    Row(
        modifier = Modifier
            .clip(shape)
            .background(if (selected) c.primary.copy(alpha = 0.12f) else c.surface2)
            .border(1.dp, if (selected) c.primary else c.border, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 13.dp, vertical = 7.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(7.dp),
    ) {
        Icon(channel.icon, contentDescription = null, tint = fg, modifier = Modifier.size(14.dp))
        Text(channel.label, style = AuntieTheme.typography.labelMedium, color = fg)
    }
}

/**
 * The mock's `.row`: a navy-2 card on a hairline at 12dp, 13/15 inside. The
 * channel tile leads, the body holds the name row, a two-line preview and the
 * meta pips, and the clock sits top-right in mono. Cards are 8dp apart, so the
 * divider the old entity row drew is gone.
 */
@Composable
private fun InboxRow(entry: InboxEntry, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    val shape = RoundedCornerShape(12.dp)
    val title = entry.kinfolkName.ifBlank { displayContact(entry.counterpart).ifBlank { "Unknown contact" } }
    // The mock's `.cp`: skipped when the counterpart IS the name (a caller who
    // matched no household), or the row would print the number twice.
    val counterpart = entry.counterpart.takeIf { it.isNotBlank() && entry.kinfolkName.isNotBlank() }?.let { displayContact(it) }
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(shape)
            .background(c.surface)
            .border(1.dp, c.border, shape)
            .clickable(onClick = onClick)
            .padding(horizontal = 15.dp, vertical = 13.dp),
        verticalAlignment = Alignment.Top,
        horizontalArrangement = Arrangement.spacedBy(12.dp),
    ) {
        AuntieIconTile(
            icon = channelIcon(entry),
            size = 36.dp,
            tone = accentTone(entry),
            modifier = Modifier.padding(top = 2.dp),
        )
        Column(
            modifier = Modifier.weight(1f),
            verticalArrangement = Arrangement.spacedBy(3.dp),
        ) {
            Row(verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Text(
                    text = title,
                    style = AuntieTheme.typography.titleLarge.copy(fontSize = 16.sp, fontWeight = FontWeight.Medium),
                    color = c.textPrimary,
                )
                if (counterpart != null) {
                    Text(
                        text = "· $counterpart",
                        style = AuntieTheme.typography.bodySmall.copy(fontSize = 12.5.sp),
                        color = c.textDim.copy(alpha = 0.7f),
                        maxLines = 1,
                    )
                }
            }
            if (entry.preview.isNotBlank()) {
                Text(
                    text = entry.preview,
                    style = AuntieTheme.typography.bodySmall.copy(fontSize = 13.sp),
                    color = c.textDim,
                    maxLines = 2,
                )
            }
            MetaRow(entry)
        }
        Text(
            text = shortDateTime(entry.timestamp, zone = com.tribetails.auntieos.ui.admin.scheduling.LocalBusinessZone.current),
            style = AuntieTheme.typography.mono.copy(fontSize = 10.5.sp),
            color = c.textDim.copy(alpha = 0.7f),
            modifier = Modifier.padding(top = 3.dp),
        )
    }
}

/**
 * The mock's `.meta` pips: a tiny glyph and a dim word each, under the
 * preview. Not status pills. The two states that need answering keep their
 * tone: a missed call is error, an unanswered voicemail is warning.
 */
@Composable
private fun MetaRow(entry: InboxEntry) {
    val c = AuntieTheme.colors
    val pips = buildList<Triple<ImageVector, String, AuntieStatusTone>> {
        when (entry.direction) {
            "outbound" -> add(Triple(Lucide.ArrowUpRight, "sent", AuntieStatusTone.Muted))
            "inbound"  -> if (entry.channel != Channel.Voicemail) {
                add(Triple(Lucide.Check, "received", AuntieStatusTone.Muted))
            }
            else       -> Unit
        }
        if (entry.statusHint == "missed") add(Triple(Lucide.PhoneMissed, "missed", AuntieStatusTone.Error))
        // "waiting on a reply", the web's noun (lib/inboxChannels.ts): the nav
        // rail already owns "unread" for message threads, and a voicemail's
        // replyStatus is a different fact from a thread's unreadForAdmin.
        if (entry.statusHint == "unread") add(Triple(Lucide.Voicemail, "waiting on a reply", AuntieStatusTone.Warning))
        if (entry.statusHint == "replied") add(Triple(Lucide.Reply, "replied", AuntieStatusTone.Success))
        // Muted, and the row stays in the list. Dismissing marks a voicemail;
        // it does not delete it from the operator's view, and this pip is how
        // the next person scrolling past can tell a closed-out row from an
        // untouched one.
        if (entry.statusHint == "dismissed") add(Triple(Lucide.CircleSlash, "dismissed", AuntieStatusTone.Muted))
        if (entry.mediaCount > 0)         add(Triple(Lucide.Image, "${entry.mediaCount} attached", AuntieStatusTone.Muted))
    }
    if (pips.isEmpty()) return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
        modifier = Modifier.padding(top = 3.dp),
    ) {
        pips.forEach { (icon, label, tone) ->
            val toned = tone != AuntieStatusTone.Muted
            val color = if (toned) tone.color(c) else c.textDim.copy(alpha = 0.65f)
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Icon(icon, contentDescription = null, tint = color, modifier = Modifier.size(11.dp))
                Text(label, style = AuntieTheme.typography.labelSmall.copy(fontSize = 11.sp), color = color)
            }
        }
    }
}

/** #2008: a search that emptied the list says so, and offers the way back. */
@Composable
private fun InboxNoMatch(query: String, filterLabel: String?, onClear: () -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        EmptyHint(inboxNoMatchSentence(query, filterLabel))
        GhostButton(label = "Clear search", onClick = onClear)
    }
}

@Composable
private fun EmptyState(filter: Channel) {
    val (title, body) = when (filter) {
        Channel.All       -> "Inbox is quiet right now" to
            "Twilio's public-facing inbound flow comes online once the rest of AuntieOS is wired up. Until then, the only thing landing here is the occasional spam voicemail."
        Channel.Voicemail -> "No voicemails" to
            "Once the public Twilio flow goes live, missed-call voicemails (and the spam) will show up here for triage."
        Channel.Call      -> "No call activity" to
            "Call records, incoming, outgoing, missed, will show up here once the call pipeline is wired through."
        Channel.Sms       -> "No SMS yet" to
            "Text threads with kinfolk land here. SMS/MMS/RCS comes online with the public Twilio flow."
        Channel.Email     -> "No emails yet" to
            "Email threads land here once the email ingestion pipeline is wired up."
    }
    AuntieEmptyState(
        title = title,
        message = body,
        icon = filter.icon,
    )
}

// ---------- mappers ----------

/**
 * Issue #581: Dismiss is offered only while the voicemail is neither already
 * dismissed (pressing it again would write the state it is already in) nor
 * already replied (pressing it would overwrite `repliedAt`/`replyLogId` with
 * no way back). `internal` so a JVM unit test can pin the truth table without
 * standing up a Compose test harness - the same reason `toEntry()` below is
 * `internal` rather than `private`.
 */
internal fun canDismissVoicemail(statusHint: String): Boolean =
    statusHint != "dismissed" && statusHint != "replied"

internal fun VoicemailLog.toEntry() = InboxEntry(
    id          = id,
    channel     = Channel.Voicemail,
    timestamp   = timestamp,
    kinfolkName = kinfolkName,
    counterpart = callerNumber,
    preview     = cutWhole(transcript, 120),
    direction   = "",
    // Three states are carried rather than collapsed to "". `dismissed` has to
    // reach the row (so the list can say somebody closed this out, as opposed
    // to nobody having looked) and the modal (so Dismiss gates itself off when
    // it would write the state the document is already in). `replied` is
    // carried for the same modal-gating reason (issue #581): before this, a
    // replied voicemail fell into the same "" bucket as a merely-read one, so
    // neither Mark read's `== "unread"` check nor Dismiss's `!= "dismissed"`
    // check could tell a replied voicemail apart from one nobody had answered,
    // and Dismiss rendered on it — a stray tap then blanked repliedAt /
    // replyLogId. `replied` matches none of the pip checks in `MetaRow` below,
    // so this carries no visual change; it only gives the modal something to
    // gate on. Lower-cased on the way in because casing on this field is
    // unenforced — the Twilio webhooks, both admin clients and the python
    // reconcile pipeline all write it, which is why the React reader
    // normalizes it too.
    statusHint  = when (replyStatus.trim().lowercase()) {
        "unread"    -> "unread"
        "replied"   -> "replied"
        "dismissed" -> "dismissed"
        else        -> ""
    },
    mediaCount  = 0,
    replyPhone  = callerNumber,
    kinfolkId   = kinfolkId,
    voicemailId = id,
    playbackUrl = audioUrl,
)

private fun CallLog.toEntry() = InboxEntry(
    id          = id,
    channel     = Channel.Call,
    timestamp   = timestamp,
    kinfolkName = kinfolkName,
    counterpart = counterpartNumber,
    preview     = cutWhole(transcript, 120).ifBlank {
        when (status.lowercase()) {
            "missed"    -> "Missed call"
            "voicemail" -> "Left a voicemail"
            "answered"  -> "Call (${formatDuration(durationSec)})"
            else        -> if (status.isNotBlank()) "Call · $status" else ""
        }
    },
    direction   = direction,
    statusHint  = if (status.equals("missed", ignoreCase = true)) "missed" else "",
    mediaCount  = 0,
    replyPhone  = counterpartNumber,
    kinfolkId   = kinfolkId,
    voicemailId = "",
    playbackUrl = recordingUrl,
)

private fun SmsMessage.toEntry() = InboxEntry(
    id          = id,
    channel     = Channel.Sms,
    timestamp   = timestamp,
    kinfolkName = kinfolkName,
    counterpart = counterpartNumber,
    preview     = cutWhole(body, 140),
    direction   = direction,
    statusHint  = "",
    mediaCount  = mediaUrls.size,
    replyPhone  = counterpartNumber,
    kinfolkId   = kinfolkId,
    voicemailId = "",
    playbackUrl = "",
)

private fun EmailMessage.toEntry(): InboxEntry {
    val person = if (direction == "outbound") toAddresses.firstOrNull().orEmpty() else fromAddress
    val previewText = listOf(subject, body).filter { it.isNotBlank() }.joinToString(" · ")
    return InboxEntry(
        id          = id,
        channel     = Channel.Email,
        timestamp   = timestamp,
        kinfolkName = kinfolkName,
        counterpart = person,
        preview     = cutWhole(previewText, 160),
        direction   = direction,
        statusHint  = "",
        mediaCount  = attachmentUrls.size,
        replyPhone  = "",
        kinfolkId   = kinfolkId,
        voicemailId = "",
        playbackUrl = "",
    )
}

// ---------- styling helpers ----------

/** Tone form for the Den AuntieIconTile leading element. */
private fun accentTone(entry: InboxEntry): AuntieStatusTone = when (entry.channel) {
    Channel.All       -> AuntieStatusTone.Orange
    Channel.Voicemail -> if (entry.statusHint == "unread") AuntieStatusTone.Warning else AuntieStatusTone.Orange
    Channel.Call      -> if (entry.statusHint == "missed") AuntieStatusTone.Error   else AuntieStatusTone.Orange
    Channel.Sms       -> AuntieStatusTone.Orange
    Channel.Email     -> AuntieStatusTone.Orange
}

private fun channelIcon(entry: InboxEntry): ImageVector = when (entry.channel) {
    Channel.All       -> Lucide.Inbox
    Channel.Voicemail -> Lucide.Voicemail
    Channel.Call      -> if (entry.statusHint == "missed") Lucide.PhoneMissed else Lucide.Phone
    Channel.Sms       -> Lucide.MessageSquare
    Channel.Email     -> Lucide.Mail
}

private fun formatDuration(sec: Int): String =
    if (sec < 60) "${sec}s" else "${sec / 60}m ${sec % 60}s"

/** "Sep 3, 2026 14:02" (#1828: the admin shape, always with the year; [currentYear] no longer changes it). */
@Suppress("UNUSED_PARAMETER")
internal fun shortDateTime(
    iso: String,
    currentYear: Int = java.time.LocalDate.now().year,
    zone: java.time.ZoneId = com.tribetails.auntieos.data.model.businessZone(null),
): String =
    runCatching {
        if (iso.length < 16) return@runCatching iso
        AdminTime.storedDateTime(iso, zone)?.let { return@runCatching it }
        AdminTime.dateTime(
            iso.substring(0, 4).toInt(), iso.substring(5, 7).toInt(), iso.substring(8, 10).toInt(),
            iso.substring(11, 13).toInt(), iso.substring(14, 16).toInt(),
        )
    }.getOrDefault(iso)


// ─────────────────────────────────────────────────────────────────────────────
// Messages (Stage 2 step 7 / Message Auntie 16.4): two-way kinfolk<->auntie
// threads. listConversations -> thread list; opening a thread fetches messages
// (and clears the admin unread) and reveals a reply box wired to
// replyToConversation. Fail-loud: load / send errors surface in a banner.
//
// Grouped WAITING-FIRST (groupThreadsByWaiting, parity with the React admin's
// src/lib/inboxFormat.ts): the operator's first question is who is waiting on
// them, and a flat newest-first list buries three live threads under ninety
// finished ones. Both headers always render, empty or not, for the reason
// spelled out on that function.
//
// ...UNLESS the operator has turned `auntieos.inbox.waitingSections` off, in
// which case `arrangeThreads` hands back the one headerless run this screen
// showed before #301, and the A/B trial can be judged on android as well as on
// web. One Firestore doc feeds both clients, so the choice is made once. The
// flag arrives through `LocalFeatureFlags`, which android resolves at app
// start, so a flip shows up on the next app load.
//
// "Mark all read" clears every waiting thread through the server and re-reads
// the list; it is offered only when something is genuinely waiting. It is on
// BOTH sides of the flag: the flag picks a layout, it does not take a working
// control away.
// ─────────────────────────────────────────────────────────────────────────────
@Composable
private fun MessagesSection(
    conversations: List<ConversationSummary>,
    loading: Boolean,
    selectedId: String?,
    thread: List<ThreadMessage>,
    threadLoading: Boolean,
    error: String?,
    isReplying: Boolean,
    markingUnread: Boolean,
    bulkReadResult: String?,
    bulkReadInFlight: Boolean,
    onOpen: (String) -> Unit,
    canChooseVoice: Boolean,
    onReply: (String, com.tribetails.auntieos.ui.communicate.TrainsChoice) -> Unit,
    onMarkAllRead: () -> Unit,
    onMarkUnread: () -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    var reply by remember { mutableStateOf("") }
    // #2932: which writing voice this reply teaches. Every thread and every reply starts on Auntie.
    var trains by remember(selectedId) { mutableStateOf(com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE) }
    var search by remember { mutableStateOf("") }
    val shown = conversations.filter { it.matchesInboxSearch(search) }
    DenPanel(
        title = "Messages",
        subtitle = "Two-way threads with kinfolk. Open a thread to read and reply.",
        modifier = Modifier.fillMaxWidth(),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
            error?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, icon = Lucide.MessageSquare) {
                    Text(text = msg, style = AuntieTheme.typography.bodySmall, color = c.error)
                }
            }
            bulkReadResult?.let { msg ->
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            // Offered only when something is actually waiting: a control that
            // would clear nothing is a dead control.
            if (unreadConversationCount(conversations) > 0) {
                GhostButton(
                    label = if (bulkReadInFlight) "Marking…" else "Mark all read",
                    onClick = onMarkAllRead,
                    enabled = !bulkReadInFlight,
                )
            }
            // #2008: offered once there are threads to search.
            if (conversations.isNotEmpty()) {
                AuntieSearchField(
                    value = search,
                    onValueChange = { search = it },
                    placeholder = "Search messages by household or message",
                    leadingIcon = Lucide.Search,
                    onClear = { search = "" },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            when {
                loading && conversations.isEmpty() ->
                    Text("Loading messages…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                conversations.isEmpty() ->
                    Text(
                        "No messages yet. When a kinfolk messages you from MyTribe, the thread shows up here.",
                        style = AuntieTheme.typography.bodyMedium,
                        color = c.textDim,
                    )
                shown.isEmpty() ->
                    InboxNoMatch(query = search, filterLabel = null, onClear = { search = "" })
                else -> arrangeThreads(
                    shown,
                    LocalFeatureFlags.current.inboxWaitingSections,
                )
                    // A search hides rows, so under one an empty section would
                    // claim nothing is waiting when the search is hiding it.
                    .filter { it.threads.isNotEmpty() || search.isBlank() }
                    .forEach { section ->
                  // FLAT is the whole list under no header, the arrangement
                  // before #301; the two real sections keep their headers and
                  // their empty lines.
                  if (section.key != ThreadSectionKey.FLAT) {
                      Text(
                          section.label,
                          style = AuntieTheme.typography.labelLarge,
                          color = if (section.key == ThreadSectionKey.WAITING) c.textPrimary else c.textDim,
                      )
                      if (section.threads.isEmpty()) {
                          // The header stays: an absent section reads the same as
                          // one that has not loaded.
                          Text(
                              if (section.key == ThreadSectionKey.WAITING) "Nothing is waiting on a reply."
                              else "No answered threads yet.",
                              style = AuntieTheme.typography.bodySmall,
                              color = c.textDim,
                          )
                      }
                  }
                  section.threads.forEach { conv ->
                    val selected = conv.kinfolkId == selectedId
                    // The same card the channel rows below wear (the mock's
                    // `.row`), so the two lists read as one Den; the open
                    // thread takes the mock's `.row.on` orange rim.
                    val threadShape = RoundedCornerShape(12.dp)
                    Row(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(threadShape)
                            .background(if (selected) c.primary.copy(alpha = 0.08f) else c.surface)
                            .border(1.dp, if (selected) c.primary.copy(alpha = 0.55f) else c.border, threadShape)
                            .clickable { reply = ""; onOpen(conv.kinfolkId) }
                            .padding(12.dp),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        if (conv.unreadForAdmin) {
                            Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(c.primary))
                        }
                        Column(modifier = Modifier.weight(1f)) {
                            Text(conv.kinfolkName, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                            Text(
                                (if (conv.lastSenderRole == "auntie") "You: " else "") + conv.lastMessagePreview,
                                style = AuntieTheme.typography.bodySmall,
                                color = c.textDim,
                                maxLines = 1,
                            )
                        }
                        Text("${conv.messageCount}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    if (selected) {
                        Column(
                            modifier = Modifier
                                .fillMaxWidth()
                                .clip(RoundedCornerShape(8.dp))
                                .background(c.surface)
                                .padding(12.dp),
                            verticalArrangement = Arrangement.spacedBy(dims.space2),
                        ) {
                            when {
                                threadLoading -> Text("Loading thread…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                thread.isEmpty() -> Text("No messages in this thread yet.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                                else -> thread.forEach { m ->
                                    Column(
                                        modifier = Modifier
                                            .fillMaxWidth()
                                            .clip(RoundedCornerShape(6.dp))
                                            .background(if (m.isFromAuntie) c.primary.copy(alpha = 0.10f) else c.background)
                                            .padding(8.dp),
                                    ) {
                                        Text(
                                            if (m.isFromAuntie) "You" else "Kinfolk",
                                            style = AuntieTheme.typography.bodySmall,
                                            color = if (m.isFromAuntie) c.primary else c.accent,
                                        )
                                        MessageBody(m.body, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary, linkColor = c.accent)
                                    }
                                }
                            }
                            AuntieField(
                                value = reply,
                                onValueChange = { reply = it },
                                label = "Reply",
                                placeholder = "Write a reply to this kinfolk.",
                                singleLine = false,
                                minLines = 2,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            com.tribetails.auntieos.ui.communicate.VoiceChoice(
                                value = trains,
                                onChange = { trains = it },
                                visible = canChooseVoice,
                                enabled = !isReplying,
                            )
                            PrimaryButton(
                                label = "Send reply",
                                onClick = {
                                    onReply(reply, trains)
                                    reply = ""
                                    trains = com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE
                                },
                                enabled = !isReplying,
                                loading = isReplying,
                                leading = { Icon(Lucide.MessageSquare, contentDescription = null, tint = c.background, modifier = Modifier.size(14.dp)) },
                            )
                            // #1611: back to the unread pile; closes the thread.
                            GhostButton(
                                label = if (markingUnread) "Marking unread…" else "Mark unread",
                                onClick = onMarkUnread,
                                enabled = !markingUnread && !threadLoading,
                            )
                        }
                    }
                  }
                }
            }
        }
    }
}
