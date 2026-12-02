package com.tribetails.auntieos.ui.directory

import android.content.Context
import android.net.Uri
import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.model.BreedBank
import com.tribetails.auntieos.data.model.Dossier
import com.tribetails.auntieos.data.model.EmergencyContactDraft
import com.tribetails.auntieos.data.model.draftsEqual
import com.tribetails.auntieos.data.model.emergencyContactsOf
import com.tribetails.auntieos.data.model.isBlankDrafts
import com.tribetails.auntieos.data.model.toDrafts
import com.tribetails.auntieos.data.model.validateEmergencyContactDrafts
import com.tribetails.auntieos.data.model.FormSchema
import com.tribetails.auntieos.data.model.HouseholdData
import com.tribetails.auntieos.data.model.FormSchemaSummary
import com.tribetails.auntieos.data.model.appliesToSchemaIds
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kin411
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.MediaEntityType
import com.tribetails.auntieos.data.model.Invoice
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.SubmitVetClinicResult
import com.tribetails.auntieos.data.model.VetClinic
import com.tribetails.auntieos.data.model.VetClinicsSnapshot
import com.tribetails.auntieos.domain.validateKinAge
import com.tribetails.auntieos.domain.validateKinWeight
import com.tribetails.auntieos.domain.horizonIso
import com.tribetails.auntieos.domain.recentTalesFor
import com.tribetails.auntieos.domain.upcomingVisitsFor
import com.tribetails.auntieos.domain.invoicesForKinfolk
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.InvoiceRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.MembersRepository
import kotlinx.coroutines.ensureActive
import com.tribetails.auntieos.media.MediaUploadManager
import com.tribetails.auntieos.util.AuntieLog
import com.tribetails.auntieos.util.joinDateForEdit
import com.tribetails.auntieos.util.joinDateRangeError
import com.tribetails.auntieos.util.SortOption
import com.tribetails.auntieos.data.model.createdAtIso
import com.tribetails.auntieos.data.model.updatedAtIso
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.SharingStarted
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.flow.scan
import kotlinx.coroutines.flow.stateIn
import kotlinx.coroutines.launch
import com.tribetails.auntieos.util.runCatchingCancellable
import com.tribetails.auntieos.util.rethrowIfCancellation

// ── Tag filtering (#713) ─────────────────────────────────────────────────────
//
// The operator's second complaint on the issue: "tags are just labels and not
// actual tags which act like a filter." These helpers are that filter, and they
// are PURE and CLIENT-SIDE on purpose. The screen already holds the whole
// roster, so narrowing by tag costs no read and needs no composite index, and
// it matches the web admin's Directory filter one-for-one.

/** The value meaning "do not narrow by tag". Not a legal tag name. */
internal const val TAG_FILTER_ALL: String = ""

/** The comparison key for a tag name: normalized, then lowercased, as [resolveTag] compares. */
private fun tagFilterKey(name: String): String =
    com.tribetails.auntieos.data.model.normalizeTagName(name).lowercase()

/**
 * Every distinct tag carried by these rows, alphabetically, for the filter's
 * option list. Built from the ROWS rather than from the business_settings
 * vocabulary, so the list only ever offers a tag that would narrow something and
 * the screen needs no second read. Names differing only by case or spacing
 * collapse to one option, keeping the first casing seen. Pure; tested.
 */
internal fun directoryTagOptions(rowTags: List<List<String>>): List<String> {
    val seen = LinkedHashMap<String, String>()
    for (tags in rowTags) {
        for (name in tags) {
            val key = tagFilterKey(name)
            if (key != "" && !seen.containsKey(key)) seen[key] = name.trim()
        }
    }
    return seen.values.sortedBy { it.lowercase() }
}

/** True when the row carries this tag. A blank [filter] matches everything. Pure; tested. */
internal fun matchesDirectoryTag(tags: List<String>, filter: String): Boolean {
    val key = tagFilterKey(filter)
    if (key == "") return true
    return tags.any { tagFilterKey(it) == key }
}

/**
 * #1902: what the Kin tab's Show picker lists, the same three choices as admin
 * web and the desktop console. "All kin" is every Kin that is not archived,
 * "In care" narrows that to [com.tribetails.auntieos.domain.isKinInCare], and
 * "Archived" lists only the archived ones: the one way back to a Kin's Restore.
 */
internal enum class KinShow(val label: String) {
    All("All Kin"),
    InCare("In care"),
    Archived("Archived"),
}

internal fun isKinArchivedStatus(status: String): Boolean = status.trim().equals("archived", ignoreCase = true)

internal fun kinMatchesShow(status: String, show: KinShow): Boolean = when (show) {
    KinShow.Archived -> isKinArchivedStatus(status)
    KinShow.InCare -> com.tribetails.auntieos.domain.isKinInCare(status)
    KinShow.All -> !isKinArchivedStatus(status)
}

/** #1902: the Kin tab's empty state, which names the Show choice that emptied it. */
internal fun kinEmptyStateText(search: String, show: KinShow): Pair<String, String> = when {
    search.isNotBlank() -> "No matches for \"$search\"" to "Try a different name, species, or breed."
    show == KinShow.Archived -> "No archived Kin" to "An archived Kin is listed here, with Restore on its edit screen."
    show == KinShow.InCare -> "No Kin in care" to "Choose All kin under Show to see every Kin on file."
    else -> "No Kin on file yet" to "Add Kin from a Kinfolk profile."
}

/**
 * The Kin tab's list: the [show] filter, name/species/breed search, then the
 * tag filter, then the chosen [sort]. Lifted out of the composable so the
 * filter is unit-testable without an Android runtime. Pure; tested.
 *
 * The flat `kin` collection has no createdAt, so "Recently Created" has nothing
 * to order by and falls back to A to Z, the same fallback the web admin's
 * `filterSortKin` makes; the screen does not offer it on this tab.
 */
internal fun filterKinDirectory(
    kin: List<Kin>,
    search: String,
    tag: String,
    sort: SortOption = SortOption.AlphaAsc,
    show: KinShow = KinShow.All,
): List<Kin> {
    val rows = kin.filter { k ->
        if (!kinMatchesShow(k.status, show)) return@filter false
        val matchesSearch = search.isBlank() ||
            k.name.contains(search, ignoreCase = true) ||
            k.species.contains(search, ignoreCase = true) ||
            k.breed.contains(search, ignoreCase = true)
        matchesSearch && matchesDirectoryTag(k.tagNames(), tag)
    }
    return when (sort) {
        SortOption.AlphaAsc, SortOption.RecentlyCreated -> rows.sortedBy { it.name.lowercase() }
        SortOption.AlphaDesc -> rows.sortedByDescending { it.name.lowercase() }
        SortOption.RecentlyUpdated -> rows.sortedByDescending { it.updatedAtIso() }
    }
}

/** The sort options the Kin tab offers: every one with a field behind it. */
internal val KIN_SORT_OPTIONS: List<SortOption> =
    listOf(SortOption.AlphaAsc, SortOption.AlphaDesc, SortOption.RecentlyUpdated)

/**
 * The Kinfolk tab's order. A to Z is by surname with a first-name tiebreak
 * (03-directory item 3, parity with web); Z to A is that reversed; Recently
 * Created follows [kinfolkCreatedMillis] (#1953, #2171) and Recently Updated
 * follows [kinfolkUpdatedMillis] (#2155), newest first. Pure; tested.
 */
internal fun sortKinfolkDirectory(rows: List<Kinfolk>, sort: SortOption): List<Kinfolk> {
    val surname = { kf: Kinfolk ->
        com.tribetails.auntieos.domain.kinfolkSurnameSortKey(kf.firstName, kf.lastName, kf.displayName)
    }
    return when (sort) {
        SortOption.AlphaAsc -> rows.sortedBy(surname)
        SortOption.AlphaDesc -> rows.sortedByDescending(surname)
        SortOption.RecentlyCreated -> sortKinfolkByDate(rows, surname, ::kinfolkCreatedMillis)
        SortOption.RecentlyUpdated -> sortKinfolkByDate(rows, surname, ::kinfolkUpdatedMillis)
    }
}

/** Newest first; equal dates A to Z by surname; households with no date last, A to Z. */
private fun sortKinfolkByDate(
    rows: List<Kinfolk>,
    surname: (Kinfolk) -> String,
    dateOf: (Kinfolk) -> Long?,
): List<Kinfolk> = rows
    .map { kf -> Triple(kf, dateOf(kf), surname(kf)) }
    .sortedWith(
        compareBy<Triple<Kinfolk, Long?, String>> { it.second == null }
            .thenByDescending { it.second ?: 0L }
            .thenBy { it.third },
    )
    .map { it.first }

private val ISO_DAY = Regex("""^\d{4}-\d{2}-\d{2}$""")
private val ISO_INSTANT = Regex("""^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$""")

/**
 * Epoch millis of an ISO instant, or of an ISO day read as midnight on the
 * business's clock (America/Chicago, the server's default), else null. A join
 * date of 12 Nov must sort above a household made at 11:30 PM on 11 Nov in
 * Chicago, which UTC midnight would not do (#2171 review). The web admin and the
 * desktop console read a day the same way. Free text is never guessed at.
 */
private fun isoMillis(raw: String): Long? {
    val s = raw.trim()
    return runCatching {
        when {
            ISO_DAY.matches(s) -> java.time.LocalDate.parse(s)
                .atStartOfDay(java.time.ZoneId.of(com.tribetails.auntieos.data.model.DEFAULT_BUSINESS_TIME_ZONE))
                .toInstant().toEpochMilli()
            ISO_INSTANT.matches(s) -> java.time.OffsetDateTime.parse(s).toInstant().toEpochMilli()
            else -> null
        }
    }.getOrNull()
}

/**
 * The date that places a household under Recently Created, in epoch millis, or
 * null when it has none (#1953, #2171). The same rule as the web admin's and
 * the desktop console's `kinfolkCreatedMillis`. ONE timeline, whichever of
 * these the household has first:
 *  1. `createdAt`: the auntieOS creation stamp (`createdAtSource` "live" or
 *     blank) or, for a migrated household, the old system's own creation date
 *     ("original"). "import" means the original was lost and the value is only
 *     the day of the import, so it is skipped.
 *  2. The join date, when it reads as a date.
 *  3. Nothing: null. Sorts last, A to Z; never given a made-up date.
 * The Firestore document create time is never used: after the data reload it
 * is the import date.
 */
internal fun kinfolkCreatedMillis(kf: Kinfolk): Long? {
    if (kf.createdAtSource.trim() != "import") {
        isoMillis(kf.createdAtIso())?.let { return it }
    }
    return isoMillis(kf.joinDate)
}

/**
 * The date that places a household under Recently Updated, in epoch millis, or
 * null (#2155): its last change, `updatedAt`, compared as an instant (live
 * kinfolk hold it as a String or a Timestamp, so text order is not time order).
 * A household never changed since it was made was last changed when it was
 * made, so with no readable `updatedAt` it falls back to [kinfolkCreatedMillis].
 */
internal fun kinfolkUpdatedMillis(kf: Kinfolk): Long? =
    isoMillis(kf.updatedAtIso()) ?: kinfolkCreatedMillis(kf)

// ── Search (#1952) ──────────────────────────────────────────────────────────

/** The fewest digits a search must hold before it is compared with phones. Three covers an area code. */
internal const val MIN_PHONE_SEARCH_DIGITS = 3

/** Only digits and the marks people type in a phone number: space ( ) + - . */
private val PHONE_SHAPED = Regex("""^[\d\s()+.\-]+$""")

private fun digitsOnly(s: String): String = s.filter { it.isDigit() }

/** A US number with its leading country code 1 reads as the ten digits after it. */
private fun withoutCountryCode(digits: String): String =
    if (digits.length == 11 && digits.startsWith('1')) digits.drop(1) else digits

/**
 * The Kinfolk tab's search, the same rule as the web admin's `matchesKinfolk`
 * (#1952): name or email substring, or, when the text reads as a phone number
 * (digits and phone marks only, at least [MIN_PHONE_SEARCH_DIGITS] digits), a
 * digits-to-digits phone match. Text with a letter in it is never compared with
 * phones, and a typed "805-555-0188" finds a stored "(805) 555-0188". Pure; tested.
 */
internal fun matchesKinfolkSearch(kf: Kinfolk, query: String): Boolean {
    val q = query.trim()
    if (q.isEmpty()) return true
    if (kf.displayName.contains(q, ignoreCase = true) || kf.email.contains(q, ignoreCase = true)) return true
    return phoneMatchesSearch(kf.phoneNumber, q)
}
/**
 * #2169: does a phone-shaped [query] find [storedPhone]? Digits to digits, at
 * least [MIN_PHONE_SEARCH_DIGITS] of them. A search typed with its country
 * code ("+1 805 555", "1805") also finds the number from its start while it is
 * still being typed: the leading 1 used to be dropped only at exactly 11
 * digits. A stored "+18055550188" is still found by "1805". #2165: the shell's
 * global search uses this same rule.
 */
internal fun phoneMatchesSearch(storedPhone: String, query: String): Boolean {
    val q = query.trim()
    if (!PHONE_SHAPED.matches(q)) return false
    val typed = digitsOnly(q)
    val stored = digitsOnly(storedPhone)
    if (stored.isEmpty()) return false
    val national = withoutCountryCode(stored)
    if (typed.length >= MIN_PHONE_SEARCH_DIGITS && (national.contains(typed) || stored.contains(typed))) return true
    if (typed.startsWith('1')) {
        val rest = typed.drop(1)
        if (rest.length >= MIN_PHONE_SEARCH_DIGITS && national.startsWith(rest)) return true
    }
    return false
}

