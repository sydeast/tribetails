package com.tribetails.auntieos.web.screens.inbox

import com.tribetails.auntieos.web.ui.AdminTime
import androidx.compose.foundation.Image
import androidx.compose.foundation.background
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.border
import androidx.compose.foundation.horizontalScroll
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.ColorFilter
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.graphics.vector.rememberVectorPainter
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.ArrowDownLeft
import com.composables.icons.lucide.ArrowUpRight
import com.composables.icons.lucide.CircleSlash
import com.composables.icons.lucide.Images
import com.composables.icons.lucide.Inbox
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Mail
import com.composables.icons.lucide.MessageSquare
import com.composables.icons.lucide.Phone
import com.composables.icons.lucide.PhoneMissed
import com.composables.icons.lucide.Play
import com.composables.icons.lucide.Search
import com.composables.icons.lucide.Voicemail
import com.tribetails.auntieos.web.data.CallLog
import com.tribetails.auntieos.web.data.EmailMessage
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.NotificationEntry
import com.tribetails.auntieos.web.data.SmsMessage
import com.tribetails.auntieos.web.data.VoicemailLog
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.screens.cutWhole
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieCheckbox
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieChipTone
import com.tribetails.auntieos.web.ui.components.AuntieEmptyState
import com.tribetails.auntieos.web.ui.components.AuntieEntityRow
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieSearchField
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.StatusToast
import com.tribetails.auntieos.web.ui.components.ToastKind
import com.tribetails.auntieos.web.util.nowIso
import com.tribetails.auntieos.web.util.openAudioBytes
import com.tribetails.auntieos.web.util.openUrl
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination

// `internal`, not `private`: `VoicemailLog.toEntry()` below returns an
// `InboxEntry` carrying a `Channel`, and a Kotlin function's visibility can
// never exceed its return type's — the mapper couldn't be opened for testing
// without opening these two as well.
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
    val kinfolkId: String?,
    val kinfolkName: String,
    val counterpart: String,
    val preview: String,
    val replyTargetPhone: String,
    val replyTargetEmail: String,
    val voicemailAudioUrl: String,
    val canReply: Boolean,
    val direction: String,    // inbound | outbound | "" (voicemail)
    val statusHint: String,   // missed | unread | replied | dismissed | ""
    val mediaCount: Int,
)

