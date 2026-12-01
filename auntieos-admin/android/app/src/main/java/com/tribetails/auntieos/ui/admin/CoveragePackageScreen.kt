package com.tribetails.auntieos.ui.admin

import android.content.Context
import android.content.Intent
import android.print.PrintAttributes
import android.print.PrintManager
import android.webkit.WebView
import android.webkit.WebViewClient
import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.relocation.BringIntoViewRequester
import androidx.compose.foundation.relocation.bringIntoViewRequester
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.focus.onFocusChanged
import androidx.compose.ui.platform.LocalClipboardManager
import androidx.compose.ui.platform.LocalContext
import androidx.compose.ui.platform.LocalFocusManager
import androidx.compose.ui.text.AnnotatedString
import androidx.compose.ui.text.font.FontWeight
import androidx.compose.ui.text.input.ImeAction
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import androidx.compose.foundation.text.KeyboardActions
import androidx.compose.foundation.text.KeyboardOptions
import androidx.lifecycle.viewmodel.compose.viewModel
import com.composables.icons.lucide.CalendarDays
import com.composables.icons.lucide.Check
import com.composables.icons.lucide.Copy
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Moon
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Printer
import com.composables.icons.lucide.Share2
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.Trash2
import com.composables.icons.lucide.TriangleAlert
import com.tribetails.auntieos.domain.CoverageRules
import com.tribetails.auntieos.domain.DEFAULT_COVERAGE_RULES
import com.tribetails.auntieos.domain.FieldDraft
import com.tribetails.auntieos.domain.MAX_GAP_FIELD
import com.tribetails.auntieos.domain.PackageNumberField
import com.tribetails.auntieos.domain.closeFieldEdits
import com.tribetails.auntieos.domain.packageFieldKey
import com.tribetails.auntieos.domain.packageNote
import com.tribetails.auntieos.domain.typeMaxGap
import com.tribetails.auntieos.domain.typePackageField
import com.tribetails.auntieos.domain.uniqueCopyName
import com.tribetails.auntieos.domain.MaxGapParse
import com.tribetails.auntieos.domain.PackageFieldParse
import com.tribetails.auntieos.domain.dateRangeRefusal
import com.tribetails.auntieos.domain.parseBufferHours
import com.tribetails.auntieos.domain.parseDiscountPct
import com.tribetails.auntieos.domain.parseMaxGapHours
import com.tribetails.auntieos.domain.DayPattern
import com.tribetails.auntieos.domain.Duration
import com.tribetails.auntieos.domain.Package
import com.tribetails.auntieos.domain.PinnedTime
import com.tribetails.auntieos.domain.PriceContext
import com.tribetails.auntieos.domain.PricedDayRow
import com.tribetails.auntieos.domain.QuoteInput
import com.tribetails.auntieos.domain.Visit
import com.tribetails.auntieos.domain.alignPinnedToDurations
import com.tribetails.auntieos.domain.buildDayPatterns
import com.tribetails.auntieos.domain.dateLabel
import com.tribetails.auntieos.domain.daysBetween
import com.tribetails.auntieos.domain.durationsFromServiceRates
import com.tribetails.auntieos.domain.effectiveVisits
import com.tribetails.auntieos.domain.gapWarnings
import com.tribetails.auntieos.domain.minutesToInput
import com.tribetails.auntieos.domain.minutesToTime
import com.tribetails.auntieos.domain.normalizePackage
import com.tribetails.auntieos.domain.packagesFromPatterns
import com.tribetails.auntieos.domain.pricePackage
import com.tribetails.auntieos.domain.quoteText
import com.tribetails.auntieos.domain.timeToMinutes
import com.tribetails.auntieos.domain.todayIso
import com.tribetails.auntieos.domain.uid
import com.tribetails.auntieos.domain.visitsFromPattern
import com.tribetails.auntieos.domain.visitsFromPinned
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChip
import com.tribetails.auntieos.ui.components.AuntieDropdownField
import com.tribetails.auntieos.ui.components.AuntieField
import com.tribetails.auntieos.ui.components.AuntieIconBtn
import com.tribetails.auntieos.ui.components.AuntieTextBtn
import com.tribetails.auntieos.ui.components.AuntieScreenScaffold
import com.tribetails.auntieos.ui.components.DenInfoTip
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.DenScreenHeading
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.theme.AuntieTheme
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.util.Locale
import kotlin.math.floor
import com.tribetails.auntieos.ui.components.RailScreen
import com.tribetails.auntieos.ui.components.railKicker

/**
 * Android parity with the web Coverage Package Builder (full PackageBuilder_7
 * model). The in-progress quote (client, dates, per-client rules, packages) is
 * session UI state; schedule suggestions and pricing are the pure
 * `domain/CoveragePackage.kt` functions.
 *
 * WHERE THE MENU COMES FROM (issue #693). Visit lengths and prices are the
 * operator's KinCare types, read through [CoveragePackageViewModel.loadSettings]
 * from `business_settings` and edited in Settings. The "Visit menu" panel that
 * edited a second durations list on `coverage_package_config/config` is gone, so
 * a package can only quote a price Settings actually holds.
 */
private enum class DateTarget { START, END }
/** What the last destructive action can give back (#1605). */
private class UndoEntry(val label: String, val restore: () -> Unit)
private class QuoteSnapshot(
    val packages: List<Package>, val detailId: String?, val clientName: String, val startDate: String,
    val endDate: String, val rules: CoverageRules, val overnightDurationId: String,
)

