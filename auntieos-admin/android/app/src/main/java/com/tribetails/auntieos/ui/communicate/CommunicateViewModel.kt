package com.tribetails.auntieos.ui.communicate

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.admin.ActivityLogEntry
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.mintBroadcastIdempotencyKey
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.domain.HouseholdTextAccount
import com.tribetails.auntieos.domain.RecentSend
import com.tribetails.auntieos.domain.householdTextAccountOf
import com.tribetails.auntieos.domain.visitNoticeReachOf
import com.tribetails.auntieos.util.AuntieLog
import com.tribetails.auntieos.util.isValidEmail
import com.tribetails.auntieos.util.isValidE164Phone
import com.tribetails.auntieos.util.isValidPhone
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import com.tribetails.auntieos.util.rethrowIfCancellation

/**
 * #1563: the composer type a stored draft's `communication_type` selects. Blank
 * or unknown reads as a KinTale, which is what Home already calls such a row.
 * Pure; tested.
 */
internal fun commTypeOfDraft(raw: String): String {
    val t = raw.trim().lowercase()
    return if (t in KNOWN_COMM_TYPES) t else "visit_report"
}
private val KNOWN_COMM_TYPES = setOf("email", "sms", "push", "social_post", "blog_post", "general", "visit_report")
/** Blog/social are recipient-less (spec 19 item 2); everything else needs a recipient. Pure; tested. */
internal fun needsRecipient(commType: String): Boolean =
    commType != "blog_post" && commType != "social_post"

/** External-send channel. Mirrors the sendExternalMessage callable's `channel` enum. */
enum class ExternalChannel(val wire: String) { Email("email"), Sms("sms") }

/**
 * Pure client-side validation of the external-send form. Mirrors the server's
 * (sendExternalMessage) gate so the operator gets immediate, honest feedback before
 * a round-trip: email needs a valid address + non-blank subject; SMS needs a valid
 * phone; both need a non-blank body. Returns the first human-readable problem, or
 * null when the form is sendable. Reuses [isValidEmail] / [isValidPhone] so the
 * client and the Kinfolk forms agree on what valid means. Pure; unit-tested.
 */
internal fun validateExternalSend(
    channel: ExternalChannel,
    to: String,
    subject: String,
    body: String,
): String? {
    val recipient = to.trim()
    if (recipient.isBlank()) return "Recipient is required."
    when (channel) {
        ExternalChannel.Email -> {
            if (!isValidEmail(recipient)) return "Enter a valid email address."
            if (subject.isBlank()) return "Subject is required for email."
        }
        ExternalChannel.Sms -> {
            // E.164, not the US Kinfolk-form rule: external send reaches anybody
            // at all, and the US rule silently blocked every valid international
            // number before the server saw it.
            if (!isValidE164Phone(recipient)) {
                return "Enter a valid phone number, with the country code."
            }
        }
    }
    if (body.isBlank()) return "Message body is required."
    return null
}

/**
 * #1625: the channel an approved draft of [commType] goes out on, or null when
 * approving sends nothing (a KinTale, a blog or social post, a push or general
 * note). Mirrors `deliverable` in the React admin's src/lib/personalizeCompose.ts,
 * so the three clients agree on which approvals reach a household. Pure.
 */
internal fun approveDeliveryChannel(commType: String): ExternalChannel? = when (commType) {
    "email" -> ExternalChannel.Email
    "sms" -> ExternalChannel.Sms
    else -> null
}

/**
 * #1625: why an approve cannot go ahead yet, or null when it can. Mirrors the
 * React admin's `approveBlocker`: an empty draft never approves, and a draft
 * that SENDS needs a subject (email) and an address on file for the household.
 * A type that sends nothing is not held up by a missing phone number it never
 * uses. Pure.
 */
internal fun approveSendBlocker(
    channel: ExternalChannel?,
    kinfolk: Kinfolk?,
    subject: String,
    copy: String,
): String? {
    if (copy.isBlank()) return "The message is empty. Write something before approving."
    if (channel == null) return null
    if (channel == ExternalChannel.Email && subject.isBlank()) return "Email needs a subject."
    val name = kinfolk?.displayName ?: "This household"
    if (channel == ExternalChannel.Email && kinfolk?.email.isNullOrBlank()) {
        return "$name has no email address on file. Add one in Directory before sending."
    }
    if (channel == ExternalChannel.Sms && kinfolk?.phoneNumber.isNullOrBlank()) {
        return "$name has no phone number on file. Add one in Directory before sending."
    }
    return null
}

/**
 * #2316: the household a Text draft goes to, the one `sendGeneratedDraft` is
 * named: the draft's own, else the one chosen. Pure.
 */
internal fun textHouseholdId(state: CommunicateUiState): String? =
    state.kinfolkId?.takeIf { it.isNotBlank() } ?: state.selectedKinfolk?.id?.takeIf { it.isNotBlank() }
