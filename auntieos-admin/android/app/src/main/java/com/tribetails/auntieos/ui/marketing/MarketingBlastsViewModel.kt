package com.tribetails.auntieos.ui.marketing

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.businessZone
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.mintBlastIdempotencyKey
import com.tribetails.auntieos.ui.communicate.AudienceSegment
import com.tribetails.auntieos.ui.communicate.BroadcastCriteria
import com.tribetails.auntieos.ui.communicate.SegmentKind
import com.tribetails.auntieos.ui.communicate.TagMatch
import com.tribetails.auntieos.util.AuntieLog
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.ZoneId

/**
 * Marketing blasts (scheduled campaigns), AuntieOS Android.
 *
 * Parity with the React admin's `screens/MarketingBlasts.tsx`: the same four
 * callables, the same three audience modes, the same four-way reach breakdown,
 * and the same refusal to draw a number the backend does not have (no open
 * rate: nothing in this codebase records an email open).
 *
 * The "sending" progress the mock draws IS backed as of #823, and this used to
 * say it was not. The reason given, a blast is promoted by a 5-minute cron, so
 * there is no in-flight state, was true of the PROMOTION and never true of the
 * fan-out, which is now an interruptible walk over a frozen roster that can span
 * several invocations and several minutes.
 *
 * Every decision this screen makes lives in `MarketingBlast.kt` as a pure
 * function, so it is unit-tested rather than driven through Compose.
 */
data class MarketingBlastsUiState(
    // Compose
    val campaignKey: MarketingKey = MarketingKey.Newsletter,
    val title: String = "",
    /**
     * #1587: the values for the fields the campaign's template names. Which fields
     * exist comes from [copy], so there is no free-form token box.
     */
    val fieldValues: Map<String, String> = emptyMap(),
    val copy: BlastCopyPreview? = null,
    val copyLoading: Boolean = true,
    val copyError: String? = null,

    // Audience
    val mode: AudienceMode = AudienceMode.Criteria,
    val criteria: BroadcastCriteria = BroadcastCriteria(),
    val statusesText: String = "",
    val tagsText: String = "",
    /** #1587: accounts are picked by name from the household roster, never typed. `null` roster means not loaded. */
    val kinfolk: List<Kinfolk>? = null,
    val kinfolkError: String? = null,
    val pickedUids: List<String> = emptyList(),
    val accountSearch: String = "",
    val segments: List<AudienceSegment> = emptyList(),
    val segmentsError: String? = null,
    val selectedSegmentId: String? = null,

    // When
    val sendDate: String = "",
    val sendTime: String = "",
    /**
     * #1158: `business_settings.timeZone`. The send time is typed and read on the
     * business's clock; blank until read (and on a failed read) resolves to
     * America/Chicago, the server's default, never the phone's zone.
     */
    val businessTimeZone: String = "",

    // Preview
    val reach: BlastReach? = null,
    val previewing: Boolean = false,
    val previewError: String? = null,

    // Schedule
    val scheduling: Boolean = false,
    val scheduleError: String? = null,
    val notice: String? = null,
    val confirmOpen: Boolean = false,

    // Campaign list. `null` means "not loaded", never "empty": an unloaded list
    // rendered as empty would tell the operator nothing is scheduled when the
    // read is what actually failed.
    val blasts: List<MarketingBlastRow>? = null,
    val blastsError: String? = null,
    val cancellingId: String? = null,
    /** #823. Manual re-read presses while a campaign was still queueing. See [refreshes]. */
    val listRefreshes: Int = 0,
) {
    val explicitUids: List<String> get() = pickedUids
    val pickable: PickableAccounts get() = pickableAccounts(kinfolk.orEmpty())
    /** The fields the operator is asked for: everything the template names that the pipeline does not fill itself. */
    val fieldNames: List<String>
        get() = copy?.fields.orEmpty().filter { it.source != MergeFieldSource.Automatic }.map { it.name }
    val missingFields: List<String>
        get() = copy?.fields.orEmpty().filter { it.source == MergeFieldSource.Missing }.map { it.name }
    val mergeData: Map<String, Any?> get() = fieldValuesToData(fieldValues, fieldNames)
    val zone: ZoneId get() = businessZone(businessTimeZone)
    val fireAtMs: Long? get() = fireAtMsFrom(sendDate, sendTime, zone)
    val audience: BlastAudience? get() = blastAudience(mode, selectedSegmentId, criteria, explicitUids)

    /**
     * The mock's three groups, and #823 is what made the middle one real: a
     * campaign whose fan-out is still walking its roster is neither scheduled
     * nor sent, and filing it under either would put a Cancel button beside
     * something half-delivered or a Sent pill on something still going.
     */
    val sending: List<MarketingBlastRow>
        get() = blasts.orEmpty().filter { it.status == BlastStatus.Sending || it.status == BlastStatus.Cancelling }
    val scheduled: List<MarketingBlastRow> get() = blasts.orEmpty().filter { it.status == BlastStatus.Scheduled }
    val history: List<MarketingBlastRow> get() = blasts.orEmpty().filter {
        it.status == BlastStatus.Sent || it.status == BlastStatus.Cancelled || it.status == BlastStatus.Failed
    }
    /**
     * How many times the operator has pressed the campaign list's manual re-read
     * while something was still queueing (#823).
     *
     * It changes the copy, and that is its whole job: PR #819's ruling is that a
     * tap with no visible consequence reads as a dead button, and the list may
     * well come back with the same numbers because the sweep runs once a minute.
     */
    val refreshes: Int get() = listRefreshes

    fun blocker(nowMs: Long): String? =
        blastBlocker(audience, fireAtMs, nowMs, reach?.reachable, missingFields, reachCheckFailed = previewError != null)
}