@OptIn(ExperimentalLayoutApi::class, ExperimentalMaterial3Api::class)
@Composable
fun CoveragePackageScreen(
    onBack: () -> Unit,
    viewModel: CoveragePackageViewModel = viewModel<CoveragePackageViewModel>(),
) {
    val c = AuntieTheme.colors
    val context = LocalContext.current
    val clipboard = LocalClipboardManager.current
    val focusManager = LocalFocusManager.current
    val uiState by viewModel.uiState.collectAsState()
    val settings = uiState.businessSettings

    LaunchedEffect(Unit) { viewModel.loadSettings() }

    // The menu is the operator's KinCare types, read-only here and edited in Settings.
    val durations = remember(settings) { durationsFromServiceRates(settings.serviceRates, settings.serviceDurations) }

    // Session quote state (rules are PER-CLIENT — never in the saved config).
    var rules by remember { mutableStateOf(DEFAULT_COVERAGE_RULES) }
    // What is typed in Max gap and in each package's Discount % and Buffer (hrs), kept apart
    // from the values pricing uses (#1582, #1593). Once a field is touched its text stays as
    // typed, and a refused entry shows its message under the field.
    //
    // A refused entry prices at the value the field held BEFORE THE EDIT BEGAN (#2021). It
    // used to keep "the last good value", which typed a key at a time is whatever prefix
    // last parsed: "150" left the package 15% off. `typeIntoFields` in the domain holds the
    // rule. An edit ends ([endFieldEdits]) when the field loses focus, on the keyboard's
    // Done, and when anything else on the quote is used: a phone keeps a text field focused
    // through a button tap, so focus alone would let "20", Copy quote, then one more "0"
    // fall back past the 20.
    var drafts by remember { mutableStateOf<Map<String, FieldDraft>>(emptyMap()) }
    fun endFieldEdits() { drafts = closeFieldEdits(drafts) }
    val gapText = drafts[MAX_GAP_FIELD]?.text
    val gapError = gapText?.let { (parseMaxGapHours(it) as? MaxGapParse.Refused)?.message }
    var clientName by remember { mutableStateOf("") }
    // A fresh quote opens on today rather than blank (issue #693).
    var startDate by remember { mutableStateOf(todayIso()) }
    var endDate by remember { mutableStateOf("") }
    var packages by remember { mutableStateOf<List<Package>>(emptyList()) }
    // Whether this quote has had its Lean / Balance / Premium tiers built. A flag
    // rather than "the list is empty" because deleting all three is a decision,
    // and the tiers must not grow back the next time the menu arrives.
    var tiersSeeded by remember { mutableStateOf(false) }
    var overnightDurationId by remember { mutableStateOf("") }
    var detailId by remember { mutableStateOf<String?>(null) }
    var datePickerFor by remember { mutableStateOf<DateTarget?>(null) }

    // Draft rows.
    var newPinLabel by remember { mutableStateOf("") }
    var newPinTime by remember { mutableStateOf("07:00") }
    var newPinDurId by remember { mutableStateOf("") }
    var formError by remember { mutableStateOf<String?>(null) }

    val days = daysBetween(startDate, endDate)
    val nights = (days - 1).coerceAtLeast(0)
    // End before Start is refused under End and prices nothing (#1593).
    val dateError = dateRangeRefusal(startDate, endDate)

    // Keep overnight selection pointing at a real overnight-kind duration.
    LaunchedEffect(durations) {
        val overnights = durations.filter { it.kind == "overnight" }
        if (overnights.isNotEmpty() && overnights.none { it.id == overnightDurationId }) {
            overnightDurationId = overnights.first().id
        }
    }
    // Date range shrank: drop overnight toggles / day overrides for days that no longer exist.
    // A refused (reversed) range is not a shrink: picking the wrong End must not wipe the
    // operator's overnight nights and day edits (#1593).
    LaunchedEffect(nights, days, dateError) {
        if (dateError != null) return@LaunchedEffect
        packages = packages.map { p ->
            val keptNights = p.overnightNights.filterKeys { it < nights }
            val keptDays = p.dayOverrides.filterKeys { it < days }
            if (keptNights.size == p.overnightNights.size && keptDays.size == p.dayOverrides.size) p
            else p.copy(overnightNights = keptNights, dayOverrides = keptDays)
        }
    }

    val overnightDuration = durations.firstOrNull { it.id == overnightDurationId }
    val visitDurations = durations.filter { it.kind == "visit" }

    // The one thing the last destructive action can give back (#1605). Trashing a
    // package or visit, resetting a day and Start new quote all wipe instantly, so each
    // leaves its undo here; the next destructive action replaces it.
    var undo by remember { mutableStateOf<UndoEntry?>(null) }
    /** Applies [apply] to one package and offers [restore] (run on that package as it is then) as the undo. */
    fun patchUndoable(id: String, label: String, apply: (Package) -> Package, restore: (Package) -> Package) {
        endFieldEdits()
        packages = packages.map { if (it.id == id) apply(it) else it }
        undo = UndoEntry(label) { packages = packages.map { if (it.id == id) restore(it) else it } }
    }
    /** Every change to a package made anywhere but its Discount and Buffer fields. */
    fun patchPackage(id: String, block: (Package) -> Package) {
        endFieldEdits()
        packages = packages.map { if (it.id == id) block(it) else it }
    }
    /** Every change to the client's rules made anywhere but the Max gap field. */
    fun patchRules(block: (CoverageRules) -> CoverageRules) {
        endFieldEdits()
        rules = block(rules)
    }

    fun addPinned() {
        if (newPinLabel.isBlank() || newPinTime.isBlank() || newPinDurId.isBlank()) {
            formError = "Enter a label, time, and visit length for the pinned visit."
            return
        }
        patchRules { it.copy(pinnedTimes = it.pinnedTimes + PinnedTime(uid(), newPinLabel.trim(), newPinTime, newPinDurId)) }
        newPinLabel = ""; newPinTime = "07:00"; newPinDurId = ""; formError = null
    }

    val suggestions = buildDayPatterns(durations, rules.pinnedTimes, rules.maxGapHours, rules.wakeStart, rules.wakeEnd)

    // The menu arrives asynchronously. Repoint the shipped default pin (it names a
    // length id from the deleted builder-owned menu, and #728 made the service
    // NAME the id, so the pin only resolves against the real KinCare types once
    // they load) and then, once, build the three tiers from the repointed rules
    // (issue #694). Both live in one effect so the seed never runs against a pin
    // that has not been aligned yet: keyed on `durations` alone the seed would also
    // rebuild the tiers under an operator who had already edited or deleted them.
    LaunchedEffect(durations) {
        rules = alignPinnedToDurations(rules, durations)
        if (!tiersSeeded && durations.isNotEmpty()) {
            val aligned = buildDayPatterns(durations, rules.pinnedTimes, rules.maxGapHours, rules.wakeStart, rules.wakeEnd)
            packages = packages + packagesFromPatterns(aligned)
            tiersSeeded = true
        }
    }

    // #2022: a new card lands under the three tall tiers and the day-by-day
    // opens under every card, both out of view. Whatever was just added or
    // opened is brought into view once it has been laid out.
    var revealCardId by remember { mutableStateOf<String?>(null) }
    var revealDetail by remember { mutableStateOf(false) }
    fun newPackage(name: String, visits: List<Visit>) {
        endFieldEdits()
        val pkg = normalizePackage(id = uid(), name = name, visits = visits)
        packages = packages + pkg
        detailId = pkg.id
        formError = null
        revealCardId = pkg.id
    }
    fun startNewQuote() {
        // Everything this wipes comes back whole with Undo (#1605).
        val before = QuoteSnapshot(packages, detailId, clientName, startDate, endDate, rules, overnightDurationId)
        // Kept as entries nobody is typing in (#2021).
        val beforeDrafts = closeFieldEdits(drafts)
        undo = UndoEntry("Started a new quote.") {
            packages = before.packages; detailId = before.detailId; clientName = before.clientName
            startDate = before.startDate; endDate = before.endDate; rules = before.rules
            overnightDurationId = before.overnightDurationId
            // The Max gap text and each package's typed Discount and Buffer come back
            // with the values they feed (#1582, #1593).
            drafts = beforeDrafts
        }
        detailId = null; clientName = ""; startDate = todayIso(); endDate = ""
        // Rules are per-client, so reset them for the next one, repointed at the menu
        // (#728 made the service NAME the duration id, so the shipped pin needs realigning).
        val freshRules = alignPinnedToDurations(DEFAULT_COVERAGE_RULES, durations)
        rules = freshRules
        drafts = emptyMap()
        // The next quote opens the way this one did: the three tiers already built.
        packages = packagesFromPatterns(
            buildDayPatterns(
                durations,
                freshRules.pinnedTimes,
                freshRules.maxGapHours,
                freshRules.wakeStart,
                freshRules.wakeEnd,
            ),
        )
    }

    val ctx = PriceContext(days, nights, durations, overnightDuration)
    val detailPkg = packages.firstOrNull { it.id == detailId }
    val detailPriced = detailPkg?.let { pricePackage(it, ctx) }

    datePickerFor?.let { target ->
        val currentIso = if (target == DateTarget.START) startDate else endDate
        val initial = runCatching { LocalDate.parse(currentIso) }.getOrNull() ?: LocalDate.now()
        val pickerState = rememberDatePickerState(initialSelectedDateMillis = initial.atStartOfDay(ZoneId.of("UTC")).toInstant().toEpochMilli())
        DatePickerDialog(
            onDismissRequest = { datePickerFor = null },
            confirmButton = {
                AuntieTextBtn(onClick = {
                    pickerState.selectedDateMillis?.let { ms ->
                        val picked = Instant.ofEpochMilli(ms).atZone(ZoneId.of("UTC")).toLocalDate().toString()
                        endFieldEdits()
                        if (target == DateTarget.START) startDate = picked else endDate = picked
                    }
                    datePickerFor = null
                }) { Text("OK") }
            },
            dismissButton = { AuntieTextBtn(onClick = { datePickerFor = null }) { Text("Cancel") } },
        ) { DatePicker(state = pickerState) }
    }

    AuntieScreenScaffold(title = "Coverage Packages", onBack = onBack, imePaddingEnabled = true) {
      Box(modifier = Modifier.fillMaxSize()) {
        Column(
            modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()).padding(horizontal = 16.dp, vertical = 16.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            DenScreenHeading(
                kicker = railKicker(RailScreen.PACKAGES),
                title = "Coverage",
                accentTail = "packages.",
                subtitle = "Set this household's rules, then build packages: mix any visit lengths, pick which nights get an overnight. Lengths and prices come from your KinCare types in Settings.",
            )

            uiState.error?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Something went wrong", icon = Lucide.TriangleAlert) {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }

            if (durations.isEmpty()) {
                AuntieBanner(tone = AuntieBannerTone.Warning, title = "No KinCare types yet", icon = Lucide.TriangleAlert) {
                    Text("Add your service lengths and prices under Settings, KinCare types. Packages price from that list.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }

            // ── coverage rules ───────────────────────────────────────────────
            DenPanel(title = "Coverage rules for this household", subtitle = "Per household: they travel with this quote, not with your KinCare types. Seed the suggestions and gap warnings.") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        TimeField(label = "Day starts", value = rules.wakeStart, onChange = { v -> patchRules { it.copy(wakeStart = v) } }, modifier = Modifier.weight(1f))
                        TimeField(label = "Day ends", value = rules.wakeEnd, onChange = { v -> patchRules { it.copy(wakeEnd = v) } }, modifier = Modifier.weight(1f))
                    }
                    AuntieField(
                        value = gapText ?: numText(rules.maxGapHours),
                        onValueChange = { typed ->
                            val (nextDrafts, nextRules) = typeMaxGap(drafts, rules, typed)
                            drafts = nextDrafts; rules = nextRules
                        },
                        label = "Max gap between visits (hrs)",
                        isError = gapError != null,
                        keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                        keyboardActions = KeyboardActions(onDone = { endFieldEdits(); focusManager.clearFocus() }),
                        modifier = Modifier.fillMaxWidth(0.5f),
                        fieldModifier = Modifier.onFocusChanged { if (!it.isFocused) endFieldEdits() },
                    )
                    gapError?.let {
                        Text("$it Prices still use ${numText(rules.maxGapHours)}h.", style = AuntieTheme.typography.bodySmall, color = c.error)
                    }
                    val overnightOptions = durations.filter { it.kind == "overnight" }
                    if (overnightOptions.isNotEmpty()) {
                        Text("Overnight duration", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            overnightOptions.forEach { d ->
                                AuntieChip(selected = overnightDurationId == d.id, onClick = { endFieldEdits(); overnightDurationId = d.id }, label = "${d.label} · $${money(d.price)}")
                            }
                        }
                    }

                    // #1595: a label and a tip, not a label with its explanation run on.
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text(PINNED_VISITS_LABEL, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        Spacer(Modifier.width(6.dp))
                        DenInfoTip(PINNED_VISITS_TIP)
                    }
                    rules.pinnedTimes.forEach { p ->
                        Row(modifier = Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(8.dp)).padding(horizontal = 12.dp, vertical = 8.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
                            Text(p.label, style = AuntieTheme.typography.titleSmall, color = c.textPrimary, modifier = Modifier.weight(2f))
                            Text(pinnedTimeLabel(p), style = AuntieTheme.typography.bodySmall, color = c.primary, modifier = Modifier.weight(1f))
                            Text(durations.firstOrNull { it.id == p.durationId }?.label ?: "", style = AuntieTheme.typography.bodySmall, color = c.textDim, modifier = Modifier.weight(1f))
                            AuntieIconBtn(onClick = {
                                val at = rules.pinnedTimes.indexOfFirst { it.id == p.id }
                                patchRules { r -> r.copy(pinnedTimes = r.pinnedTimes.filter { it.id != p.id }) }
                                undo = UndoEntry("Removed the pinned visit \"${p.label}\".") {
                                    if (rules.pinnedTimes.none { it.id == p.id }) {
                                        rules = rules.copy(pinnedTimes = rules.pinnedTimes.take(at) + p + rules.pinnedTimes.drop(at))
                                    }
                                }
                            }) {
                                Icon(Lucide.Trash2, contentDescription = "Remove ${p.label}", tint = c.textDim, modifier = Modifier.size(16.dp))
                            }
                        }
                    }
                    AuntieField(value = newPinLabel, onValueChange = { newPinLabel = it }, placeholder = "e.g. Medication", modifier = Modifier.fillMaxWidth())
                    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.Bottom, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                        TimeField(label = "At", value = newPinTime, onChange = { newPinTime = it }, modifier = Modifier.weight(1f))
                        PrimaryButton(label = "Add", onClick = { addPinned() }, leading = { Icon(Lucide.Plus, contentDescription = null, tint = c.background, modifier = Modifier.size(16.dp)) })
                    }
                    if (visitDurations.isNotEmpty() || durations.isNotEmpty()) {
                        FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                            durations.forEach { d ->
                                AuntieChip(selected = newPinDurId == d.id, onClick = { newPinDurId = d.id }, label = d.label)
                            }
                        }
                    }
                    formError?.let { msg ->
                        AuntieBanner(tone = AuntieBannerTone.Warning, title = "Check your entry", icon = Lucide.TriangleAlert) {
                            Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                    }
                }
            }

            // ── coverage window ──────────────────────────────────────────────
            DenPanel(title = "Coverage window", subtitle = "The stay's dates. Packages price across this range.") {
                Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                    AuntieField(value = clientName, onValueChange = { clientName = it }, label = "Kinfolk (optional)", placeholder = "Kinfolk name", modifier = Modifier.fillMaxWidth())
                    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        DateField(label = "Start", value = startDate, onClick = { datePickerFor = DateTarget.START }, modifier = Modifier.weight(1f))
                        DateField(label = "End", value = endDate, onClick = { datePickerFor = DateTarget.END }, error = dateError, modifier = Modifier.weight(1f))
                    }
                    if (days > 0) {
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            Icon(Lucide.CalendarDays, contentDescription = null, tint = c.textFaint, modifier = Modifier.size(16.dp))
                            Text("$days day${if (days != 1) "s" else ""} of coverage · $nights night${if (nights != 1) "s" else ""} available", style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                        }
                    }
                    // Start date now defaults to today, so it no longer signals "there
                    // is a quote here"; anything the operator actually typed does.
                    if (packages.isNotEmpty() || clientName.isNotBlank() || endDate.isNotBlank() || startDate != todayIso()) {
                        GhostButton(label = "Start new quote", onClick = { startNewQuote() })
                    }
                }
            }

            // ── packages ─────────────────────────────────────────────────────
            DenPanel(
                title = "Packages",
                subtitle = "Lean, Balance and Premium are built from this household's rules the moment a quote opens; build your own beside them. Mix any visit lengths, a 15-min lunch check-in with a 60-min evening, however you like.",
                trailing = { PrimaryButton(label = "New package", onClick = { newPackage("Package ${packages.size + 1}", visitsFromPinned(rules.pinnedTimes)) }, leading = { Icon(Lucide.Plus, contentDescription = null, tint = c.background, modifier = Modifier.size(14.dp)) }) },
            ) {
                if (suggestions.isNotEmpty()) {
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.padding(bottom = 12.dp)) {
                        suggestions.forEach { s ->
                            GhostButton(label = "Add ${s.strategyLabel} ($${money(s.dayTotal)}/day)", leading = { Icon(Lucide.Sparkles, contentDescription = null, tint = c.primary, modifier = Modifier.size(12.dp)) }, onClick = { newPackage(s.strategyLabel, visitsFromPattern(s)) })
                        }
                    }
                }
                if (packages.isEmpty()) {
                    EmptyHint("Every tier here was deleted. Add one back above, or start an empty package and change any visit's time and length.")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        packages.forEach { pkg ->
                            val cardInView = remember(pkg.id) { BringIntoViewRequester() }
                            LaunchedEffect(revealCardId, pkg.id) {
                                if (revealCardId == pkg.id) {
                                    cardInView.bringIntoView()
                                    revealCardId = null
                                }
                            }
                            Box(Modifier.bringIntoViewRequester(cardInView)) {
                            PackageCard(
                                pkg = pkg,
                                priced = pricePackage(pkg, ctx),
                                durations = durations,
                                visitDurations = visitDurations,
                                overnightDuration = overnightDuration,
                                days = days,
                                nights = nights,
                                startDate = startDate,
                                maxGapHours = rules.maxGapHours,
                                datesRefused = dateError != null,
                                // Read off the rules and the visits as they are now, never stored (#1858).
                                note = packageNote(pkg, suggestions),
                                discountText = drafts[packageFieldKey(pkg.id, PackageNumberField.DISCOUNT)]?.text,
                                bufferText = drafts[packageFieldKey(pkg.id, PackageNumberField.BUFFER)]?.text,
                                onFieldText = { field, typed ->
                                    packages.firstOrNull { it.id == pkg.id }?.let { current ->
                                        val (nextDrafts, nextPkg) = typePackageField(drafts, current, field, typed)
                                        drafts = nextDrafts
                                        packages = packages.map { if (it.id == pkg.id) nextPkg else it }
                                    }
                                },
                                onEndFieldEdit = { endFieldEdits() },
                                onFieldDone = { endFieldEdits(); focusManager.clearFocus() },
                                warnings = gapWarnings(pkg.visits, rules.wakeStart, rules.wakeEnd, rules.maxGapHours, com.tribetails.auntieos.domain.Coverage(null, null, false)),
                                isDetail = detailId == pkg.id,
                                onPatch = { block -> patchPackage(pkg.id, block) },
                                onDuplicate = {
                                    endFieldEdits()
                                    val copy = pkg.copy(id = uid(), name = uniqueCopyName(pkg.name, packages.map { it.name }), visits = pkg.visits.map { it.copy(id = uid()) }, dayOverrides = emptyMap())
                                    packages = packages + copy; detailId = copy.id; revealCardId = copy.id
                                },
                                onPatchUndoable = { label, apply, restore -> patchUndoable(pkg.id, label, apply, restore) },
                                onRemove = {
                                    endFieldEdits()
                                    val at = packages.indexOfFirst { it.id == pkg.id }
                                    val gone = pkg
                                    val wasOpen = detailId == pkg.id
                                    packages = packages.filter { it.id != pkg.id }
                                    if (wasOpen) detailId = null
                                    undo = UndoEntry("Deleted package \"${gone.name}\".") {
                                        if (packages.none { it.id == gone.id }) {
                                            packages = packages.take(at) + gone + packages.drop(at)
                                            if (wasOpen) detailId = gone.id
                                        }
                                    }
                                },
                                onToggleDetail = {
                                    endFieldEdits()
                                    val opening = detailId != pkg.id
                                    detailId = if (opening) pkg.id else null
                                    if (opening) revealDetail = true
                                },
                                wakeStart = rules.wakeStart,
                            )
                            }
                        }
                    }
                }
            }

            // ── day-by-day detail ────────────────────────────────────────────
            if (detailPkg != null && detailPriced != null && days > 0) {
                val detailInView = remember { BringIntoViewRequester() }
                LaunchedEffect(revealDetail) {
                    if (revealDetail) {
                        detailInView.bringIntoView()
                        revealDetail = false
                    }
                }
                Box(Modifier.bringIntoViewRequester(detailInView)) {
                DenPanel(title = "${if (clientName.isNotBlank()) "$clientName · " else ""}${detailPkg.name}", detail = "$days day${if (days != 1) "s" else ""}${if (startDate.isNotBlank()) " · ${dateLabel(startDate, 0)} – ${dateLabel(startDate, days - 1)}" else ""}") {
                    val quote = quoteText(QuoteInput(clientName, startDate, days, detailPkg, detailPriced))
                    FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        GhostButton(label = "Copy quote", leading = { Icon(Lucide.Copy, contentDescription = null, tint = c.textPrimary, modifier = Modifier.size(14.dp)) }, onClick = { endFieldEdits(); clipboard.setText(AnnotatedString(quote)) })
                        GhostButton(label = "Share", leading = { Icon(Lucide.Share2, contentDescription = null, tint = c.textPrimary, modifier = Modifier.size(14.dp)) }, onClick = {
                            endFieldEdits()
                            val send = Intent(Intent.ACTION_SEND).apply { type = "text/plain"; putExtra(Intent.EXTRA_SUBJECT, "TribeTails Coverage Package"); putExtra(Intent.EXTRA_TEXT, quote) }
                            context.startActivity(Intent.createChooser(send, "Share quote"))
                        })
                        PrimaryButton(label = "Print / Save PDF", leading = { Icon(Lucide.Printer, contentDescription = null, tint = c.background, modifier = Modifier.size(14.dp)) }, onClick = { endFieldEdits(); printQuote(context, clientName, quote) })
                    }
                    Spacer(Modifier.height(12.dp))
                    Column(verticalArrangement = Arrangement.spacedBy(12.dp)) {
                        detailPriced.rows.forEach { row ->
                            DayDetailRow(
                                row = row, pkg = detailPkg, durations = durations, startDate = startDate, wakeStart = rules.wakeStart,
                                onPatch = { block -> patchPackage(detailPkg.id, block) },
                                onPatchUndoable = { label, apply, restore -> patchUndoable(detailPkg.id, label, apply, restore) },
                            )
                        }
                    }
                    Spacer(Modifier.height(12.dp))
                    Row(modifier = Modifier.fillMaxWidth().background(c.surface, RoundedCornerShape(12.dp)).padding(16.dp), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(12.dp)) {
                        Column(Modifier.weight(1f)) {
                            Text(if (clientName.isNotBlank()) "$clientName's package" else "Package total", style = AuntieTheme.typography.titleLarge, color = c.textPrimary)
                            Text("${detailPkg.name} · $days day${if (days != 1) "s" else ""}${if (detailPriced.discountPct > 0) " · ${detailPkg.discountLabel.ifBlank { "Discount" }} ${numText(detailPriced.discountPct)}% off $${money(detailPriced.subtotal)}" else ""}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                        Text("$${money(detailPriced.total)}", style = AuntieTheme.typography.displayMedium, color = c.primary, fontWeight = FontWeight.SemiBold)
                    }
                }
                }
            }
        }
        // #1605: pinned over the bottom of the screen, not at the top of the scroll, so
        // the Undo is in view wherever the trash was pressed.
        undo?.let { entry ->
            Box(
                modifier = Modifier.align(Alignment.BottomCenter).fillMaxWidth().padding(16.dp)
                    .background(c.surface, RoundedCornerShape(12.dp)),
            ) {
                AuntieBanner(
                    tone = AuntieBannerTone.Info,
                    dismissible = true,
                    onDismiss = { undo = null },
                    trailing = { GhostButton(label = "Undo", onClick = { endFieldEdits(); entry.restore(); undo = null }) },
                ) {
                    Text(entry.label, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
        }
      }
    }
}

