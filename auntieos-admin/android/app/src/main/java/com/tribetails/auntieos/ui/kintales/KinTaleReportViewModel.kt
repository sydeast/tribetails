package com.tribetails.auntieos.ui.kintales

import com.tribetails.auntieos.domain.HouseholdNoticeKeys
import com.tribetails.auntieos.ui.communicate.WritingVoice
import com.tribetails.auntieos.domain.HouseholdNoticePreview
import com.tribetails.auntieos.domain.householdNoticeConfirmLine
import com.tribetails.auntieos.domain.householdNoticeResultLine
import com.tribetails.auntieos.domain.withHouseholdLine
import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.KinTaleCommentsRepository
import com.tribetails.auntieos.media.PhotoLocationTagging
import com.tribetails.auntieos.media.MediaUploadManager
import com.tribetails.auntieos.notifications.VisitNotifier
import com.tribetails.auntieos.util.AuntieLog
import kotlinx.coroutines.Job
import kotlinx.coroutines.delay
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import com.tribetails.auntieos.util.runCatchingCancellable

data class KinTaleUiState(
    val isLoading: Boolean = true,
    val session: KinCareSession? = null,
    val kinList: List<Kin> = emptyList(),
    val kinfolk: Kinfolk? = null,
    val template: KinTaleTemplate = DefaultKinTaleTemplate.template,
    val report: KinCareReport = KinCareReport(),
    val uploadedMedia: List<MediaFile> = emptyList(),
    val gpsRoute: List<GpsPoint> = emptyList(),
    val isUploading: Boolean = false,
    val isSaving: Boolean = false,
    val isSending: Boolean = false,
    val isGenerating: Boolean = false,
    // #2725: which voice the running Ask asked (Auntie or LAINA), so only its
    // button says it is writing. Null while none is running.
    val generatingVoice: WritingVoice? = null,
    // Opener of the last generated draft; fed back as avoid_opening on regenerate.
    val lastOpening: String? = null,
    // #2052: the draft Auntie offered, shown beside the narrative until the
    // Auntie takes it or sets it aside. Never in the narrative on its own.
    val auntieDraft: String? = null,
    // #2725: who wrote [auntieDraft], so its card names her.
    val auntieDraftVoice: WritingVoice = WritingVoice.AUNTIE,
    // #2053: why the last Ask Auntie gave no draft, shown right under the
    // button. It used to go to the page's error banner at the very bottom, so
    // pressing Ask Auntie on an empty tale seemed to do nothing.
    val askError: String? = null,
    // #2052: the Auntie's notes from before she took a draft, while they can
    // still be put back.
    val keptNotes: KeptNotes? = null,
    val saveStatus: SaveStatus = SaveStatus.IDLE,
    val reportLoadFailed: Boolean = false,
    // ── Autosave, as the sitter sees it ──
    // When the last write the SERVER ACCEPTED happened, epoch millis, null until
    // one has. "Draft saved" with no time on it reads the same whether the last
    // write was two seconds or two hours ago, and the sitter is being asked to
    // trust it with work they cannot see.
    val lastSavedAtMillis: Long? = null,
    // Whether the report currently differs from the copy the server holds.
    // Recomputed from the field diff rather than tracked by a flag, so it cannot
    // drift out of agreement with what a save would actually write.
    val hasUnsavedChanges: Boolean = false,
    val error: String? = null,
    val sentSuccessfully: Boolean = false,
    // #1816: the send's confirm, and what the server said before and after.
    val sendConfirmOpen: Boolean = false,
    val sendPreview: HouseholdNoticePreview = HouseholdNoticePreview.Checking,
    /** The message shown once the send lands: what was sent, and who the server told. */
    val sentMessage: String = "",
    // #1631: deleting an unsent draft. [deletedSuccessfully] pops the screen.
    val isDeleting: Boolean = false,
    val deletedSuccessfully: Boolean = false,
    // Phase 14: admin-authored KINTALE form_schemas (appliesTo == KINTALE), DISTINCT
    // from the template-driven fieldResponses. Answers live on report.formValues.
    val kinTaleSchemas: List<FormSchema> = emptyList(),
    val schemaError: String? = null,
    // ── KinTale comment thread (SENT report, spec 11 item 6.2) ──
    val comments: KinTaleCommentsRepository.CommentsState = KinTaleCommentsRepository.CommentsState.Loading,
    val commentDraft: String = "",
    /** #2932: the writing voice the comment being written teaches. */
    val commentTrains: com.tribetails.auntieos.ui.communicate.TrainsChoice = com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE,
    /** #2932: the writing voice this KinTale teaches when it is sent. */
    val sendTrains: com.tribetails.auntieos.ui.communicate.TrainsChoice = com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE,
    val replyTargetId: String? = null,
    val isPostingComment: Boolean = false,
    val commentError: String? = null,
    // ── View-as-kinfolk preview + share link (spec: kintale.viewAsKinfolk) ──
    // viewAsKinfolk toggles the read-only kinfolk-facing preview of this report.
    // shareUrl holds the minted createShareLink URL once requested; isSharing /
    // shareError drive the loading + fail-loud states for that action.
    val viewAsKinfolk: Boolean = false,
    val isSharing: Boolean = false,
    val shareUrl: String? = null,
    val shareError: String? = null,
    // #2863: is an Auntie signed in? Null until the role is read, and after a
    // read that failed.
    val signedInAsAuntie: Boolean? = null,
    // Who is signed in, for who may change a sent tale. Null until read.
    val signedInUid: String? = null,
) {
    /**
     * A sent tale's text is changed by the owner or by whoever made it, as
     * `mytribe/firestore.rules` holds it on `kin_care_reports`. An Auntie on a
     * sent tale someone else made is not offered Save changes. A draft is open
     * to every staff sign-in: a visit's one draft is finished by whoever writes
     * that visit's KinTale (#2040). Same answer as admin web's `canEditKinTale`.
     */
    val canSaveSentChanges: Boolean get() = canEditKinTale(report, signedInAsAuntie, signedInUid)

    /**
     * #2863: Ask Auntie is the owner's generator and refuses an Auntie, so
     * she is not offered it, as admin web (KinTaleCompose `canAskAuntie`) does.
     * Nothing is offered while the role is unknown.
     */
    val canAskAuntie: Boolean get() = signedInAsAuntie == false

    // ── Draft validation (#552), the same rules the React composer enforces ──
    //
    // DERIVED, never stored. A stored copy of "is the headline legal" is a second
    // answer that can disagree with the headline, and the field it describes
    // changes on every keystroke. Computing it off [report] means the screen and
    // the send guard cannot read different verdicts.
    //
    // `auntieos-admin/src/lib/kinTaleDraftSchema.ts` is the other half of this;
    // [kinTaleTitleError] / [kinTaleBodyError] carry the port note.

    /** The headline's problem, or null. Shown under the field, not on send. */
    val titleError: String? get() = kinTaleTitleError(report.title)

    /** The body's problem, or null. */
    val bodyError: String? get() = kinTaleBodyError(report.bodyCopy)

    /** The first field problem anywhere in the draft, or null when it is clean. */
    val validationError: String? get() = titleError ?: bodyError

    /**
     * Why this draft cannot be SENT (as opposed to saved), or null.
     *
     * A draft with a rule broken in it is still a draft, and saving it has to keep
     * working. Only the outward-facing action is gated.
     */
    val sendBlocker: String? get() = validationError ?: kinTaleSendBlocker(report.sessionId)
}

