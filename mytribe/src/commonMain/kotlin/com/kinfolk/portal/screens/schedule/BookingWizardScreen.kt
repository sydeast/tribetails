package com.kinfolk.portal.screens.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.selection.toggleable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.CheckCircle
import androidx.compose.material3.ButtonDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.OutlinedButton
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.stateDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.ui.text.style.TextDecoration
import androidx.compose.ui.unit.dp
import com.kinfolk.portal.components.GlassCard
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinChip
import com.kinfolk.portal.components.KinField
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.ScreenHeader
import com.kinfolk.portal.portal.BookingMode
import com.kinfolk.portal.portal.BookingPattern
import com.kinfolk.portal.portal.BookingPolicy
import com.kinfolk.portal.portal.BookingVisit
import com.kinfolk.portal.portal.TimeBlock
import com.kinfolk.portal.screens.schedule.util.ReviewRow
import com.kinfolk.portal.portal.BookingsResult
import com.kinfolk.portal.portal.mintBookingIdempotencyKey
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.portal.WarmOnOpen
import com.kinfolk.portal.portal.WarmableSave
import com.kinfolk.portal.portal.Service
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import com.kinfolk.portal.util.attempt
import com.kinfolk.portal.util.formatUsd
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.LocalTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.isoDayNumber
import kotlinx.datetime.toInstant
import kotlinx.datetime.toLocalDateTime