/** #1587: how long typing pauses before the email preview is re-read. */
internal const val COPY_DEBOUNCE_MS = 300L

class MarketingBlastsViewModel(private val repo: AuntieRepository) : ViewModel() {

    private val _uiState = MutableStateFlow(MarketingBlastsUiState())
    val uiState: StateFlow<MarketingBlastsUiState> = _uiState.asStateFlow()

    /**
     * #814: the key that makes pressing Schedule twice safe.
     *
     * Minted on the first attempt at a campaign and held for every retry of it,
     * the automatic one inside `AuntieRepository.invokeSend` and the operator's
     * own after seeing an error. Both are the SAME submission, and reusing the
     * key is what makes the server hand back the blast the first attempt created
     * instead of queueing a second set of marketing emails to real households.
     *
     * Dropped the moment any part of the campaign changes, which is the case a
     * held key would get WRONG: a stale key would replay the first attempt's
     * campaign and report success for an edit that never left the phone. That
     * is enforced by comparing [campaignSignature] at send time rather than by
     * asking every setter to remember, which is the same discipline
     * `CommunicateViewModel` uses and is what a new setter cannot break.
     */
    private var submissionKey: String? = null
    private var submissionSignature: String? = null

    init {
        loadSegments()
        loadBlasts()
        loadBusinessZone()
        loadKinfolk()
        refreshCopy()
    }
    /** The household roster behind Pick accounts (#1587). A failed read is said, never shown as an empty picker. */
    fun loadKinfolk() {
        viewModelScope.launch {
            repo.getKinfolk().fold(
                onSuccess = { rows -> update { it.copy(kinfolk = rows, kinfolkError = null) } },
                onFailure = { e ->
                    AuntieLog.e("getKinfolk failed", e)
                    update { it.copy(kinfolkError = "Couldn't load the households: ${e.message ?: "unknown error"}") }
                },
            )
        }
    }
    /**
     * Re-reads the copy the operator is about to send (#1587) for the current
     * campaign and field values. The screen calls it after a short pause, so a value
     * typed is one read and not one per keystroke; the previous copy stays up
     * while the next loads, with [MarketingBlastsUiState.copyLoading] set.
     */
    fun refreshCopy() {
        update { it.copy(copyLoading = true) }
        copyJob?.cancel()
        copyJob = viewModelScope.launch {
            val state = _uiState.value
            repo.previewMarketingBlastCopy(state.campaignKey, state.mergeData).fold(
                onSuccess = { copy -> update { it.copy(copy = copy, copyError = null, copyLoading = false) } },
                onFailure = { e ->
                    update {
                        it.copy(
                            copyError = "The email preview failed: ${blastErrorText(e.message ?: "Preview failed")}",
                            copyLoading = false,
                        )
                    }
                },
            )
        }
    }