data class DirectoryUiState(
    val allKinfolk: List<Kinfolk> = emptyList(),
    val displayedKinfolk: List<Kinfolk> = emptyList(),
    val kinByKinfolkId: Map<String, List<Kin>> = emptyMap(),
    // Stage 2 Step 2: per-kinfolk last completed visit date (YYYY-MM-DD) and KinTale
    // (sent report) counts, derived from kin_care_sessions. Drive the card's
    // last-visit footer (directory.lastVisit) and "New" badge (directory.newBadge).
    val lastVisitByKinfolkId: Map<String, String> = emptyMap(),
    val kintaleCountByKinfolkId: Map<String, Int> = emptyMap(),
    val isLoading: Boolean = true,
    val searchQuery: String = "",
    val statusFilter: String = "Active",
    /**
     * #713: narrow the household list to one tag. Operator: "tags are just
     * labels and not actual tags which act like a filter." Blank means no
     * narrowing, and it is not a legal tag name (a blank name is refused by
     * `addTag`), so it can never collide with a real one.
     */
    val tagFilter: String = TAG_FILTER_ALL,
    /**
     * The Kinfolk tab's order. The mock draws a Sort pill beside the search
     * (#755) and the web admin has carried one since the port; this is the
     * Android half. Applied in [DirectoryViewModel.applyFilters].
     */
    val sortOption: SortOption = SortOption.Default,
    val error: String? = null
)

data class ProfileUiState(
    val kinfolk: Kinfolk? = null,
    val dossier: Dossier? = null,
    val kinList: List<Kin> = emptyList(),
    val kin411Map: Map<String, Kin411> = emptyMap(),
    // Profile feeds: real per-kinfolk joins, shared with the React admin through
    // `domain/KinfolkProfileFeeds.kt` and its web twin.
    val recentTales: List<KinCareReport> = emptyList(),
    val upcomingVisits: List<KinCareSession> = emptyList(),
    val kinfolkInvoices: List<Invoice> = emptyList(),
    /**
     * How many rows each feed HAS, before the five its card shows.
     *
     * Kept beside the truncated lists so a card can head itself "5 of 12 total"
     * instead of implying that five is all there is. These reads are unbounded
     * `.get()`s scoped to one household, so the count is a real total and
     * `feedCountMeta` is called with `capped = false`; if a limit is ever put on
     * those queries, this is the pair that has to learn about it.
     */
    val sentTaleCount: Int = 0,
    val upcomingVisitCount: Int = 0,
    val invoiceCount: Int = 0,
    // Phase 2 household-notes migration: the structured HouseholdData backing the
    // gap list on the dossier migration box. null while still loading.
    val householdData: HouseholdData? = null,
    /**
     * The household vet, resolved from `householdData`'s clinic id through the
     * catalog. The profile DISPLAYS it and Household Data authors it (operator
     * ruling 2026-08-01); it used to be read off the kinfolk doc.
     */
    val householdVet: HouseholdVet = HouseholdVet(),
    val isLoading: Boolean = true,
    val error: String? = null,
    // Custom KINFOLK form_schemas so saved dynamic-field VALUES render on the profile too.
    val kinfolkSchemas: List<FormSchema> = emptyList(),
    val schemaError: String? = null,
)

data class AddKinfolkUiState(
    val firstName: String = "",
    val lastName: String = "",
    val phoneNumber: String = "",
    val email: String = "",
    val secondaryPhone: String = "",
    val preferredContactMethod: String = "Text",
    val status: String = "prospect",
    val serviceAddress: String = "",
    val gateCode: String = "",
    val entryNotes: String = "",
    val wifiName: String = "",
    val wifiPassword: String = "",
    val emergencyContacts: List<EmergencyContactDraft> = listOf(EmergencyContactDraft()),
    val internalNotes: String = "",
    val isSaving: Boolean = false,
    val isSuccess: Boolean = false,
    // #1009: set alongside [isSuccess]. `AddKinfolkScreen` shows it on
    // `SaveConfirmationHost` (survives the `onSaved()` pop that follows in the
    // same effect) rather than anywhere on this screen, which is gone by the
    // time a message here would render.
    val successMessage: String? = null,
    val error: String? = null,
    // #829: the household saved by a prior submit, once creation succeeded but
    // the contact save failed. A retry with this set must save contacts
    // against THIS id, never call createKinfolkComplete a second time.
    val createdKinfolkId: String? = null,
    // #829: the call this Add was opened from (`CallEvent.callSid`), or null.
    // Once the household is created, that call event is linked to it, as the
    // Calls screen's direct create did before calls went through Add.
    val sourceCallSid: String? = null,
    // #890: set when Add is left with [createdKinfolkId] still waiting on its
    // Emergency Contact. Opening Add again then asks first: continue that
    // household, or Discard, the same choice admin web and the desktop console offer.
    val offerPendingOnOpen: Boolean = false,
    // #907 review item 1(a): the household the operator last Discarded. Discard says
    // the next Add is a new household, so the next create sends this as
    // `ignoreDuplicateOf`; it is cleared once a create is answered.
    val discardedKinfolkId: String? = null,
    // #907 review item 1(b): set when createKinfolk answered `duplicateOf`. Add then
    // hands the operator to that household's edit screen; it is never a success.
    val duplicateOf: String? = null,
)

/**
 * #1994: something typed on Add Kinfolk that leaving would drop, the same
 * test as admin web's `AddKinfolkDialog`. Once the household exists only the
 * Emergency Contact half is still live, so only it counts then. Nothing while
 * a save is in flight.
 */
fun addKinfolkHasUnsavedInput(state: AddKinfolkUiState): Boolean {
    if (state.isSaving) return false
    val contactTyped = state.emergencyContacts.any {
        it.name.isNotBlank() || it.phone.isNotBlank() || it.relationship.isNotBlank()
    }
    if (state.createdKinfolkId != null) return contactTyped
    return contactTyped || listOf(
        state.firstName, state.lastName, state.phoneNumber, state.email, state.secondaryPhone,
        state.serviceAddress, state.gateCode, state.entryNotes, state.wifiName, state.wifiPassword,
        state.internalNotes,
    ).any { it.isNotBlank() }
}

/** #890: how the Continue prompt names the household waiting on its contact. */
fun pendingHouseholdName(state: AddKinfolkUiState): String =
    "${state.firstName.trim()} ${state.lastName.trim()}".trim().ifBlank { "this household" }

/** #907 review item 2: `saveEmergencyContacts`'s `not-found` answer when the household was deleted. */
const val HOUSEHOLD_NO_LONGER_EXISTS = "That household no longer exists."

/**
 * #829, operator ruling 2026-09-27: "PK: contact info required". The server's
 * `PRIMARY_CONTACT_REQUIRED_MESSAGE` (mytribe/functions/src/admin/createKinfolk.ts),
 * word for word. A phone, a secondary phone or an email is enough. Add only:
 * an edit is never refused for it.
 */
const val PRIMARY_CONTACT_REQUIRED = "The primary kinfolk needs a phone number or an email."

/** True when Add has some way to reach the primary kinfolk. */
fun hasPrimaryContact(state: AddKinfolkUiState): Boolean =
    state.phoneNumber.isNotBlank() || state.secondaryPhone.isNotBlank() || state.email.isNotBlank()

/** #907 review item 1(b): what an Add answered `duplicateOf` [kinfolkId] had typed, kept for that household's edit screen. */
data class DuplicateAddPrefill(val kinfolkId: String, val typed: AddKinfolkUiState)

/**
 * #907 review item 1(b): the loaded edit form with a duplicate Add's typing laid
 * over it. A typed value counts only when it is not blank and differs from the
 * stored one once trimmed; a blank is "not typed", never "clear it". The baseline
 * is untouched, so every filled-in difference shows as unsaved and saves through
 * the normal update.
 *
 * Status and preferred contact are NOT filled in: Add starts them at a default
 * ("prospect", "Text"), so a difference there may be a default rather than a
 * choice. They are named in the notice instead.
 */
fun duplicateAddOverlay(edit: EditKinfolkUiState, typed: AddKinfolkUiState): EditKinfolkUiState {
    fun pick(t: String, s: String): String = if (t.isNotBlank() && t.trim() != s.trim()) t.trim() else s
    val typedContacts = typed.emergencyContacts
    val contacts = if (!typedContacts.isBlankDrafts() && !draftsEqual(typedContacts, edit.emergencyContactsBaseline)) {
        typedContacts
    } else edit.emergencyContacts
    val name = "${edit.firstName.trim()} ${edit.lastName.trim()}".trim().ifBlank { "This household" }
    val notFilled = buildList {
        if (typed.status.isNotBlank() && !typed.status.trim().equals(edit.status.trim(), ignoreCase = true)) {
            add("status ${typed.status.trim()} (this household is ${edit.status.trim().ifBlank { "blank" }})")
        }
        if (typed.preferredContactMethod.isNotBlank() && !typed.preferredContactMethod.trim().equals(edit.preferredContactMethod.trim(), ignoreCase = true)) {
            add("preferred contact ${typed.preferredContactMethod.trim()} (this household has ${edit.preferredContactMethod.trim().ifBlank { "none" }})")
        }
    }
    val notice = "$name was already added a few minutes ago. What you typed in Add that differs is filled in below and is not saved yet." +
        if (notFilled.isEmpty()) "" else " Also on Add, not filled in: ${notFilled.joinToString("; ")}."
    return edit.copy(
        firstName = pick(typed.firstName, edit.firstName),
        lastName = pick(typed.lastName, edit.lastName),
        phoneNumber = pick(typed.phoneNumber, edit.phoneNumber),
        email = pick(typed.email, edit.email),
        secondaryPhone = pick(typed.secondaryPhone, edit.secondaryPhone),
        serviceAddress = pick(typed.serviceAddress, edit.serviceAddress),
        gateCode = pick(typed.gateCode, edit.gateCode),
        entryNotes = pick(typed.entryNotes, edit.entryNotes),
        wifiName = pick(typed.wifiName, edit.wifiName),
        wifiPassword = pick(typed.wifiPassword, edit.wifiPassword),
        internalNotes = pick(typed.internalNotes, edit.internalNotes),
        emergencyContacts = contacts,
        duplicateAddNotice = notice,
    )
}

/** #907 review item 2: the contact save was refused because the household no longer exists. */
internal fun isHouseholdGone(e: Throwable): Boolean =
    (e is com.google.firebase.functions.FirebaseFunctionsException &&
        e.code == com.google.firebase.functions.FirebaseFunctionsException.Code.NOT_FOUND) ||
        e.message?.contains(HOUSEHOLD_NO_LONGER_EXISTS) == true

data class EditKinfolkUiState(
    val kinfolkId: String = "",
    val firstName: String = "",
    val lastName: String = "",
    val phoneNumber: String = "",
    val email: String = "",
    val status: String = "active",
    val outstandingBalance: String = "0.00",
    val tags: String = "", // comma-separated string

    // Contact & Identity
    val secondaryPhone: String = "",
    val secondaryEmail: String = "",
    val preferredContactMethod: String = "Text",
    val bestTimeToContact: String = "",

    // Home & Access
    val serviceAddress: String = "",
    val gateCode: String = "",
    val parkingInstructions: String = "",
    val entryNotes: String = "",
    val wifiName: String = "",
    val wifiPassword: String = "",

    // Emergency Contacts (#829). `emergencyContactsBaseline` is what
    // `saveKinfolkChanges` diffs against; it moves to `emergencyContacts` on a
    // successful save, same rule as the household `loadedKinfolk` baseline.
    val emergencyContacts: List<EmergencyContactDraft> = listOf(EmergencyContactDraft()),
    val emergencyContactsBaseline: List<EmergencyContactDraft> = listOf(EmergencyContactDraft()),
    /** #829 review item 14: a contact refusal, shown on the contact editor; the household save is not blocked by it. */
    val emergencyContactsError: String? = null,
    /**
     * #893 item 1: set alongside [emergencyContactsError] when the household
     * fields DID save but the contact save failed after them, matching the
     * web/desktop wording - a failed contact must never read as "nothing saved."
     * Null on every other outcome.
     */
    val savedNotice: String? = null,

    // NO VET FIELDS. The household vet is authored on Household Data, against
    // the shared `vet_clinics` catalog (operator ruling 2026-08-01). Keeping
    // them here is what made the kinfolk doc a second writable copy.

    // Admin & Relationship
    val internalNotes: String = "",
    val referralSource: String = "",
    /** `YYYY-MM-DD`, or blank. The editor's date picker cannot hold anything else. */
    val joinDate: String = "",
    /** What the document actually stored, when the picker could not open it as-is. */
    val joinDateNote: String? = null,

    // Profile photo (preserved through save so an unrelated edit cannot wipe it).
    val profilePictureUrl: String = "",
    val isUploadingPhoto: Boolean = false,

    // Phase 14: admin-authored KINFOLK form_schemas (appliesTo == KINFOLK). Answers
    // persist into Kinfolk.formValues. Mirrors the KIN precare fields above.
    val formValues: Map<String, String> = emptyMap(),
    val kinfolkSchemas: List<FormSchema> = emptyList(),
    val schemaError: String? = null,

    val isLoading: Boolean = true,
    val isSaving: Boolean = false,
    val isSuccess: Boolean = false,
    val isDeleted: Boolean = false,
    // #1009: set alongside [isSuccess] (a save) or [isDeleted] (an archive),
    // and also on its own for an unarchive, which does not navigate at all.
    // `EditKinfolkScreen` shows it on `SaveConfirmationHost` rather than
    // anywhere on this screen: the save/archive paths pop this screen in the
    // same effect that reads it, so a message rendered here would never be seen.
    val successMessage: String? = null,
    val error: String? = null,
    /** #907 review item 1(b): shown when this household opened from an Add answered `duplicateOf`. */
    val duplicateAddNotice: String? = null,
)

/** #1583: why an age / weight on the pet form is refused, or null for each that passes. */
data class KinMeasureErrors(val age: String? = null, val weight: String? = null) {
    val first: String? get() = age ?: weight
    /** #1851: every refusal, for the message beside Save. Naming only the first hid a bad weight. */
    val all: String? get() = listOfNotNull(age, weight).joinToString(" ").ifBlank { null }
}
data class AddKinUiState(
    val kinfolkId: String = "",
    val name: String = "",
    val species: String = "Dog",
    val breed: String = "",
    val age: String = "",
    val sex: String = "",
    val weight: String = "",
    val vetClinicName: String = "",
    val vetPhone: String = "",
    val allergies: String = "",
    val medicalConditions: String = "",
    val medications: String = "",
    val feedingBrand: String = "",
    val feedingAmount: String = "",
    val feedingFrequency: String = "",
    val pottyRoutine: String = "",
    val isSaving: Boolean = false,
    val isSuccess: Boolean = false,
    // #1009: set alongside [isSuccess]; see [AddKinfolkUiState.successMessage].
    val successMessage: String? = null,
    val error: String? = null
)