@Composable
fun InboxScreen(
    // #1927: a household whose conversation opens on arrival (Open on a
    // "New message from a kinfolk" notice), handed back once it is open.
    focusKinfolkId: String? = null,
    onFocusConsumed: () -> Unit = {},
) {
    val client = remember { FirestoreClient() }
    val scope = rememberReportingScope()
    val voicemails by remember { client.voicemailsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val calls       by remember { client.callsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val sms         by remember { client.smsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val emails      by remember { client.emailsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val notifications by remember { client.notificationsStream() }.collectAsState(initial = FirestoreResult.Loading)

    var filter by remember { mutableStateOf(Channel.All) }
    var channelSearch by remember { mutableStateOf("") }
    var toast by remember { mutableStateOf("") }
    var toastKind by remember { mutableStateOf(ToastKind.Info) }
    var toastVisible by remember { mutableStateOf(false) }
    var selectedEntryId by remember { mutableStateOf<String?>(null) }
    var replyBody by remember { mutableStateOf("") }
    // #2725: which writing voice the reply teaches. Ruling 2026-12-03: Auntie on
    // a household's thread, None on a thread that names no household. Set again
    // each time a row is opened.
    var replyTrains by remember { mutableStateOf(com.tribetails.auntieos.web.screens.communicate.DEFAULT_TRAINS_CHOICE) }
    var isSendingReply by remember { mutableStateOf(false) }
    var loadingRecording by remember { mutableStateOf(false) }

    // Bulk mark-read selection over the real `notifications` collection.
    val notifSelected = remember { mutableStateMapOf<String, Boolean>() }
    var markBusy by remember { mutableStateOf(false) }

    fun showToast(message: String, kind: ToastKind = ToastKind.Info) {
        toast = message
        toastKind = kind
        toastVisible = true
    }

    fun bulkMarkRead() {
        val ids = notifSelected.filterValues { it }.keys.toList()
        if (ids.isEmpty()) return
        markBusy = true
        scope.launch {
            when (val r = client.bulkMarkNotificationsRead(ids)) {
                is WriteResult.Err -> showToast("Couldn't mark read: ${r.message}", ToastKind.Error)
                is WriteResult.Ok  -> {
                    notifSelected.clear()
                    showToast("Marked ${r.value} read.", ToastKind.Success)
                }
            }
            markBusy = false
        }
    }

    ScreenScaffold {
        DenScreenHeading(
            kicker     = navKicker(Destination.Inbox),
            title      = "Inbox",
            // Operator-facing UI chrome (no kinfolk-facing copy).
            subtitle   = "Voicemails, calls, SMS, and emails, everywhere kinfolk reach out.",
        )
        Spacer(Modifier.height(20.dp))

        // Notifications: the real `notifications` collection with multi-select +
        // bulk "Mark read" via the bulkMarkNotificationsRead callable.
        NotificationsSection(
            state = notifications,
            selected = notifSelected,
            markBusy = markBusy,
            onToggle = { id ->
                if (notifSelected[id] == true) notifSelected.remove(id) else notifSelected[id] = true
            },
            onMarkRead = { bulkMarkRead() },
        )
        Spacer(Modifier.height(14.dp))

        // Stage 2 step 7: two-way kinfolk<->auntie message threads (Message Auntie).
        MessagesPanel(client = client, focusKinfolkId = focusKinfolkId, onFocusConsumed = onFocusConsumed)
        Spacer(Modifier.height(14.dp))

        DenPanel(
            title = "Channels",
            subtitle = "Voicemails, calls, SMS, and emails. Tap a row to reply, call, or play a voicemail.",
        ) {
            AuntieSearchField(
                value = channelSearch,
                onValueChange = { channelSearch = it },
                placeholder = "Search channels by name, number or message",
                leadingIcon = Lucide.Search,
                onClear = { channelSearch = "" },
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(8.dp))
            ChannelFilterRow(selected = filter, onSelect = { filter = it })

            StatusToast(
                visible   = toastVisible,
                message   = toast,
                kind      = toastKind,
                onDismiss = { toastVisible = false },
            )

            Spacer(Modifier.height(8.dp))

            // Aggregate the four streams. Show shimmer until all four have resolved
            // so the list doesn't reorder mid-load. Surface EVERY error loudly: a
            // single bad channel must not silently blank the others.
            val streams  = listOf(voicemails, calls, sms, emails)
            val anyLoad  = streams.any { it is FirestoreResult.Loading }
            val errors   = streams.filterIsInstance<FirestoreResult.Error>()

            if (errors.isNotEmpty()) {
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Couldn't load every channel",
                    icon = Lucide.Inbox,
                    pillLabel = "${errors.size} FAILED",
                ) {
                    Column(verticalArrangement = Arrangement.spacedBy(3.dp)) {
                        errors.forEach { err ->
                            Text(
                                text = err.message,
                                style = AuntieTheme.typography.bodySmall,
                                color = AuntieTheme.colors.error,
                            )
                        }
                    }
                }
                Spacer(Modifier.height(12.dp))
            }

            when {
                // Still resolving (no errors yet): shimmer placeholders.
                anyLoad && errors.isEmpty() ->
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        repeat(4) { ShimmerCard(height = 80.dp) }
                    }

                else -> {
                    // Render whatever channels DID resolve. A failed channel is
                    // already surfaced in the error banner above; the rest still show.
                    val all = buildList {
                        (voicemails as? FirestoreResult.Data)?.value?.forEach { add(it.toEntry()) }
                        (calls       as? FirestoreResult.Data)?.value?.forEach { add(it.toEntry()) }
                        (sms         as? FirestoreResult.Data)?.value?.forEach { add(it.toEntry()) }
                        (emails      as? FirestoreResult.Data)?.value?.forEach { add(it.toEntry()) }
                    }
                        .sortedByDescending { it.timestamp }
                    // #2008: the search narrows what the chip already let through.
                    val entries = all
                        .filter { filter == Channel.All || it.channel == filter }
                        .filter { it.matchesInboxSearch(channelSearch) }

                    val selectedEntry = entries.firstOrNull { it.id == selectedEntryId }
                    if (selectedEntryId != null && selectedEntry == null) {
                        selectedEntryId = null
                        replyBody = ""
                    }

                    if (entries.isEmpty()) {
                        if (channelSearch.isNotBlank() && all.isNotEmpty()) {
                            InboxNoMatch(
                                query = channelSearch,
                                filterLabel = if (filter == Channel.All) null else filter.label,
                                onClear = { channelSearch = "" },
                            )
                        } else if (errors.isEmpty()) {
                            EmptyState(filter)
                        }
                    } else {
                        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            entries.forEach { entry ->
                                val selected = selectedEntry?.id == entry.id
                                InboxRow(
                                    entry = entry,
                                    selected = selected,
                                    onClick = {
                                        if (selected) {
                                            selectedEntryId = null
                                            replyBody = ""
                                        } else {
                                            selectedEntryId = entry.id
                                            replyBody = ""
                                            replyTrains = com.tribetails.auntieos.web.screens.communicate.replyTrainsChoice(entry.kinfolkId)
                                            // Auto-mark unread voicemails as read when opened.
                                            if (entry.channel == Channel.Voicemail && entry.statusHint == "unread") {
                                                scope.launch {
                                                    when (val r = client.markVoicemailRead(entry.id)) {
                                                        is WriteResult.Ok  -> Unit
                                                        is WriteResult.Err -> showToast(
                                                            "Couldn't mark voicemail read: ${r.message}",
                                                            ToastKind.Error,
                                                        )
                                                    }
                                                }
                                            }
                                        }
                                    },
                                )
                                if (selected) {
                                    ThreadActionsCard(
                                        entry = entry,
                                        replyBody = replyBody,
                                        sending = isSendingReply,
                                        onReplyBodyChange = { replyBody = it },
                                        trains = replyTrains,
                                        onTrainsChange = { replyTrains = it },
                                        loadingRecording = loadingRecording,
                                        onPlayVoicemail = {
                                            val kind = recordingKindOf(entry.channel)
                                            if (entry.voicemailAudioUrl.isBlank() || kind == null) {
                                                showToast("No recording on this thread.", ToastKind.Error)
                                            } else if (!loadingRecording) {
                                                // The stored Twilio link needs credentials (#1573), so the
                                                // server fetches the audio and the OS player opens it.
                                                loadingRecording = true
                                                showToast("Loading the recording…", ToastKind.Info)
                                                scope.launch {
                                                    when (val r = client.getRecordingAudio(kind, entry.id)) {
                                                        is WriteResult.Ok -> when (val audio = r.value) {
                                                            is RecordingAudio.Url -> openUrl(audio.url)
                                                            is RecordingAudio.Bytes -> openAudioBytes(
                                                                audio.bytes,
                                                                "${entry.id}.${recordingExtension(audio.contentType)}",
                                                            )
                                                        }
                                                        is WriteResult.Err -> showToast(
                                                            "Couldn't load the recording: ${r.message}",
                                                            ToastKind.Error,
                                                        )
                                                    }
                                                    loadingRecording = false
                                                }
                                            }
                                        },
                                        onSendReply = {
                                            if (isSendingReply) return@ThreadActionsCard
                                            if (!entry.canReply || entry.replyTargetPhone.isBlank()) {
                                                showToast("This thread has no phone target for reply.", ToastKind.Error)
                                                return@ThreadActionsCard
                                            }
                                            val body = replyBody.trim()
                                            if (body.isBlank()) {
                                                showToast("Reply message can't be blank.", ToastKind.Error)
                                                return@ThreadActionsCard
                                            }
                                            isSendingReply = true
                                            scope.launch {
                                                try {
                                                    val sent = client.sendExternalMessage(
                                                        channel = "sms",
                                                        to = entry.replyTargetPhone,
                                                        subject = null,
                                                        body = body,
                                                        transactional = true,
                                                        trainsVoices = replyTrains.voices,
                                                    )
                                                    val providerId = when (sent) {
                                                        is WriteResult.Ok -> sent.value.providerMessageId
                                                        is WriteResult.Err -> {
                                                            showToast("Reply failed: ${sent.message}", ToastKind.Error)
                                                            return@launch
                                                        }
                                                    }
                                                    // Ruling 2026-12-03: the next text to someone outside
                                                    // the tribe teaches nothing unless she ticks a voice
                                                    // again. A household thread keeps her pick.
                                                    if (com.tribetails.auntieos.web.screens.communicate.isOutsideThread(entry.kinfolkId)) {
                                                        replyTrains = com.tribetails.auntieos.web.screens.communicate.OUTSIDE_TRAINS_CHOICE
                                                    }
                                                    if (entry.channel == Channel.Voicemail) {
                                                        when (val write = client.markVoicemailReplied(
                                                            voicemailId = entry.id,
                                                            repliedAtIso = nowIso(),
                                                            replyLogId = providerId,
                                                        )) {
                                                            is WriteResult.Ok -> Unit
                                                            is WriteResult.Err -> {
                                                                showToast(
                                                                    "Reply sent, but voicemail status update failed: ${write.message}",
                                                                    ToastKind.Error,
                                                                )
                                                                return@launch
                                                            }
                                                        }
                                                    }
                                                    replyBody = ""
                                                    showToast("Reply sent.", ToastKind.Success)
                                                } catch (c: CancellationException) {
                                                    throw c
                                                } catch (t: Throwable) {
                                                    showToast("Reply failed: ${t.message ?: "unknown error"}", ToastKind.Error)
                                                } finally {
                                                    isSendingReply = false
                                                }
                                            }
                                        },
                                        onDismissVoicemail = {
                                            scope.launch {
                                                when (val r = client.markVoicemailDismissed(entry.id)) {
                                                    is WriteResult.Ok -> showToast("Voicemail dismissed.", ToastKind.Success)
                                                    // Never a silent failure: a voicemail the
                                                    // operator believes they closed and that is
                                                    // really still open is worse than one they
                                                    // know the app could not write.
                                                    is WriteResult.Err -> showToast(
                                                        "Couldn't dismiss voicemail: ${r.message}",
                                                        ToastKind.Error,
                                                    )
                                                }
                                            }
                                        },
                                    )
                                }
                            }
                        }
                    }
                }
            }
        }
    }
}

/**
 * Stage 2 step 7 (Inbox conversations / Message Auntie 16.4): two-way message
 * threads between a kinfolk household and the auntie. Loads the thread list via
 * listConversations; opening a thread fetches its messages (getConversationThread,
 * which also clears the admin unread flag) and reveals a reply box wired to
 * replyToConversation. Fail-loud: load / send errors surface in a banner.
 */
@Composable
private fun MessagesPanel(
    client: FirestoreClient,
    focusKinfolkId: String? = null,
    onFocusConsumed: () -> Unit = {},
) {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()

    var conversations by remember { mutableStateOf<List<ConversationSummary>?>(null) }
    var listError by remember { mutableStateOf<String?>(null) }
    var selectedId by remember { mutableStateOf<String?>(null) }
    var thread by remember { mutableStateOf<List<ThreadMessage>>(emptyList()) }
    var threadLoading by remember { mutableStateOf(false) }
    var threadError by remember { mutableStateOf<String?>(null) }
    var reply by remember { mutableStateOf("") }
    // #2932: which writing voice this reply teaches. Each reply starts on Auntie.
    var threadTrains by remember { mutableStateOf(com.tribetails.auntieos.web.screens.communicate.DEFAULT_TRAINS_CHOICE) }
    var sending by remember { mutableStateOf(false) }
    var markingUnread by remember { mutableStateOf(false) }
    var search by remember { mutableStateOf("") }

    fun loadList() {
        scope.launch {
            when (val r = client.listConversations()) {
                is WriteResult.Ok -> { conversations = r.value; listError = null }
                is WriteResult.Err -> { conversations = emptyList(); listError = r.message }
            }
        }
    }

    fun openThread(id: String) {
        if (selectedId != id) threadTrains = com.tribetails.auntieos.web.screens.communicate.DEFAULT_TRAINS_CHOICE
        selectedId = id
        reply = ""
        threadError = null
        threadLoading = true
        scope.launch {
            when (val r = client.getConversationThread(id)) {
                is WriteResult.Ok -> { thread = r.value; threadLoading = false }
                is WriteResult.Err -> { thread = emptyList(); threadLoading = false; threadError = r.message }
            }
            // Re-pull the list so the unread badge clears after opening.
            loadList()
        }
    }

    fun sendReply() {
        val id = selectedId ?: return
        val blocker = replyBlocker(reply)
        if (blocker != null) { threadError = blocker; return }
        sending = true
        scope.launch {
            when (val r = client.replyToConversation(id, plainTextToMessageBody(reply.trim()), threadTrains.voices)) {
                is WriteResult.Ok -> {
                    reply = ""
                    threadTrains = com.tribetails.auntieos.web.screens.communicate.DEFAULT_TRAINS_CHOICE
                    threadError = null
                    openThread(id)
                }
                is WriteResult.Err -> threadError = r.message
            }
            sending = false
        }
    }

    // #1611: back to the unread pile, then close the thread (reading it again
    // would clear the flag). The dot comes from the re-read list, never a local flip.
    fun markUnread() {
        val id = selectedId ?: return
        if (markingUnread) return
        markingUnread = true
        scope.launch {
            when (val r = client.markConversationUnread(id)) {
                is WriteResult.Ok -> { threadError = null; if (selectedId == id) selectedId = null; loadList() }
                is WriteResult.Err -> threadError = "Couldn't mark unread: ${r.message}"
            }
            markingUnread = false
        }
    }

    LaunchedEffect(Unit) { loadList() }
    // #1927: open the conversation a notice named, once, then hand it back so
    // coming back to the Inbox later shows the list.
    LaunchedEffect(focusKinfolkId) {
        val id = focusKinfolkId?.trim().orEmpty()
        if (id.isNotEmpty()) {
            if (selectedId != id) openThread(id)
            onFocusConsumed()
        }
    }

    DenPanel(
        title = "Messages",
        subtitle = "Two-way threads with kinfolk. Open a thread to read and reply.",
    ) {
        listError?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't load messages", icon = Lucide.Inbox) {
                Text(text = msg, style = AuntieTheme.typography.bodySmall, color = c.error)
            }
            Spacer(Modifier.height(10.dp))
        }

        // #2008: offered once there are threads to search.
        val loaded = conversations.orEmpty()
        val shown = loaded.filter { it.matchesInboxSearch(search) }
        if (loaded.isNotEmpty()) {
            AuntieSearchField(
                value = search,
                onValueChange = { search = it },
                placeholder = "Search messages by household or message",
                leadingIcon = Lucide.Search,
                onClear = { search = "" },
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(10.dp))
        }

        when {
            conversations == null && listError == null ->
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(3) { ShimmerCard(height = 64.dp) } }
            conversations.isNullOrEmpty() && listError == null ->
                Text(
                    text = "No messages yet. When a kinfolk messages you from MyTribe, the thread shows up here.",
                    style = AuntieTheme.typography.bodyMedium,
                    color = c.textDim,
                )
            loaded.isNotEmpty() && shown.isEmpty() ->
                InboxNoMatch(query = search, filterLabel = null, onClear = { search = "" })
            else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                shown.forEach { conv ->
                    val selected = conv.kinfolkId == selectedId
                    ConversationRow(conv = conv, selected = selected, onClick = {
                        if (selected) selectedId = null else openThread(conv.kinfolkId)
                    })
                    if (selected) {
                        ThreadView(
                            messages = thread,
                            loading = threadLoading,
                            error = threadError,
                            reply = reply,
                            onReply = { reply = it },
                            trains = threadTrains,
                            onTrainsChange = { threadTrains = it },
                            sending = sending,
                            onSend = { sendReply() },
                            markingUnread = markingUnread,
                            onMarkUnread = { markUnread() },
                        )
                    }
                }
            }
        }
    }
}