/** Orchestrates the 5-step booking wizard. */
@Composable
fun BookingWizardScreen(
    kinfolkId: String,
    portalApi: PortalApi,
    onClose: () -> Unit,
    /**
     * #1281: called once the booking is in, with a fresh bookings list read
     * after it (null when that read failed). The host hands the list to
     * Schedule so it opens on the new booking instead of on a load.
     */
    onComplete: (BookingsResult?) -> Unit,
    startWeekly: Boolean = false,
) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    var step by remember { mutableStateOf(1) }
    // #1300: each step change lands back at the top. The whole wizard is one
    // scrolling column, so a long step left the next one opened mid-page with
    // the step indicator out of sight.
    val pageScroll = rememberScrollState()
    LaunchedEffect(step) { pageScroll.animateScrollTo(0) }
    var kin by remember { mutableStateOf<List<BookingKin>?>(null) }
    // #1822 / #1862: whether Kin can be chosen is the server's answer, off by default.
    var chooseKin by remember { mutableStateOf(false) }
    var services by remember { mutableStateOf<List<Service>?>(null) }
    var loadError by remember { mutableStateOf<String?>(null) }
    // #1504: the wizard is open once its Kin and KinCares have loaded (step 1
    // can be filled in from then), so the submit's instance is woken now. A
    // booking takes minutes to set up; the submit then lands on a running
    // instance. After the wizard's own reads (#1561).
    WarmOnOpen(portalApi, WarmableSave.RequestBooking, enabled = kin != null && services != null)

    /**
     * C1 / #544: date key -> closure name for the whole booking horizon, so
     * the month picker can refuse a company holiday in ANY month it can page
     * to without a second read. Empty means "nothing known closed" — a failed
     * or still-running read degrades to the pre-C1 behavior (every day
     * offered) rather than blocking the wizard on a secondary call, because
     * `requestBooking` refuses a closed date server-side either way.
     */
    var closedDates by remember { mutableStateOf<Map<String, String>>(emptyMap()) }
    val today = remember { Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date }
    val horizonEnd = remember(today) { bookingHorizonEnd(today) }

    /** Every Kin, unless the office switched choosing on and the household unticked one. */
    var kinChoice by remember { mutableStateOf(KinChoice()) }
    // #541 / #543: a LIST of KinCares, each with its own time of day, not one
    // service and one clock. See KinCareSlot in RecurringBooking.kt.
    var slots by remember { mutableStateOf<List<KinCareSlot>>(emptyList()) }
    var slotSeq by remember { mutableStateOf(0) }
    var pattern by remember { mutableStateOf(if (startWeekly) BookingPattern.Weekly else BookingPattern.Individual) }
    var selectedDates by remember { mutableStateOf<List<LocalDate>>(emptyList()) }
    // 16.3 weekly recurrence: which weekdays (0=Sun..6=Sat) + how many weeks.
    var weeklyDays by remember { mutableStateOf<Set<Int>>(emptySet()) }
    var weekCount by remember { mutableStateOf(4) }
    var notes by remember { mutableStateOf("") }
    var submitting by remember { mutableStateOf(false) }
    /** #1281: the booking went through; the button stays shut. */
    var submitted by remember { mutableStateOf(false) }
    /** #644: the submission signature this key was minted for, and the key. */
    var submissionKey by remember { mutableStateOf<Pair<String, String>?>(null) }
    var submitError by remember { mutableStateOf<String?>(null) }

    /**
     * Time-block booking (operator requirement 2026-08-24): what this business
     * lets a household choose. [BookingPolicy.CLOCK_ONLY] only stands in while
     * nothing is drawn: the wizard waits for the read, and #2211: a read that
     * FAILED stops the wizard with a retry ([policyFailed]). Drawing the clock
     * picker then showed a Time Blocks business's household a time field it
     * cannot use, and the server refused the clock time it sent.
     */
    var policy by remember { mutableStateOf(BookingPolicy.CLOCK_ONLY) }
    var policyFailed by remember { mutableStateOf(false) }
    var policyAttempt by remember { mutableStateOf(0) }
    /**
     * False until the policy read has settled either way. The wizard holds its
     * spinner until then: rendering CLOCK_ONLY meanwhile showed a clock field to
     * a business that books only in blocks, and a KinCare added in that moment
     * landed with no block chosen.
     */
    var policyLoaded by remember { mutableStateOf(false) }
    /** null means "whatever this business opens on"; set once the household uses the toggle. */
    var modeChoice by remember { mutableStateOf<BookingMode?>(null) }
    /**
     * D-2026-09-28-VISIT-PRICES-ARE-BILLING (#1037): false for a member without
     * billing access. The server has already stripped the prices; this keeps
     * the empty price label and the estimate row off the screen.
     */
    var pricesVisible by remember { mutableStateOf(true) }

    // #1282: the four reads start together and are applied in the old order,
    // each with its old failure posture. They used to be awaited one after the
    // other, and getServiceCatalog, getBusinessClosures and getBookingPolicy
    // carry no minInstances, so a first open paid three cold starts in a row.
    LaunchedEffect(kinfolkId) { coroutineScope {
        val kinFetch = async { attempt { portalApi.getMyKin(kinfolkId) } }
        val rosterFetch = async { attempt { portalApi.getHouseholdKinRoster(kinfolkId) } }
        val catalogFetch = async { attempt { portalApi.getServiceCatalog(kinfolkId) } }
        val closuresFetch = async {
            attempt { portalApi.getBusinessClosures(bookingDateKey(today), bookingDateKey(horizonEnd)) }
        }
        val policyFetch = async { attempt { portalApi.getBookingPolicy() } }
        try {
            val own = kinFetch.await().getOrThrow().kin
            // The server's roster decides who is on the booking; losing it
            // leaves the household's own active Kin and nothing to choose, and
            // the server books the whole home either way.
            val roster = rosterFetch.await().getOrNull()
            chooseKin = roster?.chooseKin == true
            kin = bookingKin(own, roster)
            val catalogRes = catalogFetch.await().getOrThrow()
            services = catalogRes.services
            pricesVisible = catalogRes.pricesVisible
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            loadError = t.message ?: "Could not load wizard"
        }
        // Deliberately AFTER, and in its own try: closures are a secondary
        // read. Losing them must not take the whole wizard down with it.
        try {
            closedDates = closuresFetch.await().getOrThrow()
                .associate { it.date to it.name }
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) {
            closedDates = emptyMap()
        }
        // #2211: a failed policy read is said, with a retry, never drawn as clock times.
        try {
            policy = policyFetch.await().getOrThrow()
            policyLoaded = true
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) {
            policyFailed = true
        }
    } }
    LaunchedEffect(policyAttempt) {
        if (policyAttempt == 0) return@LaunchedEffect
        policyFailed = false
        try {
            policy = portalApi.getBookingPolicy()
            policyLoaded = true
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) {
            policyFailed = true
        }
    }

    /**
     * The mode in force. Derived rather than stored, so it can never be a mode
     * the business does not allow — including in the moment between the wizard
     * opening and the policy arriving.
     */
    val mode: BookingMode = run {
        val preferred = modeChoice ?: initialBookingMode(policy)
        when {
            preferred == BookingMode.TimeBlock && !policy.allowTimeBlockBooking -> BookingMode.SpecificTime
            preferred == BookingMode.SpecificTime && !policy.allowSpecificTimeBooking -> BookingMode.TimeBlock
            else -> preferred
        }
    }
    val timing = remember(mode, policy) {
        BookingTiming(
            mode,
            if (mode == BookingMode.TimeBlock) policy.timeBlocks else emptyList(),
            policy.startTimeServiceIds,
        )
    }
    /** Both modes on offer: the only case where the household has a choice to make. */
    val canChooseMode = policy.allowTimeBlockBooking && policy.allowSpecificTimeBooking

    val catalog: List<Service> = services ?: emptyList()
    val resolvedKinIds: List<String> = kinChoice.kinIds(kin ?: emptyList(), chooseKin)
    /**
     * Single source of truth for the visit list, BOTH patterns: the SAME
     * expanded list is used by the Step 3 count, the estimate, the Step 5
     * review's enumerated dates, and submit — so the plan a kinfolk confirms is
     * exactly what is sent. The Individual pattern used to be the exception,
     * building its visits only inside the submit handler, which is how #546 and
     * #547 happened: nothing on screen had a visit list to price, so it priced
     * the catalog entry instead and never moved. Recomputed only when the plan
     * changes (deliberately NOT on a ticking clock).
     */
    val plannedVisits: List<BookingVisit> = remember(pattern, selectedDates, weeklyDays, weekCount, slots, catalog, timing) {
        if (pattern == BookingPattern.Weekly) {
            buildWeeklyVisits(
                nowMs = Clock.System.now().toEpochMilliseconds(),
                weeklyDays = weeklyDays,
                weeks = weekCount,
                slots = slots,
                services = catalog,
                timing = timing,
            )
        } else {
            // A block already open today starts a little after now rather than
            // at its first minute; see [anchorOpenBlockVisit].
            anchorOpenBlockVisits(
                buildVisits(selectedDates, slots, catalog, timing = timing),
                timing.blocks,
                Clock.System.now().toEpochMilliseconds(),
            )
        }
    }
    /**
     * Visits the plan already puts in the PAST — the server refuses every one
     * of them. See [pastPlannedVisits]: a window offers ONE start time, so
     * today's Midday visits are past from the moment it opens and there is no
     * control left to nudge.
     */
    val pastVisits = remember(plannedVisits) {
        pastPlannedVisits(plannedVisits, Clock.System.now().toEpochMilliseconds())
    }
    /** #546: the running estimate, derived from the plan above and from nothing else. */
    val estimate = remember(plannedVisits, catalog) { estimateBookingTotal(plannedVisits, catalog) }
    val weeklyPotential = weeklyPotentialCount(weeklyDays, weekCount, slots.size)
    // True when the cap (or the future-only filter) dropped requested occurrences.
    val weeklyCapped = pattern == BookingPattern.Weekly && plannedVisits.isNotEmpty() && weeklyPotential > plannedVisits.size

    /**
     * C1: every date in the plan that [closedDates] says is closed. The
     * Individual picker already refuses to let one be tapped, so this mainly
     * catches the Weekly pattern, which has no per-date control to disable —
     * a generated weekly date can land on a closure with nothing short of
     * this telling the household before the whole request comes back refused.
     */
    val closedDatesInPlan: List<String> = remember(pattern, selectedDates, plannedVisits, closedDates) {
        if (closedDates.isEmpty()) {
            emptyList()
        } else if (pattern == BookingPattern.Individual) {
            selectedDates.map { bookingDateKey(it) }.filter { closedDates.containsKey(it) }
        } else {
            plannedVisits
                .map { plannedVisitDayKey(it) }
                .filter { closedDates.containsKey(it) }
                .distinct()
        }
    }

    val individualBlocker: String? =
        if (selectedDates.isEmpty()) "Tap at least one date." else slotsBlocker(slots, timing)
    val scheduleReady = closedDatesInPlan.isEmpty() && pastVisits.isEmpty() && when (pattern) {
        BookingPattern.Individual -> individualBlocker == null
        BookingPattern.Weekly -> weeklyVisitsBlocker(weeklyDays, weekCount, slots, timing) == null
    }

    val canAdvance = when (step) {
        1 -> kinChoice.canAdvance(kin ?: emptyList(), chooseKin)
        2 -> slots.isNotEmpty()
        3 -> scheduleReady
        4 -> true
        else -> true
    }

    Column(modifier = Modifier.fillMaxSize().verticalScroll(pageScroll)) {
        ScreenHeader(title = "New Booking")
        WizardStepIndicator(current = step)

        if (loadError != null) {
            Text(
                "Couldn't load: $loadError",
                style = type.sansBody.copy(color = KinfolkBrand.SnuggleCoral),
                modifier = Modifier.padding(KinfolkSpacing.l),
            )
            return@Column
        }
        if (policyFailed && kin != null && services != null) {
            Column(
                modifier = Modifier.fillMaxWidth().padding(KinfolkSpacing.l),
                verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
            ) {
                Text(
                    "We could not load the times you can pick.",
                    style = type.sansBody.copy(color = KinfolkBrand.SnuggleCoral),
                    modifier = Modifier.testTag("bookingPolicyError"),
                )
                KinGhostButton(
                    label = "Try again",
                    onClick = { policyAttempt += 1 },
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            return@Column
        }
        if (kin == null || services == null || !policyLoaded) {
            Box(modifier = Modifier.fillMaxWidth().padding(KinfolkSpacing.xl), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = KinfolkBrand.KinfolkOrange)
            }
            return@Column
        }

        when (step) {
            1 -> Step1KinSelect(
                kin = kin!!,
                chooseKin = chooseKin,
                choice = kinChoice,
                onToggle = { id -> kinChoice = kinChoice.toggle(id, kin!!) },
            )
            2 -> Step2KinCareSelect(
                services = services!!,
                showPrices = pricesVisible,
                slots = slots,
                onAdd = { id ->
                    slotSeq += 1
                    slots = slots + KinCareSlot(
                        slotId = "slot-$slotSeq",
                        serviceId = id,
                        time = DEFAULT_VISIT_TIME,
                        // In block mode a fresh KinCare lands in the FIRST
                        // window rather than on "choose one": a picker whose
                        // every row starts unset is a blocker dressed as a
                        // control, and it moves in one tap. A night-only
                        // KinCare (#1098) uses neither field.
                        timeBlockId = if (slotMode(id, timing) == SlotMode.TimeBlock) policy.timeBlocks.firstOrNull()?.id else null,
                    )
                },
                onRemove = { slotId -> slots = slots.filterNot { it.slotId == slotId } },
            )
            3 -> Step3ScheduleDates(
                pattern = pattern,
                onPatternChange = { pattern = it },
                selectedDates = selectedDates,
                onToggleDate = { d ->
                    selectedDates = if (selectedDates.contains(d)) selectedDates - d else selectedDates + d
                },
                weeklyDays = weeklyDays,
                onToggleWeekday = { day ->
                    weeklyDays = if (weeklyDays.contains(day)) weeklyDays - day else weeklyDays + day
                },
                weekCount = weekCount,
                onWeekCountChange = { weekCount = it },
                slots = slots,
                services = catalog,
                onSlotTimeChange = { slotId, t ->
                    slots = slots.map { if (it.slotId == slotId) it.copy(time = t) else it }
                },
                onSlotBlockChange = { slotId, blockId ->
                    slots = slots.map { if (it.slotId == slotId) it.copy(timeBlockId = blockId) else it }
                },
                mode = mode,
                canChooseMode = canChooseMode,
                onModeChange = { modeChoice = it },
                timeBlocks = policy.timeBlocks,
                timing = timing,
                pastVisitCount = pastVisits.size,
                pastVisitsAllInBlocks = pastVisits.all { it.timeBlockId != null },
                individualBlocker = individualBlocker,
                visitCount = plannedVisits.size,
                weeklyEmitted = plannedVisits.size,
                weeklyCapped = weeklyCapped,
                today = today,
                horizonEnd = horizonEnd,
                closedDates = closedDates,
                closedDatesInPlan = closedDatesInPlan,
            )
            4 -> Step4ExtraLoveAndContext(notes = notes, onNotesChange = { notes = it })
            5 -> Step5Review(
                kinNames = if (kinChoice.coversAll(chooseKin)) listOf("All Kin in this home")
                else kinChoice.covered(kin!!, chooseKin).map { it.label },
                kinCareSummary = summariseSlots(slots, catalog),
                notes = notes,
                pattern = pattern,
                visits = plannedVisits,
                timeBlocks = policy.timeBlocks,
                estimateLabel = estimateRowLabel(pricesVisible, estimate),
                capped = weeklyCapped,
                submitting = submitting,
                error = submitError,
            )
        }

        Row(
            modifier = Modifier.fillMaxWidth().padding(KinfolkSpacing.l),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            TextButton(onClick = onClose) { Text("Cancel") }
            Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                if (step > 1) {
                    KinGhostButton(label = "Back", onClick = { step -= 1 })
                }
                if (step < 5) {
                    KinButton(
                        label = "Next",
                        onClick = { step += 1 },
                        enabled = canAdvance,
                    )
                } else {
                    KinButton(
                        label = when {
                            submitted -> "Booking requested"
                            submitting -> "Creating…"
                            else -> "Create Booking"
                        },
                        onClick = {
                            // #1281: one tap, one call. `enabled` lands a frame
                            // late, and a booking that went through is not a
                            // button to press again.
                            if (submitting || submitted) return@KinButton
                            submitting = true
                            submitError = null
                            scope.launch {
                                try {
                                    if (slots.isEmpty()) error("Choose a KinCare Duration first.")
                                    // The SAME array step 3 and Review have been showing.
                                    // Re-anchored against the clock NOW: a household
                                    // that sat on Review past an anchored start would
                                    // otherwise send a start the server calls past.
                                    // Visits still ahead are untouched, so the key
                                    // below holds across retries.
                                    val visits = anchorOpenBlockVisits(
                                        plannedVisits,
                                        timing.blocks,
                                        Clock.System.now().toEpochMilliseconds(),
                                    )
                                    if (visits.isEmpty()) error("No KinCare sessions to book. Check the days and weeks.")
                                    // The wizard groups its visits into one envelope; the
                                    // returned batchId is not used for nav, so just reload.
                                    // #644: one key per submission, not per tap.
                                    // Held while the booking is unchanged, so a
                                    // household that taps Create Booking again
                                    // after an error names the booking the first
                                    // tap may already have made; re-minted the
                                    // moment the booking changes, because a held
                                    // key would replay the OLD booking and report
                                    // it as the new one.
                                    val signature = listOf(
                                        kinfolkId, resolvedKinIds, pattern, weeklyDays.sorted(), visits, notes,
                                    ).toString()
                                    if (submissionKey?.first != signature) {
                                        submissionKey = signature to mintBookingIdempotencyKey()
                                    }
                                    portalApi.requestBookingMultiVisit(
                                        kinfolkId = kinfolkId,
                                        kinIds = resolvedKinIds,
                                        pattern = pattern,
                                        weeklyDays = if (pattern == BookingPattern.Weekly) weeklyDays.sorted() else null,
                                        visits = visits,
                                        notes = notes.ifBlank { null },
                                        idempotencyKey = submissionKey?.second,
                                    )
                                    // #1281: the key is NOT cleared. Clearing it
                                    // here let a second tap, landing before the
                                    // screen closed, mint a new key and book
                                    // twice. Held, it replays the first booking.
                                    //
                                    // Still "Creating…" while the fresh list
                                    // loads, so Schedule opens on the booking.
                                    // A failed read does not fail a booking
                                    // that went through; Schedule loads its own.
                                    val fresh = try {
                                        portalApi.getMyBookings(kinfolkId)
                                    } catch (c: CancellationException) {
                                        throw c
                                    } catch (_: Throwable) {
                                        null
                                    }
                                    submitted = true
                                    submitting = false
                                    onComplete(fresh)
                                } catch (c: CancellationException) {
                                    throw c
                                } catch (t: Throwable) {
                                    submitError = t.message ?: "Could not create booking"
                                    submitting = false
                                }
                            }
                        },
                        enabled = !submitting && !submitted && slots.isNotEmpty() && plannedVisits.isNotEmpty() && scheduleReady,
                    )
                }
            }
        }
        Spacer(Modifier.height(KinfolkSpacing.l))
    }
}