data class EditKinUiState(
    val kinId: String = "",
    val kinfolkId: String = "",
    val name: String = "",
    val species: String = "Dog",
    val breed: String = "",
    val age: String = "",
    val sex: String = "",
    val weight: String = "",
    val colorMarkings: String = "",
    val spayedNeutered: Boolean = false,
    val staysAs: String = "",
    val routine: String = "",
    val trainingCommands: String = "",
    val feedingBrand: String = "",
    val vaccinations: String = "",
    val medicationHealthNotes: String = "",
    val vetInfo: String = "",
    // #1908: the household's care block, now edited here too.
    val feedingInstructions: String = "",
    val walkingInstructions: String = "",
    val allergies: String = "",
    val emergencyNotes: String = "",
    /** "Notes for the Auntie": the household's notes, not [officeNotes]. */
    val sitterNotes: String = "",
    /**
     * #1908 kin-vet: "Different vet for this Kin". Unticked (the default, and
     * how a Kin with no vet of its own loads) means the household's vet.
     */
    val differentVet: Boolean = false,
    /** The clinic picked while [differentVet] is ticked; "" until one is. */
    val ownVetClinicId: String = "",
    /** The dropdown's clinics: the area vet list a household may pick from. */
    val vetClinicOptions: List<VetClinic> = emptyList(),
    val checklist: String = "",
    val reactive: Boolean = false,
    val officeNotes: String = "",
    /**
     * Read for the Archive / Restore control's LABEL only. No form field writes
     * it: `setKinArchived` is the one path that changes `kin.status`, and
     * `buildKinFromEditState` leaves it off the form's edits on purpose.
     */
    val status: String = "active",
    // Structured KIN form_schemas precare checklist (spec 06 item 5 / 1C).
    val formValues: Map<String, String> = emptyMap(),
    val kinSchemas: List<FormSchema> = emptyList(),
    val schemaError: String? = null,
    // Profile photo (preserved through save so an unrelated edit cannot wipe it).
    val profilePictureUrl: String = "",
    val isUploadingPhoto: Boolean = false,
    // Vet is single-source on the owning Kinfolk (household); shown READ-ONLY here,
    // inherited (spec 06 item 2 / 04 item 3). NOT written back from the Kin.
    val householdName: String = "",
    val householdVetName: String = "",
    val householdVetPhone: String = "",
    val householdVetAddress: String = "",
    val isLoading: Boolean = true,
    val isSaving: Boolean = false,
    val isSuccess: Boolean = false,
    // #1009: set alongside [isSuccess], whether the success came from a save
    // (saveKinChanges) or an archive/restore (setKinArchived) - both flip the
    // same flag on this screen, so both need their own wording here.
    val successMessage: String? = null,
    val error: String? = null
)

/** Ids of the form_schemas placed on KIN (appliesTo == KIN). Pure; unit-tested. */
internal fun kinSchemaIds(summaries: List<FormSchemaSummary>): List<String> =
    appliesToSchemaIds(summaries, "KIN")

