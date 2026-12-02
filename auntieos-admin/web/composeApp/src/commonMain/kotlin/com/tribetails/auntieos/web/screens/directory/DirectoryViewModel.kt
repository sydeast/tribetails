package com.tribetails.auntieos.web.screens.directory

import com.tribetails.auntieos.web.observability.reportingExceptionHandler
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import kotlin.time.ExperimentalTime
import kotlin.time.Instant

import com.tribetails.auntieos.web.data.AuntieDataSource
import com.tribetails.auntieos.web.data.DEFAULT_BUSINESS_TIME_ZONE
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.util.SortOption
import com.tribetails.auntieos.web.util.kinfolkSurnameSortKey
import com.tribetails.auntieos.web.util.sortedByOption
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.flow.launchIn
import kotlinx.coroutines.flow.onEach
import kotlinx.coroutines.flow.update
import kotlinx.datetime.LocalDate
import kotlinx.datetime.TimeZone
import kotlinx.datetime.atStartOfDayIn

/**
 * Directory Kinfolk-tab state holder.
 *
 * Owns the Kinfolk stream plus the shared search query and sort option so the
 * list screen no longer duplicates filter/sort logic inline. The Kin tab reuses
 * [query] and [sort] for a consistent search/sort experience, but its data comes
 * from the screen's own `allKinStream()` collection because [AuntieDataSource]
 * (a shared, non-editable interface) does not expose a Kin stream here.
 */
data class DirectoryUiState(
    val allKinfolk: FirestoreResult<List<Kinfolk>> = FirestoreResult.Loading,
    val query: String = "",
    val sort: SortOption = SortOption.Default,
) {
    /** Search-filtered then sorted Kinfolk, ready to render. */
    val filteredSorted: List<Kinfolk>
        get() = when (val r = allKinfolk) {
            is FirestoreResult.Data -> {
                val rows = r.value.filter { it.matches(query) }
                // 03-directory item 3: order by surname (last name), not first.
                val surname = { kf: Kinfolk -> kinfolkSurnameSortKey(kf.firstName, kf.lastName, kf.displayName) }
                when (sort) {
                    SortOption.RecentlyCreated -> sortKinfolkByDate(rows, surname, ::kinfolkCreatedMillis)
                    SortOption.RecentlyUpdated -> sortKinfolkByDate(rows, surname, ::kinfolkUpdatedMillis)
                    else -> rows.sortedByOption(
                        option = sort,
                        name = surname,
                        createdAt = { "" },
                        updatedAt = { "" },
                    )
                }
            }
            else -> emptyList()
        }

    /** True when the underlying stream returned an empty (not error) list. */
    val sourceIsEmpty: Boolean
        get() = (allKinfolk as? FirestoreResult.Data)?.value?.isEmpty() ?: false

    val isLoading: Boolean get() = allKinfolk == FirestoreResult.Loading
    val error: String? get() = (allKinfolk as? FirestoreResult.Error)?.message
}

// ── Recently Created / Recently Updated (#1953, #2171, #2155) ───────────────

private val ISO_DAY = Regex("""^\d{4}-\d{2}-\d{2}$""")
private val ISO_INSTANT = Regex("""^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(?::\d{2}(?:\.\d{1,9})?)?(?:Z|[+-]\d{2}:\d{2})$""")

/** An instant written to the minute ("2026-11-12T07:00Z"), which `Instant.parse` refuses and web and Android read. */
private val ISO_INSTANT_NO_SECONDS = Regex("""^(\d{4}-\d{2}-\d{2}T\d{2}:\d{2})(Z|[+-]\d{2}:\d{2})$""")

/**
 * Epoch millis of an ISO instant, or of an ISO day read as midnight on the
 * business's clock (America/Chicago, the server's default), else null. A join
 * date of 12 Nov must sort above a household made at 11:30 PM on 11 Nov in
 * Chicago, which UTC midnight would not do (#2171 review). The web admin and
 * Android read a day, and an instant with no seconds, the same way. Free text
 * is never guessed at.
 */