// ---- step composables ----

/** #2129: the step row's words. Step 1 is "Kin", as on the web portal, never "Pets". */
internal val BOOKING_WIZARD_STEP_LABELS = listOf("Kin", "KinCare Duration", "Dates", "Extra Love", "Review")
/** Teal check-circle + "Selected" label used on picked wizard cards. */
@Composable
private fun SelectedIndicator() {
    val type = LocalKinfolkTypography.current
    Row(
        verticalAlignment = Alignment.CenterVertically,
        horizontalArrangement = Arrangement.spacedBy(4.dp),
    ) {
        Icon(
            imageVector = Icons.Filled.CheckCircle,
            contentDescription = null,
            tint = KinfolkBrand.KinTeal,
            modifier = Modifier.size(16.dp),
        )
        Text("Selected", style = type.sansLabel.copy(color = KinfolkBrand.KinTeal))
    }
}

@Composable
private fun WizardStepIndicator(current: Int) {
    val type = LocalKinfolkTypography.current
    // Indicator labels are intentionally short — step section headings render the long form.
    // #545: step 4 is Extra Love & Context. It was labelled "Invoice" for a step
    // that showed kinfolk an invoice-policy note and asked them for nothing.
    val labels = BOOKING_WIZARD_STEP_LABELS
    Row(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l, vertical = KinfolkSpacing.s),
        horizontalArrangement = Arrangement.SpaceBetween,
    ) {
        labels.forEachIndexed { idx, label ->
            val n = idx + 1
            val active = n == current
            val done = n < current
            Column(horizontalAlignment = Alignment.CenterHorizontally, modifier = Modifier.weight(1f)) {
                Box(
                    modifier = Modifier.size(28.dp).background(
                        color = when {
                            done -> KinfolkBrand.KinTeal
                            active -> KinfolkBrand.KinfolkOrange
                            else -> KinfolkBrand.NavyHairline
                        },
                        shape = CircleShape,
                    ),
                    contentAlignment = Alignment.Center,
                ) {
                    Text("$n", style = type.sansLabel.copy(color = Color.White))
                }
                Spacer(Modifier.height(4.dp))
                Text(
                    label,
                    style = type.sansMeta.copy(color = if (active) KinfolkBrand.Navy else KinfolkBrand.NavyMuted),
                    textAlign = TextAlign.Center,
                )
            }
        }
    }
}