@Composable
private fun ConversationRow(conv: ConversationSummary, selected: Boolean, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(if (selected) c.primary.copy(alpha = 0.08f) else c.surface)
            .clickable { onClick() }
            .padding(12.dp),
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(10.dp),
    ) {
        if (conv.unreadForAdmin) {
            Box(modifier = Modifier.size(8.dp).clip(CircleShape).background(c.primary))
        }
        Column(modifier = Modifier.weight(1f)) {
            Text(
                text = conv.kinfolkName,
                style = AuntieTheme.typography.bodyMedium,
                color = c.textPrimary,
            )
            Text(
                text = (if (conv.lastSenderRole == "auntie") "You: " else "") + conv.lastMessagePreview,
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
                maxLines = 1,
            )
        }
        Text(text = "${conv.messageCount}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
    }
}

@Composable
private fun ThreadView(
    messages: List<ThreadMessage>,
    loading: Boolean,
    error: String?,
    reply: String,
    onReply: (String) -> Unit,
    trains: com.tribetails.auntieos.web.screens.communicate.TrainsChoice,
    onTrainsChange: (com.tribetails.auntieos.web.screens.communicate.TrainsChoice) -> Unit,
    sending: Boolean,
    onSend: () -> Unit,
    markingUnread: Boolean,
    onMarkUnread: () -> Unit,
) {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(8.dp))
            .background(c.surface)
            .padding(12.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        when {
            loading -> Text("Loading thread…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            messages.isEmpty() && error == null ->
                Text("No messages in this thread yet.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            else -> messages.forEach { m ->
                Column(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(6.dp))
                        .background(if (m.isFromAuntie) c.primary.copy(alpha = 0.10f) else c.background)
                        .padding(8.dp),
                ) {
                    Text(
                        text = if (m.isFromAuntie) "You" else "Kinfolk",
                        style = AuntieTheme.typography.bodySmall,
                        color = if (m.isFromAuntie) c.primary else c.accent,
                    )
                    MessageBody(m.body, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary, linkColor = c.accent)
                }
            }
        }
        error?.let { Text(text = it, style = AuntieTheme.typography.bodySmall, color = c.error) }
        MultilineField(
            value = reply,
            onValueChange = onReply,
            label = "Reply",
            placeholder = "Write a reply to this kinfolk.",
            minLines = 2,
        )
        com.tribetails.auntieos.web.screens.communicate.VoiceChoice(
            value = trains,
            onChange = onTrainsChange,
            visible = !com.tribetails.auntieos.web.screens.communicate.LocalIsAuntie.current,
            enabled = !sending,
        )
        PrimaryButton(
            label = "Send reply",
            onClick = onSend,
            loading = sending,
            leading = { Icon(Lucide.MessageSquare, contentDescription = null, tint = c.background, modifier = Modifier.height(14.dp).width(14.dp)) },
        )
        GhostButton(
            label = if (markingUnread) "Marking unread…" else "Mark unread",
            onClick = onMarkUnread,
            enabled = !markingUnread && !loading,
        )
    }
}