data class CommunicateUiState(
    // Form
    val commType: String = "visit_report",
    val selectedKinfolk: Kinfolk? = null,
    val toneHint: String = "warm",
    val messageLength: String = "medium",
    val rawNotes: String = "",
    val subject: String = "",

    // Dropdowns
    val kinfolkList: List<Kinfolk> = emptyList(),
    val kinfolkLoading: Boolean = true,

    // Profile panels
    val dossier: Dossier? = null,
    val householdBank: HouseholdBank? = null,
    val kin: List<Kin> = emptyList(),
    val kin411Map: Map<String, Kin411> = emptyMap(), // kinId -> 411
    val profileLoading: Boolean = false,
    val isSynthesizing: Boolean = false,

    // Recipient comms box ("where things last left off" / latest message). Driven by
    // loadCommsBox; the AI recap variant is gated behind communicate.commsRecap.
    val commsBox: CommsBoxState = CommsBoxState.Empty,
    val commsBoxLoading: Boolean = false,
    val commsRecapError: String? = null,
    /** #1878: the thread read failed, so "no messages" cannot be claimed. */
    val commsThreadFailed: Boolean = false,

    // Generation
    val isGenerating: Boolean = false,
    /** #2725: which voice the running generate asked, so only its button says it is writing. */
    val generatingVoice: WritingVoice? = null,
    /** #2725: the voice that wrote [generatedCopy]. */
    val generatedVoice: WritingVoice = WritingVoice.AUNTIE,
    val generatedCopy: String = "",
    val draftId: String? = null,
    val kinfolkId: String? = null,
    val generatedKinfolkName: String = "",
    val generatedCommType: String = "",
    val generatedModel: String = "",

    // Approval
    val isSaving: Boolean = false,
    val savedDraftId: String? = null,
    /** #1625: the "send this to the household?" confirm for a Text, Email or Push approve. */
    val approveConfirmOpen: Boolean = false,
    /**
     * #2316: whether the household a Text goes to has a MyTribe account, as the
     * server answers it. With one the text is short with a link; without one it
     * is the whole message. [textAccountFor] is the household it was asked for.
     */
    val textAccount: HouseholdTextAccount = HouseholdTextAccount.Checking,
    val textAccountFor: String? = null,
    /** #2061: what the push send answered for an approved Push draft, shown under the approve bar. */
    val pushNotice: HouseholdPushNotice? = null,
    /** #2061: a held push being tried again. */
    val isRetryingPush: Boolean = false,
    /** #2428: an Email or Text that had already gone out, shown in place of Approve. */
    val sentNotice: SentDraftNotice? = null,
    // #1563: a stored `generated_drafts` doc opened from KinTales or Home.
    val draftLoading: Boolean = false,
    val draftLoadError: String? = null,
    /** #2912: counts up once for each draft written or opened, so the screen shows it. */
    val draftReveal: Int = 0,
    /** #2913: which writing voice learns from the owner's edits to this draft. */
    val draftTrains: TrainsChoice = DEFAULT_TRAINS_CHOICE,
    /** The opened draft's household, held until the kinfolk list has loaded to resolve it. */
    val pendingKinfolkId: String? = null,
    /** The KinTale a send produced, or the one an opened draft was already sent as. */
    val publishedReportId: String? = null,
    /** True when the opened draft had been sent before this screen opened it. */
    val publishedBefore: Boolean = false,
    val isDeletingDraft: Boolean = false,
    val draftDeleted: Boolean = false,
    // #1999 (ruling 2026-12-01): Saved drafts, the Email, Text, Push, Social,
    // Blog and General drafts not sent yet. KinTales > Drafts lists KinTale
    // drafts only now.
    val savedDrafts: List<com.tribetails.auntieos.data.model.Draft> = emptyList(),
    val savedDraftsLoading: Boolean = false,
    /** True only after a read that succeeded; gates the empty line. */
    val savedDraftsLoaded: Boolean = false,
    val savedDraftsError: String? = null,
    /** True when the read hit the cap, so older drafts are not listed. */
    val savedDraftsCapped: Boolean = false,

    // External send (one-off email/SMS to an arbitrary recipient, not a kinfolk).
    val externalChannel: ExternalChannel = ExternalChannel.Email,
    val externalTo: String = "",
    val externalSubject: String = "",
    val externalBody: String = "",
    /** #2725: which writing voice this message teaches. Auntie unless the owner picks. */
    // Ruling 2026-12-03: Send outside the tribe starts on None.
    val externalTrains: TrainsChoice = OUTSIDE_TRAINS_CHOICE,
    val isSendingExternal: Boolean = false,
    val externalError: String? = null,
    val externalSentRedacted: String? = null, // server-redacted recipient on success
    val isSuppressing: Boolean = false,
    val externalSuppressedRedacted: String? = null,

    // Broadcast (Stage 2 step 6: saved segments + multichannel fan-out).
    val segments: List<AudienceSegment> = emptyList(),
    val segmentsLoading: Boolean = false,
    val selectedSegmentId: String? = null, // null = ad-hoc criteria
    val bcKind: SegmentKind = SegmentKind.All,
    val bcStatusesText: String = "",
    // "By tag" audience: names chosen from the household tag vocabulary, already
    // carrying the vocabulary's casing because the server compares tag strings
    // exactly (audienceCriteria.ts). [bcTagQuery] is the autocomplete input.
    val bcSelectedTags: List<String> = emptyList(),
    val bcTagQuery: String = "",
    val bcTagMatch: TagMatch = TagMatch.Any,
    // The household tag vocabulary (business_settings.householdTags). HOUSEHOLD
    // ONLY: the criteria schema has no pet-tag kind, so a pet tag offered here
    // would build an audience the server ignores.
    val householdTagVocab: List<TagDef> = emptyList(),
    val tagVocabLoaded: Boolean = false,
    val tagVocabError: String? = null,
    val bcNewSegmentName: String = "",
    val bcChannels: Set<BroadcastChannel> = setOf(BroadcastChannel.InApp),
    val bcSubject: String = "",
    val bcBody: String = "",
    /** #2725: which writing voice this broadcast teaches. Auntie unless the owner picks. */
    val bcTrains: TrainsChoice = DEFAULT_TRAINS_CHOICE,
    val isBroadcasting: Boolean = false,
    val isSavingSegment: Boolean = false,
    val broadcastResult: BroadcastResult? = null,
    /**
     * #823. How far a broadcast that outlived its own callable has got.
     *
     * `broadcastMessage` sends for fifteen seconds and a cron sweep carries the
     * rest, because five thousand households cannot be reached inside a
     * function's 540-second ceiling. Null until the first progress read lands,
     * and null for a send that finished inline, which is most of them.
     */
    val broadcastProgress: BroadcastProgress? = null,
    /** #823. Manual progress-read presses. Changes the copy; see [checkBroadcastProgress]. */
    val broadcastChecks: Int = 0,
    /** #823. True while `stopBroadcast` is in flight. */
    val stoppingBroadcast: Boolean = false,
    /** #823. What the operator was told after stopping a send part-way. */
    val stopBroadcastNotice: String? = null,
    val broadcastError: String? = null,
    /** #1610: the confirm before a broadcast, and the count it shows. */
    val bcConfirmOpen: Boolean = false,
    val bcReach: BroadcastReachState = BroadcastReachState.Loading,

    // Recent sends + engagement (Communicate "Recent" panel; counts from the webhooks).
    val recentSends: List<RecentSend> = emptyList(),
    val recentSendsLoading: Boolean = true,
    val recentSendsError: String? = null,

    // Errors / status
    val error: String? = null,
    val successMessage: String? = null
)