/**
 * Step 1. Operator ruling 2026-11-12 (#1822, #1862): every booking covers
 * every Kin, so by default this names them and there is nothing to tick. With
 * choosing Kin switched on, each Kin is a tick row, every one ticked to begin
 * with. The rules live in [KinChoice].
 */
@Composable
private fun Step1KinSelect(
    kin: List<BookingKin>,
    chooseKin: Boolean,
    choice: KinChoice,
    onToggle: (String) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text(if (chooseKin) "Select Kin" else "Kin on this booking", style = type.heritageTitle)
        Text(
            if (chooseKin) "Every Kin in your home is included. Untick any Kin this booking is not for."
            else "Every booking covers all Kin in your home.",
            style = type.sansBody,
        )
        if (kin.isEmpty()) {
            Text(
                "No Kin on file yet. Add them first: open the menu (top right) and choose The Kin.",
                style = type.sansBody.copy(color = KinfolkBrand.NavySoft),
            )
            return@Column
        }

        if (!chooseKin) {
            GlassCard(
                modifier = Modifier.fillMaxWidth(),
                shape = RoundedCornerShape(14.dp),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column {
                        Text("All Kin in this home", style = type.heritageTitle)
                        Text(kin.joinToString(", ") { it.label }, style = type.sansLabel)
                    }
                    SelectedIndicator()
                }
            }
            return@Column
        }

        kin.forEach { k ->
            val sel = choice.isSelected(k.id, chooseKin)
            GlassCard(
                modifier = Modifier
                    .fillMaxWidth()
                    .toggleable(value = sel, role = Role.Checkbox, onValueChange = { onToggle(k.id) }),
                shape = RoundedCornerShape(14.dp),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.SpaceBetween,
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Column {
                        Text(k.label, style = type.heritageTitle)
                        if (k.subtitle.isNotEmpty()) Text(k.subtitle, style = type.sansLabel)
                    }
                    if (sel) {
                        SelectedIndicator()
                    }
                }
            }
        }
        if (!choice.canAdvance(kin, chooseKin)) {
            Text(
                "Tick at least one Kin to go on.",
                style = type.sansBody.copy(color = KinfolkBrand.SnuggleCoral),
            )
        }
    }
}

