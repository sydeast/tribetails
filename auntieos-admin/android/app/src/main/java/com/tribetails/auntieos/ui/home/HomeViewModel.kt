package com.tribetails.auntieos.ui.home

import android.content.Context
import android.content.Intent
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.Draft
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.VisitStatus
import com.tribetails.auntieos.data.model.businessZone
import com.tribetails.auntieos.ui.admin.scheduling.businessDayBoundsIso
import com.tribetails.auntieos.ui.admin.scheduling.businessToday
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.HOME_CARD_UNREADABLE
import com.tribetails.auntieos.data.repository.InvoiceRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.google.firebase.auth.FirebaseAuth
import kotlinx.coroutines.flow.first
import com.tribetails.auntieos.domain.arrivalCheckNotice
import com.tribetails.auntieos.domain.arrivalNoFixNotice
import com.tribetails.auntieos.domain.completeRefusal
import com.tribetails.auntieos.domain.VisitNotifyOutcome
import com.tribetails.auntieos.domain.visitNoticeOutcomeSentence
import com.tribetails.auntieos.domain.visitNotifyOutcomeOf
import com.tribetails.auntieos.domain.visitRoutingSkip
import com.tribetails.auntieos.location.ArrivalFixProvider
import com.tribetails.auntieos.location.FusedArrivalFixProvider
import com.tribetails.auntieos.location.LocationTrackingService
import com.tribetails.auntieos.location.UndoneDepartureTracking
import com.tribetails.auntieos.notifications.VisitNotifier
import com.tribetails.auntieos.util.AuntieLog
import kotlinx.coroutines.Job
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import com.tribetails.auntieos.ui.admin.auditHousehold
import com.tribetails.auntieos.util.runCatchingCancellable
import com.tribetails.auntieos.util.rethrowIfCancellation

data class TodayVisitCard(
    val session: KinCareSession,
    val kinfolk: Kinfolk?
)

data class HomeUiState(
    val isLoading: Boolean = true,
    val isOffline: Boolean = false,
    val kinfolkCount: Int = 0,
    val kinCount: Int = 0,
    val pendingDraftCount: Int = 0,
    val recentDrafts: List<Draft> = emptyList(),
    val todayVisits: List<TodayVisitCard> = emptyList(),
    val businessSettings: BusinessSettings = BusinessSettings(),
    // #1608: "Verify arrival and departure", read raw (absent is off). Null when unknown.
    val arrivalRule: Boolean? = null,
    val pendingActionSessionId: String? = null,
    // Stage 2 Step 2: "This week $" revenue = sum of PAID invoices dated within the
    // current local week (Monday..today), computed via the pure weeklyRevenue helper.
    val weeklyRevenue: Double = 0.0,
    // Cash Flow widget: what is still owed across all unpaid invoices, and how many.
    val outstandingTotal: Double = 0.0,
    val outstandingCount: Int = 0,
    // True once the invoices read finished (success or failure) so the Cash Flow
    // widget can tell "loading" apart from "genuinely zero".
    val invoicesLoaded: Boolean = false,
    // Is this sign-in the Auntie? Null until the first load has read the role. Home
    // draws the owner's money (the revenue tile, Cash Flow, Expense quick-log) only
    // once this is known to be false, so an Auntie's board never paints them and
    // their reads never start, as on admin web.
    val isAuntie: Boolean? = null,
    // Gatekeeper widget: top households by days since their last completed visit.
    val visitGaps: List<com.tribetails.auntieos.domain.HouseholdGap> = emptyList(),
    val gapsLoaded: Boolean = false,
    // AO-24: full session + kin lists feeding the A8 insight widgets (Weekly
    // capacity / Overdue / Pets by type / Frequent flyers / Holiday runway).
    val allSessions: List<KinCareSession> = emptyList(),
    val kin: List<Kin> = emptyList(),
    // 17.3 Dashboard: this admin's saved widget layout tokens ("key:size"); empty =
    // the shipped default. Resolved for render by DashboardLayout.resolvedDashboard.
    val dashboardWidgets: List<String> = emptyList(),
    // 17.3 Dashboard: a layout save that FAILED, in the operator's words. Kept apart
    // from actionError on purpose: the board has already been put back, so this names
    // something that did not happen rather than a reason to reload the dashboard.
    val dashboardError: String? = null,
    // 17.3 Dashboard: the last reorder / hide / add result, narrated to a screen
    // reader through Home's polite live region. Empty = nothing to announce.
    val dashboardAnnouncement: String = "",
    // W16/W17 weather widgets: one-shot getLocalWeather result (server-cached). null =
    // not loaded yet. Loaded lazily only when a weather widget is on the dashboard.
    val weather: Result<com.tribetails.auntieos.data.model.LocalWeather>? = null,
    // AO-38 Unread Messages widget: one-shot listConversations result. null = not
    // loaded yet. Loaded lazily only while the widget is on the dashboard.
    val conversations: Result<List<com.tribetails.auntieos.ui.inbox.ConversationSummary>>? = null,
    // AO-36 Safebox widget: full kinfolk list (with access fields), loaded lazily
    // only while the widget is shown. null = not loaded yet. Joined in-memory with
    // allSessions to find the next visit's household.
    val safeboxKinfolk: Result<List<Kinfolk>>? = null,
    // AO-39/40/41/35 dashboard widgets: one-shot callable results, each loaded lazily
    // only while its widget is on the dashboard. null = not loaded yet. (AO-37 care
    // flags needs no callable: it joins the already-loaded allSessions + kin.)
    val expirations: Result<List<com.tribetails.auntieos.data.model.ExpirationItem>>? = null,
    val expenses: Result<com.tribetails.auntieos.data.model.ExpenseSummary>? = null,
    val supplies: Result<com.tribetails.auntieos.data.model.SuppliesResult>? = null,
    // #2285: the Supplies / Expiration card's add-or-edit form, null when closed.
    val supplyEditor: SupplyEditor? = null,
    val expirationEditor: ExpirationEditor? = null,
    // #2285: the households the expiration form offers, read when the form opens.
    val expirationHouseholds: Result<List<Kinfolk>>? = null,
    val route: Result<com.tribetails.auntieos.data.model.RouteResult>? = null,
    val actionError: String? = null,
    // ISSUE #582: what the arrival-location check found, in the Auntie's words.
    // Kept apart from [actionError] deliberately: the arrival LANDED in every
    // one of these cases, so this is never a report of a failed action. It is a
    // warning delivered while she is still standing at the door, which is the
    // entire reason the check runs at arrival rather than only at COMPLETE.
    // Null = nothing worth saying, which is the normal case.
    val arrivalCheckNotice: String? = null,
    // #1794: what the household was told about the last On My Way / Arrived /
    // Departed tap, in plain words ("Dre East was not notified, because they
    // have no portal account."). The notify result used to be dropped, so a
    // household that heard nothing looked the same as one that was told.
    // Null = no tap yet, or dismissed.
    val visitNotice: String? = null,
    // #1794: whether [visitNotice] reports a notice that went out. Drives the
    // banner's tone only; the sentence already says which.
    val visitNoticeSent: Boolean = false,
    // #1798: visits Home tried to complete on its own and the server refused, with
    // the server's reason. The visit stays DEPARTED and its Complete button works.
    val autoCompleteRefusals: List<AutoCompleteRefusal> = emptyList(),
)
/** #1798: one refused automatic completion, in the words the operator reads. */
data class AutoCompleteRefusal(
    val sessionId: String,
    val householdName: String,
    val reason: String,
    /** What the visit looked like when refused; a change means it is worth trying again. */
    val fingerprint: String,
) {
    val message: String get() = "Could not mark $householdName Completed: $reason"
}
/**
 * The parts of a visit and the rule that decide the server's answer. #2123: a
 * sent KinTale is no longer one of them, so sending one does not retry a refusal.
 */