    private fun loadBusinessZone() {
        viewModelScope.launch {
            repo.getBusinessSettings().onSuccess { s -> update { it.copy(businessTimeZone = s.timeZone) } }
        }
    }

    // ── audience form ────────────────────────────────────────────────────────

    /**
     * A preview describes ONE audience selection. The moment the selection
     * changes the number on screen is about something else, so it is dropped
     * rather than left to be read as current. Every audience setter funnels
     * through here.
     */
    private fun update(block: (MarketingBlastsUiState) -> MarketingBlastsUiState) {
        _uiState.value = block(_uiState.value)
    }

    /**
     * Everything that decides WHAT is sent and WHEN (#814). Deliberately
     * excludes the transient fields (busy flags, notices, errors, the loaded
     * campaign list, the preview) because those change while a send is in
     * flight, and treating that as an edit would mint a new key for the retry
     * and re-arm the duplicate.
     */
    private fun campaignSignature(s: MarketingBlastsUiState): String = listOf(
        s.campaignKey.wire,
        s.title,
        s.mode.name,
        s.criteria.toString(),
        s.statusesText,
        s.tagsText,
        s.pickedUids.joinToString(","),
        s.selectedSegmentId.orEmpty(),
        s.fieldValues.toString(),
        s.sendDate,
        s.sendTime,
    ).joinToString("\u001F") // a separator no typed field can contain

    private fun audienceChanged(block: (MarketingBlastsUiState) -> MarketingBlastsUiState) {
        update { block(it).copy(reach = null, previewError = null) }
    }

    fun setCampaignKey(key: MarketingKey) {
        audienceChanged { it.copy(campaignKey = key) }
        refreshCopy()
    }

    private var copyJob: kotlinx.coroutines.Job? = null
    private var copyDebounce: kotlinx.coroutines.Job? = null
    fun setTitle(text: String) = update { it.copy(title = text) }
    fun setMode(mode: AudienceMode) = audienceChanged { it.copy(mode = mode) }
    fun setSelectedSegment(id: String?) = audienceChanged { it.copy(selectedSegmentId = id) }
    fun toggleAccount(uid: String) = audienceChanged {
        it.copy(pickedUids = if (uid in it.pickedUids) it.pickedUids - uid else it.pickedUids + uid)
    }
    fun setAccountSearch(text: String) = update { it.copy(accountSearch = text) }

    fun setCriteriaKind(kind: SegmentKind) = audienceChanged {
        it.copy(criteria = it.criteria.copy(kind = kind))
    }

    fun setStatusesText(text: String) = audienceChanged {
        it.copy(statusesText = text, criteria = it.criteria.copy(statuses = splitList(text)))
    }

    fun setTagsText(text: String) = audienceChanged {
        it.copy(tagsText = text, criteria = it.criteria.copy(tags = splitList(text)))
    }

    fun setTagMatch(match: TagMatch) = audienceChanged {
        it.copy(criteria = it.criteria.copy(tagMatch = match))
    }

    fun setSendDate(date: String) = update { it.copy(sendDate = date) }
    fun setSendTime(time: String) = update { it.copy(sendTime = time) }

    /** A typed value re-reads the copy after a short pause: one read per pause, not per keystroke. */
    fun setFieldValue(name: String, value: String) {
        update { it.copy(fieldValues = it.fieldValues + (name to value), copyLoading = true) }
        copyDebounce?.cancel()
        copyDebounce = viewModelScope.launch {
            kotlinx.coroutines.delay(COPY_DEBOUNCE_MS)
            refreshCopy()
        }
    }
    fun openConfirm() = update { it.copy(confirmOpen = true, scheduleError = null, notice = null) }
    fun closeConfirm() = update { it.copy(confirmOpen = false) }
    fun clearNotice() = update { it.copy(notice = null) }

    // ── loads ────────────────────────────────────────────────────────────────

    fun loadSegments() {
        viewModelScope.launch {
            repo.listAudienceSegments().fold(
                onSuccess = { update { s -> s.copy(segments = it, segmentsError = null) } },
                onFailure = { e ->
                    // Fail loud but non-blocking: saved segments are an
                    // accelerator, and an inline audience is still schedulable.
                    AuntieLog.e("listAudienceSegments failed", e)
                    update {
                        it.copy(
                            segmentsError = "Saved segments could not be loaded: ${e.message ?: "unknown error"}. " +
                                "You can still build an audience below.",
                        )
                    }
                },
            )
        }
    }