enum class SaveStatus { IDLE, SAVED, ERROR }

class KinTaleReportViewModel(
    private val repository: AuntieRepository = AuntieOSApp.instance.repository,
    // W4-3: the visit being written up, the KinTale itself and its share link
    // are KinCare domain. [repository] still serves this screen's template,
    // media, form-schema and AI-generation reads.
    private val kinCareRepository: KinCareRepository = AuntieOSApp.instance.kinCareRepository,
    private val mediaUploader: MediaUploadManager = AuntieOSApp.instance.mediaUploadManager,
    private val notifier: VisitNotifier = AuntieOSApp.instance.visitNotifier,
    private val commentsRepo: KinTaleCommentsRepository = KinTaleCommentsRepository(),
    /** Injected so the saved-at stamp is assertable rather than wall-clock luck. */
    private val now: () -> Long = System::currentTimeMillis,
) : ViewModel() {

    companion object {
        /**
         * How long the sitter must stop typing before the draft saves itself.
         *
         * Three seconds is chosen against the two neighbours it has to sit
         * between. Shorter and an ordinary mid-sentence think-pause becomes a
         * write, on a screen whose users are outdoors on phone data. Longer and
         * the window of work a dropped session can lose stops feeling like
         * "the last thing I typed".
         *
         * It is a FLOOR on how often typing alone can write, not a period: the
         * timer is reset by every keystroke and cancelled by every blur, so a
         * sitter typing steadily for a minute produces one write at the end of
         * it, not twenty.
         */
        const val AUTOSAVE_DEBOUNCE_MS = 3_000L
    }

    private val _uiState = MutableStateFlow(KinTaleUiState())
    val uiState: StateFlow<KinTaleUiState> = _uiState.asStateFlow()

    /** Tracks the active comment-stream collection so a re-load doesn't double-subscribe. */
    private var commentsJob: Job? = null
    private var commentsTaleId: String? = null

    /**
     * The KinTale exactly as Firestore handed it over, and the only thing a save is
     * allowed to diff against.
     *
     * NULL UNTIL THE REPORT IS KNOWN TO EXIST ON THE SERVER, which is the whole of
     * the second fix. A new draft has no baseline because it has no document yet;
     * [persistDraft] creates one on first content. A RESUMED draft whose read
     * FAILED also has no baseline, and there [persistDraft] refuses - see
     * [reportExistsOnServer] for why those two cases must not be confused.
     *
     * It advances only after a write the server accepted, and only to the snapshot
     * that write actually carried, so a keystroke typed while a save was in flight
     * is not marked saved by it.
     */
    private var reportBaseline: KinCareReport? = null

    /**
     * Whether the report being edited is known to exist in Firestore.
     *
     * `null` = a genuinely new draft: nothing to read, nothing to lose, create on
     * first content. `false` = a resume whose read failed or found nothing: there
     * IS a document (or there was) and we do not have it, so nothing may be written
     * over it. `true` = resumed, baseline held.
     *
     * Two booleans would let "new" and "failed to read" collapse into one another,
     * which is precisely the bug: `getOrNull() ?: scaffoldReport(...)` made a failed
     * read indistinguishable from a fresh start, and the first keystroke then
     * persisted a blank scaffold over a half-written KinTale.
     */
    private var reportExistsOnServer: Boolean? = null

    /**
     * #2050: the new tale exactly as it was started, template default message
     * included. While the report still equals it, the Auntie has added nothing,
     * so there is nothing of hers to save: opening the composer and leaving
     * must not leave a draft behind (a draft is not created until the first
     * content change). Null once a draft exists, and for a reopened one.
     */
    private var startedAs: KinCareReport? = null

    /** #2050: true while a new tale still holds only what it was started with. */
    private fun isUntouchedNewTale(report: KinCareReport): Boolean =
        reportBaseline == null && reportExistsOnServer == null && startedAs != null && report == startedAs

    /** The arguments of the last [load], so [retryLoad] can repeat it exactly. */
    private var loadedSessionId: String? = null
    private var loadedReportId: String? = null

    /**
     * The pending autosave, if the sitter is mid-burst. Exactly one may exist.
     *
     * THE AUTOSAVE IS A TIMER IN FRONT OF [persistDraft], NOT A SECOND WRITE PATH.
     * This screen already persisted on blur, on section change, on every toggle and
     * mood pick, on media add/remove, on Back and on Save Draft. Adding an
     * independent writer would have given one edit two ways to reach Firestore and
     * made them race; instead every trigger funnels through [persistDraft], and
     * [persistDraft] cancels whatever timer is outstanding. One edit, one write.
     */
    private var autosaveJob: Job? = null

    /**
     * Schedule a save for [AUTOSAVE_DEBOUNCE_MS] after the last keystroke.
     *
     * Called only by the TEXT paths. Toggles, mood picks and media already persist
     * immediately, and putting them on a delay would be a downgrade.
     */
    private fun scheduleAutosave() {
        // A KinTale we failed to read is not saveable at all, and a timer ticking
        // over its blank scaffold is the continuous version of that bug.
        if (reportExistsOnServer == false) return
        // #1940: a sent tale saves only when the operator says so.
        if (_uiState.value.report.isSentReport()) return
        autosaveJob?.cancel()
        autosaveJob = viewModelScope.launch {
            delay(AUTOSAVE_DEBOUNCE_MS)
            // Cleared BEFORE the call, so persistDraft's own cancel cannot cancel
            // the coroutine it is currently running inside.
            autosaveJob = null
            persistDraft()
        }
    }

    /**
     * Recompute whether the draft differs from the copy the server holds.
     *
     * Derived from the same field diff a save would send rather than tracked by a
     * dirty flag, so the marker the sitter reads cannot drift from what is actually
     * pending: retyping a word to the value it already had leaves nothing unsaved,
     * and it says so.
     */
    private fun syncUnsavedMarker() {
        val state = _uiState.value
        val baseline = reportBaseline
        val dirty = when {
            reportExistsOnServer == false -> false // nothing here is savable anyway
            // A new draft with content, not yet created. #2050: the template's
            // default message alone is not a change the Auntie made.
            baseline == null -> hasContent(state.report) && !isUntouchedNewTale(state.report)
            else -> kinCareReportFieldChanges(baseline, state.report).isNotEmpty()
        }
        if (dirty != state.hasUnsavedChanges) {
            _uiState.value = state.copy(hasUnsavedChanges = dirty)
        }
    }

    fun load(sessionId: String, existingReportId: String?) {
        loadedSessionId = sessionId
        loadedReportId = existingReportId
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(
                isLoading = true,
                error = null,
                reportLoadFailed = false,
            )

            val session = kinCareRepository.getKinCareSession(sessionId).getOrNull()

            if (session == null) {
                _uiState.value = _uiState.value.copy(isLoading = false, error = "Session not found")
                return@launch
            }

            val kinfolk = if (session.kinfolkId.isNotBlank()) {
                repository.getKinfolkById(session.kinfolkId).getOrNull()
            } else null

            // Filter to the kin actually in this session if kinIds is populated;
            // fall back to all of the kinfolk's active kin (legacy sessions).
            val kinList = if (session.kinfolkId.isNotBlank()) {
                val all = repository.getKin(session.kinfolkId).getOrDefault(emptyList())
                if (session.kinIds.isNotEmpty()) {
                    // #2538: a Kin stored under its card id is found by it too. Its row
                    // keeps the stored id, so answers and moods kept under it attach.
                    val known = all.map { it.id }.toSet()
                    val links = if (session.kinIds.all { it in known }) emptyMap()
                        else repository.getCardLinks(session.kinfolkId).getOrDefault(emptyMap())
                    val lookup = com.tribetails.auntieos.domain.kinByEitherId(all, { it.id }, links)
                    com.tribetails.auntieos.domain.kinForDocument(session.kinIds, lookup) { it.id }
                        .mapIndexedNotNull { i, k -> k?.let { if (it.id == session.kinIds[i]) it else it.copy(id = session.kinIds[i]) } }
                } else all
            } else emptyList()

            // Resolve the template - service-specific match in Firestore, falling back to the built-in default
            val template = repository.getActiveTemplateForService(session.serviceType).getOrNull()
                ?: DefaultKinTaleTemplate.template

            // Resume an existing draft if a reportId was passed; otherwise scaffold IN-MEMORY only.
            // Draft is NOT persisted to Firestore until the first content change (Auntie's Q3).
            //
            // A FAILED RESUME-READ IS NOT A NEW DRAFT, and conflating the two was the
            // worse of this screen's two data-loss bugs. This used to read
            // `getKinCareReport(id).getOrNull() ?: scaffoldReport(session, template)`,
            // so a transient read failure - offline on a driveway, a permission blip,
            // a timeout - fell through to a BLANK scaffold carrying the same session
            // prefill. The screen rendered an empty editor over a real report, and the
            // first content change persisted it. A sitter's half-written KinTale was
            // replaced by an empty one, silently, with nothing raised anywhere.
            //
            // A read that FAILED and a read that found NOTHING are both refusals: an
            // id was passed, so a document is expected, and we do not have it. Neither
            // is saveable, and the screen offers a retry instead of an editor.
            val report: KinCareReport
            if (existingReportId != null) {
                val read = kinCareRepository.getKinCareReport(existingReportId)
                val resumed = read.getOrNull()
                if (resumed == null) {
                    reportBaseline = null
                    reportExistsOnServer = false
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        session = session,
                        kinfolk = kinfolk,
                        kinList = kinList,
                        template = template,
                        reportLoadFailed = true,
                        error = read.exceptionOrNull()
                            ?.let { "Couldn't open this KinTale: ${it.message ?: "unknown error"}" }
                            ?: "Couldn't open this KinTale: it is no longer in the KinTale log.",
                    )
                    return@launch
                }
                report = resumed
                reportBaseline = resumed
                reportExistsOnServer = true
            } else {
                // #2040: "Send the KinTale" names only the visit. A visit that
                // already has a saved draft reopens it; a blank scaffold here is
                // how a second draft for one visit got written. A lookup that
                // FAILED is not "no draft": it gets the same refusal as a failed
                // resume above, so nothing typed can become that second draft.
                val lookup = kinCareRepository.getReportsForVisit(sessionId)
                val visitReports = lookup.getOrNull()
                if (visitReports == null) {
                    reportBaseline = null
                    reportExistsOnServer = false
                    _uiState.value = _uiState.value.copy(
                        isLoading = false,
                        session = session,
                        kinfolk = kinfolk,
                        kinList = kinList,
                        template = template,
                        reportLoadFailed = true,
                        error = "Couldn't check this visit for a saved draft: " +
                            (lookup.exceptionOrNull()?.message ?: "unknown error"),
                    )
                    return@launch
                }
                val saved = newestSavedDraft(visitReports, sessionId)
                if (saved != null) {
                    report = saved
                    reportBaseline = saved
                    reportExistsOnServer = true
                } else {
                    report = scaffoldReport(session, template)
                    reportBaseline = null
                    reportExistsOnServer = null
                }
            }
            // #2050: only a tale started here has a starting point to compare to.
            startedAs = report.takeIf { reportBaseline == null && reportExistsOnServer == null }

            // Hydrate uploaded media (only meaningful for resumed drafts)
            val media = if (report.id.isNotBlank() && report.mediaFileIds.isNotEmpty()) {
                repository.getMediaFiles(sessionId, MediaEntityType.VISIT_LOG)
                    .getOrDefault(emptyList())
                    .filter { it.id in report.mediaFileIds }
            } else emptyList()

            // Phase 14: load KINTALE-placed form_schemas. Fail-loud via schemaError.
            val schemas = runCatchingCancellable {
                val summaries = repository.listFormSchemas().getOrThrow()
                appliesToSchemaIds(summaries, "KINTALE").mapNotNull { repository.getFormSchema(it).getOrThrow() }
            }

            // #2863: the role decides whether Ask Auntie is drawn. A failed
            // read leaves it unknown, and nothing is offered.
            val signedInAsAuntie = runCatchingCancellable { repository.isCurrentUserAuntie().getOrThrow() }.getOrNull()
            val signedInUid = runCatchingCancellable { repository.currentUid() }.getOrNull()

            _uiState.value = _uiState.value.copy(
                isLoading = false,
                session = session,
                kinfolk = kinfolk,
                kinList = kinList,
                // #2058: a sent tale is shown against its own copy of the care
                // tasks, never the template as it stands now.
                template = template.forKinTale(report),
                report = report,
                // #2052: notes kept on an earlier sitting can still be put back.
                keptNotes = report.keptNotesOrNull(),
                uploadedMedia = media,
                gpsRoute = session.gpsSummary?.route.orEmpty(),
                kinTaleSchemas = schemas.getOrDefault(emptyList()),
                schemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load custom fields" },
                signedInAsAuntie = signedInAsAuntie,
                signedInUid = signedInUid,
                reportLoadFailed = false,
            )
        }
    }

    /**
     * Re-run the last [load]. Offered by the screen behind the "Couldn't open this
     * KinTale" banner, because a refusal the operator cannot act on is just a
     * dead end - the read that failed was usually transient.
     */
    fun retryLoad() {
        val sessionId = loadedSessionId ?: return
        load(sessionId, loadedReportId)
    }

    /**
     * Phase 14: update one KINTALE custom-field answer.
     *
     * Now autosaved. This used to be in-memory until an explicit save or send,
     * which made a typed custom-field answer the one piece of written work on this
     * screen that a killed process lost outright. A deliberate behavior change.
     */
    fun updateFormValue(key: String, value: String) {
        val current = _uiState.value.report
        _uiState.value = _uiState.value.copy(report = current.copy(formValues = current.formValues + (key to value)))
        syncUnsavedMarker()
        scheduleAutosave()
    }

    /**
     * A new tale for [session], written against [template].
     *
     * #2050: the template's "Default message to kinfolk" opens the message. The
     * template editor has always said "Anything typed here opens the recap's
     * note; Auntie can still change it for each visit", and the note opened
     * empty. It is put in ONCE, here, where a new tale is started: a saved draft
     * is reopened as it was saved, so a message the Auntie changed or emptied
     * is never refilled.
     */
    private fun scaffoldReport(session: KinCareSession, template: KinTaleTemplate): KinCareReport =
        KinCareReport(
            sessionId = session.id,
            kinfolkId = session.kinfolkId,
            kinfolkName = session.kinfolkName,
            kinIds = session.kinIds,
            serviceType = session.serviceType,
            visitDate = session.startTime,
            arrivedAt = session.arrivedAt,
            departedAt = session.departedAt,
            visitRouteId = session.visitRouteId,
            templateId = template.id.takeUnless { it == DefaultKinTaleTemplate.template.id } ?: "",
            bodyCopy = template.defaultMessageForNewTale(),
            status = ReportStatus.DRAFT.name
        )

    // --- Field updates ---
    //
    // Text edits schedule the autosave; the blur / section-change / toggle paths
    // below still persist immediately and cancel that timer. Which trigger wins is
    // simply whichever comes first, and neither writes twice.

    fun updateBodyCopy(text: String) {
        _uiState.value = _uiState.value.copy(
            report = _uiState.value.report.copy(bodyCopy = text),
            askError = null,
        )
        syncUnsavedMarker()
        scheduleAutosave()
    }

    /**
     * Ask Auntie: write a KinTale draft from the Auntie's notes, through the
     * same generator as Communicate.
     *
     * #2052: the draft is OFFERED, in [KinTaleUiState.auntieDraft], and the
     * narrative is not touched. It used to replace the narrative and autosave
     * over it, so the notes were gone from the screen and from the saved draft
     * in one step, and anything the draft made up read as the Auntie's own
     * words. She takes it with [useAuntieDraft] or sets it aside with
     * [dismissAuntieDraft].
     *
     * #2079: the visit and the ticked care tasks go with the notes, so the
     * server writes from this visit's own Kin and nothing else.
     *
     * Asking again passes the last opener as avoid_opening so a second draft
     * opens differently, and works from her notes ([notesForAuntie]), never
     * from a draft she took. Failures are said plainly via state.error.
     */
    fun generateDraft(useFunction: Boolean = true, voice: WritingVoice = WritingVoice.AUNTIE) {
        val state = _uiState.value
        // #2725: one Ask at a time, Auntie's or LAINA's.
        if (state.isGenerating) return
        val notes = notesForAuntie(state.report.bodyCopy, state.keptNotes).trim()
        if (notes.isEmpty()) {
            _uiState.value = state.copy(askError = AskAuntieCopy.needsNotes(voice))
            return
        }
        val recipient = state.kinfolk?.displayName.orEmpty()
        if (recipient.isBlank()) {
            _uiState.value = state.copy(askError = AskAuntieCopy.NO_KINFOLK)
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isGenerating = true, generatingVoice = voice, askError = null)
            repository.generate(
                GenerateRequest(
                    communication_type = "visit_report",
                    recipient = recipient,
                    // The linked household is already resolved here, so send its
                    // id and let the server read that doc directly. Without it
                    // the server re-derives the household from the display name
                    // by a case-folded startsWith scan, and a second household
                    // with the same first name gets the wrong household read
                    // into a tale that goes out under this one's name.
                    kinfolk_id = state.kinfolk?.id?.ifBlank { null },
                    raw_notes = notes,
                    tone_hint = "",
                    max_length = "",
                    avoid_opening = state.lastOpening,
                    session_id = (state.session?.id ?: state.report.sessionId).ifBlank { null },
                    care_tasks = tickedCareTasks(
                        template = state.template,
                        session = state.session,
                        kinList = state.kinList,
                        kinfolk = state.kinfolk,
                        responses = state.report.fieldResponses,
                    ),
                    // #2067: the tale is its own draft, kept only by Save draft.
                    keep_in_drafts = false,
                    // #2725: LAINA's name when she is asked; left out for Auntie.
                    voice = voice.requestValue,
                ),
                useFunction = useFunction,
            ).onSuccess { result ->
                val copy = result.generatedCopy
                val opener = copy.trim().takeWhile { !it.isWhitespace() }.ifBlank { null }
                _uiState.value = _uiState.value.copy(
                    isGenerating = false,
                    generatingVoice = null,
                    auntieDraft = copy,
                    auntieDraftVoice = voice,
                    lastOpening = opener,
                    askError = null,
                )
            }.onFailure { e ->
                AuntieLog.e("KinTale generate-draft failed", e)
                _uiState.value = _uiState.value.copy(
                    isGenerating = false,
                    generatingVoice = null,
                    askError = AskAuntieCopy.forFailure(e),
                )
            }
        }
    }
    /**
     * #2052: take the draft Auntie offered. The notes it replaces are kept so
     * [restoreNotes] can put them back; notes already kept stay the notes, so
     * taking a second draft over the first never makes the first "her notes".
     */
    fun useAuntieDraft() {
        val state = _uiState.value
        val offered = state.auntieDraft ?: return
        val notes = notesForAuntie(state.report.bodyCopy, state.keptNotes)
        // The notes go onto the tale with the draft that replaces them, so the
        // one save carries both. A tale already sent keeps them on this screen
        // only: a sent tale never carries working notes.
        val sent = state.report.isSentReport()
        _uiState.value = state.copy(
            keptNotes = KeptNotes(notes = notes, draftBody = offered),
            report = state.report.copy(
                bodyCopy = offered,
                keptNotes = if (sent) "" else notes,
                keptNotesDraft = if (sent) "" else offered,
            ),
            auntieDraft = null,
        )
        syncUnsavedMarker()
        persistDraft()
    }
    /** #2052: set the offered draft aside. The narrative is as the Auntie typed it. */
    fun dismissAuntieDraft() {
        _uiState.value = _uiState.value.copy(auntieDraft = null)
    }
    /** #2052: put the Auntie's own notes back where the draft is. */
    fun restoreNotes() {
        val state = _uiState.value
        val kept = state.keptNotes ?: return
        _uiState.value = state.copy(
            report = state.report.copy(bodyCopy = kept.notes, keptNotes = "", keptNotesDraft = ""),
            keptNotes = null,
        )
        syncUnsavedMarker()
        persistDraft()
    }
    /** Update the cover headline; autosaved on the typing pause, and on blur. */
    fun updateTitle(text: String) {
        _uiState.value = _uiState.value.copy(
            report = _uiState.value.report.copy(title = text)
        )
        syncUnsavedMarker()
        scheduleAutosave()
    }

    fun setBoolField(fieldKey: String, kinId: String, value: Boolean) {
        mutateField(fieldKey, kinId) { it.copy(boolValue = value) }
        persistDraft() // toggle = section change
    }

    fun setIntField(fieldKey: String, kinId: String, value: Int) {
        mutateField(fieldKey, kinId) { it.copy(intValue = value) }
        persistDraft()
    }

    fun setStringField(fieldKey: String, kinId: String, value: String) {
        mutateField(fieldKey, kinId) { it.copy(stringValue = value) }
        // Free text: the typing pause, or the blur, whichever comes first. Never
        // every keystroke.
        scheduleAutosave()
    }

    /** Set a checklist item response (true/false) for a given scope. kinId blank for PER_VISIT. */
    fun setChecklistResponse(itemKey: String, kinId: String, checked: Boolean) {
        mutateField(itemKey, kinId) { it.copy(boolValue = checked) }
        persistDraft()
    }

    /** Set the mood selection for a given kin. */
    fun setMoodForKin(kinId: String, moodKey: String) {
        val current = _uiState.value.report
        val updated = current.petMoodSelections.toMutableMap().apply { put(kinId, moodKey) }
        _uiState.value = _uiState.value.copy(report = current.copy(petMoodSelections = updated))
        persistDraft()
    }

    private fun mutateField(fieldKey: String, kinId: String, transform: (FieldResponse) -> FieldResponse) {
        val current = _uiState.value.report
        val key = responseKey(fieldKey, kinId)
        val existing = current.fieldResponses[key] ?: FieldResponse(fieldKey = fieldKey, kinId = kinId)
        val updated = current.fieldResponses.toMutableMap().apply {
            put(key, transform(existing))
        }
        _uiState.value = _uiState.value.copy(report = current.copy(fieldResponses = updated))
        syncUnsavedMarker()
    }

    fun responseFor(fieldKey: String, kinId: String): FieldResponse =
        _uiState.value.report.fieldResponses[responseKey(fieldKey, kinId)]
            ?: FieldResponse(fieldKey = fieldKey, kinId = kinId)

    private fun responseKey(fieldKey: String, kinId: String): String =
        if (kinId.isBlank()) fieldKey else "$kinId|$fieldKey"

    /**
     * Persist the draft: create the Firestore record on the first content change,
     * and thereafter write only the fields that CHANGED since the copy the server
     * handed over.
     *
     * WHY A DIFF. `updateKinCareReport` used to take the whole [KinCareReport] under
     * `SetOptions.merge()`, which protects fields outside the written map and does
     * nothing about stale fields inside it - so every blur wrote all 30 modelled
     * fields back at the values this client last loaded. `kin_care_reports` has four
     * writers, three of them not this screen, so that reverted send state and orphan
     * triage decisions made while a draft sat open. `KinCareReportDiff.kt` holds the
     * field map and the reasoning; #312, #315, #327 and #332 are the same fix on
     * five sibling documents.
     *
     * REFUSED OUTRIGHT when the report was supposed to be read and was not
     * ([reportExistsOnServer] false). That is not a save that can be retried into
     * correctness - the local model is a blank scaffold, and writing it is the data
     * loss. The screen surfaces the banner and a retry instead.
     *
     * NOTHING CHANGED MEANS NOTHING IS WRITTEN, not even the stamp. Blur fires
     * whether or not the operator typed anything, so this is the common case, not
     * the corner one - and `updatedAt` is what the operator reads as "my work is
     * safe as of then".
     *
     * #1940: A SENT KINTALE IS NEVER WRITTEN FROM HERE. Every automatic trigger
     * (blur, a toggle, a mood pick, media, Back) lands in this function, and on a
     * sent tale each write reaches the household's copy at once and can send them
     * the "added to a KinTale" notice. Those edits wait as unsaved changes until
     * the operator presses Save changes ([saveChanges]).
     */
    fun persistDraft(asked: Boolean = false) {
        // Every trigger funnels through here, so an immediate persist retires the
        // pending timer rather than letting it write the same edit a second time.
        // The autosave coroutine clears this reference before calling in, so this
        // never cancels the coroutine it is running inside.
        autosaveJob?.cancel()
        autosaveJob = null
        if (_uiState.value.report.isSentReport()) {
            syncUnsavedMarker()
            return
        }
        writeChanges(asked)
    }

    /**
     * #1940: the one writer of a SENT KinTale, behind its Save changes button. The
     * write is the same field diff a draft save sends: never `status`, never
     * `sentAt`, so nothing is sent again; `onKinTaleUpdate` alone decides whether
     * the household hears about it. On a draft it is an ordinary save.
     */
    fun saveChanges() {
        autosaveJob?.cancel()
        autosaveJob = null
        if (!_uiState.value.canSaveSentChanges) return
        writeChanges(asked = true)
    }

    /**
     * [asked] is true when the Auntie pressed a save button herself. #2050: a
     * new tale holding only its template's default message is saved then, and
     * only then; Back, blur and the autosave leave no draft behind for it.
     */
    private fun writeChanges(asked: Boolean) {
        val report = _uiState.value.report
        if (reportExistsOnServer == false) {
            // A blank scaffold standing in for a KinTale we failed to read. Writing
            // it is the loss; refusing is the fix.
            _uiState.value = _uiState.value.copy(
                saveStatus = SaveStatus.ERROR,
                error = "This KinTale never opened, so it can't be saved. Tap Retry to load it.",
            )
            return
        }
        if (!hasContent(report)) return // nothing to save yet - keep the ghost out of Firestore
        // #2050: nor a tale that holds only its template's default message,
        // unless she asked. Send has its own save and is not held back by this.
        if (!asked && isUntouchedNewTale(report)) return

        val baseline = reportBaseline
        if (baseline != null) {
            // The snapshot this write carries. The baseline advances to THIS, not to
            // whatever the report holds when the write returns, so a keystroke typed
            // while the save was in flight is not marked saved by it.
            val snapshot = report
            val changes = kinCareReportFieldChanges(baseline, snapshot)
            if (changes.isEmpty()) {
                // Nothing to send. The saved-at stamp does NOT move: it says when
                // the server last took something, and a no-op save took nothing.
                _uiState.value = _uiState.value.copy(saveStatus = SaveStatus.SAVED, hasUnsavedChanges = false)
                return
            }
            viewModelScope.launch {
                _uiState.value = _uiState.value.copy(isSaving = true)
                kinCareRepository.updateKinCareReportFields(snapshot.id, changes).fold(
                    onSuccess = {
                        reportBaseline = snapshot
                        _uiState.value = _uiState.value.copy(
                            isSaving = false,
                            saveStatus = SaveStatus.SAVED,
                            lastSavedAtMillis = now(),
                        )
                        // Against the ADVANCED baseline, so anything typed while
                        // this write was in flight is still correctly unsaved.
                        syncUnsavedMarker()
                    },
                    onFailure = { e ->
                        AuntieLog.e("KinTale draft save failed", e)
                        _uiState.value = _uiState.value.copy(
                            isSaving = false,
                            saveStatus = SaveStatus.ERROR,
                            error = "Couldn't save: ${e.message}",
                        )
                    },
                )
            }
            return
        }

        // No baseline and no failed read: a brand-new draft reaching Firestore for
        // the first time. The created report becomes the baseline, so the very next
        // save diffs against it instead of re-sending everything just written.
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isSaving = true)
            val snapshot = _uiState.value.report
            kinCareRepository.createKinCareReport(snapshot).fold(
                onSuccess = { newId ->
                    reportBaseline = snapshot.copy(id = newId)
                    reportExistsOnServer = true
                    _uiState.value = _uiState.value.copy(
                        report = _uiState.value.report.copy(id = newId),
                        isSaving = false,
                        saveStatus = SaveStatus.SAVED,
                        lastSavedAtMillis = now(),
                    )
                    syncUnsavedMarker()
                },
                onFailure = { e ->
                    // No id was minted, so the retry must be another CREATE rather
                    // than a patch of a document that does not exist. Leaving the
                    // baseline null is what keeps that true.
                    AuntieLog.e("KinTale draft create failed", e)
                    _uiState.value = _uiState.value.copy(
                        isSaving = false,
                        saveStatus = SaveStatus.ERROR,
                        error = "Couldn't save: ${e.message}",
                    )
                },
            )
        }
    }

    private fun hasContent(report: KinCareReport): Boolean = report.hasKinTaleContent()

    fun addMedia(context: Context, uri: Uri) {
        val sessionId = _uiState.value.session?.id ?: return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isUploading = true)
            // ISSUE #519: stamp where the visit was, but only if the operator
            // asked for it. Resolved BEFORE the upload so a slow settings or
            // breadcrumb read cannot leave a half-tagged record, and failing
            // soft: a photo that cannot be located is still worth uploading, so
            // an unreadable setting or an empty trail stamps nothing rather than
            // refusing the attachment.
            val photoLocation = runCatchingCancellable {
                val settings = repository.getBusinessSettings().getOrNull() ?: return@runCatchingCancellable null
                if (!settings.enableGPSTrackingForAllVisits || !settings.enablePhotoLocationTagging) {
                    return@runCatchingCancellable null
                }
                val crumbs = kinCareRepository.getBreadcrumbs(sessionId).getOrNull().orEmpty()
                PhotoLocationTagging.locationFor(settings, PhotoLocationTagging.latestPing(crumbs))
            }.getOrNull()
            mediaUploader.uploadMedia(
                uri = uri,
                entityId = sessionId,
                entityType = MediaEntityType.VISIT_LOG,
                description = "KinTale media",
                tags = listOf("kintale"),
                location = photoLocation
            ).fold(
                onSuccess = { media ->
                    val newIds = _uiState.value.report.mediaFileIds + media.id
                    val updated = _uiState.value.report.copy(mediaFileIds = newIds)
                    _uiState.value = _uiState.value.copy(
                        isUploading = false,
                        uploadedMedia = _uiState.value.uploadedMedia + media,
                        report = updated
                    )
                    persistDraft() // media is one of the protected fields
                },
                onFailure = { e ->
                    AuntieLog.e("KinTale media upload failed", e)
                    _uiState.value = _uiState.value.copy(
                        isUploading = false,
                        error = "Upload failed: ${e.message}"
                    )
                }
            )
        }
    }

    fun removeMedia(mediaId: String) {
        val report = _uiState.value.report
        val updated = report.copy(mediaFileIds = report.mediaFileIds.filter { it != mediaId })
        _uiState.value = _uiState.value.copy(
            report = updated,
            uploadedMedia = _uiState.value.uploadedMedia.filter { it.id != mediaId }
        )
        persistDraft()
    }

    /**
     * #1631: delete this unsent draft through the server, which refuses a sent
     * one. Nothing local is written first: an edit made since the last save is
     * thrown away with the draft, which is what the confirm says.
     */
    fun deleteDraft() {
        val state = _uiState.value
        if (state.isDeleting || state.isSending) return
        val report = state.report
        if (!report.canDeleteAsDraft()) {
            _uiState.value = state.copy(error = "Only a saved, unsent draft can be deleted.")
            return
        }
        // A pending autosave would write the draft back after the delete.
        autosaveJob?.cancel()
        autosaveJob = null
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isDeleting = true, error = null)
            kinCareRepository.deleteKinTaleReportDraft(report.id)
                .onSuccess {
                    // Nothing may write the deleted doc back: persistDraft and the
                    // autosave both refuse once the doc is known not to be there.
                    reportBaseline = null
                    reportExistsOnServer = false
                    _uiState.value = _uiState.value.copy(isDeleting = false, deletedSuccessfully = true)
                }
                .onFailure { e ->
                    _uiState.value = _uiState.value.copy(
                        isDeleting = false,
                        error = e.message ?: "Delete failed",
                    )
                }
        }
    }

    /** #1816: an Auntie's lines never send her to Settings. False until read, and on any failure. */
    private var auntieSignedIn = false

    /**
     * #1816: Send asks first, and the question says who the household notice
     * will reach, from the server (`previewVisitNotification`, kintale.published).
     * The old send went straight out and then said "Kinfolk will hear from you
     * soon" whether or not anyone could.
     */
    fun requestSend() {
        val state = _uiState.value
        if (state.isSending || state.report.isSentReport()) return
        _uiState.value = state.copy(sendConfirmOpen = true, sendPreview = HouseholdNoticePreview.Checking)
        val familyId = state.session?.kinfolkId.orEmpty()
        viewModelScope.launch {
            auntieSignedIn = repository.isCurrentUserOwner().map { !it }.getOrDefault(false)
            val preview = if (familyId.isBlank()) {
                HouseholdNoticePreview.Unknown
            } else {
                notifier.previewHousehold(familyId, HouseholdNoticeKeys.KINTALE)
                    .getOrElse { HouseholdNoticePreview.Unknown }
            }
            if (_uiState.value.sendConfirmOpen) _uiState.value = _uiState.value.copy(sendPreview = preview)
        }
    }

    fun cancelSendConfirm() {
        _uiState.value = _uiState.value.copy(sendConfirmOpen = false)
    }

    /** The confirm's line about the household, or null to say nothing. */
    fun sendConfirmLine(state: KinTaleUiState = _uiState.value): String? =
        householdNoticeConfirmLine(state.sendPreview, state.session?.kinfolkName.orEmpty(), auntieSignedIn)

    fun send() {
        _uiState.value = _uiState.value.copy(sendConfirmOpen = false)
        val state = _uiState.value
        val report = state.report
        val session = state.session ?: return
        // #1940: a sent tale is never sent again. A second send would notify the
        // household a second time and count the visit's KinTales twice. The
        // screen offers no Send on one; this is the guard behind that.
        if (report.isSentReport()) {
            _uiState.value = state.copy(error = "This KinTale has already been sent. Save your changes instead.")
            return
        }
        val kinfolk = state.kinfolk ?: run {
            _uiState.value = _uiState.value.copy(error = "Cannot send: recipient contact not found.")
            return
        }

        if (reportExistsOnServer == false) {
            _uiState.value = _uiState.value.copy(
                error = "This KinTale never opened, so it can't be sent. Tap Retry to load it.",
            )
            return
        }

        if (!hasContent(report)) {
            _uiState.value = _uiState.value.copy(error = "Nothing to send yet - fill in some details.")
            return
        }

        // #552: the draft rules gate the OUTWARD action, not the save. The screen
        // already disables Send while [KinTaleUiState.sendBlocker] is non-null, so
        // this is the guard behind the disabled control rather than the only one:
        // a send arriving any other way (a stale recomposition, a later caller)
        // still has to pass the same rule the operator was shown.
        state.sendBlocker?.let { blocker ->
            _uiState.value = _uiState.value.copy(error = blocker)
            return
        }

        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isSending = true)
            // Persist the latest state first (creating the record if this is its
            // first write), as the same field-level diff an ordinary save uses.
            //
            // A REJECTED PRE-SEND SAVE NOW ABORTS THE SEND. This used to be
            // `.getOrNull()` on both branches, so a write the server refused was
            // discarded and the notification went out anyway - announcing to the
            // kinfolk a KinTale whose content the server never took. The auntie saw
            // "sent" and the tale that arrived was the previous revision.
            val baseline = reportBaseline
            val preSave: Result<Unit> = if (baseline == null) {
                kinCareRepository.createKinCareReport(report).map { newId ->
                    reportBaseline = report.copy(id = newId)
                    reportExistsOnServer = true
                    _uiState.value = _uiState.value.copy(report = _uiState.value.report.copy(id = newId))
                }
            } else {
                val changes = kinCareReportFieldChanges(baseline, report)
                if (changes.isEmpty()) {
                    Result.success(Unit)
                } else {
                    kinCareRepository.updateKinCareReportFields(report.id, changes)
                        .map { reportBaseline = report }
                }
            }
            preSave.onFailure { e ->
                AuntieLog.e("KinTale pre-send save failed", e)
                _uiState.value = _uiState.value.copy(
                    isSending = false,
                    saveStatus = SaveStatus.ERROR,
                    error = "Couldn't save before sending: ${e.message ?: "unknown error"}",
                )
                return@launch
            }

            val savedReport = _uiState.value.report
            if (savedReport.id.isBlank()) {
                _uiState.value = _uiState.value.copy(isSending = false, error = "Couldn't save before sending.")
                return@launch
            }

            notifier.notify(
                event = VisitNotifier.Event.REPORT_SENT,
                session = session,
                // #832: two KinTales for one visit are two notifications.
                reportId = savedReport.id,
            ).fold(
                onSuccess = { result ->
                    val firstDispatchId = result.dispatchIds.firstOrNull().orEmpty()
                    // #2058: the server marks the tale sent and takes its copy of
                    // the care tasks. A refusal is shown, never read as "sent": a
                    // retry is safe, because the notice is named by the tale (#832)
                    // and the server leaves a tale already sent as it is.
                    kinCareRepository.markReportSent(
                        reportId = savedReport.id,
                        sessionId = session.id,
                        sentVia = "catalog",
                        deliveryReceiptId = firstDispatchId,
                        trainsVoices = state.sendTrains.voices,
                    ).fold(
                        onSuccess = {
                            // #1816: what the server did, never a promise.
                            _uiState.value = _uiState.value.copy(
                                isSending = false,
                                sentSuccessfully = true,
                                sentMessage = withHouseholdLine(
                                    "KinTale sent.",
                                    householdNoticeResultLine(result.notice, session.kinfolkName, auntieSignedIn),
                                ),
                                report = savedReport.copy(
                                    status = ReportStatus.SENT.name,
                                    sentVia = "catalog",
                                )
                            )
                        },
                        onFailure = { e ->
                            AuntieLog.e("KinTale mark-sent failed", e)
                            _uiState.value = _uiState.value.copy(
                                isSending = false,
                                error = "Couldn't finish sending: ${e.message ?: "unknown error"}. Tap Send to try again.",
                            )
                        },
                    )
                },
                onFailure = { e ->
                    AuntieLog.e("KinTale send failed", e)
                    _uiState.value = _uiState.value.copy(
                        isSending = false,
                        error = "Couldn't send: ${e.message}"
                    )
                }
            )
        }
    }

    fun clearError() {
        _uiState.value = _uiState.value.copy(error = null)
    }

    // ── View-as-kinfolk preview + share link ─────────────────────────────────

    /** Toggle the read-only kinfolk-facing preview of this report. */
    fun toggleViewAsKinfolk() {
        _uiState.value = _uiState.value.copy(viewAsKinfolk = !_uiState.value.viewAsKinfolk)
    }

    /** Dismiss a surfaced share-link error banner. */
    fun clearShareError() {
        _uiState.value = _uiState.value.copy(shareError = null)
    }

    /**
     * Mint a kinfolk-facing share link for the current report via the deployed
     * createShareLink callable and stash the resulting URL for display/copy.
     *
     * Fail-loud: an unsaved report (blank id), a missing recipient kinfolkId, or a
     * callable failure sets shareError (banner) and never fabricates a URL. A
     * successful call replaces any prior URL/error.
     */
    fun requestShareLink() {
        val report = _uiState.value.report
        if (report.id.isBlank()) {
            _uiState.value = _uiState.value.copy(shareError = "Save the report before sharing.")
            return
        }
        if (report.kinfolkId.isBlank()) {
            _uiState.value = _uiState.value.copy(shareError = "Could not share: recipient kinfolk is missing.")
            return
        }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isSharing = true, shareError = null)
            // includePhotos passed EXPLICITLY rather than left to the default, so
            // this call site says what it shares instead of inheriting it (#579).
            kinCareRepository.createShareLink(
                reportId = report.id,
                familyId = report.kinfolkId,
                includePhotos = true,
            ).fold(
                onSuccess = { result ->
                    _uiState.value = _uiState.value.copy(
                        isSharing = false,
                        shareUrl = result.shareUrl,
                        shareError = null,
                    )
                },
                onFailure = { e ->
                    AuntieLog.e("KinTale share-link create failed", e)
                    _uiState.value = _uiState.value.copy(
                        isSharing = false,
                        shareError = "Could not create share link: ${e.message}",
                    )
                },
            )
        }
    }

    // ── KinTale comment thread (SENT report, spec 11 item 6.2) ───────────────────

    /**
     * Subscribe to the live comment thread for [taleId]. Idempotent per id, so the
     * screen can call it for the resolved report id without re-subscribing on each
     * recomposition. Fail-loud: the repo emits CommentsState.Error on a listener
     * failure, which the screen banners (no silent emptyList).
     */
    fun observeComments(taleId: String) {
        if (taleId.isBlank() || commentsTaleId == taleId) return
        commentsTaleId = taleId
        commentsJob?.cancel()
        commentsJob = viewModelScope.launch {
            commentsRepo.streamComments(taleId).collect { state ->
                _uiState.value = _uiState.value.copy(comments = state)
            }
        }
    }

    fun updateCommentDraft(text: String) {
        _uiState.value = _uiState.value.copy(
            commentDraft = text,
            commentError = if (_uiState.value.commentError != null) null else _uiState.value.commentError,
        )
    }

    /** #2932: the owner picks which writing voice the comment teaches. */
    fun setCommentTrains(choice: com.tribetails.auntieos.ui.communicate.TrainsChoice) {
        _uiState.value = _uiState.value.copy(commentTrains = choice)
    }

    /** #2932: the owner picks which writing voice this KinTale teaches. */
    fun setSendTrains(choice: com.tribetails.auntieos.ui.communicate.TrainsChoice) {
        _uiState.value = _uiState.value.copy(sendTrains = choice)
    }

    /** Set (or clear) the reply target. Passing null returns to top-level compose. */
    fun setReplyTarget(commentId: String?) {
        _uiState.value = _uiState.value.copy(replyTargetId = commentId)
    }

    /**
     * Post the current draft as an admin comment (top-level or a reply to the active
     * replyTargetId). Fail-loud: a blank body sets commentError and writes nothing; a
     * callable failure surfaces "Could not post: ...". On success the draft + reply
     * target clear; the live stream renders the new row.
     */
    fun postComment(taleId: String, kinfolkId: String) {
        val body = _uiState.value.commentDraft.trim()
        if (body.isBlank()) {
            _uiState.value = _uiState.value.copy(commentError = "Write something first.")
            return
        }
        if (kinfolkId.isBlank()) {
            _uiState.value = _uiState.value.copy(commentError = "Could not post: recipient kinfolk is missing.")
            return
        }
        val parentId = _uiState.value.replyTargetId
        val trains = _uiState.value.commentTrains
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isPostingComment = true, commentError = null)
            commentsRepo.addComment(taleId, kinfolkId, body, parentId, trains.voices).fold(
                onSuccess = {
                    _uiState.value = _uiState.value.copy(
                        isPostingComment = false,
                        commentDraft = "",
                        commentTrains = com.tribetails.auntieos.ui.communicate.DEFAULT_TRAINS_CHOICE,
                        replyTargetId = null,
                        commentError = null,
                    )
                },
                onFailure = { e ->
                    _uiState.value = _uiState.value.copy(
                        isPostingComment = false,
                        commentError = "Could not post: ${e.message}",
                    )
                },
            )
        }
    }
}
/**
 * #2040: the saved draft "Send the KinTale" reopens for this visit, or null when
 * the visit has none and the composer starts a new one.
 *
 * Only a report that is positively a DRAFT, was never sent, and belongs to this
 * visit counts. A visit is meant to hold one draft; if two were ever saved (a
 * phone and a desk, or two tabs), the NEWEST wins: latest `updatedAt`, then
 * `createdAt`, then id. That is the order the desktop console already opens a
 * visit's drafts in (`orderVisitReports`), and the web composer's
 * `savedDraftForVisit` uses the same rule.
 */