/**
 * Real notifications list (the `notifications` collection) with multi-select +
 * a bulk "Mark read" action wired to bulkMarkNotificationsRead. Fail-loud: load
 * errors surface; the marked count is reported via toast in the caller.
 */
@Composable
private fun NotificationsSection(
    state: FirestoreResult<List<NotificationEntry>>,
    selected: Map<String, Boolean>,
    markBusy: Boolean,
    onToggle: (String) -> Unit,
    onMarkRead: () -> Unit,
) {
    val c = AuntieTheme.colors
    val all = (state as? FirestoreResult.Data)?.value.orEmpty()
    // Only unread notifications are actionable for mark-read.
    val unread = all.filter { !it.isRead }
    val selectedCount = selected.count { it.value }

    DenPanel(
        title = "Notifications",
        subtitle = "Business alerts. Select to mark read in bulk.",
        trailing = {
            if (selectedCount > 0) {
                PrimaryButton(
                    label = if (markBusy) "Marking..." else "Mark read ($selectedCount)",
                    onClick = { if (!markBusy) onMarkRead() },
                )
            }
        },
    ) {
        when {
            state is FirestoreResult.Loading ->
                Column(verticalArrangement = Arrangement.spacedBy(10.dp)) { repeat(2) { ShimmerCard(height = 64.dp) } }
            state is FirestoreResult.Error ->
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Couldn't load notifications",
                    icon = Lucide.Inbox,
                ) { Text(state.message, style = AuntieTheme.typography.bodySmall, color = c.error) }
            unread.isEmpty() ->
                AuntieEmptyState(
                    title = "No unread notifications",
                    message = "Business alerts land here. Bulk mark-read clears them once read.",
                    icon = Lucide.Inbox,
                    compact = true,
                )
            else -> Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                unread.forEach { n ->
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(10.dp),
                    ) {
                        AuntieCheckbox(
                            checked = selected[n._id] == true,
                            onCheckedChange = { onToggle(n._id) },
                        )
                        Column(Modifier.weight(1f)) {
                            Text(
                                text = n.key.ifBlank { "Notification" },
                                style = AuntieTheme.typography.titleSmall,
                                color = c.textPrimary,
                            )
                            val meta = listOf(n.category, n.status).filter { it.isNotBlank() }.joinToString(" · ")
                            if (meta.isNotBlank()) {
                                Text(meta, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            }
                        }
                        Text(
                            text = shortDateTime(n.createdAt),
                            style = AuntieTheme.typography.labelSmall,
                            color = c.textFaint,
                        )
                    }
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
            AuntieChip(
                label = channel.label,
                selected = channel == selected,
                onClick = { onSelect(channel) },
                tone = AuntieChipTone.Orange,
                leading = { ChipGlyph(channel.icon, channel == selected) },
            )
        }
    }
}