@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun PackageCard(
    pkg: Package,
    priced: com.tribetails.auntieos.domain.PricedPackage,
    durations: List<Duration>,
    visitDurations: List<Duration>,
    overnightDuration: Duration?,
    days: Int,
    nights: Int,
    startDate: String,
    maxGapHours: Double,
    datesRefused: Boolean,
    note: String,
    discountText: String?,
    bufferText: String?,
    onFieldText: (PackageNumberField, String) -> Unit,
    onEndFieldEdit: () -> Unit,
    onFieldDone: () -> Unit,
    warnings: List<String>,
    isDetail: Boolean,
    wakeStart: String,
    onPatch: ((Package) -> Package) -> Unit,
    onPatchUndoable: (label: String, apply: (Package) -> Package, restore: (Package) -> Package) -> Unit,
    onDuplicate: () -> Unit,
    onRemove: () -> Unit,
    onToggleDetail: () -> Unit,
) {
    val c = AuntieTheme.colors
    // Derived from the typed text, so the message lives exactly as long as the bad entry (#1593).
    val discountError = discountText?.let { (parseDiscountPct(it) as? PackageFieldParse.Refused)?.message }
    val bufferError = bufferText?.let { (parseBufferHours(it) as? PackageFieldParse.Refused)?.message }
    Column(
        modifier = Modifier.fillMaxWidth()
            .border(width = if (isDetail) 1.5.dp else 1.dp, color = if (isDetail) c.primary else c.border, shape = RoundedCornerShape(12.dp))
            .background(if (isDetail) c.surfaceGlass else c.surface, RoundedCornerShape(12.dp))
            .padding(16.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
    ) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuntieField(value = pkg.name, onValueChange = { v -> onPatch { it.copy(name = v) } }, placeholder = "Package name", modifier = Modifier.weight(1f))
            AuntieIconBtn(onClick = onDuplicate) { Icon(Lucide.Copy, contentDescription = "Duplicate", tint = c.textDim, modifier = Modifier.size(16.dp)) }
            AuntieIconBtn(onClick = onRemove) { Icon(Lucide.Trash2, contentDescription = "Delete package", tint = c.textDim, modifier = Modifier.size(16.dp)) }
        }

        // One line saying this tier could not meet the client's rules as written
        // and what it built instead (issue #694), for as long as that is still true
        // of the rules and of the visits below (#1858).
        if (note.isNotBlank()) {
            Text(note, style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }

        SectionLabel("Every day of the stay")
        pkg.visits.sortedBy { it.time }.forEach { v ->
            VisitEditorRow(visit = v, durations = durations, onPatch = { patch -> onPatch { p -> p.copy(visits = p.visits.map { if (it.id == v.id) patch(it) else it }) } }, onRemove = {
                val at = pkg.visits.indexOfFirst { it.id == v.id }
                onPatchUndoable(
                    "Removed the ${v.label.ifBlank { "visit" }} from \"${pkg.name}\".",
                    { p -> p.copy(visits = p.visits.filter { it.id != v.id }) },
                    { p -> if (p.visits.any { it.id == v.id }) p else p.copy(visits = p.visits.take(at) + v + p.visits.drop(at)) },
                )
            })
        }
        if (pkg.visits.isEmpty()) Text("No visits yet.", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
        GhostButton(label = "Add visit", onClick = {
            onPatch { p -> p.copy(visits = p.visits + Visit(uid(), timeToMinutes(wakeStart) ?: 720, visitDurations.firstOrNull()?.id ?: "", "Check-in")) }
        }, leading = { Icon(Lucide.Plus, contentDescription = null, tint = c.primary, modifier = Modifier.size(14.dp)) })

        if (warnings.isNotEmpty()) {
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Lucide.TriangleAlert, contentDescription = null, tint = c.primary, modifier = Modifier.size(14.dp))
                Column { warnings.forEach { Text("$it, over your ${numText(maxGapHours)}h max gap on a night with no overnight", style = AuntieTheme.typography.bodySmall, color = c.textDim) } }
            }
        }

        SectionLabel("Overnights")
        Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.spacedBy(12.dp)) {
            TimeField(label = "Starts", value = pkg.overnightStart, onChange = { v -> onPatch { it.copy(overnightStart = v) } }, modifier = Modifier.weight(1f))
            AuntieField(
                value = bufferText ?: numText(pkg.overnightBufferHours),
                onValueChange = { v -> onFieldText(PackageNumberField.BUFFER, v) },
                label = "Buffer (hrs)",
                isError = bufferError != null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onFieldDone() }),
                modifier = Modifier.weight(1f),
                fieldModifier = Modifier.onFocusChanged { if (!it.isFocused) onEndFieldEdit() },
            )
        }
        bufferError?.let {
            Text("$it Prices still use ${numText(pkg.overnightBufferHours)}h.", style = AuntieTheme.typography.bodySmall, color = c.error)
        }
        if (overnightDuration != null) {
            val endMin = timeToMinutes(pkg.overnightStart)?.let { it + overnightDuration.minutes }
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Icon(Lucide.Moon, contentDescription = null, tint = c.textDim, modifier = Modifier.size(12.dp))
                Text("${overnightDuration.label} → covers until ${endMin?.let { minutesToTime(it) } ?: ""}, plus one free visit the next day", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        if (nights == 0) {
            Text(if (days > 0) "Single day, no nights." else if (datesRefused) "Fix the end date above." else "Set a date range above.", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
        } else if (overnightDuration == null) {
            Text("No overnight duration defined (add one to the menu).", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
        } else {
            FlowRow(horizontalArrangement = Arrangement.spacedBy(8.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
                (0 until nights).forEach { i ->
                    AuntieChip(selected = pkg.overnightNights[i] == true, onClick = { onPatch { it.copy(overnightNights = it.overnightNights + (i to (it.overnightNights[i] != true))) } }, label = dateLabel(startDate, i, monthDayOnly = true).ifBlank { "N${i + 1}" })
                }
            }
        }

        SectionLabel("Discount")
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuntieField(value = pkg.discountLabel, onValueChange = { v -> onPatch { it.copy(discountLabel = v) } }, placeholder = "e.g. Military", modifier = Modifier.weight(2f))
            AuntieField(
                value = discountText ?: if (pkg.discountPct == 0.0) "" else numText(pkg.discountPct),
                onValueChange = { v -> onFieldText(PackageNumberField.DISCOUNT, v) },
                placeholder = "0",
                isError = discountError != null,
                keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal, imeAction = ImeAction.Done),
                keyboardActions = KeyboardActions(onDone = { onFieldDone() }),
                modifier = Modifier.weight(1f),
                fieldModifier = Modifier.onFocusChanged { if (!it.isFocused) onEndFieldEdit() },
            )
        }
        discountError?.let {
            Text("$it Prices still use ${numText(pkg.discountPct)}%.", style = AuntieTheme.typography.bodySmall, color = c.error)
        }

        if (days == 0) {
            Text(if (datesRefused) "Fix the end date above to price this." else "Set a date range to price this.", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
        } else {
            Column(verticalArrangement = Arrangement.spacedBy(2.dp), modifier = Modifier.padding(top = 8.dp)) {
                TotalLine("Subtotal", "$${money(priced.subtotal)}", c.textDim)
                if (priced.discountPct > 0) TotalLine("${pkg.discountLabel.ifBlank { "Discount" }} (${numText(priced.discountPct)}%)", "−$${money(priced.discount)}", c.primary)
                TotalLine("Total", "$${money(priced.total)}", c.textPrimary, bold = true)
                GhostButton(label = if (isDetail) "Hide day-by-day" else "View day-by-day", onClick = onToggleDetail)
            }
        }
    }
}

@Composable
private fun VisitEditorRow(visit: Visit, durations: List<Duration>, onPatch: ((Visit) -> Visit) -> Unit, onRemove: () -> Unit) {
    val c = AuntieTheme.colors
    Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        TimeField(label = null, value = minutesToInput(visit.time), onChange = { v -> timeToMinutes(v)?.let { m -> onPatch { it.copy(time = m) } } }, modifier = Modifier.weight(1.1f))
        AuntieDropdownField(
            value = visit.durationId,
            options = durations.map { it.id },
            onSelect = { id -> onPatch { it.copy(durationId = id) } },
            displayText = { id -> durations.firstOrNull { it.id == id }?.let { "${it.label} · $${money(it.price)}" } ?: "length…" },
            modifier = Modifier.weight(1.6f),
        )
        AuntieField(value = visit.label, onValueChange = { v -> onPatch { it.copy(label = v) } }, placeholder = "Label", modifier = Modifier.weight(1f))
        AuntieIconBtn(onClick = onRemove) { Icon(Lucide.Trash2, contentDescription = "Remove visit", tint = c.textDim, modifier = Modifier.size(14.dp)) }
    }
}

@Composable
private fun DayDetailRow(
    row: PricedDayRow, pkg: Package, durations: List<Duration>, startDate: String, wakeStart: String,
    onPatch: ((Package) -> Package) -> Unit,
    onPatchUndoable: (label: String, apply: (Package) -> Package, restore: (Package) -> Package) -> Unit,
) {
    val c = AuntieTheme.colors
    val dayVisits = effectiveVisits(pkg, row.dayIndex).sortedBy { it.time }
    Column(modifier = Modifier.fillMaxWidth().border(1.dp, c.border, RoundedCornerShape(8.dp)).padding(12.dp), verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            Text("Day ${row.dayIndex + 1}", style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
            if (startDate.isNotBlank()) Text(dateLabel(startDate, row.dayIndex), style = AuntieTheme.typography.bodySmall, color = c.textFaint, modifier = Modifier.weight(1f))
            else Spacer(Modifier.weight(1f))
            Text("$${money(row.dayCost)}", style = AuntieTheme.typography.titleSmall, color = c.primary)
        }
        Text(
            if (row.isOvernight && row.overnightStartMin != null) "Overnight: ${row.overnightLabel} from ${minutesToTime(row.overnightStartMin.toDouble())}"
            else if (row.canOvernight) "No overnight" else "Household home, no overnight",
            style = AuntieTheme.typography.bodySmall, color = c.textDim,
        )

        if (row.customized) {
            dayVisits.forEach { v ->
                VisitEditorRow(visit = v, durations = durations, onPatch = { patch -> onPatch { p -> p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to (p.dayOverrides[row.dayIndex] ?: emptyList()).map { if (it.id == v.id) patch(it) else it })) } }, onRemove = {
                    val at = (pkg.dayOverrides[row.dayIndex] ?: emptyList()).indexOfFirst { it.id == v.id }
                    onPatchUndoable(
                        "Removed the ${v.label.ifBlank { "visit" }} from day ${row.dayIndex + 1}.",
                        { p -> p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to (p.dayOverrides[row.dayIndex] ?: emptyList()).filter { it.id != v.id })) },
                        { p ->
                            val cur = p.dayOverrides[row.dayIndex]
                            if (cur == null || cur.any { it.id == v.id }) p
                            else p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to (cur.take(at) + v + cur.drop(at))))
                        },
                    )
                })
            }
            if (dayVisits.isEmpty()) Text("No visits this day.", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
            GhostButton(label = "Add visit to this day", onClick = { onPatch { p -> p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to (p.dayOverrides[row.dayIndex] ?: emptyList()) + Visit(uid(), timeToMinutes(wakeStart) ?: 720, durations.firstOrNull { it.kind == "visit" }?.id ?: "", "Check-in"))) } }, leading = { Icon(Lucide.Plus, contentDescription = null, tint = c.primary, modifier = Modifier.size(12.dp)) })
        } else {
            row.items.forEach { it2 ->
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(minutesToTime(it2.time.toDouble()), style = AuntieTheme.typography.bodySmall, color = if (it2.free) c.textFaint else c.textPrimary, fontWeight = FontWeight.SemiBold)
                    Text("${it2.label} (${it2.durationLabel})${if (it2.freeReason != null) ", ${it2.freeReason}" else ""}", style = AuntieTheme.typography.bodySmall, color = c.textDim, modifier = Modifier.weight(1f))
                    Text(if (it2.free) "Free" else "$${money(it2.price)}", style = AuntieTheme.typography.bodySmall, color = if (it2.free) c.textFaint else c.textPrimary)
                }
            }
            if (row.items.isEmpty()) Text("No visits this day", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
            if (row.isOvernight && row.overnightStartMin != null) {
                Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                    Text(minutesToTime(row.overnightStartMin.toDouble()), style = AuntieTheme.typography.bodySmall, color = c.textPrimary, fontWeight = FontWeight.SemiBold)
                    Text(row.overnightLabel, style = AuntieTheme.typography.bodySmall, color = c.textDim, modifier = Modifier.weight(1f))
                    Text("$${money(row.overnightCost)}", style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
                }
            }
        }

        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            if (row.customized) {
                if (row.changed) Text("Customized", style = AuntieTheme.typography.labelSmall, color = c.primary)
                AuntieTextBtn(onClick = {
                    val prior = pkg.dayOverrides[row.dayIndex]
                    onPatchUndoable(
                        "Day ${row.dayIndex + 1} is back on the template.",
                        { p -> p.copy(dayOverrides = p.dayOverrides - row.dayIndex) },
                        { p -> if (prior == null || p.dayOverrides.containsKey(row.dayIndex)) p else p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to prior)) },
                    )
                }) { Text("Reset to template") }
            } else {
                AuntieTextBtn(onClick = { onPatch { p -> p.copy(dayOverrides = p.dayOverrides + (row.dayIndex to p.visits.map { it.copy(id = uid()) })) } }) { Text("Customize this day") }
            }
        }
    }
}