    /**
     * The manual re-read PR #819's ruling asks for, on the one wait this screen
     * has that no request is holding open: the fan-out is on the server, the
     * sweep runs once a minute, and the list only moves when it is asked again.
     *
     * Safe to press repeatedly because it points at a READ.
     */
    fun refreshBlasts() {
        update { it.copy(listRefreshes = it.listRefreshes + 1) }
        loadBlasts()
    }
    fun loadBlasts() {
        viewModelScope.launch {
            repo.listMarketingBlasts().fold(
                onSuccess = { update { s -> s.copy(blasts = it, blastsError = null) } },
                onFailure = { e ->
                    AuntieLog.e("listMarketingBlasts failed", e)
                    update { it.copy(blasts = null, blastsError = blastErrorText(e.message ?: "Could not load campaigns")) }
                },
            )
        }
    }

    // ── preview ──────────────────────────────────────────────────────────────

    fun previewAudience() {
        val state = _uiState.value
        val audience = state.audience ?: return
        if (state.previewing || state.scheduling) return
        update { it.copy(previewing = true, previewError = null) }
        viewModelScope.launch {
            repo.previewMarketingBlastAudience(state.campaignKey, audience).fold(
                onSuccess = { update { s -> s.copy(reach = it, previewing = false) } },
                onFailure = { e ->
                    update {
                        it.copy(
                            reach = null,
                            previewing = false,
                            previewError = blastErrorText(e.message ?: "Could not check this audience"),
                        )
                    }
                },
            )
        }
    }

    // ── schedule ─────────────────────────────────────────────────────────────

    fun schedule(nowMs: Long = System.currentTimeMillis()) {
        val state = _uiState.value
        val audience = state.audience ?: return
        val fireAtMs = state.fireAtMs ?: return
        if (state.scheduling || state.blocker(nowMs) != null) return
        update { it.copy(scheduling = true, scheduleError = null) }
        // #814: one key per campaign, re-minted only when the campaign itself
        // has changed since the key was minted.
        val signature = campaignSignature(state)
        if (submissionKey == null || submissionSignature != signature) {
            submissionKey = mintBlastIdempotencyKey()
            submissionSignature = signature
        }
        val key = submissionKey
        viewModelScope.launch {
            repo.scheduleMarketingBlast(
                key = state.campaignKey,
                fireAtMs = fireAtMs,
                audience = audience,
                data = state.mergeData,
                title = state.title,
                idempotencyKey = key,
            ).fold(
                onSuccess = { result ->
                    submissionKey = null
                    update {
                        it.copy(
                            scheduling = false,
                            confirmOpen = false,
                            reach = null,
                            notice = scheduleNotice(result, fireLabel(fireAtMs, state.zone)),
                        )
                    }
                    loadBlasts()
                },
                onFailure = { e ->
                    update {
                        it.copy(
                            scheduling = false,
                            confirmOpen = false,
                            scheduleError = blastErrorText(e.message ?: "Could not schedule this blast"),
                        )
                    }
                },
            )
        }
    }

    // ── cancel ───────────────────────────────────────────────────────────────

    fun cancel(blastId: String) {
        if (_uiState.value.cancellingId != null) return
        update { it.copy(cancellingId = blastId, blastsError = null, notice = null) }
        viewModelScope.launch {
            repo.cancelMarketingBlast(blastId).fold(
                onSuccess = { result ->
                    // #823: `cancelNotice` refuses to say "Cancelled" for a stop
                    // the server could only ask for, which is the same honesty
                    // the row's own Cancelling status carries.
                    update { it.copy(cancellingId = null, notice = cancelNotice(result)) }
                    loadBlasts()
                },
                onFailure = { e ->
                    update {
                        it.copy(
                            cancellingId = null,
                            blastsError = blastErrorText(e.message ?: "Could not cancel this blast"),
                        )
                    }
                },
            )
        }
    }
}

/** Splits a comma-separated field into trimmed, non-blank entries. Pure. */
internal fun splitList(raw: String): List<String> =
    raw.split(',').map { it.trim() }.filter { it.isNotEmpty() }