@Composable
/**
 * #541 + #543: step 2 builds the day's KinCare LIST, not a single choice.
 *
 * Tapping a card used to REPLACE the choice, so a second duration silently
 * unpicked the first (#541) and two KinCares in one day were unreachable
 * (#543). A card is now an ADD control — tap it again for a second one of the
 * same duration, which is how the morning-and-evening walk gets asked for — and
 * the list below is where a KinCare is taken back out. Adding on the card and
 * removing in the list keeps one control from having to mean both.
 *
 * Each KinCare's time of day is set on step 3, next to the dates.
 */
private fun Step2KinCareSelect(
    services: List<Service>,
    /** #1037: false for a member without billing access; no price is drawn. */
    showPrices: Boolean = true,
    slots: List<KinCareSlot>,
    onAdd: (String) -> Unit,
    onRemove: (String) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text("Choose KinCare Duration", style = type.heritageTitle)
        Text(
            "How long should each KinCare session run? Add as many as this booking needs. Tap a duration twice for two of them in the same day.",
            style = type.sansBody,
        )
        services.groupBy { it.category ?: "KinCare Durations" }.forEach { (cat, list) ->
            Spacer(Modifier.height(KinfolkSpacing.xs))
            Text(cat, style = type.sansLabel)
            list.forEach { s ->
                val count = slots.count { it.serviceId == s.id }
                GlassCard(
                    modifier = Modifier.fillMaxWidth().clickable(onClickLabel = "Add ${s.name}") { onAdd(s.id) },
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(KinfolkSpacing.l),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Column {
                            Text(s.name, style = type.heritageTitle)
                            val priceStr = priceLabel(s)
                            if (showPrices && priceStr.isNotEmpty()) Text(priceStr, style = type.sansLabel)
                        }
                        when {
                            count > 1 -> Text("×$count", style = type.sansLabel.copy(color = KinfolkBrand.KinTeal))
                            count == 1 -> SelectedIndicator()
                        }
                    }
                }
            }
        }

        Spacer(Modifier.height(KinfolkSpacing.xs))
        Text("KinCare in each day", style = type.sansLabel)
        if (slots.isEmpty()) {
            Text("Nothing added yet. Tap a duration above.", style = type.sansMeta)
        } else {
            slots.forEachIndexed { idx, slot ->
                val service = services.firstOrNull { it.id == slot.serviceId }
                val name = service?.name ?: slot.serviceId
                GlassCard(
                    modifier = Modifier.fillMaxWidth(),
                    shape = RoundedCornerShape(14.dp),
                    contentPadding = PaddingValues(KinfolkSpacing.m),
                ) {
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        horizontalArrangement = Arrangement.SpaceBetween,
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        Text("${idx + 1}. $name", style = type.sansBody)
                        TextButton(onClick = { onRemove(slot.slotId) }) { Text("Remove $name") }
                    }
                }
            }
        }
    }
}