class CommunicateViewModel(
    private val repo: AuntieRepository,
    /**
     * #2316: asks the server whether a household has a MyTribe account
     * (`previewVisitNotification` without a key, the same `resolveKinfolkUid`
     * the Text send uses). Throws or fails when it cannot say.
     */
    private val textAccountOf: suspend (String) -> HouseholdTextAccount = { id ->
        householdTextAccountOf(visitNoticeReachOf(AuntieOSApp.instance.visitNotifier.preview(id)))
    },
) : ViewModel() {

    private val _uiState = MutableStateFlow(CommunicateUiState())
    val uiState: StateFlow<CommunicateUiState> = _uiState.asStateFlow()

    /**
     * #814: the key that makes pressing Send twice safe.
     *
     * Minted on the first attempt at a message and held for every retry of it,
     * the automatic one inside `AuntieRepository.invokeSend` and the operator's
     * own after seeing an error. Both are the SAME send, and reusing the key is
     * what stops the second one putting a second email and a second text in
     * front of every household the segment matched.
     *
     * Re-minted the moment the message or its audience changes, compared at
     * send time via [broadcastSignature] rather than cleared inside each of the
     * twenty-odd setters: an edited broadcast is a new send, and a held key
     * would replay the first one and report success for words that never left
     * the phone.
     */
    private var submissionKey: String? = null
    private var submissionSignature: String? = null

    init {
        AuntieLog.d("CommunicateViewModel initialized")
        loadKinfolk()
        // loadRecentSends() is triggered by the screen (LaunchedEffect), not init, so
        // unit tests that mock the repo without stubbing listRecentSends still construct.
    }

    /** Communicate "Recent": load recent external sends + engagement counts. */
    /**
     * #2066: after a send from this screen, Recent reloads quietly so the new
     * row shows without a press on Reload. A failed reload leaves the list as
     * it was; Reload still works.
     */
    private fun refreshRecentAfterSend() {
        viewModelScope.launch {
            val r = try {
                repo.listRecentSends()
            } catch (t: Throwable) {
                t.rethrowIfCancellation()
                return@launch
            }
            r.onSuccess { _uiState.value = _uiState.value.copy(recentSends = it, recentSendsLoading = false, recentSendsError = null) }
        }
    }

    fun loadRecentSends() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(recentSendsLoading = true, recentSendsError = null)
            repo.listRecentSends().fold(
                onSuccess = { _uiState.value = _uiState.value.copy(recentSends = it, recentSendsLoading = false) },
                onFailure = {
                    _uiState.value = _uiState.value.copy(
                        recentSendsLoading = false,
                        recentSendsError = it.message ?: "Could not load recent sends",
                    )
                },
            )
        }
    }

    /**
     * #1999: Saved drafts, from the same `generated_drafts` read the KinTales
     * list makes. The screen asks again whenever a draft is generated, sent or
     * deleted, so the list never shows one that is gone.
     */
    fun loadSavedDrafts(nowMs: Long = System.currentTimeMillis()) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(savedDraftsLoading = true, savedDraftsError = null)
            repo.getGeneratedDrafts().fold(
                onSuccess = { drafts ->
                    _uiState.value = _uiState.value.copy(
                        savedDrafts = com.tribetails.auntieos.data.model.savedCommunicateDrafts(drafts, nowMs),
                        savedDraftsLoading = false,
                        savedDraftsLoaded = true,
                        savedDraftsCapped = drafts.size >= com.tribetails.auntieos.data.repository.GENERATED_DRAFTS_LIST_MAX,
                    )
                },
                onFailure = {
                    _uiState.value = _uiState.value.copy(
                        savedDraftsLoading = false,
                        savedDraftsError = it.message ?: "Could not load saved drafts",
                    )
                },
            )
        }
    }
    private fun loadKinfolk() {
        AuntieLog.d("Loading kinfolk for communicate screen")
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(kinfolkLoading = true, error = null)
            repo.getKinfolk().onSuccess { list ->
                AuntieLog.d("Loaded ${list.size} kinfolk for communication")
                _uiState.value = _uiState.value.copy(kinfolkList = list, kinfolkLoading = false)
                // #1563: a draft opened before the list arrived names its household now.
                _uiState.value.pendingKinfolkId?.let { id ->
                    list.find { it.id == id }?.let { found ->
                        _uiState.value = _uiState.value.copy(pendingKinfolkId = null)
                        selectKinfolk(found)
                    }
                }
            }.onFailure { e ->
                AuntieLog.e("Failed to load kinfolk for communication", e)
                _uiState.value = _uiState.value.copy(kinfolkLoading = false, error = "Could not load Kinfolk")
            }
        }
    }

    fun setCommType(type: String) { _uiState.value = _uiState.value.copy(commType = type) }
    fun setSubject(s: String) { _uiState.value = _uiState.value.copy(subject = s) }
    fun setToneHint(tone: String) { _uiState.value = _uiState.value.copy(toneHint = tone) }
    fun setMessageLength(len: String) { _uiState.value = _uiState.value.copy(messageLength = len) }
    fun setRawNotes(notes: String) { _uiState.value = _uiState.value.copy(rawNotes = notes) }
    /**
     * The draft editor. #2389: an approved Push that has not gone out sends its
     * approved words and no others, so editing them returns the draft to
     * unapproved and the next step is Approve and send.
     */
    fun setGeneratedCopy(text: String) {
        val state = _uiState.value
        _uiState.value = if (text != state.generatedCopy && editReturnsToUnapproved(state.pushNotice)) {
            state.copy(generatedCopy = text, savedDraftId = null, pushNotice = null)
        } else {
            state.copy(generatedCopy = text)
        }
    }
    /** #2913: the owner picks which voice learns from her edits to this draft. */
    fun setDraftTrains(value: TrainsChoice) { _uiState.value = _uiState.value.copy(draftTrains = value) }

    fun clearError() { _uiState.value = _uiState.value.copy(error = null) }
    fun clearSuccess() { _uiState.value = _uiState.value.copy(successMessage = null) }

    fun selectKinfolk(kinfolk: Kinfolk?) {
        AuntieLog.d("Kinfolk selected: ${kinfolk?.displayName ?: "none"}")
        _uiState.value = _uiState.value.copy(
            selectedKinfolk = kinfolk,
            dossier = null,
            householdBank = null,
            kin = emptyList(),
            kin411Map = emptyMap(),
            commsBox = CommsBoxState.Empty,
            commsRecapError = null,
            commsThreadFailed = false,
        )
        if (kinfolk != null) loadProfiles(kinfolk)
    }

    /**
     * Loads the recipient comms box for [kinfolkId]. Reads the four comms channels
     * (fail-loud: a read failure surfaces in commsRecapError and resets the box to
     * Empty), picks the single latest message, and - only when [recapFlagOn] - calls
     * the admin-gated recap callable. A recap failure is disclosed (commsRecapError)
     * and the box falls back to the raw latest message. The flag value is passed in
     * by the screen so the ViewModel stays free of Compose plumbing.
     */
    fun loadCommsBox(kinfolkId: String, recapFlagOn: Boolean) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(commsBoxLoading = true, commsRecapError = null, commsThreadFailed = false)
            val comms = repo.recentCommsForKinfolk(kinfolkId).getOrElse {
                AuntieLog.e("loadCommsBox: recent comms read failed for $kinfolkId", it)
                _uiState.value = _uiState.value.copy(
                    commsBoxLoading = false,
                    commsBox = CommsBoxState.Empty,
                    commsRecapError = "Couldn't load recent messages: ${it.message}",
                )
                return@launch
            }
            val threadRead = repo.latestThreadMessage(kinfolkId)
            val latest = latestCommunication(
                comms.sms, comms.emails, comms.calls, comms.voicemails, threadRead.getOrNull(),
            )
            var recap: String? = null
            var recapErr: String? = null
            if (recapFlagOn) {
                repo.recapRecentComms(kinfolkId)
                    .onSuccess { recap = it.recap }
                    .onFailure {
                        AuntieLog.e("loadCommsBox: recap failed for $kinfolkId", it)
                        recapErr = it.message
                    }
            }
            _uiState.value = _uiState.value.copy(
                commsBoxLoading = false,
                commsBox = commsBoxState(recapFlagOn, recap, latest),
                commsRecapError = recapErr,
                commsThreadFailed = threadRead.isFailure,
            )
        }
    }

    fun prefillFromCall(kinfolkId: String?, transcript: String) {
        AuntieLog.i("Prefilling communication from call - kinfolkId: $kinfolkId")
        val kinfolk = _uiState.value.kinfolkList.find { it.id == kinfolkId }
        _uiState.value = _uiState.value.copy(
            selectedKinfolk = kinfolk,
            rawNotes = transcript,
            commType = "visit_report"
        )
        if (kinfolk != null) loadProfiles(kinfolk)
    }

    fun synthesizeProfile() {
        val kinfolkId = _uiState.value.selectedKinfolk?.id ?: run {
            _uiState.value = _uiState.value.copy(error = "No Kinfolk selected for profile synthesis.")
            return
        }
        AuntieLog.i("Starting profile synthesis for $kinfolkId")
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isSynthesizing = true, error = null)
            repo.synthesizeProfile(kinfolkId).onSuccess {
                AuntieLog.i("Profile synthesis successful")
                _uiState.value = _uiState.value.copy(isSynthesizing = false, successMessage = "Profile updated from recent history.")
                loadProfiles(_uiState.value.selectedKinfolk!!)
            }.onFailure { e ->
                AuntieLog.e("Synthesis failed", e)
                _uiState.value = _uiState.value.copy(isSynthesizing = false, error = "Synthesis failed: ${e.message}")
            }
        }
    }

    private fun loadProfiles(kinfolk: Kinfolk) {
        AuntieLog.d("Loading related profiles for ${kinfolk.id}")
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(profileLoading = true)
            try {
                val dossierDeferred = async { repo.getDossier(kinfolk.id) }
                // The third destination (issue #461). Read in the same parallel
                // batch as the dossier: one household has exactly one bank, so it
                // costs one read and never a round trip per pet.
                val bankDeferred    = async { repo.getHouseholdBank(kinfolk.id) }
                val kinDeferred     = async { repo.getKin(kinfolk.id) }

                val dossier = dossierDeferred.await().getOrNull()
                val bank    = bankDeferred.await().getOrNull()
                val kinList = kinDeferred.await().getOrDefault(emptyList())

                val kin411Map = mutableMapOf<String, Kin411>()
                kinList.map { kin ->
                    async { repo.get411ForKin(kin.id).getOrNull()?.let { kin411Map[kin.id] = it } }
                }.forEach { it.await() }

                AuntieLog.d("Related profiles loaded for ${kinfolk.id}")
                _uiState.value = _uiState.value.copy(
                    dossier = dossier,
                    householdBank = bank,
                    kin = kinList,
                    kin411Map = kin411Map,
                    profileLoading = false
                )
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                AuntieLog.e("Failed to load related profiles", e)
                _uiState.value = _uiState.value.copy(profileLoading = false, error = "Failed to load profiles")
            }
        }
    }

    /**
     * Writes a draft from the notes. [voice] is who writes it: Auntie (Generate
     * draft) or, #2725, LAINA, the owner's professional pen name (Ask LAINA).
     * One generate runs at a time, so the two buttons wait on each other.
     */
    fun generate(useFunction: Boolean = true, voice: WritingVoice = WritingVoice.AUNTIE) {
        val state = _uiState.value
        if (state.rawNotes.isBlank()) {
            AuntieLog.w("Generation attempted without raw notes")
            _uiState.value = state.copy(error = "Raw notes are required.")
            return
        }
        // Blog/social are recipient-less (spec 19 item 2); the rest need a recipient.
        if (needsRecipient(state.commType) && state.selectedKinfolk == null) {
            _uiState.value = state.copy(error = "Pick a recipient for this message type first.")
            return
        }
        if (state.isGenerating) {
            AuntieLog.w("Generation already in progress - ignoring duplicate call")
            return
        }

        AuntieLog.i("Generating communication content type: ${state.commType}")
        _uiState.value = state.copy(isGenerating = true, generatingVoice = voice, error = null, generatedCopy = "")
        viewModelScope.launch {

            val wantsRecipient = needsRecipient(state.commType)
            val request = GenerateRequest(
                communication_type = state.commType,
                recipient          = if (wantsRecipient) state.selectedKinfolk?.displayName ?: "" else "",
                // The id the picker already resolved, so the server reads the
                // household directly instead of fuzzy-matching the name back
                // into one of possibly several Danas.
                kinfolk_id         = if (wantsRecipient) state.selectedKinfolk?.id?.ifBlank { null } else null,
                raw_notes          = state.rawNotes,
                tone_hint          = state.toneHint,
                max_length         = state.messageLength,
                // Regenerate: nudge a different opener than the draft being replaced.
                avoid_opening      = state.generatedCopy.trim().takeWhile { !it.isWhitespace() }.ifBlank { null },
                // #2725: LAINA's name when she is asked; left out for Auntie.
                voice              = voice.requestValue,
            )

            repo.generate(request, useFunction).onSuccess { result ->
                AuntieLog.i("Content generation successful")
                // #1610: one subject. A "Subject:" line the generator wrote
                // leaves the body, and fills the Subject field only when the
                // operator has not typed one.
                val split = splitSubjectLine(result.generatedCopy)
                _uiState.value = _uiState.value.copy(
                    isGenerating          = false,
                    generatingVoice       = null,
                    generatedVoice        = voice,
                    generatedCopy         = split.body,
                    subject               = _uiState.value.subject.ifBlank { split.subject },
                    draftId               = result.draftId,
                    kinfolkId             = result.kinfolkId,
                    generatedKinfolkName  = result.kinfolkName,
                    generatedCommType     = result.communicationType,
                    generatedModel        = result.model,
                    savedDraftId          = null,
                    pushNotice            = null,
                    sentNotice            = null,
                    publishedReportId     = null,
                    publishedBefore       = false,
                    draftDeleted          = false,
                    draftReveal           = _uiState.value.draftReveal + 1,
                    draftTrains           = DEFAULT_TRAINS_CHOICE,
                )
            }.onFailure { e ->
                AuntieLog.e("Content generation failed", e)
                _uiState.value = _uiState.value.copy(
                    isGenerating = false,
                    generatingVoice = null,
                    // #2052: plain words only, never the device's or the
                    // provider's own error text.
                    error = com.tribetails.auntieos.ui.kintales.AskAuntieCopy.forFailure(e),
                )
            }
        }
    }

    /** The household the draft was written for: the one generation resolved, else the picker's. */
    private fun approveRecipient(state: CommunicateUiState): Kinfolk? =
        state.kinfolkList.firstOrNull { it.id == state.kinfolkId && state.kinfolkId != null } ?: state.selectedKinfolk

    /**
     * The Approve button (#1625). A Text or Email approve SENDS to a household,
     * so it is checked first and then confirmed; any other type approves at once.
     * Mirrors `handleApproveClick` in the React admin's CommunicatePersonalize.tsx.
     */
    fun requestApprove() {
        val state = _uiState.value
        if (state.isSaving) return
        // #2428: a draft that is already approved or sent has no Approve. The
        // button is off for one; this is the same rule for a call that got past it.
        if (state.savedDraftId != null || state.publishedReportId != null) return
        if (state.draftId == null) {
            _uiState.value = state.copy(error = "This draft was not saved, so there is nothing to approve. Regenerate and try again.")
            return
        }
        val channel = approveDeliveryChannel(state.commType)
        val blocker = approveSendBlocker(channel, approveRecipient(state), state.subject, state.generatedCopy)
            ?: pushApproveBlocker(state.commType, state.kinfolkId, state.generatedCopy)
        if (blocker != null) {
            _uiState.value = state.copy(error = blocker)
            return
        }
        // #2061: a Push reaches a household now, so it is confirmed like a Text or Email.
        if (channel != null || isPushType(state.commType)) {
            _uiState.value = state.copy(error = null, approveConfirmOpen = true)
            // #2316: the confirm shows the text this household gets.
            if (channel == ExternalChannel.Sms) checkTextAccount(textHouseholdId(state))
            return
        }
        approveDraft()
    }

    /** The household's name for the push result line. */
    private fun pushHousehold(state: CommunicateUiState): String =
        approveRecipient(state)?.displayName ?: state.generatedKinfolkName.ifBlank { "the household" }

    /**
     * #2061: the push for an approved Push draft. Never throws: a failed call is
     * a notice the operator can try again from, because the draft is already
     * approved and the button that approved it is gone.
     */
    private suspend fun sendPushFor(state: CommunicateUiState, draftId: String): HouseholdPushNotice {
        val household = pushHousehold(state)
        val result = try {
            repo.sendHouseholdPush(state.kinfolkId.orEmpty(), draftId, state.generatedCopy, state.draftTrains.voices)
        } catch (t: Throwable) {
            t.rethrowIfCancellation()
            Result.failure(t)
        }
        return result.fold(
            onSuccess = { householdPushNotice(it, household) },
            onFailure = { e -> householdPushCallFailed(pushRefusalCodeOf(e), e.message) },
        )
    }
    /**
     * What the screen holds after a push attempt. #2389: when the server
     * refused the words, the draft goes back to unapproved and says why.
     */
    private fun CommunicateUiState.afterPush(draftId: String, notice: HouseholdPushNotice): CommunicateUiState =
        if (notice.needsApproval) {
            copy(isSaving = false, isRetryingPush = false, savedDraftId = null, pushNotice = null, error = notice.body)
        } else {
            copy(isSaving = false, isRetryingPush = false, savedDraftId = draftId, pushNotice = notice)
        }

    /** #2061: try a held push again, once its cause is fixed. The draft stays approved. */
    fun retryHouseholdPush() {
        val state = _uiState.value
        val draftId = state.savedDraftId ?: return
        if (state.isRetryingPush || state.isSaving || state.isDeletingDraft || state.pushNotice?.retryable != true) return
        // #2389: set before the coroutine starts, so a second tap finds it.
        _uiState.value = state.copy(isRetryingPush = true, error = null)
        viewModelScope.launch {
            val notice = sendPushFor(state, draftId)
            _uiState.value = _uiState.value.afterPush(draftId, notice)
        }
    }

    fun cancelApproveConfirm() { _uiState.value = _uiState.value.copy(approveConfirmOpen = false) }
    /**
     * #2316: asks again whether [kinfolkId] has a MyTribe account, for the Text
     * confirm and the live preview. Asked fresh, never kept: a household can
     * accept its invite between two sends. Shows Checking until the answer
     * lands and Unknown when the call fails; a late answer for a household no
     * longer chosen is dropped.
     */
    fun checkTextAccount(kinfolkId: String?) {
        val id = kinfolkId?.takeIf { it.isNotBlank() }
        _uiState.value = _uiState.value.copy(textAccount = HouseholdTextAccount.Checking, textAccountFor = id)
        if (id == null) return
        viewModelScope.launch {
            val account = try {
                textAccountOf(id)
            } catch (t: Throwable) {
                t.rethrowIfCancellation()
                AuntieLog.e("Communicate: could not check the household's MyTribe account", t)
                HouseholdTextAccount.Unknown
            }
            if (_uiState.value.textAccountFor == id) _uiState.value = _uiState.value.copy(textAccount = account)
        }
    }

    /**
     * #1563: open a stored `generated_drafts` doc for review: its type, its
     * household, its title and its copy, ready to edit and send, or to delete.
     * KinTales > Drafts and Home's "KinTales pending" land here. Before this a
     * draft could only be one this screen had just generated, so every stored
     * draft was stranded.
     */
    fun loadDraft(draftId: String) {
        if (draftId.isBlank()) return
        _uiState.value = _uiState.value.copy(
            draftLoading = true,
            draftLoadError = null,
            draftDeleted = false,
            error = null,
            successMessage = null,
        )
        viewModelScope.launch {
            repo.getGeneratedDraft(draftId).onSuccess { draft ->
                if (draft == null) {
                    _uiState.value = _uiState.value.copy(
                        draftLoading = false,
                        draftLoadError = "This draft is no longer here. It may have been deleted.",
                    )
                    return@onSuccess
                }
                val type = commTypeOfDraft(draft.communicationType)
                val kinfolkId = draft.kinfolkId.orEmpty()
                val household = _uiState.value.kinfolkList.find { it.id == kinfolkId }
                // #2293: a held Push draft opens where it was left: approved,
                // with the held notice and its Try again.
                // #2381: so does one whose send never answered.
                val heldNotice = if (draft.isHeldPush || draft.isUnansweredPush) {
                    val name = household?.displayName?.ifBlank { null }
                        ?: draft.kinfolkName?.ifBlank { null } ?: "the household"
                    householdPushNotice(
                        if (draft.isHeldPush) HouseholdPushResult("held", draft.pushReason.ifBlank { null })
                        else HouseholdPushResult(PUSH_UNANSWERED, null),
                        name,
                    )
                } else null
                // #2428: a draft that already went out opens as sent: approved,
                // with what happened and neither button. It used to open as
                // needing approval, and approving an Email or Text again sent
                // it to the household a second time.
                val sentName = household?.displayName?.ifBlank { null }
                    ?: draft.kinfolkName?.ifBlank { null } ?: "the household"
                val sentPush = sentPushResult(draft)?.let { householdPushNotice(it, sentName) }
                // #2440: the day in the notice is the business's day. A failed
                // settings read leaves America/Chicago, the server's default.
                val zone = businessZone(
                    try {
                        repo.getBusinessSettings().getOrNull()?.timeZone
                    } catch (t: Throwable) {
                        t.rethrowIfCancellation()
                        null
                    },
                )
                val sentMessage = sentDraftNotice(draft, sentName, zone)
                val openNotice = heldNotice ?: sentPush
                _uiState.value = _uiState.value.copy(
                    draftLoading         = false,
                    commType             = type,
                    subject              = draft.generatedTitle,
                    // #2912: the notes it was written from come back with it.
                    rawNotes             = draft.rawNotes,
                    draftReveal          = _uiState.value.draftReveal + 1,
                    draftTrains          = DEFAULT_TRAINS_CHOICE,
                    generatedCopy        = draft.generatedCopy,
                    draftId              = draft.id,
                    kinfolkId            = kinfolkId.ifBlank { null },
                    generatedKinfolkName = draft.kinfolkName.orEmpty(),
                    generatedCommType    = type,
                    generatedModel       = draft.model,
                    savedDraftId         = if (openNotice != null || sentMessage != null) draft.id else null,
                    pushNotice           = openNotice,
                    sentNotice           = sentMessage,
                    publishedReportId    = draft.publishedReportId.ifBlank { null },
                    publishedBefore      = draft.isPublished,
                    pendingKinfolkId     = if (household == null && kinfolkId.isNotBlank()) kinfolkId else null,
                )
                if (household != null) selectKinfolk(household)
            }.onFailure { e ->
                _uiState.value = _uiState.value.copy(
                    draftLoading = false,
                    draftLoadError = e.message ?: "The draft could not be opened.",
                )
            }
        }
    }
    /**
     * #1563: send a KinTale draft to its household's portal. The server writes
     * the SENT `kin_care_reports` doc and marks the draft sent in one go, and
     * answers a repeat with the first report, so a second tap cannot send twice.
     */
    fun sendKinTaleDraft() {
        val state = _uiState.value
        val draftId = state.draftId ?: run {
            _uiState.value = state.copy(error = "This draft was not saved, so there is nothing to send. Regenerate and try again.")
            return
        }
        if (state.generatedCopy.isBlank()) {
            _uiState.value = state.copy(error = "The KinTale is empty. Write something before sending it.")
            return
        }
        if (state.isSaving) return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isSaving = true, error = null)
            repo.publishGeneratedDraft(draftId, state.generatedCopy, state.subject, state.draftTrains.voices)
                .onSuccess { reportId ->
                    val who = state.selectedKinfolk?.displayName?.ifBlank { null }
                        ?: state.generatedKinfolkName.ifBlank { "the household" }
                    _uiState.value = _uiState.value.copy(
                        isSaving = false,
                        publishedReportId = reportId,
                        publishedBefore = false,
                        successMessage = "Sent to $who. It is on their portal now.",
                    )
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(isSaving = false, error = e.message ?: "Send failed")
                }
        }
    }
    /** #1563: delete the open, unsent draft. The server refuses one already sent. */
    fun deleteDraft() {
        val state = _uiState.value
        val draftId = state.draftId ?: return
        if (state.isDeletingDraft || state.isSaving || state.isRetryingPush) return
        _uiState.value = state.copy(isDeletingDraft = true, error = null)
        viewModelScope.launch {
            repo.deleteGeneratedDraft(draftId)
                .onSuccess {
                    _uiState.value = _uiState.value.copy(
                        isDeletingDraft = false,
                        draftDeleted = true,
                        generatedCopy = "",
                        draftId = null,
                        kinfolkId = null,
                        generatedKinfolkName = "",
                        generatedCommType = "",
                        generatedModel = "",
                        savedDraftId = null,
                        pushNotice = null,
                        sentNotice = null,
                        publishedReportId = null,
                        successMessage = "Draft deleted.",
                    )
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(isDeletingDraft = false, error = e.message ?: "Delete failed")
                }
        }
    }
    /**
     * #2428: approve and send an Email or Text draft through `sendGeneratedDraft`.
     * The server sends it once: a draft that already went out answers
     * `already_sent`, and the screen says so and claims no new send. A refused
     * send leaves the draft unapproved, so Approve and send is still there.
     * The Activity Log entry follows a real send and never comes before it.
     */
    private suspend fun sendMessageDraft(state: CommunicateUiState, draftId: String, channel: ExternalChannel) {
        val sent = try {
            repo.sendGeneratedDraft(
                draftId = draftId,
                kinfolkId = state.kinfolkId ?: approveRecipient(state)?.id.orEmpty(),
                body = state.generatedCopy,
                subject = state.subject.trim().takeIf { channel == ExternalChannel.Email },
                trainsVoices = state.draftTrains.voices,
            )
        } catch (t: Throwable) {
            t.rethrowIfCancellation()
            Result.failure(t)
        }
        val result = sent.getOrElse { e ->
            AuntieLog.e("Draft $draftId was not sent", e)
            // #2452: the send got no answer and the server keeps the draft
            // closed. The notice takes the place of Approve and Delete here,
            // the way it does when the draft is opened again.
            if (e is DraftSendUnconfirmedException) {
                _uiState.value = _uiState.value.copy(
                    isSaving     = false,
                    savedDraftId = draftId,
                    sentNotice   = unconfirmedSendNotice(
                        pushHousehold(state),
                        if (channel == ExternalChannel.Email) "email" else "sms",
                    ),
                )
                return
            }
            _uiState.value = _uiState.value.copy(isSaving = false, error = externalSendErrorText(e.message))
            return
        }
        if (result.outcome != DRAFT_SENT) {
            _uiState.value = _uiState.value.copy(
                isSaving     = false,
                savedDraftId = draftId,
                sentNotice   = alreadySentNotice(pushHousehold(state)),
            )
            return
        }
        // Never allowed to undo the state below: the message is out, and a
        // screen left spinning would invite a second tap.
        val auditFailure: Throwable? = try {
            repo.logActivity(
                ActivityLogEntry(
                    actionType = "DRAFT_APPROVED",
                    description = com.tribetails.auntieos.ui.admin.ActivityWords.DRAFT_APPROVED,
                    status = "SUCCESS",
                    targetId = draftId,
                    targetCollection = "generated_drafts",
                    familyId = state.kinfolkId.orEmpty(),
                ),
            ).exceptionOrNull()
        } catch (t: Throwable) {
            t.rethrowIfCancellation()
            t
        }
        if (auditFailure != null) AuntieLog.e("Audit entry for draft $draftId failed", auditFailure)
        val auditNote = auditFailure?.let {
            " It was not recorded in the Activity Log: " + (it.message ?: "unknown error")
        }.orEmpty()
        _uiState.value = _uiState.value.copy(
            isSaving       = false,
            savedDraftId   = draftId,
            successMessage = draftSentMessage(channel, result) + auditNote,
        )
        refreshRecentAfterSend()
    }
    fun approveDraft() {
        val state = _uiState.value
        // #2428: never a second approve of a draft that is already approved or sent.
        if (state.savedDraftId != null || state.publishedReportId != null) {
            _uiState.value = state.copy(approveConfirmOpen = false)
            return
        }
        // #1563: approving a KinTale sends it. It used to stamp the draft and reach nobody.
        if (state.commType == "visit_report") {
            sendKinTaleDraft()
            return
        }
        val draftId = state.draftId ?: run {
            AuntieLog.w("Approval attempted without draft ID")
            _uiState.value = state.copy(error = "No draft to save.", approveConfirmOpen = false)
            return
        }
        if (state.isSaving) return
        // Resolved BEFORE the write, from the state the operator confirmed, so a
        // type or recipient change while the write is in flight cannot redirect it.
        val channel = approveDeliveryChannel(state.commType)
        val recipient = approveRecipient(state)
        if (channel != null) {
            val blocker = approveSendBlocker(channel, recipient, state.subject, state.generatedCopy)
            if (blocker != null) {
                _uiState.value = state.copy(error = blocker, approveConfirmOpen = false)
                return
            }
        }

        AuntieLog.i("Approving and saving draft: $draftId")
        // #2389: set before the coroutine starts, so a second tap finds it.
        _uiState.value = state.copy(isSaving = true, error = null, approveConfirmOpen = false)
        // #2428: an Email or Text is approved and sent by the server in one
        // call, which marks the draft sent. No approve write from here and no
        // `sendExternalMessage`: that pair left nothing on the draft to say it
        // had gone, so it could be approved and sent again.
        if (channel != null) {
            viewModelScope.launch { sendMessageDraft(state, draftId, channel) }
            return
        }
        viewModelScope.launch {
            repo.approveDraft(draftId, state.generatedCopy, state.kinfolkId)
                .onSuccess {
                    AuntieLog.i("Draft #$draftId saved successfully")
                    // ORDER MATTERS, and it is the reason this call sits INSIDE
                    // onSuccess rather than beside it. The Firestore write is a
                    // gate: an audit entry written after a failed write would
                    // assert an approval that does not exist. The screen has
                    // promised "logs it to the audit trail" since this file was
                    // written, and until now nothing in ui/communicate ever
                    // called logActivity, so the promise was false.
                    //
                    // Non-fatal on its own terms: by this point the draft IS
                    // approved, so a failed audit write is reported alongside
                    // the success rather than replacing it with an error that
                    // would wrongly suggest nothing happened.
                    // try/catch, not just Result.exceptionOrNull(). The repo
                    // wraps this call in runCatching, so on paper it returns a
                    // Result and cannot throw, and the first version of this
                    // code trusted that. It is the wrong thing to trust: the
                    // state update that records the approval sits BELOW this
                    // line, so anything that escapes here skips it. The draft is
                    // already approved in Firestore at that point, and the
                    // operator would be left with a spinner that never resolves,
                    // no message, and every reason to click Approve again.
                    //
                    // That is not hypothetical. It is exactly what
                    // `approveDraft sets savedDraftId on success` caught: a
                    // MockKException from the audit call escaped into
                    // viewModelScope, whose SupervisorJob swallowed it without a
                    // word, and savedDraftId stayed null on a draft that had in
                    // fact been promoted.
                    //
                    // The non-fatal step must not be able to take down the fatal
                    // one that already succeeded, whatever it throws.
                    val auditFailure: Throwable? = try {
                        repo.logActivity(
                            ActivityLogEntry(
                                actionType = "DRAFT_APPROVED",
                                // #1747: words for the Activity Log. The draft is
                                // the entry's target and the household its familyId.
                                description = com.tribetails.auntieos.ui.admin.ActivityWords.DRAFT_APPROVED,
                                status = "SUCCESS",
                                targetId = draftId,
                                targetCollection = "generated_drafts",
                                familyId = state.kinfolkId.orEmpty(),
                            ),
                        ).exceptionOrNull()
                    } catch (t: Throwable) {
                        t.rethrowIfCancellation()
                        t
                    }
                    if (auditFailure != null) {
                        AuntieLog.e("Audit entry for draft $draftId failed", auditFailure)
                    }
                    val auditNote = auditFailure?.let {
                        " It was not recorded in the Activity Log: " + (it.message ?: "unknown error")
                    }.orEmpty()
                    // #2061: a Push goes to the household's devices, behind the
                    // send gate and their own settings, and the result says
                    // what reached them.
                    if (isPushType(state.commType) && !state.kinfolkId.isNullOrBlank()) {
                        val notice = sendPushFor(state, draftId)
                        _uiState.value = _uiState.value.afterPush(draftId, notice.copy(body = notice.body + auditNote))
                        return@onSuccess
                    }
                    // A Social, Blog or General draft: approved and logged,
                    // sent by nothing. (An Email or Text never reaches this
                    // write; see `sendMessageDraft`.)
                    _uiState.value = _uiState.value.copy(
                        isSaving       = false,
                        savedDraftId   = draftId,
                        successMessage = if (auditFailure == null) {
                            "Saved. Nothing is sent from here for this type."
                        } else {
                            "Saved.$auditNote"
                        },
                    )
                }
                .onFailure { e ->
                    AuntieLog.e("Failed to save draft", e)
                    _uiState.value = _uiState.value.copy(
                        isSaving = false,
                        error    = e.message ?: "Save failed"
                    )
                }
        }
    }

    // ── External send (one-off email/SMS to an arbitrary recipient) ──────────────

    fun setExternalChannel(channel: ExternalChannel) {
        _uiState.value = _uiState.value.copy(
            externalChannel = channel,
            // A redacted-success banner is for the prior recipient; clear stale state.
            externalError = null,
            externalSentRedacted = null,
            externalSuppressedRedacted = null,
        )
    }

    fun setExternalTo(value: String) {
        _uiState.value = _uiState.value.copy(externalTo = value, externalError = null)
    }

    fun setExternalSubject(value: String) {
        _uiState.value = _uiState.value.copy(externalSubject = value, externalError = null)
    }

    fun setExternalBody(value: String) {
        _uiState.value = _uiState.value.copy(externalBody = value, externalError = null)
    }

    /** #2725: the writing voice the outside-the-tribe message teaches. */
    fun setExternalTrains(value: TrainsChoice) {
        _uiState.value = _uiState.value.copy(externalTrains = value)
    }

    fun clearExternalError() { _uiState.value = _uiState.value.copy(externalError = null) }
    fun clearExternalSent() { _uiState.value = _uiState.value.copy(externalSentRedacted = null) }
    fun clearExternalSuppressed() { _uiState.value = _uiState.value.copy(externalSuppressedRedacted = null) }

    /**
     * Sends the external-send form via the deployed sendExternalMessage callable.
     * Validates client-side first (fail fast, no round-trip), then surfaces the
     * server-redacted recipient on success or the verbatim server error (including
     * 'recipient_opted_out') on failure. */
    fun sendExternal() {
        val s = _uiState.value
        val problem = validateExternalSend(s.externalChannel, s.externalTo, s.externalSubject, s.externalBody)
        if (problem != null) {
            AuntieLog.w("External send blocked client-side: $problem")
            _uiState.value = s.copy(externalError = problem)
            return
        }
        if (s.isSendingExternal) {
            AuntieLog.w("External send already in progress - ignoring duplicate call")
            return
        }
        AuntieLog.i("Sending external ${s.externalChannel.wire} message")
        _uiState.value = s.copy(
            isSendingExternal = true,
            externalError = null,
            externalSentRedacted = null,
            externalSuppressedRedacted = null,
        )
        viewModelScope.launch {
            repo.sendExternalMessage(
                channel = s.externalChannel.wire,
                to = s.externalTo.trim(),
                subject = s.externalSubject.takeIf { s.externalChannel == ExternalChannel.Email },
                body = s.externalBody,
                // A one-off note an operator wrote and sent by hand is
                // transactional, not marketing. Left at the false default, a
                // household that once unsubscribed from a newsletter would never
                // receive the operator's answer to their own question, and
                // nothing would say so. Inbox and Messaging already passed true.
                transactional = true,
                trainsVoices = s.externalTrains.voices,
            ).onSuccess { result ->
                AuntieLog.i("External send ok: ${result.recipientRedacted}")
                refreshRecentAfterSend()
                _uiState.value = _uiState.value.copy(
                    isSendingExternal = false,
                    externalSentRedacted = result.recipientRedacted,
                    externalError = null,
                    // Ruling 2026-12-03: the choice is per send. The next message
                    // outside the tribe teaches nothing unless she ticks a voice again.
                    externalTrains = OUTSIDE_TRAINS_CHOICE,
                )
            }.onFailure { e ->
                AuntieLog.e("External send failed", e)
                _uiState.value = _uiState.value.copy(
                    isSendingExternal = false,
                    externalError = externalSendErrorText(e.message),
                )
            }
        }
    }

    /**
     * Records an opt-out for the form's current recipient via the deployed
     * suppressExternalRecipient callable. After this the server consent gate blocks
     * future sends to that recipient. */
    fun suppressExternal() {
        val s = _uiState.value
        val recipient = s.externalTo.trim()
        val valid = when (s.externalChannel) {
            ExternalChannel.Email -> isValidEmail(recipient)
            ExternalChannel.Sms -> isValidE164Phone(recipient)
        }
        if (!valid) {
            val msg = if (s.externalChannel == ExternalChannel.Email)
                "Enter a valid email address to suppress."
            else
                "Enter a valid phone number to suppress."
            _uiState.value = s.copy(externalError = msg)
            return
        }
        if (s.isSuppressing) return
        AuntieLog.i("Suppressing external ${s.externalChannel.wire} recipient")
        _uiState.value = s.copy(isSuppressing = true, externalError = null, externalSuppressedRedacted = null)
        viewModelScope.launch {
            repo.suppressExternalRecipient(channel = s.externalChannel.wire, to = recipient)
                .onSuccess { result ->
                    AuntieLog.i("External recipient suppressed: ${result.recipientRedacted}")
                    _uiState.value = _uiState.value.copy(
                        isSuppressing = false,
                        externalSuppressedRedacted = result.recipientRedacted,
                        externalError = null,
                    )
                }
                .onFailure { e ->
                    AuntieLog.e("External suppress failed", e)
                    _uiState.value = _uiState.value.copy(
                        isSuppressing = false,
                        // Through the same mapping as the send path. Previously
                        // only the SEND ran its error through a translator, so an
                        // opt-out that hit a permissions problem printed a raw
                        // code at the operator.
                        externalError = externalSendErrorText(e.message),
                    )
                }
        }
    }

    // ── Broadcast (Stage 2 step 6) ────────────────────────────────────────────

    private fun adhocCriteria(s: CommunicateUiState = _uiState.value): BroadcastCriteria = BroadcastCriteria(
        kind = s.bcKind,
        statuses = s.bcStatusesText.split(',').map { it.trim() }.filter { it.isNotEmpty() },
        // Already normalized and deduped by the picker, and carrying the
        // vocabulary's casing, which is what the server compares against.
        tags = s.bcSelectedTags,
        tagMatch = s.bcTagMatch,
    )

    /**
     * The one tag problem that genuinely stops a send: over the server's cap the
     * whole call is rejected, so blocking here with readable copy beats letting
     * Zod answer. Only applies to an ad-hoc tag audience; a saved segment was
     * validated when it was saved.
     */
    private fun tagCapProblem(s: CommunicateUiState): String? =
        if (s.selectedSegmentId == null && s.bcKind == SegmentKind.Tags) {
            broadcastTagCapProblem(s.bcSelectedTags)
        } else {
            null
        }

    fun selectSegment(id: String?) { _uiState.value = _uiState.value.copy(selectedSegmentId = id, broadcastError = null) }
    fun setBcKind(kind: SegmentKind) { _uiState.value = _uiState.value.copy(bcKind = kind) }
    fun setBcStatuses(text: String) { _uiState.value = _uiState.value.copy(bcStatusesText = text) }
    /** #1610: the By status picker. */
    fun toggleBcStatus(status: String, on: Boolean) {
        _uiState.value = _uiState.value.copy(bcStatusesText = toggleBroadcastStatus(_uiState.value.bcStatusesText, status, on))
    }
    fun setBcTagMatch(m: TagMatch) { _uiState.value = _uiState.value.copy(bcTagMatch = m) }

    // ── "By tag" audience picker ──────────────────────────────────────────────

    fun setBcTagQuery(q: String) { _uiState.value = _uiState.value.copy(bcTagQuery = q) }

    /**
     * Add a tag to the audience and clear the query. Takes the vocabulary's
     * casing when the name matches an entry, because the server matches tag
     * strings exactly. A blank name and a case-insensitive duplicate are no-ops.
     */
    fun addBcTag(name: String) {
        val s = _uiState.value
        _uiState.value = s.copy(
            bcSelectedTags = addBroadcastTag(s.bcSelectedTags, name, s.householdTagVocab),
            bcTagQuery = "",
            broadcastError = null,
        )
    }

    /** Drop a tag from the audience (case-insensitive), preserving order. */
    fun removeBcTag(name: String) {
        val s = _uiState.value
        _uiState.value = s.copy(bcSelectedTags = removeBroadcastTag(s.bcSelectedTags, name), broadcastError = null)
    }

    /**
     * Load the household tag vocabulary the picker chooses from. Screen-driven
     * (a LaunchedEffect in the Broadcast section), not init, so a screen that
     * never opens Broadcast does not pay for the read.
     *
     * A failed read is surfaced, never swallowed: the field stays usable so the
     * operator can still type a name, and the banner says why the list is empty
     * rather than implying there are no tags.
     */
    fun loadHouseholdTagVocab() {
        viewModelScope.launch {
            repo.getBusinessSettings()
                .onSuccess { settings ->
                    _uiState.value = _uiState.value.copy(
                        householdTagVocab = settings.householdTagDefs(),
                        tagVocabLoaded = true,
                        tagVocabError = null,
                    )
                }
                .onFailure { e ->
                    AuntieLog.e("loadHouseholdTagVocab failed", e)
                    _uiState.value = _uiState.value.copy(
                        tagVocabLoaded = false,
                        tagVocabError = e.message ?: "Could not load your tag list",
                    )
                }
        }
    }
    fun setBcNewSegmentName(name: String) { _uiState.value = _uiState.value.copy(bcNewSegmentName = name) }
    fun setBcSubject(s: String) { _uiState.value = _uiState.value.copy(bcSubject = s, broadcastError = null) }
    fun setBcBody(b: String) { _uiState.value = _uiState.value.copy(bcBody = b, broadcastError = null) }
    /** #2725: the writing voice the broadcast teaches. */
    fun setBcTrains(value: TrainsChoice) { _uiState.value = _uiState.value.copy(bcTrains = value) }
    fun clearBroadcastError() { _uiState.value = _uiState.value.copy(broadcastError = null) }
    fun clearBroadcastResult() {
        _uiState.value = _uiState.value.copy(
            broadcastResult = null,
            broadcastProgress = null,
            broadcastChecks = 0,
            stopBroadcastNotice = null,
        )
    }

    /**
     * Asks how far a still-sending broadcast has got (#823).
     *
     * There is no poll. The fan-out is on the server, the sweep runs once a
     * minute, and the count moves about once every twenty-five seconds, so a
     * screen that re-read every second would spend a callable a second to watch
     * a number standing still. This is the manual sync the 2026-09-12 ruling
     * asks for instead, and it is safe to press repeatedly because it is a READ.
     */
    fun checkBroadcastProgress(manual: Boolean = true) {
        val id = _uiState.value.broadcastResult?.broadcastId ?: return
        if (manual) {
            _uiState.value = _uiState.value.copy(broadcastChecks = _uiState.value.broadcastChecks + 1)
        }
        viewModelScope.launch {
            repo.getBroadcastProgress(id).fold(
                onSuccess = { p -> _uiState.value = _uiState.value.copy(broadcastProgress = p, broadcastError = null) },
                onFailure = { e ->
                    // Left null rather than zeroed: "we could not look" and
                    // "nothing has gone out" are different facts, and a progress
                    // bar cannot tell them apart.
                    _uiState.value = _uiState.value.copy(
                        broadcastProgress = null,
                        broadcastError = "Could not load: ${e.message ?: "Read failed"}",
                    )
                },
            )
        }
    }

    /**
     * Stops the REMAINDER of a broadcast that is still going (#823).
     *
     * Nothing already sent is recalled, and the notice says so in numbers rather
     * than announcing a cancellation that did not happen.
     */
    fun stopBroadcast() {
        val id = _uiState.value.broadcastResult?.broadcastId ?: return
        if (_uiState.value.stoppingBroadcast) return
        _uiState.value = _uiState.value.copy(stoppingBroadcast = true)
        viewModelScope.launch {
            repo.stopBroadcast(id).fold(
                onSuccess = { res ->
                    _uiState.value = _uiState.value.copy(
                        stoppingBroadcast = false,
                        stopBroadcastNotice = stopBroadcastNotice(res),
                    )
                    checkBroadcastProgress(manual = false)
                },
                onFailure = { e ->
                    _uiState.value = _uiState.value.copy(
                        stoppingBroadcast = false,
                        // Through the same mapper the send uses: a raw
                        // `already_finished` beside mapped copy for every other
                        // sentinel reads as a failure, and it is the opposite.
                        broadcastError = broadcastErrorText(e.message ?: "Stop failed"),
                    )
                },
            )
        }
    }

    fun toggleBcChannel(ch: BroadcastChannel) {
        val cur = _uiState.value.bcChannels
        _uiState.value = _uiState.value.copy(
            bcChannels = if (ch in cur) cur - ch else cur + ch,
            broadcastError = null,
        )
    }

    fun setBcChannels(chs: Set<BroadcastChannel>) {
        _uiState.value = _uiState.value.copy(bcChannels = chs, broadcastError = null)
    }

    fun loadSegments() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(segmentsLoading = true)
            repo.listAudienceSegments()
                .onSuccess { _uiState.value = _uiState.value.copy(segments = it, segmentsLoading = false) }
                .onFailure { e ->
                    AuntieLog.e("loadSegments failed", e)
                    _uiState.value = _uiState.value.copy(segmentsLoading = false, broadcastError = "Could not load segments: ${e.message}")
                }
        }
    }

    fun saveSegment() {
        val s = _uiState.value
        val criteria = adhocCriteria(s)
        val problem = tagCapProblem(s) ?: segmentSaveBlocker(s.bcNewSegmentName, criteria)
        if (problem != null) { _uiState.value = s.copy(broadcastError = problem); return }
        if (s.isSavingSegment) return
        _uiState.value = s.copy(isSavingSegment = true, broadcastError = null)
        viewModelScope.launch {
            repo.saveAudienceSegment(id = null, name = s.bcNewSegmentName.trim(), criteria = criteria)
                .onSuccess { newId ->
                    _uiState.value = _uiState.value.copy(
                        isSavingSegment = false,
                        bcNewSegmentName = "",
                        selectedSegmentId = newId,
                        successMessage = "Segment saved.",
                    )
                    loadSegments()
                }
                .onFailure { e ->
                    AuntieLog.e("saveSegment failed", e)
                    _uiState.value = _uiState.value.copy(isSavingSegment = false, broadcastError = e.message ?: "Save failed")
                }
        }
    }

    fun deleteSegment(id: String) {
        viewModelScope.launch {
            repo.deleteAudienceSegment(id)
                .onSuccess {
                    val cur = _uiState.value
                    _uiState.value = cur.copy(
                        selectedSegmentId = if (cur.selectedSegmentId == id) null else cur.selectedSegmentId,
                        successMessage = "Segment deleted.",
                    )
                    loadSegments()
                }
                .onFailure { e ->
                    AuntieLog.e("deleteSegment failed", e)
                    _uiState.value = _uiState.value.copy(broadcastError = e.message ?: "Delete failed")
                }
        }
    }

    /**
     * Everything that decides WHAT goes out and to WHOM (#814). Deliberately
     * excludes the busy flag, the error and the last result, because those
     * change while a send is in flight and treating that as an edit would mint
     * a new key for the retry and re-arm the duplicate.
     */
    private fun broadcastSignature(s: CommunicateUiState): String = listOf(
        s.selectedSegmentId.orEmpty(),
        s.bcKind.name,
        s.bcStatusesText,
        s.bcSelectedTags.toString(),
        s.bcTagMatch.name,
        s.bcChannels.map { it.wire }.sorted().toString(),
        s.bcSubject,
        s.bcBody,
    ).joinToString("\u001F") // a separator no typed field can contain

    private fun broadcastProblem(s: CommunicateUiState): String? {
        val criteria = if (s.selectedSegmentId == null) adhocCriteria(s) else null
        val effective = criteria ?: s.segments.firstOrNull { it.id == s.selectedSegmentId }?.criteria ?: BroadcastCriteria()
        return tagCapProblem(s)
            ?: broadcastBlocker(s.bcChannels, effective, s.bcSubject, s.bcBody)
            ?: mergeFieldBlocker(s.bcSubject, s.bcBody)
    }

    /**
     * #1610: Review, not Send. Checks the form, opens the confirm, and asks the
     * server how many households the audience reaches, so the operator approves
     * a number rather than a description. The count is resolved exactly as the
     * send resolves it.
     */
    fun requestBroadcast() {
        val s = _uiState.value
        val problem = broadcastProblem(s)
        if (problem != null) { _uiState.value = s.copy(broadcastError = problem); return }
        if (s.isBroadcasting) return
        _uiState.value = s.copy(bcConfirmOpen = true, bcReach = BroadcastReachState.Loading, broadcastError = null, broadcastResult = null)
        val criteria = if (s.selectedSegmentId == null) adhocCriteria(s) else null
        viewModelScope.launch {
            val next = repo.previewBroadcastAudience(s.selectedSegmentId, criteria).fold(
                onSuccess = { BroadcastReachState.Ready(it) },
                onFailure = { BroadcastReachState.Failed(it.message ?: "The count did not load.") },
            )
            _uiState.value = _uiState.value.copy(bcReach = next)
        }
    }

    fun cancelBroadcastConfirm() { _uiState.value = _uiState.value.copy(bcConfirmOpen = false) }

    fun sendBroadcast() {
        val s = _uiState.value
        // #1879: the button is off for this too; the server refuses it as well.
        if ((s.bcReach as? BroadcastReachState.Ready)?.preview?.targeted == 0) return
        val criteria = if (s.selectedSegmentId == null) adhocCriteria(s) else null
        val problem = broadcastProblem(s)
        if (problem != null) { _uiState.value = s.copy(broadcastError = problem, bcConfirmOpen = false); return }
        if (s.isBroadcasting) return
        _uiState.value = s.copy(isBroadcasting = true, broadcastError = null, broadcastResult = null, bcConfirmOpen = false)
        // #814: one key per message, re-minted only when the message or its
        // audience has changed since the key was minted.
        val signature = broadcastSignature(s)
        if (submissionKey == null || submissionSignature != signature) {
            submissionKey = mintBroadcastIdempotencyKey()
            submissionSignature = signature
        }
        val key = submissionKey
        viewModelScope.launch {
            repo.broadcastMessage(
                segmentId = s.selectedSegmentId,
                criteria = criteria,
                channels = s.bcChannels.toList(),
                subject = s.bcSubject.trim().ifBlank { null },
                body = s.bcBody.trim(),
                idempotencyKey = key,
                trainsVoices = s.bcTrains.voices,
            ).onSuccess { result ->
                submissionKey = null
                AuntieLog.i("Broadcast ok: ${result.broadcastId}")
                refreshRecentAfterSend()
                _uiState.value = _uiState.value.copy(
                    isBroadcasting = false,
                    broadcastResult = result,
                    broadcastError = null,
                    broadcastProgress = null,
                    broadcastChecks = 0,
                    stopBroadcastNotice = null,
                )
                // #823. A send that handed off to the sweep is still going, so
                // the first progress read is taken straight away rather than
                // waiting for the operator to wonder.
                if (result.pending) checkBroadcastProgress(manual = false)
            }.onFailure { e ->
                AuntieLog.e("Broadcast failed", e)
                _uiState.value = _uiState.value.copy(isBroadcasting = false, broadcastError = broadcastErrorText(e.message ?: "Broadcast failed"))
            }
        }
    }
}