internal fun autoCompleteFingerprint(session: KinCareSession, arrivalRule: Boolean?): String =
    listOf(session.arrivedAt, session.departedAt, arrivalRule).joinToString("|")
/**
 * #2123: how long after departure the Home sweep leaves a DEPARTED visit to the
 * server. The server trigger completes a visit at departure, normally within
 * seconds; the sweep is the fallback for visits it could not complete. Sweeping
 * a fresh departure would race it, and on an Auntie login (no
 * `transitionBookingStatus` access) show a refusal for every departure.
 */
internal const val DEPARTURE_SWEEP_GRACE_MS: Long = 5 * 60_000L
/**
 * Does the Home sweep try to complete this DEPARTED visit now? Only once its
 * departure is [DEPARTURE_SWEEP_GRACE_MS] old. A blank or unreadable
 * `departedAt` gives the trigger nothing to wait on, so it is swept at once.
 */
internal fun sweepsDeparted(session: KinCareSession, nowMs: Long): Boolean {
    if (session.status != VisitStatus.DEPARTED.name) return false
    val departedMs = session.departedAt?.trim()?.takeIf { it.isNotEmpty() }
        ?.let { runCatching { java.time.Instant.parse(it).toEpochMilli() }.getOrNull() }
        ?: return true
    return nowMs - departedMs >= DEPARTURE_SWEEP_GRACE_MS
}
private fun householdNameFor(session: KinCareSession, kinfolk: Kinfolk?): String =
    session.kinfolkName.ifBlank { kinfolk?.lastName.orEmpty() }.ifBlank { "this visit" }