/** Leading glyph for a filter chip, drawn with foundation Image (no M3 Icon in the pill). */
@Composable
private fun ChipGlyph(icon: ImageVector, active: Boolean) {
    val c = AuntieTheme.colors
    Image(
        painter = rememberVectorPainter(icon),
        contentDescription = null,
        colorFilter = ColorFilter.tint(if (active) c.primary else c.textDim),
        modifier = Modifier.size(14.dp),
    )
}

@Composable
private fun InboxRow(entry: InboxEntry, selected: Boolean, onClick: () -> Unit) {
    val c = AuntieTheme.colors
    AuntieEntityRow(
        title = entry.kinfolkName.ifBlank { displayContact(entry.counterpart).ifBlank { "Unknown" } },
        subtitle = entry.preview.ifBlank { null },
        selected = selected,
        onClick = onClick,
        leading = {
            AuntieIconTile(
                icon = channelIcon(entry),
                size = 38.dp,
                tone = accentTone(entry),
            )
        },
        trailing = {
            Column(horizontalAlignment = Alignment.End, verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text(
                    text  = shortDateTime(entry.timestamp),
                    style = AuntieTheme.typography.labelSmall,
                    color = c.textFaint,
                )
                MetaRow(entry)
            }
        },
    )
}

@Composable
private fun ThreadActionsCard(
    entry: InboxEntry,
    replyBody: String,
    sending: Boolean,
    loadingRecording: Boolean,
    onReplyBodyChange: (String) -> Unit,
    /** #2725: the writing voice the reply teaches, offered to the owner only. */
    trains: com.tribetails.auntieos.web.screens.communicate.TrainsChoice,
    onTrainsChange: (com.tribetails.auntieos.web.screens.communicate.TrainsChoice) -> Unit,
    onPlayVoicemail: () -> Unit,
    onSendReply: () -> Unit,
    onDismissVoicemail: () -> Unit,
) {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(12.dp))
            .background(c.surface2)
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(12.dp))
            .padding(14.dp),
        verticalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        Text(
            text = "Thread actions · ${entry.channel.label}",
            style = AuntieTheme.typography.mono,
            color = c.textPrimary,
        )

        // Native outreach: tel: / sms: / mailto: launch the OS handler.
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(8.dp),
        ) {
            if (entry.replyTargetPhone.isNotBlank()) {
                GhostButton(
                    label    = "Call",
                    onClick  = { openUrl("tel:${entry.replyTargetPhone}") },
                    leading  = { GhostGlyph(Lucide.Phone) },
                    modifier = Modifier.weight(1f),
                )
                GhostButton(
                    label    = "Text",
                    onClick  = { openUrl("sms:${entry.replyTargetPhone}") },
                    leading  = { GhostGlyph(Lucide.MessageSquare) },
                    modifier = Modifier.weight(1f),
                )
            }
            if (entry.replyTargetEmail.isNotBlank()) {
                GhostButton(
                    label    = "Email",
                    onClick  = { openUrl("mailto:${entry.replyTargetEmail}") },
                    leading  = { GhostGlyph(Lucide.Mail) },
                    modifier = Modifier.weight(1f),
                )
            }
        }

        if (entry.channel == Channel.Voicemail) {
            Row(
                modifier = Modifier.fillMaxWidth(),
                horizontalArrangement = Arrangement.spacedBy(8.dp),
            ) {
                GhostButton(
                    label = if (loadingRecording) "Loading…" else "Play voicemail",
                    onClick = onPlayVoicemail,
                    enabled = entry.voicemailAudioUrl.isNotBlank() && !loadingRecording,
                    leading = { GhostGlyph(Lucide.Play) },
                    modifier = Modifier.weight(1f),
                )
                // Dismiss: this voicemail never needed an answer — a robocall, a
                // misdial, ten seconds of somebody's pocket. `dismissed` has
                // been a documented `replyStatus` value since launch with no
                // client able to write it, so the only way to clear one of those
                // off the operator's queue was to call it "read", which quietly
                // turns that word into "seen and ignored" for every other row.
                //
                // Opening a thread here already auto-marks an unread voicemail
                // read, so there is no Mark read button to sit beside; Dismiss
                // is offered on anything not ALREADY dismissed or ALREADY
                // replied (issue #581: see `canDismissVoicemail`), so it is
                // never a round-trip that changes nothing, and never invites a
                // tap the Firestore rule on `voicemails/{id}` is going to
                // refuse anyway. The live voicemail stream carries the new
                // state back and the row's pip updates itself.
                if (canDismissVoicemail(entry.statusHint)) {
                    GhostButton(
                        label = "Dismiss",
                        onClick = onDismissVoicemail,
                        leading = { GhostGlyph(Lucide.CircleSlash) },
                        modifier = Modifier.weight(1f),
                    )
                }
            }
        }

        if (entry.channel == Channel.Call && entry.voicemailAudioUrl.isNotBlank()) {
            GhostButton(
                label = if (loadingRecording) "Loading…" else "Play call recording",
                onClick = onPlayVoicemail,
                enabled = !loadingRecording,
                leading = { GhostGlyph(Lucide.Play) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        if (entry.canReply) {
            BottomBorderField(
                value = replyBody,
                onValueChange = onReplyBodyChange,
                label = "Reply via SMS",
                placeholder = "Type reply to ${entry.replyTargetPhone}",
                singleLine = false,
            )
            com.tribetails.auntieos.web.screens.communicate.VoiceChoice(
                value = trains,
                onChange = onTrainsChange,
                visible = !com.tribetails.auntieos.web.screens.communicate.LocalIsAuntie.current,
                enabled = !sending,
                withNone = com.tribetails.auntieos.web.screens.communicate.isOutsideThread(entry.kinfolkId),
            )
            PrimaryButton(
                label = "Send reply",
                onClick = onSendReply,
                enabled = replyBody.isNotBlank(),
                loading = sending,
            )
        } else {
            Text(
                text = "Reply composer is currently enabled for phone-based threads only.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

/** Leading glyph for a ghost outreach button, drawn with foundation Image (no M3 Icon). */
@Composable
private fun GhostGlyph(icon: ImageVector) {
    Image(
        painter = rememberVectorPainter(icon),
        contentDescription = null,
        colorFilter = ColorFilter.tint(AuntieTheme.colors.textDim),
        modifier = Modifier.size(14.dp),
    )
}

@Composable
private fun MetaRow(entry: InboxEntry) {
    val c = AuntieTheme.colors
    val pips = buildList<Pair<ImageVector, String>> {
        // Direction (inbound/outbound) for everything except voicemail (always inbound).
        when (entry.direction) {
            "outbound" -> add(Lucide.ArrowUpRight to "sent")
            "inbound"  -> if (entry.channel != Channel.Voicemail) add(Lucide.ArrowDownLeft to "received")
            else       -> Unit
        }
        if (entry.statusHint == "missed") {
            add(Lucide.PhoneMissed to "missed")
        }
        if (entry.statusHint == "unread") {
            add(Lucide.Voicemail to "unread")
        }
        // Marked, never removed. This list shows everything that came in, so a
        // row that vanished when an operator closed it out would look identical
        // to one the stream never delivered.
        if (entry.statusHint == "dismissed") {
            add(Lucide.CircleSlash to "dismissed")
        }
        if (entry.mediaCount > 0) {
            add(Lucide.Images to "${entry.mediaCount}")
        }
    }
    if (pips.isEmpty()) return
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(11.dp),
    ) {
        pips.forEach { (icon, label) ->
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(3.dp)) {
                Image(
                    painter = rememberVectorPainter(icon),
                    contentDescription = null,
                    colorFilter = ColorFilter.tint(c.textFaint),
                    modifier = Modifier.size(11.dp),
                )
                Text(label, style = AuntieTheme.typography.labelSmall, color = c.textFaint)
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
            "When the public Twilio flow goes live, missed-call voicemails (and the spam) will show up here for triage."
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
 * no way back - the Firestore rule on `voicemails/{id}` now refuses that
 * write outright, but the button should not invite a tap that is going to
 * fail). `internal` so `commonTest` can pin the truth table without standing
 * up a Compose test harness, the same reason `toEntry()` below is `internal`.
 */
internal fun canDismissVoicemail(statusHint: String): Boolean =
    statusHint != "dismissed" && statusHint != "replied"

/**
 * `internal`, not `private`: the other three `toEntry()`s below stay private
 * because nothing about their status mapping is worth a unit test on its own,
 * but this one carries the S8 `dismissed` branch and the lower-casing that
 * normalizes it against every writer of `replyStatus`, so it gets the same
 * seam Android's `bulkReadMessage` uses for the identical reason: testable
 * without standing up a Compose test harness. See `VoicemailToEntryTest.kt`.
 */
internal fun VoicemailLog.toEntry() = InboxEntry(
    id          = _id,
    channel     = Channel.Voicemail,
    timestamp   = timestamp,
    kinfolkId   = kinfolkId,
    kinfolkName = kinfolkName,
    counterpart = callerNumber,
    preview     = cutWhole(transcript, 120),
    replyTargetPhone = callerNumber,
    replyTargetEmail = "",
    voicemailAudioUrl = audioUrl,
    canReply = callerNumber.isNotBlank(),
    direction   = "",
    // `dismissed` and `replied` are carried, not flattened. `dismissed` lets
    // the row say somebody closed this out (as opposed to nobody having
    // looked). `replied` exists ONLY to gate Dismiss off (issue #581): before
    // this it collapsed into the same "" bucket as a merely-read voicemail,
    // so Dismiss (gated only on `!= "dismissed"`) could not tell a replied
    // voicemail apart from an unreplied one and rendered on it anyway. Neither
    // value matches a pip check below, so this carries no visual change.
    // Lower-cased because casing on this field is unenforced across the
    // Twilio webhooks, both admin clients and the python reconcile pipeline.
    statusHint  = when (replyStatus.trim().lowercase()) {
        "unread"    -> "unread"
        "replied"   -> "replied"
        "dismissed" -> "dismissed"
        else        -> ""
    },
    mediaCount  = 0,
)

private fun CallLog.toEntry() = InboxEntry(
    id          = _id,
    channel     = Channel.Call,
    timestamp   = timestamp,
    kinfolkId   = kinfolkId,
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
    replyTargetPhone = counterpartNumber,
    replyTargetEmail = "",
    voicemailAudioUrl = recordingUrl,
    canReply = counterpartNumber.isNotBlank(),
    direction   = direction,
    statusHint  = if (status.equals("missed", ignoreCase = true)) "missed" else "",
    mediaCount  = 0,
)

private fun SmsMessage.toEntry() = InboxEntry(
    id          = _id,
    channel     = Channel.Sms,
    timestamp   = timestamp,
    kinfolkId   = kinfolkId,
    kinfolkName = kinfolkName,
    counterpart = counterpartNumber,
    preview     = cutWhole(body, 140),
    replyTargetPhone = counterpartNumber,
    replyTargetEmail = "",
    voicemailAudioUrl = "",
    canReply = counterpartNumber.isNotBlank(),
    direction   = direction,
    statusHint  = "",
    mediaCount  = mediaUrls.size,
)

private fun EmailMessage.toEntry(): InboxEntry {
    val person = if (direction == "outbound") toAddresses.firstOrNull().orEmpty() else fromAddress
    val previewText = listOf(subject, body).filter { it.isNotBlank() }.joinToString(" · ")
    return InboxEntry(
        id          = _id,
        channel     = Channel.Email,
        timestamp   = timestamp,
        kinfolkId   = kinfolkId,
        kinfolkName = kinfolkName,
        counterpart = person,
        preview     = cutWhole(previewText, 160),
        replyTargetPhone = "",
        replyTargetEmail = person,
        voicemailAudioUrl = "",
        canReply = false,
        direction   = direction,
        statusHint  = "",
        mediaCount  = attachmentUrls.size,
    )
}

// ---------- styling helpers ----------

/** Tone form for the Den AuntieIconTile leading element. */
private fun accentTone(entry: InboxEntry): AuntieStatusTone = when (entry.channel) {
    Channel.All        -> AuntieStatusTone.Orange
    Channel.Voicemail  -> if (entry.statusHint == "unread") AuntieStatusTone.Warning else AuntieStatusTone.Orange
    Channel.Call       -> if (entry.statusHint == "missed") AuntieStatusTone.Error   else AuntieStatusTone.Orange
    Channel.Sms        -> AuntieStatusTone.Orange
    Channel.Email      -> AuntieStatusTone.Orange
}

private fun channelIcon(entry: InboxEntry): ImageVector = when (entry.channel) {
    Channel.All        -> Lucide.Inbox
    Channel.Voicemail  -> Lucide.Voicemail
    Channel.Call       -> if (entry.statusHint == "missed") Lucide.PhoneMissed else Lucide.Phone
    Channel.Sms        -> Lucide.MessageSquare
    Channel.Email      -> Lucide.Mail
}

private fun formatDuration(sec: Int): String =
    if (sec < 60) "${sec}s" else "${sec / 60}m ${sec % 60}s"

/** "Sep 3, 2026 14:02" (#1828: the admin shape, always with the year; [currentYear] no longer changes it). */
internal fun shortDateTime(
    iso: String,
    currentYear: Int = com.tribetails.auntieos.web.screens.invoices.localTodayIso().take(4).toIntOrNull() ?: 0,
    zone: kotlinx.datetime.TimeZone = com.tribetails.auntieos.web.util.businessTimeZone(),
): String =
    runCatchingCancellable {
        if (iso.length < 16) return@runCatchingCancellable iso
        AdminTime.storedDateTime(iso, zone) ?: AdminTime.dateTimeOfWallClock(iso) ?: iso
    }.getOrDefault(iso)