@Composable
private fun SectionLabel(text: String) {
    Text(text.uppercase(Locale.US), style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.primary, modifier = Modifier.padding(top = 4.dp))
}

@Composable
private fun TotalLine(label: String, value: String, color: androidx.compose.ui.graphics.Color, bold: Boolean = false) {
    Row(modifier = Modifier.fillMaxWidth(), horizontalArrangement = Arrangement.SpaceBetween) {
        Text(label, style = if (bold) AuntieTheme.typography.titleSmall else AuntieTheme.typography.bodySmall, color = color)
        Text(value, style = if (bold) AuntieTheme.typography.titleSmall else AuntieTheme.typography.bodySmall, color = color, fontWeight = if (bold) FontWeight.SemiBold else FontWeight.Normal)
    }
}

/** A "HH:MM" time entered as HOUR + MINUTE dropdowns (the app's time idiom). */
@Composable
private fun TimeField(label: String?, value: String, onChange: (String) -> Unit, modifier: Modifier = Modifier) {
    val c = AuntieTheme.colors
    val mins = timeToMinutes(value)
    val hour = (mins?.div(60))?.coerceIn(0, 23) ?: 9
    val minute = mins?.rem(60) ?: 0
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        if (label != null) Text(label.uppercase(Locale.US), style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
            AuntieDropdownField(value = hour, options = (0..23).toList(), onSelect = { onChange(hhmm(it, minute)) }, displayText = { "%02d".format(it) }, modifier = Modifier.weight(1f))
            AuntieDropdownField(value = minute, options = MINUTE_STEPS, onSelect = { onChange(hhmm(hour, it)) }, displayText = { "%02d".format(it) }, modifier = Modifier.weight(1f))
        }
    }
}