internal fun newestSavedDraft(reports: List<KinCareReport>, sessionId: String): KinCareReport? {
    if (sessionId.isBlank()) return null
    return reports
        .filter {
            it.sessionId == sessionId &&
                it.status.trim().uppercase() == ReportStatus.DRAFT.name &&
                it.sentAt.isNullOrBlank()
        }
        .sortedWith(
            compareByDescending<KinCareReport> { it.updatedAt }
                .thenByDescending { it.createdAt }
                .thenByDescending { it.id },
        )
        .firstOrNull()
}
/**
 * Who may change a KinTale's text, as the rules hold it: anyone on staff while
 * it is a draft; once sent, the owner, the test admin, or the Auntie stamped as
 * its `authorId`. Only a sign-in KNOWN to be an Auntie is turned away here; one
 * whose role could not be read is left to the server, as admin web does.
 */
internal fun canEditKinTale(report: KinCareReport, signedInAsAuntie: Boolean?, uid: String?): Boolean {
    if (!report.isSentReport()) return true
    if (signedInAsAuntie != true) return true
    val author = report.authorId.trim()
    return author.isNotEmpty() && author == uid?.trim()
}
/** #1940: whether this report has already gone home to the household. */
internal fun KinCareReport.isSentReport(): Boolean = status.trim().uppercase() == ReportStatus.SENT.name
/**
 * #1940: what saving an edit to a SENT KinTale does, in the household's terms.
 * Matches the server, not a hope: the portal serves the live KinTale, so every
 * saved change shows, and `onKinTaleUpdate` sends the household its "Your Auntie
 * added to a KinTale" notice only when the words change or a photo is added. A
 * new headline, a ticked moment or a removed photo shows without one. Same
 * sentence as the web composer's `sentKinTaleEditNote`.
 */
internal fun sentKinTaleEditNote(household: String): String {
    val who = household.trim().ifBlank { "The household" }
    return "This KinTale has been sent. $who will see your changes once you save them. " +
        "New words or a new photo also send them a notice that you added to it, at most one a minute."
}

/**
 * #2050: the message a template opens a new tale with, as typed. A message of
 * spaces alone is no message, so the note keeps its placeholder.
 */
internal fun KinTaleTemplate.defaultMessageForNewTale(): String =
    defaultEmailMessage.takeIf { it.isNotBlank() }.orEmpty()

/** Whether a KinTale has anything in it worth saving or sending. The screen reads it too (#1940). */
internal fun KinCareReport.hasKinTaleContent(): Boolean =
    title.isNotBlank() ||
        bodyCopy.isNotBlank() ||
        fieldResponses.isNotEmpty() ||
        mediaFileIds.isNotEmpty() ||
        petMoodSelections.isNotEmpty() ||
        // Phase 14: an answered KINTALE custom field counts as content.
        formValues.values.any { it.isNotBlank() }
