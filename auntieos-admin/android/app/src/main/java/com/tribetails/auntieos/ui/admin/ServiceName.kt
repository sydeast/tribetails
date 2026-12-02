package com.tribetails.auntieos.ui.admin

import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.produceState
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.serviceTone
import com.tribetails.auntieos.util.runCatchingCancellable
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock

/**
 * What a visit's service is CALLED, resolved against the operator's KinCare
 * catalog (#1592: the Schedule legend and KinTales rows printed `visit_60`, and
 * Bookings printed `30minute`). Port of the web `bookingServiceName`
 * (`auntieos-admin/src/lib/bookingFormat.ts`); the two must agree.
 *
 * `kin_care_sessions.serviceType` is free text holding several spellings of the
 * same few services (`visit_60`, `60Mins`, `30 Minute`, `30Minute`). In order:
 *  1. The catalog key itself, matched on letters and digits alone.
 *  2. The one catalog entry that runs as long as the label states, when exactly
 *     one does (a bare trailing number is read as minutes, the `visit_60`
 *     shape). Two 60-minute KinCares resolve to nothing rather than a guess.
 *
 * Unresolved falls back to the stored text, never a placeholder; only a blank
 * field becomes "Visit". The name returned is the catalog KEY, which is what the
 * KinCare settings and the booking picker show.
 */
fun bookingServiceName(
    rawServiceType: String?,
    serviceRates: Map<String, String>,
    serviceDurations: Map<String, String> = emptyMap(),
): String {
    val label = rawServiceType?.trim().orEmpty()
    if (label.isEmpty()) return "Visit"
    val keys = serviceRates.keys.map { it.trim() }.filter { it.isNotEmpty() }
    val wanted = normaliseServiceKey(label)
    keys.firstOrNull { normaliseServiceKey(it) == wanted }?.let { return it }
    val minutes = labelMinutes(label)
    if (minutes != null) {
        val sameLength = keys.filter {
            (storedDurationMinutes(serviceDurations[it]) ?: serviceDurationMinutes(it)) == minutes
        }
        if (sameLength.size == 1) return sameLength.first()
    }
    return label
}

/**
 * The KinCare catalog a stored service is named and coloured against:
 * `business_settings.serviceRates` and `serviceDurations` together (#1592).
 *
 * One value handed to every Schedule mark, so the legend, the agenda rows, the
 * Bookings cards and the month dots all resolve a stored `visit_60` the same
 * way. Before it the legend resolved with both maps and the rows with the rates
 * alone, so a KinCare whose length lived only in `serviceDurations` was named on
 * the legend and printed raw on the row.
 */
data class ServiceCatalog(
    val serviceRates: Map<String, String> = emptyMap(),
    val serviceDurations: Map<String, String> = emptyMap(),
) {
    /** [bookingServiceName] against this catalog. */
    fun nameOf(rawServiceType: String?): String = bookingServiceName(rawServiceType, serviceRates, serviceDurations)

    /** #2026: [visitTypeTones] of this catalog, worked out once. */
    val typeTones: Map<String, AuntieStatusTone> by lazy { visitTypeTones(this) }
}

/**
 * THE tone of a stored booking service, for every mark that colours a visit:
 * the legend swatch, the agenda pill, the month dot (#1592).
 *
 * Keyed on the NAME [bookingServiceName] resolves, never the stored text. The
 * legend names each service and dedupes on that name, so it can only colour by
 * the name; a dot coloured by the stored `visit_60` while its legend row was
 * coloured by the KinCare it resolves to ("Dog walk") drew two colours for one
 * service, and renaming a KinCare moved the swatch without the dots. Same rule
 * as the web `bookingServiceTone`.
 */
fun bookingServiceTone(rawServiceType: String?, catalog: ServiceCatalog): AuntieStatusTone =
    visitTypeTone(catalog.nameOf(rawServiceType), catalog)

/**
 * #2026 ruling 2026-12-01 (option a): each visit type wears its own colour, the
 * Schedule mock's (`auntieos-schedule-2026-05-27.html` `.legend`): teal, orange,
 * pink, purple, in the mock's order (walk, drop-in, house sit, meet & greet).
 * Same palette and order as the web `VISIT_TYPE_PALETTE`.
 */
val VISIT_TYPE_PALETTE: List<AuntieStatusTone> =
    listOf(AuntieStatusTone.Teal, AuntieStatusTone.Orange, AuntieStatusTone.Pink, AuntieStatusTone.Purple)

private val VISIT_SIT_WORD = Regex("""\bsit""")
private val VISIT_DURATION_RE = Regex("""(\d+)\s*(h|hr|hrs|hour|hours|m|min|mins|minute|minutes)""", RegexOption.IGNORE_CASE)

/** The mock's own colour for a type its name says it is, or null. */
internal fun mockTypeTone(name: String): AuntieStatusTone? {
    val s = name.lowercase()
    return when {
        "walk" in s -> AuntieStatusTone.Teal
        "drop" in s -> AuntieStatusTone.Orange
        VISIT_SIT_WORD.containsMatchIn(s) || "house" in s || "overnight" in s -> AuntieStatusTone.Pink
        "meet" in s || "greet" in s -> AuntieStatusTone.Purple
        else -> null
    }
}