class HomeViewModel(
    private val repo: AuntieRepository,
    // W4-1: the revenue tile + Cash Flow widget read invoices, so the dashboard
    // injects the Invoice domain repo directly rather than through a facade.
    private val invoiceRepo: InvoiceRepository,
    // W4-3: today's visits, the gatekeeper's session history and every
    // lifecycle button on this dashboard are KinCare domain.
    private val kinCareRepo: KinCareRepository,
    private val notifier: VisitNotifier = AuntieOSApp.instance.visitNotifier,
    // #582: where an arrival fix comes from. Injected so the arrival path is
    // testable off-device, and so a build with no location permission is a
    // provider that returns null rather than a special case in the ViewModel.
    private val arrivalFixes: ArrivalFixProvider =
        FusedArrivalFixProvider(AuntieOSApp.instance.applicationContext),
    // #2123: the sweep's clock, injected so the departure grace is testable.
    private val nowMs: () -> Long = System::currentTimeMillis,
) : ViewModel() {

    private val _uiState = MutableStateFlow(HomeUiState())

    /** #1798: refusals already recorded this session; not retried until the visit changes. */
    private val autoCompleteRefusals = linkedMapOf<String, AutoCompleteRefusal>()
    private val dismissedRefusals = mutableSetOf<String>()
    val uiState: StateFlow<HomeUiState> = _uiState.asStateFlow()

    // 17.3 Dashboard: the layout the SERVER last confirmed. A failed save reverts to
    // THIS, not to the step before the failed one: with several moves queued, the step
    // before is itself unsaved, so reverting there would leave the operator looking at
    // an arrangement that exists nowhere either.
    private var confirmedWidgets: List<String> = emptyList()

    // 17.3 Dashboard: saves run strictly one after another off this chain. Rapid taps
    // otherwise race, and two writes settling in either order leaves the stored list
    // disagreeing with the screen.
    private var saveChain: Job? = null
    private var saveSeq = 0

    // 17.3 Dashboard: saves issued at or below this sequence are abandoned. A failure
    // has already put the board back, so writing the rest of that run would persist an
    // arrangement nobody is looking at.
    private var abandonThrough = 0

    init {
        AuntieLog.d("HomeViewModel initialized")
        load()
    }

    /**
     * W16/W17: fetch the local forecast once, when a weather widget is actually shown.
     * Idempotent — a successful load is kept; a failure can be retried by re-invoking.
     * Fail-loud: the error rides in HomeUiState.weather for the widget to surface.
     */
    fun loadWeather() {
        if (_uiState.value.weather?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.getLocalWeather()
            _uiState.value = _uiState.value.copy(weather = result)
        }
    }

    /** AO-38: one-shot load of the Unread Messages widget's conversations. */
    fun loadConversations() {
        if (_uiState.value.conversations?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.listConversations()
            _uiState.value = _uiState.value.copy(conversations = result)
        }
    }

    /** AO-36: one-shot load of the full kinfolk list for the Safebox widget. */
    fun loadSafeboxKinfolk() {
        if (_uiState.value.safeboxKinfolk?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.getKinfolk()
            _uiState.value = _uiState.value.copy(safeboxKinfolk = result)
        }
    }

    /** AO-39: one-shot load of the Expiration Countdown widget's rows. */
    fun loadExpirations() {
        if (_uiState.value.expirations?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.listExpirations()
            _uiState.value = _uiState.value.copy(expirations = result)
        }
    }

    /** AO-40: one-shot load of the Expense Quick-Log widget's summary. */
    fun loadExpenses() {
        if (_uiState.value.expenses?.isSuccess == true) return
        // Expense quick-log is an owner card; an Auntie's board never asks for it.
        if (_uiState.value.isAuntie != false) return
        viewModelScope.launch {
            val result = repo.listExpenses()
            _uiState.value = _uiState.value.copy(expenses = result)
        }
    }

    /** AO-41: one-shot load of the Supplies Tracker widget's rows. */
    fun loadSupplies() {
        if (_uiState.value.supplies?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.listSupplies()
            _uiState.value = _uiState.value.copy(supplies = result)
        }
    }

    /**
     * AO-41: bump a supply's on-hand by [delta] (default +1), then reload the list so
     * the row + low count reflect the new counts. Fail loud: an adjust failure surfaces
     * via actionError, never a fake success.
     */
    fun adjustSupply(supplyId: String, delta: Int = 1) {
        viewModelScope.launch {
            repo.adjustSupply(supplyId, delta).fold(
                onSuccess = {
                    val refreshed = repo.listSupplies()
                    _uiState.value = _uiState.value.copy(supplies = refreshed)
                },
                onFailure = { e ->
                    _uiState.value = _uiState.value.copy(actionError = "Couldn't save the restock: ${e.message ?: HOME_CARD_UNREADABLE}")
                },
            )
        }
    }

    /** #2538: confirmed card links for the Care flags card, read per household. */
    suspend fun cardLinksFor(kinfolkIds: List<String>): Map<String, String> = repo.getCardLinksFor(kinfolkIds)

    /** #2285: open the Supplies card's form; null [row] adds a new supply. */
    fun openSupplyEditor(row: com.tribetails.auntieos.data.model.Supply?) {
        _uiState.value = _uiState.value.copy(supplyEditor = SupplyEditor(row))
    }

    /** #2285: close the supply form, unless a save is in flight. */
    fun closeSupplyEditor() {
        if (_uiState.value.supplyEditor?.saving == true) return
        _uiState.value = _uiState.value.copy(supplyEditor = null)
    }

    /**
     * #2285: save the open supply form through upsertSupply, then reload the list
     * (loadSupplies returns early once loaded, so this refetches directly). A
     * failed save keeps the form open with the server's words.
     */
    fun saveSupply(name: String, unit: String, onHand: Int, par: Int) {
        val editor = _uiState.value.supplyEditor ?: return
        if (editor.saving) return
        _uiState.value = _uiState.value.copy(supplyEditor = editor.copy(saving = true, error = null))
        viewModelScope.launch {
            repo.upsertSupply(editor.editing?.id, name.trim(), unit.trim(), onHand, par).fold(
                onSuccess = {
                    val refreshed = repo.listSupplies()
                    _uiState.value = _uiState.value.copy(supplyEditor = null, supplies = refreshed)
                },
                onFailure = { e ->
                    _uiState.value = _uiState.value.copy(
                        supplyEditor = _uiState.value.supplyEditor?.copy(
                            saving = false,
                            error = e.message ?: "Couldn't save the supply.",
                        ),
                    )
                },
            )
        }
    }

    /** #2285: open the Expiration card's form; null [row] adds one. Reads the households once. */
    fun openExpirationEditor(row: com.tribetails.auntieos.data.model.ExpirationItem?) {
        _uiState.value = _uiState.value.copy(expirationEditor = ExpirationEditor(row))
        if (_uiState.value.expirationHouseholds?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.getKinfolk()
            _uiState.value = _uiState.value.copy(expirationHouseholds = result)
        }
    }

    /** #2285: close the expiration form, unless a save is in flight. */
    fun closeExpirationEditor() {
        if (_uiState.value.expirationEditor?.saving == true) return
        _uiState.value = _uiState.value.copy(expirationEditor = null)
    }

    /**
     * #2285: save the open expiration form through upsertExpiration, then reload.
     * [kinfolkId] is "" for no household, which is how a household comes off a row.
     */
    fun saveExpiration(label: String, dateIso: String, kind: String, kinfolkId: String) {
        val editor = _uiState.value.expirationEditor ?: return
        if (editor.saving) return
        _uiState.value = _uiState.value.copy(expirationEditor = editor.copy(saving = true, error = null))
        viewModelScope.launch {
            repo.upsertExpiration(editor.editing?.id, label.trim(), dateIso, kind, kinfolkId).fold(
                onSuccess = {
                    val refreshed = repo.listExpirations()
                    _uiState.value = _uiState.value.copy(expirationEditor = null, expirations = refreshed)
                },
                onFailure = { e ->
                    _uiState.value = _uiState.value.copy(
                        expirationEditor = _uiState.value.expirationEditor?.copy(
                            saving = false,
                            error = e.message ?: "Couldn't save the expiration.",
                        ),
                    )
                },
            )
        }
    }

    /** AO-35: one-shot optimize of TODAY's route for the Route Optimizer widget. */
    fun loadRoute() {
        if (_uiState.value.route?.isSuccess == true) return
        viewModelScope.launch {
            val result = repo.optimizeRoute(businessTodayIso(_uiState.value.businessSettings.timeZone))
            _uiState.value = _uiState.value.copy(route = result)
        }
    }

    /**
     * [keepActionError]: a visit action's own refusal, carried through the
     * rebuild below. `runOnSession` reloads in its `finally`, and the rebuild
     * clears `actionError`, so without this a server refusal (#1608) was
     * written and then wiped before anyone could read it.
     */
    fun load(keepActionError: String? = null) {
        AuntieLog.d("Loading dashboard data")
        // #2338: a wait for an Undo departed that outlived the process, or a
        // resume the system refused while the app was in the background.
        runCatching { UndoneDepartureTracking.watch(com.tribetails.auntieos.AuntieOSApp.instance) }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(isLoading = true)
            try {
                // Read first, so the invoices read below is never started for an
                // Auntie (admin web opens no invoices read for her either). A failed
                // read is not the Auntie, as web treats claims it could not read.
                val isAuntie = repo.isCurrentUserAuntie().getOrDefault(false)
                _uiState.value = _uiState.value.copy(isAuntie = isAuntie)
                val kinfolkCount   = async { repo.getKinfolkCount() }
                val kinCount       = async { repo.getKinCount() }
                val pendingDrafts  = async { repo.getPendingDraftCount() }
                val recentDrafts   = async { repo.getRecentDrafts() }
                val settings       = async { repo.getBusinessSettings() }
                // #1608: the arrival rule, read raw (absent is off, as on the server).
                val arrivalRuleDef = async { repo.getArrivalRuleRequired() }
                // #1158: today is the BUSINESS's day, so the bounds wait on its zone.
                // A failed settings read falls back to America/Chicago, the server's default.
                val todaySessions  = async {
                    val (start, end) = todayBoundsIso(settings.await().getOrNull()?.timeZone)
                    kinCareRepo.getKinCareSessionsForDay(start, end)
                }
                // Invoices feed the "This week $" revenue tile + Cash Flow widget. A
                // read failure degrades those tiles (logged), never blanks the dashboard.
                val invoicesDef    = if (isAuntie) null else async { invoiceRepo.getInvoices() }
                // Gatekeeper: all sessions (not just today's) to find each household's
                // last completed visit. Same degrade-not-blank policy as invoices.
                val allSessionsDef = async { kinCareRepo.getKinCareSessions() }
                // AO-24: the pack, for the Pets-by-type insight widget. Degrade-not-blank.
                val allKinDef      = async { repo.getAllKin() }

                // WARNING-9: use getOrElse so read failures are logged and surfaced via
                // the isOffline banner, not silently defaulted to 0 / empty list.
                var hasReadError = false
                val kf = kinfolkCount.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load kinfolk count", e)
                    hasReadError = true; 0
                }
                val kn = kinCount.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load kin count", e)
                    hasReadError = true; 0
                }
                val pd = pendingDrafts.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load pending draft count", e)
                    hasReadError = true; 0
                }
                // Drop content-less junk drafts (leftover all-null import/seed rows
                // with no generatedCopy): nothing to review, would render "No recipient".
                val rd = recentDrafts.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load recent drafts", e)
                    hasReadError = true; emptyList()
                }.filter { it.generatedCopy.isNotBlank() }
                var sessions = todaySessions.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load today's sessions", e)
                    hasReadError = true; emptyList()
                }
                val bs = settings.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load business settings", e)
                    hasReadError = true; BusinessSettings()
                }
                // Unknown on a failed read: Complete is then sent and the server decides.
                val arrivalRule = arrivalRuleDef.await().getOrNull()
                var invoicesLoaded = true
                val invoices = invoicesDef?.await()?.getOrElse { e ->
                    AuntieLog.e("Home: failed to load invoices for weekly revenue", e)
                    invoicesLoaded = false
                    emptyList()
                } ?: emptyList()
                val weekRevenue = com.tribetails.auntieos.domain.weeklyRevenue(
                    invoices = invoices,
                    weekStartIso = localWeekStartIso(bs.timeZone),
                    nowIso = businessTodayIso(bs.timeZone),
                )
                // Cash Flow: sent invoices still owed, the Invoices screen's rule (#2000).
                val outstanding = com.tribetails.auntieos.domain.cashFlowOutstanding(invoices)
                // Gatekeeper: rank households by days since their last completed visit.
                var gapsLoaded = true
                val allSessions = allSessionsDef.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load sessions for visit gaps", e)
                    gapsLoaded = false
                    emptyList()
                }
                val visitGaps = com.tribetails.auntieos.domain.householdVisitGaps(
                    sessions = allSessions,
                    todayIso = businessTodayIso(bs.timeZone),
                    limit = 5,
                    zone = businessZone(bs.timeZone),
                )
                var allKinLoaded = true
                val allKin = allKinDef.await().getOrElse { e ->
                    AuntieLog.e("Home: failed to load kin for insight widgets", e)
                    allKinLoaded = false
                    emptyList()
                }

                // 17.3 Dashboard: load this admin's saved widget layout (snapshot).
                // Non-critical + isolated from the dashboard's core data: a failure
                // (e.g. no auth) degrades to the default layout rather than blanking
                // the screen. A later save still fail-louds if the profile is missing.
                val profile = runCatchingCancellable {
                    FirebaseAuth.getInstance().currentUser?.uid?.let { uid ->
                        repo.observeUserProfile(uid).first()
                    }
                }.getOrNull()
                // Whatever is stored right now IS the server-confirmed layout, and so
                // is where a later failed save has to put the board back to.
                confirmedWidgets = profile?.dashboardWidgets ?: emptyList()

                // Hydrate each session with its kinfolk record (parallel)
                suspend fun hydrateCards(source: List<KinCareSession>) = source.map { session ->
                    async {
                        val kinfolk = if (session.kinfolkId.isNotBlank()) {
                            repo.getKinfolkById(session.kinfolkId).getOrNull()
                        } else null
                        TodayVisitCard(session, kinfolk)
                    }
                }.map { it.await() }

                var cards = hydrateCards(sessions)

                // #2123: a visit is Completed at departure, KinTale or not. The
                // server completes it the moment DEPARTED lands; this sweep is the
                // catch for a visit it could not complete, and waits out
                // [DEPARTURE_SWEEP_GRACE_MS] so it never races the server.
                // `autoCompleteEligible` (#1793) is no longer read.
                val sweepNow = nowMs()
                val eligibleForAutoComplete = cards
                    .map { it.session }
                    .filter { sweepsDeparted(it, sweepNow) }

                // #1798: each visit is completed on its own. A refusal (for example an
                // arrival outside the radius) is recorded and shown, never thrown, so one
                // visit can no longer take the whole dashboard offline.
                val eligibleIds = eligibleForAutoComplete.map { it.id }.toSet()
                autoCompleteRefusals.keys.retainAll(eligibleIds)
                var completedAny = false
                eligibleForAutoComplete.forEach { session ->
                    val fingerprint = autoCompleteFingerprint(session, arrivalRule)
                    val earlier = autoCompleteRefusals[session.id]
                    if (earlier != null && earlier.fingerprint == fingerprint) return@forEach
                    autoCompleteRefusals.remove(session.id)
                    val result = runCatchingCancellable { kinCareRepo.markSessionComplete(session.id) }
                        .getOrElse { Result.failure(it) }
                    result.onSuccess { completedAny = true }.onFailure { e ->
                        AuntieLog.w("Home: auto-complete of ${session.id} refused: ${e.message}")
                        val card = cards.firstOrNull { it.session.id == session.id }
                        autoCompleteRefusals[session.id] = AutoCompleteRefusal(
                            sessionId = session.id,
                            householdName = householdNameFor(session, card?.kinfolk),
                            reason = e.message?.takeIf { it.isNotBlank() } ?: "the server refused",
                            fingerprint = fingerprint,
                        )
                    }
                }
                if (completedAny) {
                    val (start, end) = todayBoundsIso(bs.timeZone)
                    sessions = kinCareRepo.getKinCareSessionsForDay(start, end).getOrElse { e ->
                        throw IllegalStateException("Auto-complete succeeded but session reload failed", e)
                    }
                    cards = hydrateCards(sessions)
                }
                AuntieLog.d("Dashboard loaded: $kf kinfolk, $kn kin, $pd drafts, ${cards.size} visits today")

                _uiState.value = HomeUiState(
                    isLoading         = false,
                    isOffline         = hasReadError,
                    kinfolkCount      = kf,
                    // #1601: "Kin in care" is the pets not marked inactive or archived,
                    // counted over the same list the Directory's Kin tab filters. The
                    // server count of every kin doc is the fallback when that list
                    // could not be read, so a failed read never shows a false zero.
                    kinCount          = if (allKinLoaded) com.tribetails.auntieos.domain.kinInCareCount(allKin) else kn,
                    pendingDraftCount = pd,
                    recentDrafts      = rd,
                    todayVisits       = cards,
                    businessSettings  = bs,
                    arrivalRule       = arrivalRule,
                    weeklyRevenue     = weekRevenue,
                    outstandingTotal  = outstanding.total,
                    outstandingCount  = outstanding.count,
                    invoicesLoaded    = invoicesLoaded,
                    isAuntie          = isAuntie,
                    visitGaps         = visitGaps,
                    gapsLoaded        = gapsLoaded,
                    allSessions       = allSessions,
                    kin               = allKin,
                    dashboardWidgets  = profile?.dashboardWidgets ?: emptyList(),
                    actionError       = keepActionError,
                    autoCompleteRefusals = autoCompleteRefusals.values
                        .filter { it.sessionId !in dismissedRefusals }
                        .toList(),
                    // ISSUE #582: CARRIED FORWARD, not defaulted. This is a
                    // whole-model REBUILD, not a `copy`, so every field left off
                    // this list is silently reset — the diff-vs-rebuild trap this
                    // codebase is known for, here on UI state rather than on a
                    // Firestore model. `runOnSession` calls `load()` in its
                    // `finally`, immediately after the arrival that raised the
                    // notice, so leaving it off would wipe the warning before the
                    // Auntie could read it. It stays until she dismisses it.
                    arrivalCheckNotice = _uiState.value.arrivalCheckNotice,
                    // #1794: carried forward for the same reason. `runOnSession`
                    // reloads right after the tap that raised it.
                    visitNotice = _uiState.value.visitNotice,
                    visitNoticeSent = _uiState.value.visitNoticeSent,
                )
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                AuntieLog.e("Failed to load dashboard data", e)
                _uiState.value = _uiState.value.copy(
                    isLoading = false,
                    isOffline = true,
                    actionError = e.message ?: "Dashboard refresh failed"
                )
            }
        }
    }

    /** Hides one refusal notice. The visit is still not retried until it changes. */
    fun dismissAutoCompleteRefusal(sessionId: String) {
        dismissedRefusals += sessionId
        _uiState.value = _uiState.value.copy(
            autoCompleteRefusals = _uiState.value.autoCompleteRefusals.filter { it.sessionId != sessionId },
        )
    }
    fun clearActionError() {
        _uiState.value = _uiState.value.copy(actionError = null)
    }

    /**
     * 17.3 Dashboard: persist this admin's widget layout, and narrate what changed.
     *
     * Optimistic on screen, then written through the saveDashboardLayout callable,
     * which merge-writes the ONE field it owns on users/{uid}. Nothing is read back
     * first: a read followed by a whole-document write is exactly what could clobber
     * a theme or nav pref another screen saved a moment earlier, and the callable
     * takes the uid from req.auth, so this can only ever touch the caller's own board.
     *
     * Saves are SERIALIZED. Each one waits on the one before it, so a fast run of taps
     * lands in the order the operator made them. Without that, two writes could settle
     * in either order and the stored list would quietly stop matching the screen.
     *
     * Fail loud, and put the board back. A failure reverts to the last layout the
     * SERVER confirmed, drops the remainder of that run of saves, and names the
     * failure in dashboardError. Reverting one step instead would be a lie of a
     * different shape: with several moves queued, that step was never saved either.
     *
     * [announcement] is what a screen reader is told once the change is on screen; it
     * is cleared again if the save then fails, because the change did not stick.
     */
    fun saveDashboard(tokens: List<String>, announcement: String = "") {
        val seq = ++saveSeq
        _uiState.value = _uiState.value.copy(
            dashboardWidgets = tokens,
            dashboardAnnouncement = announcement,
            dashboardError = null,
        )
        // Read the chain BEFORE launching: the new job has to wait on the previous one,
        // not on itself.
        val previous = saveChain
        saveChain = viewModelScope.launch {
            previous?.join()
            if (seq <= abandonThrough) return@launch
            repo.saveDashboardLayout(tokens).fold(
                onSuccess = { stored ->
                    confirmedWidgets = stored
                    // Reconcile with what the server actually kept, but only when this
                    // is the newest save. Reconciling an older one would yank the board
                    // back over moves the operator has already made on screen.
                    if (seq == saveSeq) {
                        _uiState.value = _uiState.value.copy(dashboardWidgets = stored)
                    }
                },
                onFailure = { e ->
                    abandonThrough = saveSeq
                    _uiState.value = _uiState.value.copy(
                        dashboardWidgets = confirmedWidgets,
                        dashboardAnnouncement = "",
                        dashboardError = "Couldn't save your dashboard: ${e.message ?: "save failed"}." +
                            " Your board is back the way it was.",
                    )
                },
            )
        }
    }

    /**
     * Dismisses the dashboard save banner. There is nothing to retry from here: the
     * board is already back where the server has it, so the next move saves normally.
     */
    fun clearDashboardError() {
        _uiState.value = _uiState.value.copy(dashboardError = null)
    }

    // --- Visit lifecycle actions ---

    fun onMyWay(sessionId: String, etaMinutes: Int) {
        runOnSession(sessionId) { card ->
            kinCareRepo.markSessionOnMyWay(sessionId, etaMinutes).onSuccess { onMyWayAt ->
                // #2037: the Activity Log line and the household notice come
                // from the server, driven by this write (with its ETA); the
                // card only reads what the household was told.
                reportVisitNotice(card) {
                    notifier.awaitStepNotice(card.session.id, VisitNotifier.Event.ON_MY_WAY, onMyWayAt)
                }
            }
        }
    }

    fun arrived(sessionId: String, context: Context) {
        runOnSession(sessionId) { card ->
            // Mark arrived first; the GPS service will fill in visitRouteId once tracking starts
            kinCareRepo.markSessionArrived(sessionId, visitRouteId = "").onSuccess { arrivedAt ->
                // #2037: no client line any more. The server writes "Visit
                // arrived" and tells the household from this write, even if the
                // app is closed a second from now.
                // ISSUE #519: `autoStartTrackingOnVisitStart` was persisted by
                // the Settings panel and read by nothing — arriving always
                // started tracking, under the master switch alone, so the
                // "Auto-Start Tracking on Visit Start" toggle changed nothing.
                // It gates the auto-start now. Departure below is deliberately
                // NOT gated on it: if tracking is running for any reason,
                // leaving has to stop it.
                val settings = _uiState.value.businessSettings
                if (settings.enableGPSTrackingForAllVisits && settings.autoStartTrackingOnVisitStart) {
                    startGpsForSession(context, card.session)
                }
                // #832 / #2037: the arrivedAt just written names the server's record.
                reportVisitNotice(card) { notifier.awaitStepNotice(card.session.id, VisitNotifier.Event.ARRIVED, arrivedAt) }
                // ISSUE #582. AFTER the arrival, never before it, and never
                // gated on it: the arrival is a direct patch on an offline
                // write queue and this is a callable, so anything that goes
                // wrong here must cost the verification and nothing else.
                checkArrivalLocation(sessionId)
            }
        }
    }

    /**
     * ISSUE #582: measure the arrival that just landed against the household.
     *
     * WHY AT ARRIVAL AT ALL, when the server enforces this at COMPLETE anyway.
     * Because an Auntie told at COMPLETE that she was a mile from the house is
     * told at the end of the day, from the car, with nothing she can do about
     * it; told here she is standing at the door and can simply mark it again
     * from the right place. The enforcement is the server's; this is the part
     * that keeps the enforcement from stranding anybody.
     *
     * EVERY FAILURE IS SILENT-AND-ALLOWED. No permission, no fix inside the
     * timeout, no network, the callable down, a household we cannot place on a
     * map: the fix provider returns null or the call fails, the arrival stands,
     * and the visit completes later recorded as unverified. Nothing in this
     * method can undo an arrival or block one.
     */
    private fun checkArrivalLocation(sessionId: String) {
        viewModelScope.launch {
            val required = _uiState.value.businessSettings.requireArrivalDepartureVerification
            val fix = arrivalFixes.currentFix()
            if (fix == null) {
                _uiState.value = _uiState.value.copy(arrivalCheckNotice = arrivalNoFixNotice(required))
                return@launch
            }
            val outcome = kinCareRepo
                .verifyVisitArrival(sessionId, fix.lat, fix.lng, fix.accuracyMeters)
                .getOrNull()
            // A failed call is indistinguishable, from here, from having taken
            // no fix at all: neither produced evidence, and both complete.
            val notice = if (outcome == null) arrivalNoFixNotice(required) else arrivalCheckNotice(outcome)
            _uiState.value = _uiState.value.copy(arrivalCheckNotice = notice)
        }
    }

    /**
     * #1794: say what the household was told about one clock step. #2037: the
     * server tells them from the saved step; [dispatch] reads the server's
     * record of it. It never fails the tap (the visit is already moved); a
     * throw here is reported as a notice that could not be sent.
     */
    private suspend fun reportVisitNotice(
        card: TodayVisitCard,
        dispatch: suspend () -> Result<VisitNotifier.DispatchResult>,
    ) {
        val household = card.kinfolk?.displayName?.takeIf { it.isNotBlank() }
            ?: card.session.kinfolkName.ifBlank { "the household" }
        // A row with nothing to route to is named from the row, not reported as
        // a failed call (VisitNotifier `error()`s on it).
        val skip = visitRoutingSkip(card.session)
        if (skip == null) {
            // #2037: the wait for the server's answer is never a silent one.
            _uiState.value = _uiState.value.copy(
                visitNotice = com.tribetails.auntieos.domain.visitNoticeCheckingSentence(household),
                visitNoticeSent = false,
            )
        }
        val outcome = skip
            ?.let { VisitNotifyOutcome(notified = false, notifySkipped = it) }
            ?: try {
                visitNotifyOutcomeOf(dispatch())
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                VisitNotifyOutcome(notified = false, notifySkipped = "dispatch_failed")
            }
        val sentence = visitNoticeOutcomeSentence(outcome, household)
        _uiState.value = _uiState.value.copy(
            visitNotice = sentence.ifBlank { null },
            visitNoticeSent = outcome.notified,
        )
    }

    /** #1794: dismisses the household-notice banner. */
    fun clearVisitNotice() {
        _uiState.value = _uiState.value.copy(visitNotice = null)
    }

    /** Dismisses the arrival-check notice. Nothing to retry: the arrival already landed. */
    fun clearArrivalCheckNotice() {
        _uiState.value = _uiState.value.copy(arrivalCheckNotice = null)
    }

    fun departed(sessionId: String, context: Context) {
        runOnSession(sessionId) { card ->
            kinCareRepo.markSessionDeparted(sessionId).onSuccess { departedAt ->
                // #2037: the server writes "Visit departed" from this write.
                // #2338: this phone was tracking this visit, so it waits for
                // an Undo departed and resumes the same route if one comes.
                parkIfTrackingHere(context, sessionId)
                if (_uiState.value.businessSettings.enableGPSTrackingForAllVisits) {
                    stopGpsTracking(context)
                }
                // #832 / #2037: the departedAt just written names the server's record.
                reportVisitNotice(card) { notifier.awaitStepNotice(card.session.id, VisitNotifier.Event.DEPARTED, departedAt) }
            }
        }
    }

    fun complete(sessionId: String) {
        // #1608: the operator's arrival rule answers before anything is sent.
        val card = _uiState.value.todayVisits.firstOrNull { it.session.id == sessionId }
        val refusal = card?.let { completeRefusal(_uiState.value.arrivalRule, it.session) }
        if (refusal != null) {
            _uiState.value = _uiState.value.copy(actionError = "Couldn't complete: $refusal")
            return
        }
        runOnSession(sessionId) { card ->
            kinCareRepo.markSessionComplete(sessionId).onFailure { e ->
                // A refusal used to vanish here: the card stayed put and nothing
                // said why. The server's sentence is what the operator reads.
                _uiState.value = _uiState.value.copy(
                    actionError = "Couldn't complete: ${e.message ?: "the server refused"}",
                )
            }.onSuccess {
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = repo,
                    actionType       = "VISIT_COMPLETED",
                    description      = "Completed visit for ${auditHousehold(card.kinfolk?.displayName)}",
                    targetId         = sessionId,
                    targetCollection = "kin_care_sessions",
                    payload          = visitTapFacts(sessionId, "COMPLETED", card.session.status),
                )
            }
        }
    }

    private fun runOnSession(sessionId: String, block: suspend (TodayVisitCard) -> Unit) {
        val card = _uiState.value.todayVisits.firstOrNull { it.session.id == sessionId }
            ?: run {
                AuntieLog.w("runOnSession: session '$sessionId' not found in todayVisits")
                _uiState.value = _uiState.value.copy(actionError = "Session not found: $sessionId")
                return
            }
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(pendingActionSessionId = sessionId)
            val errorBefore = _uiState.value.actionError
            try {
                block(card)
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                AuntieLog.e("Visit action failed for $sessionId", e)
            } finally {
                _uiState.value = _uiState.value.copy(pendingActionSessionId = null)
                // An error this action raised survives the reload; an older one does not.
                load(keepActionError = _uiState.value.actionError.takeIf { it != errorBefore })
            }
        }
    }

    /** #2338: remember the visit this phone tracked until its Departed (read before the stop clears it). */
    private fun parkIfTrackingHere(context: Context, sessionId: String) {
        val route = LocationTrackingService.currentRoute.value
        if (!LocationTrackingService.isTracking.value || route?.kinCareSessionId != sessionId) return
        UndoneDepartureTracking.park(
            context,
            UndoneDepartureTracking.Parked(sessionId, route.kinfolkId, route.id, System.currentTimeMillis()),
        )
        UndoneDepartureTracking.watch(context)
    }
    private fun startGpsForSession(context: Context, session: KinCareSession) {
        val intent = Intent(context, LocationTrackingService::class.java).apply {
            action = LocationTrackingService.ACTION_START_TRACKING
            putExtra(LocationTrackingService.EXTRA_SESSION_ID, session.id)
            putExtra(LocationTrackingService.EXTRA_KINFOLK_ID, session.kinfolkId)
        }
        try {
            context.startForegroundService(intent)
        } catch (e: Exception) {
            AuntieLog.e("Failed to start GPS service for session ${session.id}", e)
        }
    }

    private fun stopGpsTracking(context: Context) {
        val intent = Intent(context, LocationTrackingService::class.java).apply {
            action = LocationTrackingService.ACTION_STOP_TRACKING
        }
        try {
            context.startService(intent)
        } catch (e: Exception) {
            AuntieLog.w("Failed to stop GPS service", e)
        }
    }

    /** #1158: the business day's `[start, end)` as UTC instants, for today's sessions query. */
    private fun todayBoundsIso(timeZone: String?): Pair<String, String> =
        businessDayBoundsIso(businessZone(timeZone))

    /** Today on the business's calendar, `YYYY-MM-DD`. */
    private fun businessTodayIso(timeZone: String?): String =
        businessToday(businessZone(timeZone)).toString()

    /** Monday of the business's current week as YYYY-MM-DD (week window lower bound). */
    private fun localWeekStartIso(timeZone: String?): String {
        val today = businessToday(businessZone(timeZone))
        val mondayOffset = today.dayOfWeek.value - 1 // Mon=1 -> 0, Sun=7 -> 6
        return today.minusDays(mondayOffset.toLong()).toString()
    }
}

/**
 * #1820: the facts behind a clock tap's Activity Log line, so the opened line
 * says which visit and what changed. The same four keys the admin web sends.
 * [from] is the status on the card the Auntie tapped.
 */
internal fun visitTapFacts(sessionId: String, action: String, from: String): Map<String, Any?> = mapOf(
    "visitId" to sessionId,
    "action" to action,
    "from" to from,
    "to" to action,
)

/** #2285: the Supplies card's open form. [editing] null = adding a new supply. */
data class SupplyEditor(
    val editing: com.tribetails.auntieos.data.model.Supply?,
    val saving: Boolean = false,
    val error: String? = null,
)

/** #2285: the Expiration card's open form. [editing] null = adding a new row. */
data class ExpirationEditor(
    val editing: com.tribetails.auntieos.data.model.ExpirationItem?,
    val saving: Boolean = false,
    val error: String? = null,
)