@Composable
private fun Step3ScheduleDates(
    pattern: BookingPattern,
    onPatternChange: (BookingPattern) -> Unit,
    selectedDates: List<LocalDate>,
    onToggleDate: (LocalDate) -> Unit,
    weeklyDays: Set<Int>,
    onToggleWeekday: (Int) -> Unit,
    weekCount: Int,
    onWeekCountChange: (Int) -> Unit,
    /** #541/#543: the day's KinCare list. One time field is rendered per entry. */
    slots: List<KinCareSlot>,
    services: List<Service>,
    onSlotTimeChange: (String, String) -> Unit,
    /** Time-block booking: which named window this KinCare goes in. */
    onSlotBlockChange: (String, String) -> Unit = { _, _ -> },
    mode: BookingMode = BookingMode.SpecificTime,
    /** True only when the business allows BOTH, which is the only case with a choice to render. */
    canChooseMode: Boolean = false,
    onModeChange: (BookingMode) -> Unit = {},
    timeBlocks: List<TimeBlock> = emptyList(),
    /** Decides, per KinCare, whether it books in a window or at a start time (#1092). */
    timing: BookingTiming = BookingTiming(mode, timeBlocks),
    /** Visits the plan already puts in the past; the server refuses every one of them. */
    pastVisitCount: Int = 0,
    /** True when every past visit is a window visit; a start-time one (#1092) has a clock to move instead. */
    pastVisitsAllInBlocks: Boolean = true,
    /** First reason the Individual pattern is not sendable, or null. */
    individualBlocker: String? = null,
    /** Visits the whole plan currently expands to (dates x KinCares). */
    visitCount: Int = 0,
    weeklyEmitted: Int = 0,
    weeklyCapped: Boolean = false,
    /** #544: lower bound of the pickable window; also the earliest month reachable. */
    today: LocalDate,
    /** #544: upper bound of the pickable window; also the latest month reachable. */
    horizonEnd: LocalDate,
    /** C1: date key -> closure name, from `getBusinessClosures`. */
    closedDates: Map<String, String> = emptyMap(),
    /** C1: dates already in the plan that land on one of [closedDates]. */
    closedDatesInPlan: List<String> = emptyList(),
) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text("Schedule Dates", style = type.heritageTitle)
        Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            BookingPattern.entries.forEach { p ->
                OutlinedButton(
                    onClick = { onPatternChange(p) },
                    colors = ButtonDefaults.outlinedButtonColors(
                        containerColor = if (pattern == p) KinfolkBrand.KinTeal else Color.Transparent,
                        contentColor = if (pattern == p) Color.White else KinfolkBrand.Navy,
                    ),
                ) {
                    Text(if (p == BookingPattern.Individual) "Individual Dates" else "Repeating Schedule")
                }
            }
        }

        if (pattern == BookingPattern.Weekly) {
            // 16.3 weekly recurrence: pick weekdays + how many weeks. Visits are
            // expanded client-side (buildWeeklyVisits) and sent as a 'weekly' series.
            Text("Repeat on", style = type.heritageSection)
            Text("Each chosen day repeats every week.", style = type.sansBody)
            Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                WEEKDAY_LABELS.forEachIndexed { idx, label ->
                    KinChip(
                        label = label,
                        selected = weeklyDays.contains(idx),
                        onClick = { onToggleWeekday(idx) },
                    )
                }
            }
            Spacer(Modifier.height(KinfolkSpacing.s))
            Text("For how many weeks", style = type.sansLabel)
            Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                listOf(2, 4, 6, 8).forEach { n ->
                    KinChip(
                        label = "$n",
                        selected = weekCount == n,
                        onClick = { onWeekCountChange(n) },
                    )
                }
            }
        } else {
            Text("Choose Individual Dates", style = type.heritageSection)
            Text("Tap dates to add or remove from the booking. Closed dates can't be selected.", style = type.sansBody)
            SimpleMonthPicker(
                selectedDates = selectedDates,
                onToggle = onToggleDate,
                today = today,
                horizonEnd = horizonEnd,
                closedDates = closedDates,
            )
        }

        Spacer(Modifier.height(KinfolkSpacing.s))
        // Time-block booking (operator requirement 2026-08-24). The mode is a
        // BOOKING-level choice, not a per-KinCare one: the operator asked for
        // blocks instead of clocks, not for a mixture. Rendered only when the
        // business allows both — with one mode on offer there is nothing to
        // decide, and a disabled toggle would be a control that lies.
        if (canChooseMode) {
            Text("How do you want to set the time?", style = type.heritageSection)
            Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                KinChip(
                    label = "Time Blocks",
                    selected = mode == BookingMode.TimeBlock,
                    onClick = { onModeChange(BookingMode.TimeBlock) },
                )
                KinChip(
                    label = "A Specific Time",
                    selected = mode == BookingMode.SpecificTime,
                    onClick = { onModeChange(BookingMode.SpecificTime) },
                )
            }
        }

        // #543: one control PER KinCare, not one for the booking. Two KinCares
        // of the same duration in a day are only two things at all because they
        // differ here — by the clock in specific-time mode, by the window in
        // block mode.
        Text(if (mode == BookingMode.TimeBlock) "Time Blocks" else "KinCare Times", style = type.sansLabel)
        if (mode == BookingMode.TimeBlock && (slots.isEmpty() || slots.any { slotMode(it, timing) == SlotMode.TimeBlock })) {
            Text(
                "Your Auntie arrives at some point during the block you pick. That leaves them room to get between homes without rushing anyone.",
                style = type.sansMeta,
            )
        }
        if (slots.isEmpty()) {
            Text("No KinCare chosen yet. Go back a step to add one.", style = type.sansMeta)
        } else {
            slots.forEachIndexed { idx, slot ->
                val name = services.firstOrNull { it.id == slot.serviceId }?.name ?: slot.serviceId
                val kind = slotMode(slot, timing)
                if (kind == SlotMode.NightOnly) {
                    // #1098: the household asks for the night only. The Auntie
                    // sets the start when she approves it, so there is nothing to pick.
                    Text("${idx + 1}. $name", style = type.sansBody)
                    Text("Your Auntie sets the start time", style = type.sansMeta)
                } else if (kind == SlotMode.TimeBlock) {
                    Text("${idx + 1}. $name", style = type.sansBody)
                    Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                        timeBlocks.forEach { block ->
                            KinChip(
                                label = timeBlockLabel(block),
                                selected = slot.timeBlockId == block.id,
                                onClick = { onSlotBlockChange(slot.slotId, block.id) },
                            )
                        }
                    }
                } else {
                    KinField(
                        value = slot.time,
                        onValueChange = { onSlotTimeChange(slot.slotId, it) },
                        label = "${idx + 1}. $name time (HH:MM)",
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
        if (pattern == BookingPattern.Weekly) {
            val blocker = weeklyVisitsBlocker(weeklyDays, weekCount, slots, timing)
            Text(
                blocker ?: "$weeklyEmitted KinCare session(s) over $weekCount weeks. Your Auntie confirms each KinCare session.",
                style = type.sansMeta.copy(color = if (blocker == null) KinfolkBrand.KinTeal else KinfolkBrand.SnuggleCoral),
            )
            if (weeklyCapped) {
                // Fail-loud: never silently drop requested occurrences past the cap.
                Text(
                    "That's more than we can book at once. Only the first $MAX_RECURRING_VISITS KinCare sessions will be requested. Reduce the days or weeks to send fewer.",
                    style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                )
            }
        } else if (individualBlocker != null) {
            Text(
                individualBlocker,
                style = if (selectedDates.isEmpty()) {
                    type.sansMeta
                } else {
                    type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral)
                },
            )
        } else {
            Text(
                "${selectedDates.size} ${if (selectedDates.size == 1) "date" else "dates"} selected, " +
                    "$visitCount ${if (visitCount == 1) "KinCare session" else "KinCare sessions"}",
                style = type.sansLabel.copy(color = KinfolkBrand.KinTeal),
            )
        }

        // C1: a closed date already in the plan. The picker cannot produce one,
        // but a weekly rule can, and nothing else would say so before the whole
        // request came back refused.
        if (closedDatesInPlan.isNotEmpty()) {
            val which = if (closedDatesInPlan.size == 1) {
                "${closedDatesInPlan.first()} is closed"
            } else {
                "${closedDatesInPlan.size} of these dates are closed (${closedDatesInPlan.joinToString(", ")})"
            }
            val them = if (closedDatesInPlan.size == 1) "it" else "them"
            Text(
                "$which. Remove $them to continue. A closed date can't be booked.",
                style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
            )
        }

        // A block offers ONE start time, so once today's window has opened
        // there is no control left for the household to nudge. Say so here
        // rather than let the whole request come back refused.
        if (pastVisitCount > 0) {
            // In block mode an open window is booked from now (see
            // [anchorOpenBlockVisit]), so what is left here is a window that
            // has ended or closes too soon to fit.
            val message = if (mode == BookingMode.TimeBlock && pastVisitsAllInBlocks) {
                if (pastVisitCount == 1) {
                    "1 KinCare session in this plan is in a block that has ended or closes too soon to book today."
                } else {
                    "$pastVisitCount KinCare sessions in this plan are in blocks that have ended or close too soon to book today."
                } + " Pick a later block, or drop today from the dates."
            } else {
                (if (pastVisitCount == 1) "1 KinCare session in this plan has" else "$pastVisitCount KinCare sessions in this plan have") +
                    " already started. Pick a later time, or drop today from the dates."
            }
            Text(
                message,
                style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
            )
        }
    }
}