@OptIn(ExperimentalTime::class)
private fun isoMillis(raw: String): Long? {
    val s = raw.trim()
    if (ISO_DAY.matches(s)) {
        return runCatchingCancellable {
            LocalDate.parse(s).atStartOfDayIn(TimeZone.of(DEFAULT_BUSINESS_TIME_ZONE)).toEpochMilliseconds()
        }.getOrNull()
    }
    if (!ISO_INSTANT.matches(s)) return null
    val iso = ISO_INSTANT_NO_SECONDS.matchEntire(s)?.let { "${it.groupValues[1]}:00${it.groupValues[2]}" } ?: s
    return runCatchingCancellable { Instant.parse(iso).toEpochMilliseconds() }.getOrNull()
}

/**
 * The date that places a household under Recently Created, in epoch millis, or
 * null when it has none (#1953, #2171). The same rule as the web admin's and
 * Android's `kinfolkCreatedMillis`. ONE timeline, whichever of these the
 * household has first:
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
        isoMillis(kf.createdAt)?.let { return it }
    }
    return isoMillis(kf.joinDate)
}

/**
 * The date that places a household under Recently Updated, in epoch millis, or
 * null (#2155): its last change, `updatedAt`, compared as an instant. This sort
 * used to read `joinDate`, so an edit never moved a household. A household
 * never changed since it was made was last changed when it was made, so with
 * no readable `updatedAt` it falls back to [kinfolkCreatedMillis].
 */
internal fun kinfolkUpdatedMillis(kf: Kinfolk): Long? =
    isoMillis(kf.updatedAt) ?: kinfolkCreatedMillis(kf)

/** Newest first; equal dates A to Z by surname; households with no date last, A to Z. */
private fun sortKinfolkByDate(
    rows: List<Kinfolk>,
    surname: (Kinfolk) -> String,
    dateOf: (Kinfolk) -> Long?,
): List<Kinfolk> =
    rows.map { Triple(it, dateOf(it), surname(it)) }
        .sortedWith(
            compareBy<Triple<Kinfolk, Long?, String>> { it.second == null }
                .thenByDescending { it.second ?: 0L }
                .thenBy { it.third },
        )
        .map { it.first }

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
 * Name or email substring, or, when the text reads as a phone number (digits
 * and phone marks only, at least [MIN_PHONE_SEARCH_DIGITS] digits), a
 * digits-to-digits phone match, so "805-555-0188" finds a stored
 * "(805) 555-0188" (#1952). Text with a letter in it is never compared with
 * phones: "zzzz8" used to list every household with an 8 in its number. The
 * same rule as the web admin's `matchesKinfolk` and Android's
 * `matchesKinfolkSearch`.
 */
private fun Kinfolk.matches(needle: String): Boolean {
    val q = needle.trim()
    if (q.isEmpty()) return true
    val n = q.lowercase()
    if (displayName.lowercase().contains(n) || email.lowercase().contains(n)) return true
    return phoneMatchesSearch(phoneNumber, q)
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

class DirectoryViewModel(
    private val dataSource: AuntieDataSource,
    scope: CoroutineScope = CoroutineScope(SupervisorJob() + Dispatchers.Default + reportingExceptionHandler("vm:Directory")),
) {
    private val _state = MutableStateFlow(DirectoryUiState())
    val state: StateFlow<DirectoryUiState> = _state.asStateFlow()

    init {
        dataSource.kinfolkStream()
            .onEach { result -> _state.update { it.copy(allKinfolk = result) } }
            .launchIn(scope)
    }

    fun search(query: String) {
        _state.update { it.copy(query = query) }
    }

    fun clearSearch() {
        _state.update { it.copy(query = "") }
    }

    fun setSort(option: SortOption) {
        _state.update { it.copy(sort = option) }
    }
}