@Composable
private fun DateField(label: String, value: String, onClick: () -> Unit, modifier: Modifier = Modifier, error: String? = null) {
    val c = AuntieTheme.colors
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(6.dp)) {
        Text(label.uppercase(Locale.US), style = AuntieTheme.typography.labelSmall, color = c.textDim)
        Box(modifier = Modifier.fillMaxWidth().border(1.dp, if (error != null) c.error else c.border, RoundedCornerShape(8.dp)).clickable(onClick = onClick).padding(horizontal = 12.dp, vertical = 12.dp)) {
            Text(value.ifBlank { "Pick a date" }, style = AuntieTheme.typography.bodyMedium, color = if (value.isBlank()) c.textFaint else c.textPrimary)
        }
        error?.let { Text(it, style = AuntieTheme.typography.bodySmall, color = c.error) }
    }
}

private val MINUTE_STEPS = (0..55 step 5).toList()
private fun hhmm(h: Int, m: Int): String = "%02d:%02d".format(h, m)

/** Drop a trailing ".0" so "30.0" shows as "30" while "22.5" stays "22.5". */
private fun numText(d: Double): String = if (d == floor(d)) d.toLong().toString() else d.toString()
/** "1,234.50": the digits of a dollar amount, thousands grouped (#1488). Call sites add the "$". */
private fun money(d: Double): String = com.tribetails.auntieos.domain.usdDigits(d)
private fun pinnedTimeLabel(p: PinnedTime): String {
    val mins = timeToMinutes(p.time) ?: return ""
    return minutesToTime(mins.toDouble())
}

/** Print / Save-PDF the quote via Android's print framework (offscreen WebView). */
private fun printQuote(context: Context, clientName: String, quote: String) {
    val escaped = quote.replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")
    val html = "<html><body><pre style=\"font-family:monospace;font-size:12px;white-space:pre-wrap;\">$escaped</pre></body></html>"
    val jobName = "TribeTails Coverage Package" + if (clientName.isNotBlank()) " – $clientName" else ""
    val webView = WebView(context)
    webView.webViewClient = object : WebViewClient() {
        override fun onPageFinished(view: WebView, url: String?) {
            val printManager = context.getSystemService(Context.PRINT_SERVICE) as PrintManager
            printManager.print(jobName, view.createPrintDocumentAdapter(jobName), PrintAttributes.Builder().build())
        }
    }
    webView.loadDataWithBaseURL(null, html, "text/html", "UTF-8", null)
}

/** #1595: the pinned-visits label, with its explanation moved to [PINNED_VISITS_TIP]. Same words as web. */
internal const val PINNED_VISITS_LABEL = "Pinned visits"

/** #1595: the pinned-visits info tip. It used to run on after the label as standing copy. */
internal const val PINNED_VISITS_TIP = "This household's non-negotiables. New blank packages start with these."