/** Weekday chip labels indexed 0=Sun..6=Sat (matches weeklyDays / weekdayIndex). */
private val WEEKDAY_LABELS = listOf("Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat")

/** What a freshly added KinCare's time starts at. The household changes it in step 3. */
private const val DEFAULT_VISIT_TIME = "09:00"

/**
 * #545: step 4 is what the step indicator has always called it.
 *
 * What used to sit here was headed "Invoice Options" and offered no option: it
 * told kinfolk an Auntie raises the invoice after she confirms, and gave them a
 * Next button. Kinfolk do not choose how they are billed, so nothing belonged
 * on this step but the note the indicator already promised — which was stranded
 * at the bottom of Review. It lives here now, and the invoice card is deleted
 * rather than hidden: no composable remains to reach.
 *
 * The note is submitted with the booking request, and stays editable on
 * BookingDetailsScreen until 3hr before the visit starts.
 */
@Composable
private fun Step4ExtraLoveAndContext(notes: String, onNotesChange: (String) -> Unit) {
    val type = LocalKinfolkTypography.current
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text("Extra Love & Context", style = type.heritageTitle)
        Text("Anything your Auntie should know before they arrive? Optional.", style = type.sansBody)
        KinField(
            value = notes,
            onValueChange = onNotesChange,
            label = "e.g. Shy with new people today, or the gate is tricky to open…",
            singleLine = false,
            modifier = Modifier.fillMaxWidth(),
        )
        Text(
            "This note will be highlighted for Auntie during the KinCare session.",
            // #1302: a helper line, not an error. Coral is the error colour here.
            style = type.sansLabel.copy(color = KinfolkBrand.NavyMuted),
        )
    }
}

@Composable
private fun Step5Review(
    kinNames: List<String>,
    kinCareSummary: String,
    notes: String,
    pattern: BookingPattern,
    visits: List<BookingVisit>,
    /** Time-block booking: needed to NAME the window each visit was booked into. */
    timeBlocks: List<TimeBlock> = emptyList(),
    /** #1037: null for a member without billing access; the row is not drawn. */
    estimateLabel: String?,
    capped: Boolean,
    submitting: Boolean,
    error: String?,
) {
    val type = LocalKinfolkTypography.current
    val rendered = renderPlannedVisits(visits, blocks = timeBlocks)
    Column(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
    ) {
        Text("Review & Confirm", style = type.heritageTitle)
        GlassCard(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(KinfolkSpacing.l),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                ReviewRow("Kin", kinNames.joinToString(", ").ifBlank { "Not set" })
                ReviewRow("KinCare", kinCareSummary.ifBlank { "Not set" })
                ReviewRow("Pattern", if (pattern == BookingPattern.Individual) "Individual Dates" else "Repeating Schedule")
                if (estimateLabel != null) ReviewRow("Estimated Price", estimateLabel)
                ReviewRow("Extra Love & Context", notes.ifBlank { "None added" })
                if (capped) {
                    Text(
                        "Capped at $MAX_RECURRING_VISITS KinCare sessions. Reduce days or weeks to request fewer.",
                        style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                    )
                }
            }
        }
        // #547: "Pattern = Dates. Actually display those dates." Review used to
        // print "3 visits" and leave the household to remember which three. Every
        // visit is enumerated, spelled the way
        // docs/superpowers/specs/2026-08-23-visit-date-rendering-design.md spells
        // one ("Thu, Sep 4 at 9:00 AM").
        GlassCard(
            modifier = Modifier.fillMaxWidth(),
            contentPadding = PaddingValues(KinfolkSpacing.l),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                Text(
                    if (rendered.size == 1) "1 KinCare session" else "${rendered.size} KinCare sessions",
                    style = type.heritageSection,
                )
                if (rendered.isEmpty()) {
                    Text("No KinCare sessions in this booking yet.", style = type.sansMeta)
                } else {
                    rendered.forEach { v ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.SpaceBetween,
                        ) {
                            Text(plannedVisitLine(v), style = type.sansBody)
                            Text(v.serviceName, style = type.sansMeta)
                        }
                    }
                }
            }
        }
        if (error != null) {
            Text(error, style = type.sansBody.copy(color = KinfolkBrand.SnuggleCoral))
        }
        if (submitting) {
            CircularProgressIndicator(color = KinfolkBrand.KinfolkOrange)
        }
    }
}

// ReviewRow moved to `screens/schedule/util/ReviewRow.kt` for reuse by BookingDetailsScreen.