class DirectoryViewModel(
    private val repository: AuntieRepository,
    // W4-1: the household profile's invoice list is Invoice domain, injected directly.
    private val invoiceRepository: InvoiceRepository,
    // W4-3: the household's visit history and its KinTales are KinCare domain.
    private val kinCareRepository: KinCareRepository,
    // #1888: whether a primary is on the portal. A provider, so a test never builds Firebase.
    private val readMembers: suspend (String) -> Result<List<MembersRepository.Member>> =
        { MembersRepository().listMembers(it) },
) : ViewModel() {

    private val _directoryState = MutableStateFlow(DirectoryUiState())
    val directoryState: StateFlow<DirectoryUiState> = _directoryState.asStateFlow()

    private val _profileState = MutableStateFlow(ProfileUiState())
    val profileState: StateFlow<ProfileUiState> = _profileState.asStateFlow()

    /**
     * Q6: the profile's Account credit section and Give credit dialog. Loaded by
     * the screen (not by [loadProfile]) so the household's other reads never
     * wait on it and a refusal here hides one section, not the profile.
     */
    val accountCredit: AccountCreditController by lazy { AccountCreditController(invoiceRepository, viewModelScope) }

    /**
     * #1003: "Payments needing a decision" inside the Account credit section. A
     * saved decision may add credit, so it reloads [accountCredit] too.
     */
    val unappliedPayments: UnappliedPaymentsController by lazy {
        UnappliedPaymentsController(invoiceRepository, viewModelScope, onSaved = { accountCredit.load(it) })
    }

    private val _addKinfolkState = MutableStateFlow(AddKinfolkUiState())
    val addKinfolkState: StateFlow<AddKinfolkUiState> = _addKinfolkState.asStateFlow()

    private val _editKinfolkState = MutableStateFlow(EditKinfolkUiState())
    val editKinfolkState: StateFlow<EditKinfolkUiState> = _editKinfolkState.asStateFlow()

    private val _addKinState = MutableStateFlow(AddKinUiState())
    val addKinState: StateFlow<AddKinUiState> = _addKinState.asStateFlow()

    private val _editKinState = MutableStateFlow(EditKinUiState())
    val editKinState: StateFlow<EditKinUiState> = _editKinState.asStateFlow()

    /**
     * The household and pet AS THE SERVER LAST GAVE THEM TO US, and the baseline
     * every save diffs against. Never re-read to compute a diff: a fresh read
     * would hand back the very concurrent edit the diff exists to leave alone.
     *
     * They are also what the edited model is BUILT FROM, so a field no form
     * control carries is carried through untouched instead of reverting to its
     * Kotlin default. See `DirectoryFieldChanges.kt`.
     *
     * Advanced only after a save the server accepted, so a failed save keeps the
     * operator's edit pending instead of swallowing it.
     */
    private var loadedKinfolk: Kinfolk? = null
    private var loadedKin: Kin? = null

    /** #907 review item 1(b): consumed once, by the edit form of the household it names. */
    private var duplicateAddPrefill: DuplicateAddPrefill? = null

    /** #907 review item 3: the operator the Add state belongs to. */
    private var addOperatorUid: String? = null

    /**
     * #907 review item 3: the signed-in operator changed. This view model is built
     * inside the signed-in nav host, so a sign-out already discards it; this is the
     * second guard, so one operator's pending Add, discarded id or duplicate typing
     * can never reach another operator.
     */
    fun operatorChanged(uid: String?) {
        if (uid == addOperatorUid) return
        val previous = addOperatorUid
        addOperatorUid = uid
        if (previous != null) {
            _addKinfolkState.value = AddKinfolkUiState()
            duplicateAddPrefill = null
        }
    }

    // Run-4 #6: seeded dog/cat breed banks for the Kin breed dropdown. Loaded from the
    // screen (LaunchedEffect), not VM init, so strict-mockk unit tests stay isolated.
    // A load failure leaves the banks empty -> the field degrades to free-text, AND
    // is disclosed via breedBankFailed rather than only logged (AuntieRepository
    // already logs it through AuntieLog.e, which never reaches the operator): an
    // outright failure and dog_breeds/cat_breeds genuinely not being seeded must
    // read differently on screen (see BreedSearch.breedBankNote), not collapse
    // into the same silent empty field. See DirectoryViewModelBreedTest.
    private val _breedBank = MutableStateFlow(BreedBank())
    val breedBank: StateFlow<BreedBank> = _breedBank.asStateFlow()
    private val _breedBankFailed = MutableStateFlow(false)
    val breedBankFailed: StateFlow<Boolean> = _breedBankFailed.asStateFlow()
    fun loadBreeds() {
        if (_breedBank.value.dogBreeds.isNotEmpty() || _breedBank.value.catBreeds.isNotEmpty()) return
        viewModelScope.launch {
            repository.getBreeds()
                .onSuccess {
                    _breedBank.value = it
                    _breedBankFailed.value = false
                }
                .onFailure { _breedBankFailed.value = true }
        }
    }

    // #14: portal-invite result message + in-flight flag (per-kinfolk + bulk).
    private val _inviteMessage = MutableStateFlow<String?>(null)
    val inviteMessage: StateFlow<String?> = _inviteMessage.asStateFlow()
    private val _inviteBusy = MutableStateFlow(false)
    val inviteBusy: StateFlow<Boolean> = _inviteBusy.asStateFlow()
    fun clearInviteMessage() { _inviteMessage.value = null }

    // Phase 2: dedicated toast channel for the dossier household-notes clear action
    // (kept separate from invites so neither one stomps the other's message).
    private val _clearMessage = MutableStateFlow<String?>(null)
    val clearMessage: StateFlow<String?> = _clearMessage.asStateFlow()
    fun clearClearMessage() { _clearMessage.value = null }

    // Phase 3: refresh-intelligence (synthesize) message + in-flight flag. Its own
    // channel so it never stomps the invite/clear toasts.
    private val _synthesizeMessage = MutableStateFlow<String?>(null)
    val synthesizeMessage: StateFlow<String?> = _synthesizeMessage.asStateFlow()
    private val _isSynthesizing = MutableStateFlow(false)
    val isSynthesizing: StateFlow<Boolean> = _isSynthesizing.asStateFlow()
    fun clearSynthesizeMessage() { _synthesizeMessage.value = null }

    /**
     * Refresh intelligence: re-runs synthesis for one household via the admin callable,
     * then reloads the profile so the new dossier/411 show. In-flight guarded; fail-loud.
     * Synthesis is per-household, so the kin-edit screen passes the kin's parent kinfolkId.
     */
    fun synthesizeProfile(kinfolkId: String) {
        if (_isSynthesizing.value) return
        if (kinfolkId.isBlank()) {
            _synthesizeMessage.value = "No household selected for refresh."
            return
        }
        viewModelScope.launch {
            _isSynthesizing.value = true
            repository.synthesizeProfile(kinfolkId)
                .onSuccess {
                    _synthesizeMessage.value = "Profile updated from recent history."
                    loadProfile(kinfolkId)
                }
                .onFailure { _synthesizeMessage.value = "Refresh failed: ${it.message}" }
            _isSynthesizing.value = false
        }
    }

    /**
     * Clears the kinfolk's free-text dossier householdNotes once the admin has migrated
     * it into structured HouseholdData. On success, reloads the profile so the one-shot
     * migration box hides; on failure, surfaces a fail-loud toast.
     */
    fun clearDossierHouseholdNotes(kinfolkId: String) {
        viewModelScope.launch {
            repository.clearDossierHouseholdNotes(kinfolkId)
                .onSuccess {
                    _clearMessage.value = "Cleared household notes from the dossier."
                    loadProfile(kinfolkId)
                }
                .onFailure { _clearMessage.value = "Clear failed: ${it.message}" }
        }
    }

    /** Invite a single kinfolk to the portal (inviteKinfolkToPortal callable). */
    private var portalAccessJob: kotlinx.coroutines.Job? = null
    private val _portalPrimaryActive = MutableStateFlow<Boolean?>(null)
    /** #1888: true or false once read. Null while reading, and after a failed read. */
    val portalPrimaryActive: StateFlow<Boolean?> = _portalPrimaryActive.asStateFlow()
    private val _portalPrimaryReading = MutableStateFlow(true)
    val portalPrimaryReading: StateFlow<Boolean> = _portalPrimaryReading.asStateFlow()

    /**
     * #1888: the household's portal standing, for Invite to portal. A failed read
     * leaves the button on, because the server still refuses a second invite.
     */
    fun loadPortalAccess(kinfolkId: String) {
        // This view model outlives one profile, so a late answer about the last
        // household must never set this household's button.
        portalAccessJob?.cancel()
        _portalPrimaryActive.value = null
        _portalPrimaryReading.value = true
        portalAccessJob = viewModelScope.launch {
            val read = readMembers(kinfolkId)
            kotlinx.coroutines.currentCoroutineContext().ensureActive()
            val active = read.getOrNull()?.any {
                it.role == MembersRepository.MemberRole.PRIMARY && it.status == MembersRepository.MemberStatus.ACTIVE
            }
            _portalPrimaryActive.value = active
            _portalPrimaryReading.value = false
        }
    }

    fun inviteKinfolkToPortal(kinfolkId: String, kinfolkName: String) {
        if (_inviteBusy.value) return
        viewModelScope.launch {
            _inviteBusy.value = true
            repository.inviteKinfolkToPortal(kinfolkId).fold(
                onSuccess = { status ->
                    if (status == "already_active") _portalPrimaryActive.value = true
                    _inviteMessage.value = when (status) {
                        "sent" -> "Portal invite emailed."
                        "already_active" -> "$kinfolkName already has portal access."
                        "no_email" -> "No email on file for $kinfolkName."
                        else -> "Invite: $status"
                    }
                },
                onFailure = { _inviteMessage.value = "Invite failed: ${it.message}" },
            )
            _inviteBusy.value = false
        }
    }

    /** Bulk-invite every kinfolk with an email on file. Reports a summary. */
    fun inviteAllKinfolk() {
        if (_inviteBusy.value) return
        viewModelScope.launch {
            _inviteBusy.value = true
            val all = _directoryState.value.allKinfolk.filter { it.email.isNotBlank() }
            if (all.isEmpty()) {
                _inviteMessage.value = "No kinfolk have an email on file."
                _inviteBusy.value = false
                return@launch
            }
            var sent = 0; var already = 0; var failed = 0
            for (kf in all) {
                repository.inviteKinfolkToPortal(kf.id).fold(
                    onSuccess = { when (it) { "sent" -> sent++; "already_active" -> already++; else -> failed++ } },
                    onFailure = { failed++ },
                )
            }
            _inviteMessage.value = "Invites: $sent sent, $already already active" +
                if (failed > 0) ", $failed failed" else ""
            _inviteBusy.value = false
        }
    }

    init {
        AuntieLog.d("DirectoryViewModel initialized")
        loadDirectory()
    }

    fun loadDirectory() {
        AuntieLog.d("Loading directory")
        viewModelScope.launch {
            _directoryState.value = _directoryState.value.copy(isLoading = true, error = null)
            val kinfolkDef  = async { repository.getKinfolk() }
            val kinDef      = async { repository.getAllKin() }
            // Sessions feed the card's last-visit footer + the "New" badge's
            // zero-KinTale signal. A sessions read failure must not blank the
            // directory itself: degrade those two card extras to empty (the cards
            // still render), and log it.
            val sessionsDef = async { kinCareRepository.getKinCareSessions() }

            val kinfolkResult  = kinfolkDef.await()
            val kinResult      = kinDef.await()
            val sessionsResult = sessionsDef.await()

            kinfolkResult.onSuccess { all ->
                AuntieLog.d("Directory loaded: ${all.size} kinfolk")
                val kinMap = kinResult.getOrDefault(emptyList())
                    .groupBy { it.kinfolkId }
                val sessions = sessionsResult.getOrElse { e ->
                    AuntieLog.e("Directory: failed to load sessions for card extras", e)
                    emptyList()
                }
                _directoryState.value = _directoryState.value.copy(
                    allKinfolk              = all,
                    kinByKinfolkId          = kinMap,
                    lastVisitByKinfolkId    = com.tribetails.auntieos.domain.lastVisitByKinfolk(sessions),
                    kintaleCountByKinfolkId = com.tribetails.auntieos.domain.kintaleCountByKinfolk(sessions),
                    isLoading               = false,
                    // #713: a tag filter no loaded row can satisfy any more falls
                    // back to "All tags". Deleting the tag the operator was
                    // filtering by empties the option list, which hides the
                    // dropdown, and without this the list would sit on an empty
                    // result with no control left to clear it.
                    tagFilter               = _directoryState.value.tagFilter.takeIf { wanted ->
                        directoryTagOptions(all.map { it.tagNames() })
                            .any { it.equals(wanted, ignoreCase = true) }
                    } ?: TAG_FILTER_ALL,
                )
                applyFilters()
            }.onFailure { e ->
                AuntieLog.e("Failed to load directory", e)
                _directoryState.value = _directoryState.value.copy(isLoading = false, error = "Failed to load directory.")
            }
        }
    }

    fun search(query: String) {
        AuntieLog.d("Directory search: $query")
        _directoryState.value = _directoryState.value.copy(searchQuery = query)
        applyFilters()
    }

    fun setStatusFilter(status: String) {
        AuntieLog.d("Directory filter by status: $status")
        _directoryState.value = _directoryState.value.copy(statusFilter = status)
        applyFilters()
    }

    /** Order the household list. See [DirectoryUiState.sortOption]. */
    fun setSortOption(option: SortOption) {
        AuntieLog.d("Directory sort: ${option.key}")
        _directoryState.value = _directoryState.value.copy(sortOption = option)
        applyFilters()
    }

    /** #713: narrow the household list to one tag. [TAG_FILTER_ALL] clears it. */
    fun setTagFilter(tag: String) {
        AuntieLog.d("Directory filter by tag: $tag")
        _directoryState.value = _directoryState.value.copy(tagFilter = tag)
        applyFilters()
    }

    private fun applyFilters() {
        val state = _directoryState.value
        val filter = state.statusFilter
        val filtered = state.allKinfolk.filter { kf ->
            // Archived hidden unless the user explicitly selected the Archived filter.
            // "All" means all non-archived; explicit status match is case-insensitive.
            val matchesStatus = when {
                filter.equals("Archived", ignoreCase = true) -> kf.status.equals("archived", ignoreCase = true)
                filter == "All"                              -> !kf.status.equals("archived", ignoreCase = true)
                else                                         -> kf.status.equals(filter, ignoreCase = true)
            }
            val matchesSearch = matchesKinfolkSearch(kf, state.searchQuery)
            // #713: the tag filter sits beside status and search, not instead of
            // either, so "Active households tagged VIP" is one list.
            matchesStatus && matchesSearch && matchesDirectoryTag(kf.tagNames(), state.tagFilter)
        }
        // 03-directory item 3: A to Z is by surname (last name), parity with web.
        // The other three orders are the Sort pill's (#755).
        _directoryState.value = state.copy(displayedKinfolk = sortKinfolkDirectory(filtered, state.sortOption))
    }

    fun loadProfile(kinfolkId: String) {
        AuntieLog.d("Loading profile for kinfolk: $kinfolkId")
        viewModelScope.launch {
            _profileState.value = ProfileUiState(isLoading = true)
            
            val kinfolk = _directoryState.value.allKinfolk.find { it.id == kinfolkId }
            if (kinfolk == null) {
                AuntieLog.w("Kinfolk $kinfolkId not found in local state, trying to fetch others")
                // Possibly load single kinfolk here if not in directory
                _profileState.value = ProfileUiState(isLoading = false, error = "Could not find Kinfolk.")
                return@launch
            }

            try {
                // Fetch linked sub-records
                val dossierDef = async { repository.getDossier(kinfolkId) }
                val kinDef = async { repository.getKin(kinfolkId) }
                val reportsDef = async { kinCareRepository.getAllKinCareReports() }
                val sessionsDef = async { kinCareRepository.getKinCareSessionsForKinfolk(kinfolkId) }
                val invoicesDef = async { invoiceRepository.getInvoicesForKinfolk(kinfolkId) }
                // Phase 2: structured HouseholdData drives the migration box's gap list.
                val householdDef = async { repository.getHouseholdData(kinfolkId) }

                val dossier = dossierDef.await().getOrNull()
                val kinList = kinDef.await().getOrDefault(emptyList())

                val kin411Map = mutableMapOf<String, Kin411>()
                kinList.map { kin ->
                    async { repository.get411ForKin(kin.id).getOrNull()?.let { kin411Map[kin.id] = it } }
                }.forEach { it.await() }

                // Profile feeds: real joins via the pure helpers, which the React
                // admin calls by the same names with the same arguments.
                val now = java.time.Instant.now()
                val nowIso = now.toString()
                // The profile heads UPCOMING KINCARE "next 7 days" (renamed from
                // "Upcoming visits", #682), so the window has a far edge and
                // both surfaces use the same one.
                val throughIso = horizonIso(now)
                val allReports = reportsDef.await().getOrDefault(emptyList())
                val allSessions = sessionsDef.await().getOrDefault(emptyList())
                val allInvoices = invoicesDef.await().getOrDefault(emptyList())
                val recentTales = recentTalesFor(allReports, kinfolkId)
                val upcomingVisits = upcomingVisitsFor(allSessions, kinfolkId, nowIso, throughIso)
                val kinfolkInvoices = invoicesForKinfolk(allInvoices, kinfolkId)
                // Counted BEFORE the take(5), so a card can say how many it is
                // showing out of how many there are. Uncapped reads, so these are
                // real totals rather than "at least this many".
                val sentTaleCount = recentTalesFor(allReports, kinfolkId, limit = Int.MAX_VALUE).size
                val upcomingVisitCount =
                    upcomingVisitsFor(allSessions, kinfolkId, nowIso, throughIso, limit = Int.MAX_VALUE).size
                val invoiceCount = invoicesForKinfolk(allInvoices, kinfolkId, limit = Int.MAX_VALUE).size
                val householdData = householdDef.await().getOrNull()

                AuntieLog.d("Profile loaded successfully for $kinfolkId")
                _profileState.value = ProfileUiState(
                    kinfolk = kinfolk,
                    dossier = dossier,
                    kinList = kinList,
                    kin411Map = kin411Map,
                    recentTales = recentTales,
                    upcomingVisits = upcomingVisits,
                    kinfolkInvoices = kinfolkInvoices,
                    sentTaleCount = sentTaleCount,
                    upcomingVisitCount = upcomingVisitCount,
                    invoiceCount = invoiceCount,
                    householdData = householdData,
                    householdVet = resolveHouseholdVet(
                        householdData,
                        repository.getVetClinicsOnce().getOrNull().orEmpty(),
                    ),
                    isLoading = false
                )
                // Custom KINFOLK form_schemas so saved dynamic-field values render on the
                // profile (read-only). Fail-loud via schemaError. Mirrors loadKinfolkForEdit.
                launch {
                    val schemas = runCatchingCancellable {
                        val summaries = repository.listFormSchemas().getOrThrow()
                        appliesToSchemaIds(summaries, "KINFOLK").mapNotNull { repository.getFormSchema(it).getOrThrow() }
                    }
                    _profileState.value = _profileState.value.copy(
                        kinfolkSchemas = schemas.getOrDefault(emptyList()),
                        schemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load custom fields" },
                    )
                }
            } catch (e: Exception) {
                e.rethrowIfCancellation()
                AuntieLog.e("Failed to load full profile for $kinfolkId", e)
                _profileState.value = ProfileUiState(isLoading = false, error = "Failed to load full profile.")
            }
        }
    }
    
    fun clearProfile() {
        _profileState.value = ProfileUiState()
    }

    // Add Kinfolk Form Methods
    //
    // #829 Fix round 1: EVERY household field here is locked once
    // `createdKinfolkId` is set (the household already exists, the retry only
    // resaves the Emergency Contact). Without this guard the operator could
    // keep editing the name/phone/address while retrying the contact save,
    // and the edits would be silently dropped on success (the form resets to
    // `AddKinfolkUiState(isSuccess = true)`, which never carries them to the
    // server) - and the "outside the household" check would compare the
    // contact against whatever was typed just now, not what was actually
    // saved, letting a genuinely-outside contact get refused or a
    // genuinely-matching one slip through. Web locks the same fields
    // (`AddKinfolkDialog.tsx`, `disabled={saving || createdId !== null}`).
    // `EmergencyContactsEditor`'s own updaters below are deliberately NOT
    // routed through this guard: that editor is the one thing a retry exists
    // to fix.
    private inline fun updateAddHouseholdField(update: (AddKinfolkUiState) -> AddKinfolkUiState) {
        val state = _addKinfolkState.value
        if (state.createdKinfolkId != null) return
        _addKinfolkState.value = update(state)
    }

    fun updateFirstName(value: String) = updateAddHouseholdField { it.copy(firstName = value) }
    fun updateLastName(value: String) = updateAddHouseholdField { it.copy(lastName = value) }
    fun updatePhoneNumber(value: String) = updateAddHouseholdField { it.copy(phoneNumber = value) }
    fun updateEmail(value: String) = updateAddHouseholdField { it.copy(email = value) }
    fun updateSecondaryPhone(value: String) = updateAddHouseholdField { it.copy(secondaryPhone = value) }
    fun updatePreferredContactMethod(value: String) = updateAddHouseholdField { it.copy(preferredContactMethod = value) }
    fun updateAddStatus(value: String) = updateAddHouseholdField { it.copy(status = value) }
    fun updateServiceAddress(value: String) = updateAddHouseholdField { it.copy(serviceAddress = value) }
    fun updateGateCode(value: String) = updateAddHouseholdField { it.copy(gateCode = value) }
    fun updateEntryNotes(value: String) = updateAddHouseholdField { it.copy(entryNotes = value) }
    fun updateWifiName(value: String) = updateAddHouseholdField { it.copy(wifiName = value) }
    fun updateWifiPassword(value: String) = updateAddHouseholdField { it.copy(wifiPassword = value) }
    fun updateInternalNotes(value: String) = updateAddHouseholdField { it.copy(internalNotes = value) }

    private fun List<EmergencyContactDraft>.replaced(i: Int, d: EmergencyContactDraft) = mapIndexed { j, x -> if (j == i) d else x }

    fun updateAddEmergencyContact(i: Int, d: EmergencyContactDraft) { _addKinfolkState.value = _addKinfolkState.value.let { it.copy(emergencyContacts = it.emergencyContacts.replaced(i, d)) } }
    fun removeAddEmergencyContact(i: Int) { _addKinfolkState.value = _addKinfolkState.value.let { it.copy(emergencyContacts = it.emergencyContacts.filterIndexed { j, _ -> j != i }.ifEmpty { listOf(EmergencyContactDraft()) }) } }

    /**
     * Creating a household REQUIRES an Emergency Contact (operator ruling,
     * #829): a household with none is a defect state the Add flow must never
     * produce, unlike Edit, which merely shows the flag on one that already
     * has none.
     *
     * The household and its Emergency Contacts are two separate writes
     * (`createKinfolkComplete` then `saveEmergencyContacts`), so a retry after
     * the second write fails must resume against the id the first write
     * already made, never call `createKinfolkComplete` again - that would
     * leave a duplicate, contact-less household behind. `createdKinfolkId`
     * on the state is what a retry checks first.
     *
     * The retry re-validates before saving, the same as the first attempt:
     * the editor stays live outside the locked household fields exactly so a
     * retry can fix the contact, which means it can also be cleared or typed
     * as the household's own number. Skipping validation here would let that
     * refusal come back wrapped as a callable-failure message instead of the
     * plain spec message (web's Fix round 1 on this same defect, #829).
     */
    fun saveKinfolk() {
        val state = _addKinfolkState.value
        state.createdKinfolkId?.let { id ->
            (validateEmergencyContactDrafts(
                state.emergencyContacts,
                listOf("${state.firstName} ${state.lastName}"),
                listOf(state.phoneNumber, state.secondaryPhone),
            ) ?: emergencyContactPhoneShapeError(state.emergencyContacts))
                ?.let { _addKinfolkState.value = state.copy(error = it); return }
            saveNewHouseholdEmergencyContacts(id, state)
            return
        }
        if (state.firstName.isBlank()) {
            _addKinfolkState.value = state.copy(error = "First name is required.")
            return
        }
        if (!hasPrimaryContact(state)) {
            _addKinfolkState.value = state.copy(error = PRIMARY_CONTACT_REQUIRED)
            return
        }
        // #1951: nothing is created until every phone and email is one. The
        // screen says which beside the field; this is the same rule, held here.
        addKinfolkShapeError(state.phoneNumber, state.secondaryPhone, state.email)
            ?.let { _addKinfolkState.value = state.copy(error = it); return }
        (validateEmergencyContactDrafts(
            state.emergencyContacts,
            listOf("${state.firstName} ${state.lastName}"),
            listOf(state.phoneNumber, state.secondaryPhone),
        ) ?: emergencyContactPhoneShapeError(state.emergencyContacts))
            ?.let { _addKinfolkState.value = state.copy(error = it); return }

        val finalStatus = state.status.ifBlank { "prospect" }
        AuntieLog.i("Saving new kinfolk: ${state.firstName} ${state.lastName} status=$finalStatus")
        viewModelScope.launch {
            _addKinfolkState.value = state.copy(isSaving = true, error = null)

            val newKinfolk = Kinfolk(
                firstName              = state.firstName,
                lastName               = state.lastName,
                phoneNumber            = state.phoneNumber,
                email                  = state.email,
                secondaryPhone         = state.secondaryPhone,
                preferredContactMethod = state.preferredContactMethod,
                serviceAddress         = state.serviceAddress,
                gateCode               = state.gateCode,
                entryNotes             = state.entryNotes,
                wifiName               = state.wifiName,
                wifiPassword           = state.wifiPassword,
                internalNotes          = state.internalNotes,
                status                 = finalStatus,
            )

            // #2237: the Emergency Contact phones are checked by the server before anything is created.
            repository.createKinfolkComplete(
                newKinfolk,
                state.discardedKinfolkId,
                state.emergencyContacts.map { it.phone },
            ).onSuccess { created ->
                val saved = created.kinfolk
                AuntieLog.i("Kinfolk saved: $finalStatus")
                // A household opened from a call is linked onto that call as soon
                // as it exists, whatever its contact save does next: the
                // household is real either way.
                state.sourceCallSid?.let { callSid ->
                    com.tribetails.auntieos.util.CallEventStore.linkKinfolk(callSid, saved.id, saved.displayName)
                }
                // #907 review item 1(b): a household this operator added minutes ago
                // (and the server audited then). Not a success, no contact saved onto it: the
                // typing goes to that household's edit screen as unsaved changes.
                val duplicateOf = created.duplicateOf
                if (duplicateOf != null) {
                    duplicateAddPrefill = DuplicateAddPrefill(duplicateOf, state)
                    _addKinfolkState.value = AddKinfolkUiState(duplicateOf = duplicateOf)
                    return@onSuccess
                }
                // #909: the CREATE_KINFOLK audit is written by createKinfolk on the
                // server, once per household, so nothing is logged from here.
                // The discarded id has done its job once a create is answered.
                saveNewHouseholdEmergencyContacts(
                    saved.id,
                    state.copy(isSaving = true, createdKinfolkId = saved.id, discardedKinfolkId = null),
                    createdName = saved.displayName,
                )
            }.onFailure { error ->
                AuntieLog.e("Failed to save kinfolk", error)
                _addKinfolkState.value = state.copy(
                    isSaving = false,
                    error    = error.message ?: "Failed to save Kinfolk",
                )
            }
        }
    }

    /**
     * The second half of [saveKinfolk]: the household already exists (`id`),
     * so only the Emergency Contact write remains. A failure here leaves the
     * household created (it shows "No Emergency Contact" until this succeeds)
     * rather than reporting the whole Add as failed and inviting a retry that
     * would create a second household.
     */
    private fun saveNewHouseholdEmergencyContacts(id: String, state: AddKinfolkUiState, createdName: String? = null) {
        viewModelScope.launch {
            _addKinfolkState.value = state.copy(isSaving = true, error = null, createdKinfolkId = id)
            repository.saveEmergencyContacts(id, state.emergencyContacts).onSuccess {
                // #1009: no web wording exists for Add (`AddKinfolkDialog.tsx` has no
                // toast), so this follows the wording web's own Edit save uses
                // ("Saved {name}.") rather than inventing an unrelated voice.
                val displayName = createdName
                    ?: "${state.firstName} ${state.lastName}".trim().ifBlank { "Kinfolk" }
                _addKinfolkState.value = AddKinfolkUiState(isSuccess = true, successMessage = "Added $displayName.")
                loadDirectory()
            }.onFailure { e ->
                // #907 review item 2: deleted while it waited on its contact. Retrying
                // would fail forever, so it is dropped and the form opens for a fresh Add.
                if (isHouseholdGone(e)) {
                    _addKinfolkState.value = state.copy(
                        isSaving = false,
                        createdKinfolkId = null,
                        offerPendingOnOpen = false,
                        error = HOUSEHOLD_NO_LONGER_EXISTS,
                    )
                    loadDirectory()
                    return@onFailure
                }
                // #829 review item 4: the server's own message, as the portals show it.
                val reason = e.message?.takeIf { it.isNotBlank() } ?: "The Emergency Contact was not saved."
                _addKinfolkState.value = state.copy(
                    isSaving = false,
                    createdKinfolkId = id,
                    error = "$reason The household was created and shows No Emergency Contact until this is saved.",
                )
                loadDirectory()
            }
        }
    }


    fun clearAddKinfolkForm() {
        _addKinfolkState.value = AddKinfolkUiState()
    }

    /** #1009: consumes [AddKinfolkUiState.successMessage] once the screen has handed it to the confirmation host. */
    fun clearAddKinfolkSuccessMessage() {
        _addKinfolkState.value = _addKinfolkState.value.copy(successMessage = null)
    }

    /**
     * #829 review item 6: leaving Add Kinfolk. A household created without its
     * Emergency Contact (the contact save failed) is KEPT in the Add state, so
     * opening Add again continues that household, locked fields and "Save
     * Emergency Contact" included, instead of creating a second one. Anything
     * else is a draft and is cleared as before.
     */
    fun leaveAddKinfolk() {
        val state = _addKinfolkState.value
        // A draft is cleared, but a Discard made earlier still stands for the next Add.
        if (state.createdKinfolkId == null) _addKinfolkState.value = AddKinfolkUiState(discardedKinfolkId = state.discardedKinfolkId)
        else _addKinfolkState.value = state.copy(isSaving = false, offerPendingOnOpen = true)
    }

    /** #890: Continue. Add shows the waiting household again, fields locked, "Save Emergency Contact". */
    fun continuePendingAdd() {
        _addKinfolkState.value = _addKinfolkState.value.copy(offerPendingOnOpen = false)
    }

    /**
     * #890: Discard. Starts a blank Add and writes NOTHING: the household stays as
     * it was created and shows No Emergency Contact until it is fixed on its own
     * profile. Same meaning as Discard on admin web and the desktop console.
     *
     * #907 review item 1(a): the discarded id is kept, and the next create sends it
     * as `ignoreDuplicateOf`, because Discard says the next Add is a new household.
     */
    fun discardPendingAdd() {
        _addKinfolkState.value = AddKinfolkUiState(discardedKinfolkId = _addKinfolkState.value.createdKinfolkId)
    }

    /**
     * #829 review item 16: a caller becomes a household through Add Kinfolk, so
     * "required on Add" holds for them too. The name typed on the call splits
     * into first and last; the caller's number is the phone. `callSid` names the
     * call, so the household is linked onto it once created. Leaving Add before
     * the household exists clears the draft, and the call stays unlinked. A
     * household already waiting on its contact is never overwritten.
     *
     * #893 item 3: that "never overwritten" used to mean silently doing nothing -
     * the operator would land on the OTHER household's contact retry with no
     * sign the call they just tapped went anywhere. This shows a clear message
     * instead of queuing the call sid to link automatically: the call stays in
     * the Calls list, unlinked, and can be retried once the pending Add
     * resolves. Queuing would need new state (a second household to remember
     * across the pending retry, which can itself still fail) for a low-severity
     * gap the operator can already recover from by hand.
     */
    fun prefillAddKinfolkFromCall(displayName: String, callerNumber: String, callSid: String) {
        val state = _addKinfolkState.value
        if (state.createdKinfolkId != null) {
            val pendingName = "${state.firstName} ${state.lastName}".trim().ifBlank { "the pending household" }
            _addKinfolkState.value = state.copy(
                error = "Finish $pendingName's Emergency Contact first. The call from $displayName is not linked and stays in Calls.",
            )
            return
        }
        val parts = displayName.trim().split(Regex("\\s+"), limit = 2)
        _addKinfolkState.value = AddKinfolkUiState(
            firstName = parts.getOrElse(0) { "" },
            lastName = parts.getOrElse(1) { "" },
            phoneNumber = callerNumber.trim(),
            sourceCallSid = callSid,
            discardedKinfolkId = _addKinfolkState.value.discardedKinfolkId,
        )
    }

    // Edit Kinfolk Form Methods
    fun updateEditFirstName(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(firstName = value) }
    fun updateEditLastName(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(lastName = value) }
    fun updateEditPhoneNumber(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(phoneNumber = value) }
    fun updateEditEmail(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(email = value) }
    /**
     * #2161: the status picker never archives or restores. A pick of
     * `archived`, or any pick while the household is archived, is ignored:
     * Archive and Restore are their own owner-only controls, through the
     * `setKinfolkArchived` callable, and the rules refuse the direct write.
     */
    fun updateEditStatus(value: String) {
        val current = _editKinfolkState.value.status
        if (value !in KINFOLK_PICKABLE_STATUSES || current.equals("archived", ignoreCase = true)) return
        _editKinfolkState.value = _editKinfolkState.value.copy(status = value)
    }
    fun updateEditOutstandingBalance(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(outstandingBalance = value) }
    fun updateEditTags(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(tags = value) }
    fun updateEditSecondaryPhone(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(secondaryPhone = value) }
    fun updateEditSecondaryEmail(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(secondaryEmail = value) }
    fun updateEditPreferredContactMethod(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(preferredContactMethod = value) }
    fun updateEditBestTimeToContact(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(bestTimeToContact = value) }
    fun updateEditServiceAddress(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(serviceAddress = value) }
    fun updateEditGateCode(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(gateCode = value) }
    fun updateEditParkingInstructions(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(parkingInstructions = value) }
    fun updateEditEntryNotes(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(entryNotes = value) }
    fun updateEditWifiName(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(wifiName = value) }
    fun updateEditWifiPassword(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(wifiPassword = value) }
    // Each contact edit clears a contact error, so a stale refusal never outlives the change it described.
    fun updateEditEmergencyContact(i: Int, d: EmergencyContactDraft) { _editKinfolkState.value = _editKinfolkState.value.let { it.copy(emergencyContacts = it.emergencyContacts.replaced(i, d), emergencyContactsError = null) } }
    fun removeEditEmergencyContact(i: Int) { _editKinfolkState.value = _editKinfolkState.value.let { it.copy(emergencyContacts = it.emergencyContacts.filterIndexed { j, _ -> j != i }.ifEmpty { listOf(EmergencyContactDraft()) }, emergencyContactsError = null) } }

    /**
     * #829 review item 10: whether Save would change anything, from the same
     * field diff and trimmed contact comparison the save itself uses, so the
     * edit screen's "Unsaved changes" line and the write never disagree.
     */
    fun editHasUnsavedChanges(state: EditKinfolkUiState = _editKinfolkState.value): Boolean {
        val baseline = loadedKinfolk ?: return false
        if (baseline.id != state.kinfolkId) return false
        return kinfolkFieldChanges(baseline, buildKinfolkFromEditState(state)).isNotEmpty() ||
            !draftsEqual(state.emergencyContacts, state.emergencyContactsBaseline)
    }
    fun updateEditReferralSource(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(referralSource = value) }
    /** Picked from the calendar, so the legacy note has been answered and goes away. */
    fun updateEditJoinDate(value: String) {
        _editKinfolkState.value = _editKinfolkState.value.copy(joinDate = value, joinDateNote = null)
    }
    fun updateEditInternalNotes(value: String) { _editKinfolkState.value = _editKinfolkState.value.copy(internalNotes = value) }
    // ── vet clinic: always a catalog row, never free text ────────────────────
    //
    // Operator ruling (issue #13, 2026-07-25): parity with web. There are
    // deliberately NO `updateEditVetClinicName/Phone/Address` writers any more.
    // They existed so the edit screen's plain text fields could type straight
    // into the household's stored vet, which is exactly the free-text path the
    // ruling removes. The only ways in are now [selectVetClinic] (a catalog
    // row), [createVetClinicFromSearch] (a row this creates), and
    // [clearVetClinic]. Re-adding a plain setter here re-opens the hole.
    //
    // Legacy households still LOAD their stored strings with an empty id, and
    // save back untouched. What is forbidden is creating new free-text vets,
    // not displaying old ones.

    // A stale dedupe note (see _vetClinicDedupeNote below) belongs to whatever
    // create attempt produced it. Any OTHER change to the selection -- a fresh
    // pick, or an explicit clear -- makes it stale, so all four entry points
    // clear it themselves rather than relying on every caller to remember to.

    /** Empties ALL FOUR fields. A cleared vet must not leave a name behind. */



    // `createVetClinicFromSearch` lived here to serve Kinfolk Edit's vet picker.
    // That picker is gone (the vet is authored on Household Data now), so the
    // create flow moved with it rather than being left as a second write path
    // into the shared catalog from a screen that no longer shows a vet.
    // observeVetClinicsOrFail (not the plain observeVetClinics) so a load
    // FAILURE stays distinguishable from a genuinely empty catalog: scan() folds
    // each VetClinicsSnapshot into a running state that keeps the last good
    // clinic list on a failure (a picker mid-edit should not blank out because
    // of a network blip) while still flipping vetClinicsLoadFailed so the screen
    // can disclose it. See EditKinfolkScreen's banner and
    // DirectoryViewModelVetPickerTest's load-failure cases.
    private val vetClinicsState: StateFlow<VetClinicsSnapshot> =
        repository.observeVetClinicsOrFail()
            .scan(VetClinicsSnapshot()) { acc, next -> if (next.failed) acc.copy(failed = true) else next }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), VetClinicsSnapshot())

    val vetClinicsFlow: StateFlow<List<com.tribetails.auntieos.data.model.VetClinic>> =
        vetClinicsState.map { it.clinics }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), emptyList())

    val vetClinicsLoadFailed: StateFlow<Boolean> =
        vetClinicsState.map { it.failed }
            .stateIn(viewModelScope, SharingStarted.WhileSubscribed(5_000), false)

    // ---- Address autocomplete (Mapbox via Functions) ----
    private val mapboxClient = com.tribetails.auntieos.data.api.MapboxClient(repository)
    private var mapboxSession: String = com.tribetails.auntieos.data.api.newMapboxSessionToken()
    private var lastSuggestJob: kotlinx.coroutines.Job? = null

    private val _addressSuggestions = MutableStateFlow<List<com.tribetails.auntieos.data.api.MapboxSuggestion>>(emptyList())
    val addressSuggestions: StateFlow<List<com.tribetails.auntieos.data.api.MapboxSuggestion>> = _addressSuggestions.asStateFlow()

    private val _addressError = MutableStateFlow<String?>(null)
    val addressError: StateFlow<String?> = _addressError.asStateFlow()

    fun queryAddressSuggestions(query: String) {
        lastSuggestJob?.cancel()
        if (query.length < 3) {
            _addressSuggestions.value = emptyList()
            return
        }
        lastSuggestJob = viewModelScope.launch {
            kotlinx.coroutines.delay(250) // debounce
            when (val r = mapboxClient.suggest(query, mapboxSession)) {
                is com.tribetails.auntieos.data.api.MapboxClient.SuggestResult.Ok -> {
                    _addressSuggestions.value = r.suggestions
                    _addressError.value = null
                }
                is com.tribetails.auntieos.data.api.MapboxClient.SuggestResult.Err -> {
                    _addressSuggestions.value = emptyList()
                    _addressError.value = r.message
                }
            }
        }
    }

    fun pickAddressSuggestion(s: com.tribetails.auntieos.data.api.MapboxSuggestion) {
        retrieveAddress(s) { resolved ->
            _editKinfolkState.value = _editKinfolkState.value.copy(serviceAddress = resolved)
        }
    }

    /**
     * The ADD path's picker. Same retrieve and the same session-token rotation,
     * writing into the add form instead of the edit form. Split rather than
     * parameterised on a flag so neither screen can accidentally write the
     * other's state.
     */
    fun pickAddressSuggestionForAdd(s: com.tribetails.auntieos.data.api.MapboxSuggestion) {
        // #829 Fix round 1: this writes serviceAddress directly, bypassing
        // updateServiceAddress's own lock guard, so it needs its own check.
        if (_addKinfolkState.value.createdKinfolkId != null) return
        retrieveAddress(s) { resolved ->
            _addKinfolkState.value = _addKinfolkState.value.copy(serviceAddress = resolved)
        }
    }

    /**
     * Resolve a picked suggestion, then ROTATE the Mapbox session token. The
     * token must be the same one every suggest in this search used, or Mapbox
     * bills the suggests and the retrieve as separate sessions; it must be a
     * fresh one for the NEXT search, or the retired session keeps being charged.
     *
     * A failure leaves the typed address exactly as it is. Overwriting what the
     * operator typed with a blank on a failed lookup would be the worst possible
     * response to "we could not resolve that".
     */
    private fun retrieveAddress(
        s: com.tribetails.auntieos.data.api.MapboxSuggestion,
        write: (String) -> Unit,
    ) {
        viewModelScope.launch {
            when (val r = mapboxClient.retrieve(s.mapboxId, mapboxSession)) {
                is com.tribetails.auntieos.data.api.MapboxClient.RetrieveResult.Ok -> {
                    write(r.feature.resolvedAddress)
                    _addressSuggestions.value = emptyList()
                    _addressError.value = null
                    mapboxSession = com.tribetails.auntieos.data.api.newMapboxSessionToken()
                }
                is com.tribetails.auntieos.data.api.MapboxClient.RetrieveResult.Err -> {
                    _addressError.value = r.message
                }
            }
        }
    }

    fun loadKinfolkForEdit(kinfolkId: String) {
        AuntieLog.d("Loading kinfolk for edit: $kinfolkId")
        viewModelScope.launch {
            _editKinfolkState.value = EditKinfolkUiState(isLoading = true)

            val kinfolk = _directoryState.value.allKinfolk.find { it.id == kinfolkId }
            if (kinfolk == null) {
                repository.getKinfolk().onSuccess { kinfolkList ->
                    val foundKinfolk = kinfolkList.find { it.id == kinfolkId }
                    if (foundKinfolk != null) {
                        populateEditForm(foundKinfolk)
                    } else {
                        AuntieLog.w("Kinfolk $kinfolkId not found for edit")
                        _editKinfolkState.value = EditKinfolkUiState(isLoading = false, error = "Kinfolk not found")
                    }
                }.onFailure { e ->
                    AuntieLog.e("Failed to load kinfolk for edit", e)
                    _editKinfolkState.value = EditKinfolkUiState(isLoading = false, error = "Failed to load Kinfolk")
                }
            } else {
                populateEditForm(kinfolk)
            }
        }
    }

    private fun populateEditForm(kinfolk: Kinfolk) {
        // The join date is a picker now, and a picker can only hold YYYY-MM-DD.
        // Legacy values (stored ISO instants, free text from when this was a text
        // field) are coerced or cleared HERE, once, on the way in, and whatever
        // was stored is carried alongside in `joinDateNote` so the editor can say
        // so rather than dropping it silently. See util/JoinDate.kt.
        val opened = joinDateForEdit(kinfolk.joinDate)
        loadedKinfolk = kinfolk
        _editKinfolkState.value = EditKinfolkUiState(
            kinfolkId = kinfolk.id,
            firstName = kinfolk.firstName,
            lastName = kinfolk.lastName,
            phoneNumber = kinfolk.phoneNumber,
            email = kinfolk.email,
            status = kinfolk.status,
            outstandingBalance = kinfolk.outstandingBalance,
            tags = kinfolk.tagNames().joinToString(", "),

            secondaryPhone = kinfolk.secondaryPhone,
            secondaryEmail = kinfolk.secondaryEmail,
            preferredContactMethod = kinfolk.preferredContactMethod,
            bestTimeToContact = kinfolk.bestTimeToContact,

            serviceAddress = kinfolk.serviceAddress,
            gateCode = kinfolk.gateCode,
            parkingInstructions = kinfolk.parkingInstructions,
            entryNotes = kinfolk.entryNotes,
            wifiName = kinfolk.wifiName,
            wifiPassword = kinfolk.wifiPassword,

            emergencyContacts = emergencyContactsOf(kinfolk).toDrafts(),
            emergencyContactsBaseline = emergencyContactsOf(kinfolk).toDrafts(),

            internalNotes = kinfolk.internalNotes,
            referralSource = kinfolk.referralSource,
            joinDate = opened.value,
            joinDateNote = opened.note,

            profilePictureUrl = kinfolk.profilePictureUrl,

            formValues = kinfolk.formValues,

            isLoading = false
        )
        // #907 review item 1(b): this household opened because Add was answered
        // `duplicateOf`. The typing is laid over the form once; `loadedKinfolk` and
        // the contact baseline stay what is stored, so it shows as unsaved changes.
        duplicateAddPrefill?.takeIf { it.kinfolkId == kinfolk.id }?.let { prefill ->
            duplicateAddPrefill = null
            _editKinfolkState.value = duplicateAddOverlay(_editKinfolkState.value, prefill.typed)
        }
        // Phase 14: fetch the KINFOLK-placed form_schemas. A load failure surfaces as
        // schemaError (fail-loud), never a silent-empty panel. Mirrors loadKinForEdit.
        viewModelScope.launch {
            val schemas = runCatchingCancellable {
                val summaries = repository.listFormSchemas().getOrThrow()
                appliesToSchemaIds(summaries, "KINFOLK").mapNotNull { repository.getFormSchema(it).getOrThrow() }
            }
            _editKinfolkState.value = _editKinfolkState.value.copy(
                kinfolkSchemas = schemas.getOrDefault(emptyList()),
                schemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load custom fields" },
            )
        }
    }

    /** Phase 14: update one KINFOLK custom-field answer in the edit state. */
    fun updateEditKinfolkFormValue(key: String, value: String) {
        _editKinfolkState.value =
            _editKinfolkState.value.copy(formValues = _editKinfolkState.value.formValues + (key to value))
    }

    /**
     * Saves ONLY what the operator actually changed on the household.
     *
     * This used to hand the repository a whole `Kinfolk` rebuilt from form
     * state, which went to Firestore as `.set(model, merge())`. That was wrong
     * twice over, and `DirectoryFieldChanges.kt` documents both: merge does
     * nothing about stale fields INSIDE the written map, so every field the
     * phone read reverted whatever had changed since; and the from-scratch
     * rebuild wrote Kotlin defaults over `uid`, `contactOverride` and the
     * `archived*` trail, which is destruction rather than staleness.
     *
     * NOTHING CHANGED MEANS NOTHING IS WRITTEN, not even the stamp. `updatedAt`
     * says when the record last changed; moving it for a save that changed
     * nothing makes it lie. The screen still reports success, because "saved"
     * and "nothing to save" are the same outcome to the operator.
     */
    fun saveKinfolkChanges() {
        val state = _editKinfolkState.value
        if (state.firstName.isBlank() || state.phoneNumber.isBlank() || state.kinfolkId.isBlank()) return

        val baseline = loadedKinfolk
        if (baseline == null || baseline.id != state.kinfolkId) {
            _editKinfolkState.value = state.copy(
                error = "Reopen this household before saving: its saved copy was never loaded."
            )
            return
        }
        // #1584 (operator ruling, 2026-11-05 docket): 2025 through today.
        joinDateRangeError(state.joinDate)?.let { message ->
            _editKinfolkState.value = state.copy(error = message)
            return
        }

        val updatedKinfolk = buildKinfolkFromEditState(state)
        val changes = kinfolkFieldChanges(baseline, updatedKinfolk)

        // Emergency Contacts save through the callable, never through the
        // field diff (#829): `emergencyContacts` is server-owned, see
        // KINFOLK_SERVER_OWNED. "Skipped" is the one case where the household
        // had none before AND has none now - unrelated edits must still save
        // without ever being asked for a contact.
        //
        // #829 review item 14: THE CONTACT NEVER BLOCKS THE HOUSEHOLD (operator
        // ruling). A cleared or half-filled contact used to stop the whole save.
        // Now the household fields save first, and a contact that fails the
        // pre-check or is refused by the server is reported on the contact
        // editor (`emergencyContactsError`) with the server's own words, while
        // the screen stays open to fix it.
        val ecChanged = !draftsEqual(state.emergencyContacts, state.emergencyContactsBaseline)
        val ecSkipped = state.emergencyContactsBaseline.isBlankDrafts() && state.emergencyContacts.isBlankDrafts()
        val saveContacts = ecChanged && !ecSkipped
        val contactProblem = if (saveContacts) {
            validateEmergencyContactDrafts(
                state.emergencyContacts,
                listOf("${state.firstName} ${state.lastName}"),
                listOf(state.phoneNumber, state.secondaryPhone),
            )
        } else null

        if (changes.isEmpty() && !saveContacts) {
            // #1009: web's exact wording (`KinfolkEdit.tsx`'s `showToast(\`Saved
            // ${displayName}.\`)`). "Saved" and "nothing to save" are the same
            // outcome to the operator (see this function's own doc comment), so
            // this no-op branch confirms exactly like the real-write branch below.
            _editKinfolkState.value = state.copy(
                isSaving = false,
                isSuccess = true,
                error = null,
                emergencyContactsError = null,
                successMessage = "Saved ${updatedKinfolk.displayName}.",
            )
            return
        }
        if (changes.isEmpty() && contactProblem != null) {
            _editKinfolkState.value = state.copy(error = null, emergencyContactsError = contactProblem)
            return
        }

        AuntieLog.i("Saving changes for kinfolk: ${state.kinfolkId}")
        viewModelScope.launch {
            _editKinfolkState.value = state.copy(isSaving = true, error = null, emergencyContactsError = null, savedNotice = null)

            if (changes.isNotEmpty()) {
                val fieldsResult = repository.updateKinfolkFields(state.kinfolkId, changes)
                if (fieldsResult.isFailure) {
                    AuntieLog.e("Failed to update kinfolk", fieldsResult.exceptionOrNull())
                    _editKinfolkState.value = state.copy(
                        isSaving = false,
                        error = fieldsResult.exceptionOrNull()?.message ?: "Failed to update Kinfolk"
                    )
                    return@launch
                }
                AuntieLog.i("Kinfolk changes saved")
                // The baseline moves to what the server now holds. Without this a
                // second save re-sends the first save's fields, which is the same
                // clobber one step later.
                loadedKinfolk = updatedKinfolk
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = repository,
                    actionType       = "UPDATE_KINFOLK",
                    description      = "Updated kinfolk ${updatedKinfolk.displayName}",
                    targetId         = updatedKinfolk.id,
                    targetCollection = "kinfolk",
                )
            }

            if (saveContacts) {
                val problem = contactProblem
                    ?: repository.saveEmergencyContacts(state.kinfolkId, state.emergencyContacts).exceptionOrNull()?.let { e ->
                        e.message?.takeIf { it.isNotBlank() } ?: "The Emergency Contacts were not saved. Try again."
                    }
                if (problem != null) {
                    _editKinfolkState.value = state.copy(
                        isSaving = false,
                        error = null,
                        emergencyContactsError = problem,
                        // #893 item 1: the household fields above already saved; say so,
                        // matching web/desktop, so a failed contact never reads as
                        // "nothing happened."
                        savedNotice = if (changes.isNotEmpty()) {
                            "Saved ${updatedKinfolk.displayName}. The Emergency Contact still needs attention."
                        } else null,
                    )
                    if (changes.isNotEmpty()) loadDirectory()
                    return@launch
                }
            }

            _editKinfolkState.value = state.copy(
                isSaving = false,
                isSuccess = true,
                emergencyContactsBaseline = state.emergencyContacts,
                // #1009: web's exact wording, `KinfolkEdit.tsx`'s `showToast(\`Saved ${displayName}.\`)`.
                successMessage = "Saved ${updatedKinfolk.displayName}.",
            )
            loadDirectory()
        }
    }

    /** #893 item 1: dismisses the "household saved, contact still needs attention" notice. */
    fun dismissEditSavedNotice() {
        _editKinfolkState.value = _editKinfolkState.value.copy(savedNotice = null)
    }

    fun archiveKinfolk(reason: String) {
        val kinfolkId = _editKinfolkState.value.kinfolkId
        if (kinfolkId.isBlank()) return

        AuntieLog.i("Archiving kinfolk: $kinfolkId (reason: $reason)")
        viewModelScope.launch {
            // #2161: the owner-only `setKinfolkArchived` callable writes the
            // ARCHIVE_KINFOLK Activity Log line itself, so none is fired here.
            repository.archiveKinfolk(kinfolkId, reason.trim()).onSuccess {
                // #1009: web's exact wording, `KinfolkEdit.tsx`'s
                // `showToast(\`${displayName} is archived.\`)`.
                val displayName = loadedKinfolk?.displayName ?: "Unnamed Kinfolk"
                _editKinfolkState.value = _editKinfolkState.value.copy(
                    isDeleted = true,
                    successMessage = "$displayName is archived.",
                )
                loadDirectory()
            }.onFailure { error ->
                AuntieLog.e("Failed to archive kinfolk", error)
                _editKinfolkState.value = _editKinfolkState.value.copy(
                    error = kinfolkArchiveErrorText(error, "Failed to archive Kinfolk")
                )
            }
        }
    }

    fun unarchiveKinfolk() {
        val kinfolkId = _editKinfolkState.value.kinfolkId
        if (kinfolkId.isBlank()) return

        AuntieLog.i("Unarchiving kinfolk: $kinfolkId")
        viewModelScope.launch {
            // #2161: the owner-only `setKinfolkArchived` callable writes the
            // RESTORE_KINFOLK Activity Log line itself, so none is fired here.
            repository.unarchiveKinfolk(kinfolkId).onSuccess { restored ->
                // #1958: the household came back as the status it held before
                // the archive (Prospect stays Prospect), which the server names.
                // The record on file is restored now. Moving the baseline with it
                // keeps the next Save from sending a status it did not change.
                loadedKinfolk = loadedKinfolk?.copy(status = restored, archivedAt = "", archivedReason = "", archivedBy = "")
                // #1009: web's wording, `KinfolkEdit.tsx`'s
                // `kinfolkRestoredMessage`. This save does
                // not navigate anywhere - the operator stays on this editor - so
                // unlike every other confirmation here, nothing else prompts the
                // host; the screen's own successMessage effect is the only thing
                // that shows it.
                val displayName = loadedKinfolk?.displayName ?: "Unnamed Kinfolk"
                _editKinfolkState.value = _editKinfolkState.value.copy(
                    status = restored,
                    successMessage = kinfolkRestoredMessage(displayName, restored),
                )
                loadDirectory()
            }.onFailure { error ->
                AuntieLog.e("Failed to unarchive kinfolk", error)
                _editKinfolkState.value = _editKinfolkState.value.copy(
                    error = kinfolkArchiveErrorText(error, "Failed to unarchive Kinfolk")
                )
            }
        }
    }

    fun clearEditKinfolkForm() {
        _editKinfolkState.value = EditKinfolkUiState()
    }

    /** #1009: consumes [EditKinfolkUiState.successMessage] once the screen has handed it to the confirmation host. */
    fun clearEditKinfolkSuccessMessage() {
        _editKinfolkState.value = _editKinfolkState.value.copy(successMessage = null)
    }

    /**
     * The loaded household with this form's edits applied ON TOP, never a
     * `Kinfolk(...)` built from nothing.
     *
     * The from-scratch version was a data-loss bug in its own right: `uid` (the
     * MyTribe login linkage), `contactOverride` (the comms pipeline's time-boxed
     * channel override) and the three `archived*` audit fields are on the model
     * but on no form control, so every save wrote their Kotlin defaults - blank,
     * blank, and null - straight over the stored values. Copying the baseline
     * carries them through untouched, and the diff then keeps them out of the
     * write entirely.
     *
     * The baseline is absent only before a load, which [saveKinfolkChanges]
     * refuses outright rather than saving against a blank.
     */
    private fun buildKinfolkFromEditState(state: EditKinfolkUiState): Kinfolk = (loadedKinfolk ?: Kinfolk()).copy(
        id = state.kinfolkId,
        firstName = state.firstName,
        lastName = state.lastName,
        phoneNumber = state.phoneNumber,
        email = state.email,
        status = state.status,
        outstandingBalance = state.outstandingBalance,
        tags = state.tags.split(",").map { it.trim() }.filter { it.isNotBlank() },

        secondaryPhone = state.secondaryPhone,
        secondaryEmail = state.secondaryEmail,
        preferredContactMethod = state.preferredContactMethod,
        bestTimeToContact = state.bestTimeToContact,

        serviceAddress = state.serviceAddress,
        gateCode = state.gateCode,
        parkingInstructions = state.parkingInstructions,
        entryNotes = state.entryNotes,
        wifiName = state.wifiName,
        wifiPassword = state.wifiPassword,

        // Emergency Contacts are never carried through this rebuild: they save
        // through the callable, not the diff (#829), and the baseline copy
        // (loadedKinfolk) already holds whatever is stored.

        internalNotes = state.internalNotes,
        referralSource = state.referralSource,
        joinDate = state.joinDate,
        profilePictureUrl = state.profilePictureUrl,
        formValues = state.formValues,
    )

    // Uploads a Kinfolk profile photo and persists it immediately (parity with the
    // web KinfolkEditScreen flow). Reuses the proven Cloudinary signed-upload
    // pipeline via MediaUploadManager. Fail-loud: any failure surfaces in state.error.
    fun uploadKinfolkPhoto(context: Context, uri: Uri) {
        val state = _editKinfolkState.value
        if (state.kinfolkId.isBlank()) {
            _editKinfolkState.value = state.copy(error = "Save the kinfolk before adding a photo")
            return
        }
        viewModelScope.launch {
            _editKinfolkState.value = _editKinfolkState.value.copy(isUploadingPhoto = true, error = null)
            MediaUploadManager(context, repository).uploadMedia(
                uri = uri,
                entityId = state.kinfolkId,
                entityType = MediaEntityType.KINFOLK,
            ).onSuccess { media ->
                val withPhoto = _editKinfolkState.value.copy(profilePictureUrl = media.storageUrl)
                // The photo is its own write, not an excuse to flush the whole
                // form: only `profilePictureUrl` has actually changed, so only
                // that field (plus the stamp) goes.
                repository.updateKinfolkFields(
                    state.kinfolkId,
                    mapOf("profilePictureUrl" to media.storageUrl),
                ).onSuccess {
                    loadedKinfolk = loadedKinfolk?.copy(profilePictureUrl = media.storageUrl)
                    _editKinfolkState.value = withPhoto.copy(isUploadingPhoto = false)
                    loadDirectory()
                }.onFailure { e ->
                    _editKinfolkState.value = _editKinfolkState.value.copy(
                        isUploadingPhoto = false,
                        error = "Photo uploaded but save failed: ${e.message}",
                    )
                }
            }.onFailure { e ->
                AuntieLog.e("Kinfolk photo upload failed", e)
                _editKinfolkState.value = _editKinfolkState.value.copy(
                    isUploadingPhoto = false,
                    error = "Photo upload failed: ${e.message}",
                )
            }
        }
    }

    // Add Kin Form Methods
    fun setKinfolkForNewKin(kinfolkId: String) { _addKinState.value = _addKinState.value.copy(kinfolkId = kinfolkId) }
    fun updateKinName(value: String) { _addKinState.value = _addKinState.value.copy(name = value) }
    fun updateKinSpecies(value: String) { _addKinState.value = _addKinState.value.copy(species = value) }
    fun updateKinBreed(value: String) { _addKinState.value = _addKinState.value.copy(breed = value) }
    fun updateKinAge(value: String) { _addKinState.value = _addKinState.value.copy(age = value) }
    fun updateKinSex(value: String) { _addKinState.value = _addKinState.value.copy(sex = value) }
    fun updateKinWeight(value: String) { _addKinState.value = _addKinState.value.copy(weight = value) }
    fun updateKinVetClinicName(value: String) { _addKinState.value = _addKinState.value.copy(vetClinicName = value) }
    fun updateKinVetPhone(value: String) { _addKinState.value = _addKinState.value.copy(vetPhone = value) }
    fun updateKinAllergies(value: String) { _addKinState.value = _addKinState.value.copy(allergies = value) }
    fun updateKinMedicalConditions(value: String) { _addKinState.value = _addKinState.value.copy(medicalConditions = value) }
    fun updateKinMedications(value: String) { _addKinState.value = _addKinState.value.copy(medications = value) }
    fun updateKinFeedingBrand(value: String) { _addKinState.value = _addKinState.value.copy(feedingBrand = value) }
    fun updateKinFeedingAmount(value: String) { _addKinState.value = _addKinState.value.copy(feedingAmount = value) }
    fun updateKinFeedingFrequency(value: String) { _addKinState.value = _addKinState.value.copy(feedingFrequency = value) }
    fun updateKinPottyRoutine(value: String) { _addKinState.value = _addKinState.value.copy(pottyRoutine = value) }

    /**
     * The edit form's age / weight problems. A value left as it loaded is never a
     * problem, even when it is old free text (#1583), so the baseline is the
     * loaded pet.
     */
    fun editKinMeasureErrors(state: EditKinUiState): KinMeasureErrors = KinMeasureErrors(
        age = validateKinAge(state.age, loadedKin?.age),
        weight = validateKinWeight(state.weight, loadedKin?.weight),
    )
    fun saveKin() {
        val state = _addKinState.value
        if (state.name.isBlank() || state.kinfolkId.isBlank()) return

        AuntieLog.i("Saving new kin: ${state.name} for kinfolk: ${state.kinfolkId}")
        viewModelScope.launch {
            _addKinState.value = state.copy(isSaving = true, error = null)

            val newKin = Kin(
                kinfolkId = state.kinfolkId,
                name = state.name,
                species = state.species,
                breed = state.breed,
                age = state.age,
                sex = state.sex,
                weight = state.weight,
                status = "active"
            )

            repository.createKin(newKin).onSuccess { saved ->
                AuntieLog.i("Kin saved successfully")
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = repository,
                    actionType       = "CREATE_KIN",
                    description      = kinActivityWords("CREATE_KIN", saved.id, newKin.name),
                    targetId         = saved.id,
                    targetCollection = "kin",
                )
                // #1009: no web wording exists for Add Kin either (`KinView.tsx`
                // shows no toast for it), so this follows the same "Added X."
                // voice chosen for Add Kinfolk above, for the same reason.
                _addKinState.value = AddKinUiState(isSuccess = true, successMessage = "Added ${newKin.name}.")
                loadProfile(state.kinfolkId)
            }.onFailure { error ->
                AuntieLog.e("Failed to save kin", error)
                _addKinState.value = state.copy(
                    isSaving = false,
                    error = error.message ?: "Failed to save Kin"
                )
            }
        }
    }

    fun clearAddKinForm() {
        _addKinState.value = AddKinUiState()
    }

    /** #1009: consumes [AddKinUiState.successMessage] once the screen has handed it to the confirmation host. */
    fun clearAddKinSuccessMessage() {
        _addKinState.value = _addKinState.value.copy(successMessage = null)
    }

    // --- Edit Kin Methods ---

    fun loadKinForEdit(kinId: String) {
        AuntieLog.d("Loading kin for edit: $kinId")
        viewModelScope.launch {
            _editKinState.value = _editKinState.value.copy(isLoading = true, error = null)

            // The pet the household profile already read, OR a by-id fetch when
            // this screen was opened without one. It is the second half that
            // matters: `kinList` is filled by `loadProfile` alone, so every
            // cold arrival - the Kin detail screen's "Edit kin", the Directory
            // Kin tab before it was rerouted, any deep link after - used to land
            // on "Kin not found". The fetched copy is also what `loadedKin`
            // becomes, and `loadedKin` is the baseline `saveKinChanges` diffs
            // against, so without it a cold edit has nothing to diff and refuses
            // to save at all.
            val kin = _profileState.value.kinList.find { it.id == kinId }
                ?: repository.getKinByIds(listOf(kinId)).getOrNull()?.get(kinId)
            if (kin != null) {
                // The owner is still needed for the household NAME. Same
                // cold-arrival fallback: neither cache is populated when this
                // screen is the first one opened.
                val owner = _directoryState.value.allKinfolk.find { it.id == kin.kinfolkId }
                    ?: _profileState.value.kinfolk?.takeIf { it.id == kin.kinfolkId }
                    ?: kin.kinfolkId.takeIf { it.isNotBlank() }
                        ?.let { repository.getKinfolkById(it).getOrNull() }
                // The vet is inherited from `household_data`, resolved through the
                // clinic catalog, and shown read-only on the kin. It used to be
                // read off the owning Kinfolk doc, which is the copy that made
                // the vet authored in two places at once. A failed read leaves
                // the vet blank rather than showing a stale one.
                val clinics = repository.getVetClinicsOnce().getOrNull().orEmpty()
                val householdVet = resolveHouseholdVet(
                    repository.getHouseholdData(kin.kinfolkId).getOrNull(),
                    clinics,
                )
                loadedKin = kin
                _editKinState.value = EditKinUiState(
                    kinId = kin.id,
                    kinfolkId = kin.kinfolkId,
                    name = kin.name,
                    species = kin.species,
                    breed = kin.breed,
                    age = kin.age.orEmpty(),
                    sex = kin.sex,
                    weight = kin.weight,
                    colorMarkings = kin.colorMarkings,
                    spayedNeutered = kin.spayedNeutered,
                    staysAs = kin.staysAs.orEmpty(),
                    routine = kin.routine.orEmpty(),
                    trainingCommands = kin.trainingCommands.orEmpty(),
                    feedingBrand = kin.feedingBrand.orEmpty(),
                    vaccinations = kin.vaccinations.orEmpty(),
                    medicationHealthNotes = kin.medicationHealthNotes.orEmpty(),
                    vetInfo = kin.vetInfo.orEmpty(),
                    feedingInstructions = kin.feedingInstructions.orEmpty(),
                    walkingInstructions = kin.walkingInstructions.orEmpty(),
                    allergies = kin.allergies.orEmpty(),
                    emergencyNotes = kin.emergencyNotes.orEmpty(),
                    sitterNotes = kin.sitterNotes.orEmpty(),
                    differentVet = kin.ownVetClinicId.orEmpty().isNotBlank(),
                    ownVetClinicId = kin.ownVetClinicId.orEmpty().trim(),
                    vetClinicOptions = pickableVetClinics(clinics),
                    checklist = kin.checklist,
                    reactive = kin.reactive,
                    officeNotes = kin.officeNotes,
                    status = kin.status,
                    formValues = kin.formValues,
                    profilePictureUrl = kin.profilePictureUrl,
                    householdName = listOf(owner?.firstName, owner?.lastName)
                        .mapNotNull { it?.takeIf(String::isNotBlank) }.joinToString(" ").ifBlank { "household" },
                    // The household vet, resolved from `household_data` through
                    // the clinic catalog. It used to read `owner.vetClinicName`
                    // off the kinfolk doc, the copy that made the vet authored
                    // in two places at once.
                    householdVetName = householdVet.primary.name,
                    householdVetPhone = householdVet.primary.phone,
                    householdVetAddress = householdVet.primary.address,
                    isLoading = false
                )
                // Fetch the KIN-placed form_schemas for the precare checklist. A load
                // failure surfaces as schemaError (fail-loud), never a silent-empty panel.
                val schemas = runCatchingCancellable {
                    val summaries = repository.listFormSchemas().getOrThrow()
                    kinSchemaIds(summaries).mapNotNull { repository.getFormSchema(it).getOrThrow() }
                }
                _editKinState.value = _editKinState.value.copy(
                    kinSchemas = schemas.getOrDefault(emptyList()),
                    schemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load checklist fields" },
                )
            } else {
                AuntieLog.w("Kin $kinId not found for edit")
                _editKinState.value = _editKinState.value.copy(
                    isLoading = false,
                    error = "Kin not found"
                )
            }
        }
    }

    // Edit Kin Form Field Updates
    fun updateEditKinName(value: String) { _editKinState.value = _editKinState.value.copy(name = value) }
    fun updateEditKinSpecies(value: String) { _editKinState.value = _editKinState.value.copy(species = value) }
    fun updateEditKinBreed(value: String) { _editKinState.value = _editKinState.value.copy(breed = value) }
    fun updateEditKinAge(value: String) { _editKinState.value = _editKinState.value.copy(age = value) }
    fun updateEditKinSex(value: String) { _editKinState.value = _editKinState.value.copy(sex = value) }
    fun updateEditKinWeight(value: String) { _editKinState.value = _editKinState.value.copy(weight = value) }
    fun updateEditKinColorMarkings(value: String) { _editKinState.value = _editKinState.value.copy(colorMarkings = value) }
    fun updateEditKinSpayedNeutered(value: Boolean) { _editKinState.value = _editKinState.value.copy(spayedNeutered = value) }
    fun updateEditKinStaysAs(value: String) { _editKinState.value = _editKinState.value.copy(staysAs = value) }
    fun updateEditKinRoutine(value: String) { _editKinState.value = _editKinState.value.copy(routine = value) }
    fun updateEditKinTrainingCommands(value: String) { _editKinState.value = _editKinState.value.copy(trainingCommands = value) }
    fun updateEditKinFeedingBrand(value: String) { _editKinState.value = _editKinState.value.copy(feedingBrand = value) }
    fun updateEditKinVaccinations(value: String) { _editKinState.value = _editKinState.value.copy(vaccinations = value) }
    fun updateEditKinMedicationHealthNotes(value: String) { _editKinState.value = _editKinState.value.copy(medicationHealthNotes = value) }
    fun updateEditKinFeedingInstructions(value: String) { _editKinState.value = _editKinState.value.copy(feedingInstructions = value) }
    fun updateEditKinWalkingInstructions(value: String) { _editKinState.value = _editKinState.value.copy(walkingInstructions = value) }
    fun updateEditKinAllergies(value: String) { _editKinState.value = _editKinState.value.copy(allergies = value) }
    fun updateEditKinEmergencyNotes(value: String) { _editKinState.value = _editKinState.value.copy(emergencyNotes = value) }
    fun updateEditKinSitterNotes(value: String) { _editKinState.value = _editKinState.value.copy(sitterNotes = value) }
    /** #1908 kin-vet: tick "Different vet for this Kin". Unticking goes back to the household's vet on save. */
    fun updateEditKinDifferentVet(value: Boolean) { _editKinState.value = _editKinState.value.copy(differentVet = value) }
    fun updateEditKinOwnVetClinic(clinicId: String) { _editKinState.value = _editKinState.value.copy(ownVetClinicId = clinicId) }
    // vetInfo has no setter: vet is read-only on the Kin (single-source on Kinfolk, 1D).
    // The legacy value is still loaded + preserved through save until migration.
    fun updateEditKinChecklist(value: String) { _editKinState.value = _editKinState.value.copy(checklist = value) }
    fun updateEditKinReactive(value: Boolean) { _editKinState.value = _editKinState.value.copy(reactive = value) }
    fun updateEditKinOfficeNotes(value: String) { _editKinState.value = _editKinState.value.copy(officeNotes = value) }
    fun updateEditKinFormValue(key: String, value: String) {
        _editKinState.value = _editKinState.value.copy(formValues = _editKinState.value.formValues + (key to value))
    }

    /**
     * Saves ONLY what the operator actually changed on the pet. Same rule, same
     * reasons as [saveKinfolkChanges]; `DirectoryFieldChanges.kt` carries the
     * long form. The React admin patches `kin` field-level for the same reason
     * (`api/directoryWrite.ts#updateKin`), so a phone save must not send back
     * the medication note the web corrected while this screen sat open.
     */
    fun saveKinChanges() {
        val state = _editKinState.value
        if (state.name.isBlank() || state.kinId.isBlank()) return

        val baseline = loadedKin
        if (baseline == null || baseline.id != state.kinId) {
            _editKinState.value = state.copy(
                error = "Reopen this Kin before saving: its saved copy was never loaded."
            )
            return
        }

        // #1583: age and weight are numbers. A value left as loaded passes even if
        // it is old free text, so a record with a bad legacy value stays editable.
        val measureError = editKinMeasureErrors(state).all
        if (measureError != null) {
            _editKinState.value = state.copy(error = measureError)
            return
        }
        val updatedKin = buildKinFromEditState(state)
        val changes = kinFieldChanges(baseline, updatedKin)
        if (changes.isEmpty()) {
            // #1009: no web wording for Kin edit either (`KinEdit.tsx`'s
            // `handleSave` calls `onDone()` with no toast) - "Saved X." mirrors
            // the kinfolk editor's own wording for the identical outcome.
            _editKinState.value = state.copy(
                isSaving = false,
                isSuccess = true,
                error = null,
                successMessage = "Saved ${updatedKin.name}.",
            )
            return
        }

        AuntieLog.i("Saving changes for kin: ${state.kinId}")
        viewModelScope.launch {
            _editKinState.value = state.copy(isSaving = true, error = null)

            repository.updateKinFields(state.kinId, changes).onSuccess {
                AuntieLog.i("Kin changes saved")
                loadedKin = updatedKin
                com.tribetails.auntieos.data.admin.AuditLog.fire(
                    scope            = viewModelScope,
                    repository       = repository,
                    actionType       = "UPDATE_KIN",
                    description      = kinActivityWords("UPDATE_KIN", updatedKin.id, updatedKin.name),
                    targetId         = updatedKin.id,
                    targetCollection = "kin",
                )
                _editKinState.value = EditKinUiState(isSuccess = true, successMessage = "Saved ${updatedKin.name}.")
                loadProfile(state.kinfolkId)
            }.onFailure { error ->
                AuntieLog.e("Failed to update kin", error)
                _editKinState.value = state.copy(
                    isSaving = false,
                    error = error.message ?: "Failed to update Kin"
                )
            }
        }
    }

    /**
     * Archive or restore a pet: the ONLY control that writes `kin.status`.
     *
     * It exists here because the React editor has had it since the port
     * (`KinEdit.tsx`'s Archive / Restore, `api/directoryWrite.ts#setKinArchived`)
     * and Android had no way to reach the field at all. A field this project can
     * edit on one client and not the other is a defect, not a platform
     * difference, and `KIN_DIFF_FIELDS` already carried `status` waiting for it.
     *
     * ONE FIELD. Not through [buildKinFromEditState], which deliberately leaves
     * `status` off the form's edits - a save of the name must not be able to
     * un-archive a pet, which is exactly what the old hardcoded
     * `status = "active"` did. The baseline advances only after the server
     * accepts, so a later Save diffs against what was really written.
     */
    fun setKinArchived(archived: Boolean) {
        val state = _editKinState.value
        if (state.kinId.isBlank() || state.isSaving) return
        val baseline = loadedKin
        if (baseline == null || baseline.id != state.kinId) {
            _editKinState.value = state.copy(
                error = "Reopen this Kin before archiving: its saved copy was never loaded."
            )
            return
        }
        val next = if (archived) "archived" else "active"
        // #1009: web's exact wording for kinfolk ("X is archived." / "X is
        // active again.") reused here - `KinEdit.tsx`'s own archive control
        // (`handleArchiveToggle`) has no toast to match, so this follows the
        // sibling editor's voice for the identical action rather than inventing
        // a third one.
        val toggleMessage = if (archived) "${baseline.name} is archived." else "${baseline.name} is active again."
        if (baseline.status == next) {
            _editKinState.value = state.copy(isSaving = false, isSuccess = true, error = null, successMessage = toggleMessage)
            return
        }
        viewModelScope.launch {
            _editKinState.value = state.copy(isSaving = true, error = null)
            // #1492: the callable writes both copies, so the household's portal
            // follows. It answers with the flat status it wrote, which is
            // `inactive` when a restore puts a household's memorial back.
            repository.setKinArchived(state.kinId, archived)
                .onSuccess { written ->
                    loadedKin = baseline.copy(status = written)
                    // #1493: the callable writes the ARCHIVE_KIN / RESTORE_KIN
                    // Activity Log entry for every client. Writing one here too
                    // would record every Android archive twice.
                    _editKinState.value = EditKinUiState(isSuccess = true, successMessage = toggleMessage)
                    loadProfile(state.kinfolkId)
                }
                .onFailure { error ->
                    AuntieLog.e("Failed to set kin status", error)
                    _editKinState.value = state.copy(
                        isSaving = false,
                        error = error.message ?: "Failed to update Kin status"
                    )
                }
        }
    }

    fun clearEditKinForm() {
        _editKinState.value = EditKinUiState()
    }

    /** #1009: consumes [EditKinUiState.successMessage] once the screen has handed it to the confirmation host. */
    fun clearEditKinSuccessMessage() {
        _editKinState.value = _editKinState.value.copy(successMessage = null)
    }

    /**
     * The loaded pet with this form's edits applied ON TOP, never a `Kin(...)`
     * built from nothing.
     *
     * The from-scratch version wiped four fields on every save. `tags` is the
     * pointed one: `Kin.tags` was ADDED to the model expressly so android saves
     * would stop wiping the pet tags the React admin writes, and declaring it
     * turned out to be only half the fix, because this builder never populated
     * it and kept sending null. `photos`, `ownerEmail` and `ownerPhone` went the
     * same way.
     *
     * `status` is no longer hardcoded to "active" either. No control on this
     * form edits it, and forcing it un-archived an archived pet - the web editor
     * says the same thing about its own patch ("status stays owned by archive").
     */
    private fun buildKinFromEditState(state: EditKinUiState): Kin = (loadedKin ?: Kin()).copy(
        id = state.kinId,
        kinfolkId = state.kinfolkId,
        name = state.name,
        species = state.species,
        breed = state.breed,
        age = state.age,
        sex = state.sex,
        weight = state.weight,
        colorMarkings = state.colorMarkings,
        spayedNeutered = state.spayedNeutered,
        staysAs = state.staysAs,
        routine = state.routine,
        trainingCommands = state.trainingCommands,
        feedingBrand = state.feedingBrand,
        vaccinations = state.vaccinations,
        medicationHealthNotes = state.medicationHealthNotes,
        vetInfo = state.vetInfo,
        feedingInstructions = state.feedingInstructions,
        walkingInstructions = state.walkingInstructions,
        allergies = state.allergies,
        emergencyNotes = state.emergencyNotes,
        sitterNotes = state.sitterNotes,
        ownVetClinicId = ownVetClinicIdToSave(state.differentVet, state.ownVetClinicId),
        checklist = state.checklist,
        reactive = state.reactive,
        officeNotes = state.officeNotes,
        formValues = state.formValues,
        profilePictureUrl = state.profilePictureUrl,
    )

    // Uploads a Kin (pet) profile photo and persists it immediately (parity with
    // the web KinEditScreen flow). Fail-loud on any error.
    fun uploadKinPhoto(context: Context, uri: Uri) {
        val state = _editKinState.value
        if (state.kinId.isBlank()) {
            _editKinState.value = state.copy(error = "Save the kin before adding a photo")
            return
        }
        viewModelScope.launch {
            _editKinState.value = _editKinState.value.copy(isUploadingPhoto = true, error = null)
            MediaUploadManager(context, repository).uploadMedia(
                uri = uri,
                entityId = state.kinId,
                entityType = MediaEntityType.KIN,
            ).onSuccess { media ->
                val withPhoto = _editKinState.value.copy(profilePictureUrl = media.storageUrl)
                // Only the photo changed; see uploadKinfolkPhoto above.
                repository.updateKinFields(
                    state.kinId,
                    mapOf("profilePictureUrl" to media.storageUrl),
                ).onSuccess {
                    loadedKin = loadedKin?.copy(profilePictureUrl = media.storageUrl)
                    _editKinState.value = withPhoto.copy(isUploadingPhoto = false)
                    loadProfile(state.kinfolkId)
                }.onFailure { e ->
                    _editKinState.value = _editKinState.value.copy(
                        isUploadingPhoto = false,
                        error = "Photo uploaded but save failed: ${e.message}",
                    )
                }
            }.onFailure { e ->
                AuntieLog.e("Kin photo upload failed", e)
                _editKinState.value = _editKinState.value.copy(
                    isUploadingPhoto = false,
                    error = "Photo upload failed: ${e.message}",
                )
            }
        }
    }
}