/** Minutes for ordering: the stated `serviceDurations` value first, then the name. */
private fun visitTypeMinutes(type: String, durations: Map<String, String>): Int {
    val stated = durations[type]?.trim()?.toDoubleOrNull()?.takeIf { it.isFinite() && it > 0 }
    if (stated != null) return kotlin.math.round(stated).toInt()
    return VISIT_DURATION_RE.findAll(type)
        .map { mr -> mr.groupValues[1].toInt().let { n -> if (mr.groupValues[2].startsWith("h", true)) n * 60 else n } }
        .maxOrNull() ?: Int.MAX_VALUE
}

/**
 * #2026: every KinCare in the catalog with its colour. A type whose name says
 * walk, drop-in, sit or meet keeps the mock's colour for it; every other type,
 * shortest first (ties by name), takes the next palette colour nobody holds
 * yet. Once all four are taken the palette repeats, and the legend lists the
 * types that share a colour under one swatch (option b). Keyed on the catalog,
 * never on the visits in view, so a KinCare keeps its colour from week to
 * week. Same dealing as the web `visitTypeTones`.
 */
fun visitTypeTones(catalog: ServiceCatalog): Map<String, AuntieStatusTone> {
    val types = catalog.serviceRates.keys.map { it.trim() }.filter { it.isNotEmpty() }.distinct()
        .sortedWith(compareBy<String> { visitTypeMinutes(it, catalog.serviceDurations) }.thenBy { it.lowercase() })
    val tones = LinkedHashMap<String, AuntieStatusTone>()
    types.forEach { t -> mockTypeTone(t)?.let { tones[t] = it } }
    var overflow = 0
    types.forEach { t ->
        if (t in tones) return@forEach
        val held = tones.values.toSet()
        tones[t] = VISIT_TYPE_PALETTE.firstOrNull { it !in held }
            ?: VISIT_TYPE_PALETTE[overflow++ % VISIT_TYPE_PALETTE.size]
    }
    return tones
}

/** #2026: the colour of one KinCare NAME. A name outside the catalog keeps its mock colour, or orange. */
fun visitTypeTone(name: String, catalog: ServiceCatalog): AuntieStatusTone =
    catalog.typeTones[name.trim()] ?: mockTypeTone(name) ?: AuntieStatusTone.Orange

/** The catalog fields of the operator's settings. */
fun BusinessSettings.serviceCatalog(): ServiceCatalog = ServiceCatalog(serviceRates, serviceDurations)

/**
 * One `business_settings` read shared by every screen that names a service
 * without loading settings itself (#1592: the household profile's visit rows,
 * KinTale detail). Port of the web `useBookingCatalog` + `sharedLoad`: callers
 * mounted together join one read, a later caller reuses it for [TTL_MS] so a
 * rename in Settings shows within that window, and a failed read is never kept.
 */
internal object SharedServiceCatalog {
    private const val TTL_MS = 5 * 60 * 1000L
    private val lock = Mutex()
    private var held: CompletableDeferred<ServiceCatalog>? = null
    private var settledAtMs = 0L

    /** What a caller shows before its read lands: the last good catalog, or empty. */
    @Volatile var latest: ServiceCatalog = ServiceCatalog()
        private set

    suspend fun load(read: suspend () -> Result<BusinessSettings>): ServiceCatalog? {
        val pending = lock.withLock {
            val current = held
            val fresh = current != null && (!current.isCompleted || System.currentTimeMillis() - settledAtMs < TTL_MS)
            if (fresh) return@withLock current!! to false
            CompletableDeferred<ServiceCatalog>().also { held = it } to true
        }
        val (deferred, owner) = pending
        if (owner) {
            val result = runCatchingCancellable { read().getOrThrow().serviceCatalog() }
            result.onSuccess {
                settledAtMs = System.currentTimeMillis()
                latest = it
                deferred.complete(it)
            }.onFailure {
                lock.withLock { if (held === deferred) held = null }
                deferred.completeExceptionally(it)
            }
        }
        return runCatching { deferred.await() }.getOrNull()
    }

    /** Tests only: forget the shared read. */
    internal fun reset() {
        held = null
        settledAtMs = 0L
        latest = ServiceCatalog()
    }
}

/**
 * The KinCare catalog for a composable that names a visit's service. Fails
 * quiet to the empty catalog, which [bookingServiceName] answers with the
 * stored text, so a row never shows a made-up name.
 */
@Composable
fun rememberServiceCatalog(): ServiceCatalog {
    val catalog by produceState(initialValue = SharedServiceCatalog.latest) {
        SharedServiceCatalog.load { AuntieOSApp.instance.repository.getBusinessSettings() }?.let { value = it }
    }
    return catalog
}

/** Letters and digits only, lowercased: "30 Minute", "30Minute" and "30-minute" are one id. */
private fun normaliseServiceKey(raw: String): String = raw.lowercase().replace(Regex("[^a-z0-9]"), "")

private val BARE_TRAILING_NUMBER = Regex("""(?:^|[^0-9A-Za-z])(\d{1,4})$""")

/** Minutes a label states: a stated unit wins, else a bare trailing number. */
private fun labelMinutes(label: String): Int? {
    serviceDurationMinutes(label)?.let { return it }
    val bare = BARE_TRAILING_NUMBER.find(label) ?: return null
    val minutes = bare.groupValues[1].toInt()
    return if (minutes > 0) minutes else null
}