/** Month names for the picker header, indexed by `Month.ordinal` (0 = January). */
private val MONTH_NAMES = listOf(
    "January", "February", "March", "April", "May", "June",
    "July", "August", "September", "October", "November", "December",
)

private val WEEKDAY_HEADERS = listOf("S", "M", "T", "W", "T", "F", "S")

/**
 * #544: a real, pageable calendar month.
 *
 * It used to be a flat 28-day block anchored to the 1st of the current month
 * with no way to leave that month, so a household could not book ahead at
 * all — and the 29th through 31st of every long month were never offered.
 * Now: real month lengths, weekday-aligned, back bounded at [today]'s month
 * and forward at [horizonEnd]'s (see BookingCalendar.kt, whose web mirror is
 * lib/bookingWizardLogic.ts). A day outside the bookable window, or one
 * [closedDates] says is a company holiday, still renders — dimmed and inert —
 * so the grid reads as a calendar rather than growing holes.
 */
@Composable
internal fun SimpleMonthPicker(
    selectedDates: List<LocalDate>,
    onToggle: (LocalDate) -> Unit,
    today: LocalDate,
    horizonEnd: LocalDate,
    closedDates: Map<String, String>,
) {
    val type = LocalKinfolkTypography.current
    var anchor by remember(today) { mutableStateOf(LocalDate(today.year, today.month, 1)) }
    val daysToShow = remember(anchor) { bookingMonthDays(anchor) }
    // dayOfWeek.isoDayNumber is 1=Mon..7=Sun; the grid starts on Sunday.
    val leadingBlanks = daysToShow.first().dayOfWeek.isoDayNumber % 7
    val cells: List<LocalDate?> = List(leadingBlanks) { null } + daysToShow

    Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.SpaceBetween,
            verticalAlignment = Alignment.CenterVertically,
        ) {
            MonthNavButton(
                label = "‹",
                contentDescription = "Previous month",
                enabled = canPageBack(anchor, today),
                onClick = { anchor = shiftMonth(anchor, -1) },
            )
            Text("${MONTH_NAMES[anchor.month.ordinal]} ${anchor.year}", style = type.heritageSection)
            MonthNavButton(
                label = "›",
                contentDescription = "Next month",
                enabled = canPageForward(anchor, horizonEnd),
                onClick = { anchor = shiftMonth(anchor, 1) },
            )
        }
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
            WEEKDAY_HEADERS.forEach { w ->
                Box(modifier = Modifier.size(40.dp), contentAlignment = Alignment.Center) {
                    Text(w, style = type.sansMeta.copy(color = KinfolkBrand.NavyMuted), textAlign = TextAlign.Center)
                }
            }
        }
        cells.chunked(7).forEach { week ->
            Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceEvenly) {
                week.forEach { d ->
                    if (d == null) {
                        Spacer(Modifier.size(40.dp))
                        return@forEach
                    }
                    val sel = selectedDates.contains(d)
                    val closed = closedDates.containsKey(bookingDateKey(d))
                    val pickable = !closed && isBookableDay(d, today, horizonEnd)
                    val isToday = d == today
                    Box(
                        modifier = Modifier
                            .size(40.dp)
                            // #1301: today carries a ring, selected or not.
                            .then(if (isToday) Modifier.border(2.dp, KinfolkBrand.KinTeal, CircleShape) else Modifier)
                            .semantics {
                                if (isToday) stateDescription = "Today"
                                if (closed) stateDescription = "Closed: ${closedDates[bookingDateKey(d)]}"
                            }
                            .background(
                                color = if (sel) KinfolkBrand.KinTeal else KinfolkBrand.GlassSurfaceDim,
                                shape = CircleShape,
                            )
                            .then(if (pickable) Modifier.clickable { onToggle(d) } else Modifier),
                        contentAlignment = Alignment.Center,
                    ) {
                        val color = when {
                            sel -> Color.White
                            pickable -> KinfolkBrand.Navy
                            else -> KinfolkBrand.NavyMuted
                        }
                        Text(
                            d.day.toString(),
                            style = type.sansMeta.copy(
                                color = color,
                                textDecoration = if (closed) TextDecoration.LineThrough else null,
                            ),
                        )
                    }
                }
            }
        }
    }
}

/** Small circular ‹ / › control for the month header. Inert (and dimmed) at a bound. */
@Composable
private fun MonthNavButton(
    label: String,
    contentDescription: String,
    enabled: Boolean,
    onClick: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Box(
        modifier = Modifier
            .size(36.dp)
            .background(color = KinfolkBrand.GlassSurfaceDim, shape = CircleShape)
            .then(if (enabled) Modifier.clickable(onClickLabel = contentDescription) { onClick() } else Modifier)
            .semantics { this.contentDescription = contentDescription },
        contentAlignment = Alignment.Center,
    ) {
        Text(
            label,
            style = type.heritageSection.copy(color = if (enabled) KinfolkBrand.Navy else KinfolkBrand.NavyMuted),
            textAlign = TextAlign.Center,
        )
    }
}

/**
 * The Review step's estimate, or null when the row must not be drawn: a member
 * without billing access (#1037) would otherwise read "Pending" off a catalog
 * the server stripped of prices.
 */
internal fun estimateRowLabel(pricesVisible: Boolean, estimate: BookingEstimate): String? =
    if (pricesVisible) formatEstimate(estimate) else null

/** "" when the service carries no price, which is every service for a member without billing access (#1037). */
internal fun priceLabel(s: Service): String {
    val p = s.priceCents
    val min = s.priceMinCents
    val max = s.priceMaxCents
    return when {
        p != null -> "${formatUsd(p / 100.0)}${if (s.isOvernight) " / night" else ""}"
        min != null && max != null -> "${formatUsd(min / 100.0)} – ${formatUsd(max / 100.0)}"
        min != null -> "from ${formatUsd(min / 100.0)}"
        else -> ""
    }
}

// `buildVisits` and the local `parseHourMinute` moved to RecurringBooking.kt when
// #541/#543 made them slot-shaped: both patterns expand through the same two pure
// functions there, and the web mirror (lib/bookingWizardLogic.ts) matches them
// function for function.
