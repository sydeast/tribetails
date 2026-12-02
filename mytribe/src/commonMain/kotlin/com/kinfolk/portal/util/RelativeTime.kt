package com.kinfolk.portal.util

import com.kinfolk.portal.portal.Booking
import kotlin.time.Clock
import kotlin.time.Instant
import kotlinx.datetime.DateTimeUnit
import kotlinx.datetime.LocalDate
import kotlinx.datetime.LocalDateTime
import kotlinx.datetime.LocalTime
import kotlinx.datetime.TimeZone
import kotlinx.datetime.plus
import kotlinx.datetime.toInstant
import kotlinx.datetime.toLocalDateTime
import kotlin.math.abs


/**
 * #2109: the live card's line once the Auntie has arrived, counted from her
 * arrival tap: "Checked in 12 minutes ago", "Checked in 1 minute ago", or
 * "Checked in just now" in the first minute. Same words as the web portal.
 */
fun checkedInAgo(arrivedAtMs: Long, nowMillis: Long = Clock.System.now().toEpochMilliseconds()): String {
    val minutes = ((nowMillis - arrivedAtMs) / 60_000L).coerceAtLeast(0L)
    return when (minutes) {
        0L -> "Checked in just now"
        1L -> "Checked in 1 minute ago"
        else -> "Checked in $minutes minutes ago"
    }
}
/**
 * Cross-platform relative time formatter.
 * Past:    "Just now", "5m ago", "3h ago", "2d ago", "Mar 14".
 * Future:  "Just now", "in 5m", "in 3h", "in 2d", "Mar 14".
 */
fun relativeTime(epochMillis: Long?, nowMillis: Long = Clock.System.now().toEpochMilliseconds()): String {
    if (epochMillis == null) return ""
    val deltaMs = nowMillis - epochMillis
    if (abs(deltaMs) < 60_000L) return "Just now"
    val isPast = deltaMs >= 0
    val absMs = abs(deltaMs)
    val minutes = absMs / 60_000L
    if (minutes < 60) return if (isPast) "${minutes}m ago" else "in ${minutes}m"
    val hours = minutes / 60L
    if (hours < 24) return if (isPast) "${hours}h ago" else "in ${hours}h"
    val days = hours / 24L
    if (days < 7) return if (isPast) "${days}d ago" else "in ${days}d"
    val ldt: LocalDateTime = Instant.fromEpochMilliseconds(epochMillis).toLocalDateTime(TimeZone.currentSystemDefault())
    val month = listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")[ldt.month.ordinal]
    // #1775: migrated tales reach back past a year, and "Sep 3" would read as
    // this September. The year is added whenever it is not the current one.
    val nowYear = Instant.fromEpochMilliseconds(nowMillis).toLocalDateTime(TimeZone.currentSystemDefault()).year
    return if (ldt.year == nowYear) "$month ${ldt.day}" else "$month ${ldt.day}, ${ldt.year}"
}
/**
 * When a KinTale was sent, for its byline (#1775): the relative time when the
 * server read a date, the stored text exactly as written when it could not,
 * and "" when it has neither. Never a guessed date.
 */
fun kinTaleSentLabel(
    sentAtMs: Long?,
    sentAtText: String?,
    nowMillis: Long = Clock.System.now().toEpochMilliseconds(),
): String {
    if (sentAtMs != null) return relativeTime(sentAtMs, nowMillis)
    return sentAtText?.trim().orEmpty()
}

/**
 * "2:02 PM" in the CALLER's own local time zone, from a stored ISO-8601
 * instant string. Null on a missing or unparseable instant — never a
 * fabricated time (task-25, P4's fail-loud rule).
 *
 * Mirrors the web client's `weekdayTime`/`isoTime`
 * (mytribe/web/src/lib/portalFormat.ts) so the same visit-time concept reads
 * the same on both clients. This is the FIRST clock-time formatter on this
 * platform — `ScheduleScreen.kt`'s own visit-replay line renders the raw ISO
 * string with no formatting at all; that is a pre-existing rough edge in a
 * secondary panel, not a convention to extend into a new feature that the
 * brief requires to show local time.
 */
fun clockTime(iso: String?): String? {
    if (iso.isNullOrBlank()) return null
    val instant = try {
        Instant.parse(iso)
    } catch (_: Exception) {
        return null
    }
    val local = instant.toLocalDateTime(TimeZone.currentSystemDefault())
    val hour12 = when (val h = local.hour % 12) {
        0 -> 12
        else -> h
    }
    val minute = local.minute.toString().padStart(2, '0')
    val amPm = if (local.hour >= 12) "PM" else "AM"
    return "$hour12:$minute $amPm"
}

private val WEEKDAY_ABBREV = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
private val MONTH_ABBREV =
    listOf("Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec")

/**
 * "Mon, 8:00 AM" in the caller's own time zone. Empty string on a null
 * timestamp, never a fabricated time.
 *
 * Mirrors `weekdayTime` in mytribe/web/src/lib/portalFormat.ts, so a proposed
 * visit time reads the same on both clients. [relativeTime] answers a
 * different question ("in 2d") and is wrong for a time a household is being
 * asked to check.
 */
fun weekdayTime(epochMillis: Long?, timeZone: TimeZone = TimeZone.currentSystemDefault()): String {
    if (epochMillis == null) return ""
    val local = Instant.fromEpochMilliseconds(epochMillis).toLocalDateTime(timeZone)
    val hour12 = when (val h = local.hour % 12) {
        0 -> 12
        else -> h
    }
    val minute = local.minute.toString().padStart(2, '0')
    val amPm = if (local.hour >= 12) "PM" else "AM"
    // kotlinx-datetime counts the ISO week from Monday; the web list counts
    // from Sunday. Both name the same day, and WEEKDAY_ABBREV is ordered to
    // match the ordinal it is indexed with.
    val weekday = WEEKDAY_ABBREV[local.dayOfWeek.ordinal]
    return "$weekday, $hour12:$minute $amPm"
}

/**
 * "Nov 1, 3:05 PM": when a note was written (#1283), with the date because
 * notes outlive the day. Empty string on a null timestamp. Mirrors
 * `noteWrittenAt` in mytribe/web/src/lib/portalFormat.ts.
 */
fun noteWrittenAt(epochMillis: Long?, timeZone: TimeZone = TimeZone.currentSystemDefault()): String {
    if (epochMillis == null) return ""
    val local = Instant.fromEpochMilliseconds(epochMillis).toLocalDateTime(timeZone)
    val hour12 = when (val h = local.hour % 12) {
        0 -> 12
        else -> h
    }
    val minute = local.minute.toString().padStart(2, '0')
    val amPm = if (local.hour >= 12) "PM" else "AM"
    return "${MONTH_ABBREV[local.month.ordinal]} ${local.day}, $hour12:$minute $amPm"
}

/**
 * #2214: the Visit Replays line, "Departed Nov 17, 12:30 PM", on the
 * business's clock ([timeZone]) in the household's 12-hour form (#1828). Null
 * when the visit has no readable departure: the line is left out rather than
 * filled with the scheduled start, which in Time Blocks mode is a clock time
 * the household never sees, or with the raw stored timestamp.
 */
fun replayDepartedLabel(departedAtIso: String?, timeZone: TimeZone): String? {
    val iso = departedAtIso?.trim().orEmpty()
    if (iso.isEmpty()) return null
    val ms = try {
        Instant.parse(iso).toEpochMilliseconds()
    } catch (_: Exception) {
        return null
    }
    return "Departed ${noteWrittenAt(ms, timeZone)}"
}

/**
 * "Today" / "Yesterday" / "3 days ago", falling back to "Mar 14" past a week.
 * Empty string on a null timestamp.
 *
 * Mirrors `relativeDay` in mytribe/web/src/lib/portalFormat.ts, which is what
 * the web Gallery captions a photo with when its KinTale carries no title.
 * Unlike [relativeTime] this counts whole calendar days, so a photo sent this
 * morning reads "Today" rather than "7h ago".
 */
fun relativeDay(
    epochMillis: Long?,
    nowMillis: Long = Clock.System.now().toEpochMilliseconds(),
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
): String {
    if (epochMillis == null) return ""
    val then = Instant.fromEpochMilliseconds(epochMillis).toLocalDateTime(timeZone).date
    val today = Instant.fromEpochMilliseconds(nowMillis).toLocalDateTime(timeZone).date
    val days = today.toEpochDays() - then.toEpochDays()
    return when {
        days <= 0L -> "Today"
        days == 1L -> "Yesterday"
        days < 7L -> "$days days ago"
        else -> "${MONTH_ABBREV[then.month.ordinal]} ${then.day}"
    }
}
/** #1098: what a night-only visit says in place of a clock time until the Auntie sets one. */
const val AUNTIE_SETS_START_TIME = "Start time set by your Auntie"
private val NightWeekdays = listOf("Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun")
/**
 * #1098: the night a booked visit is waiting on, as a calendar date, or null
 * when it has a start or carries no readable night. Parsed as a plain date:
 * never through an instant, which would land on the day before west of UTC.
 */
fun Booking.requestedNight(): LocalDate? =
    if (!startTimePending) null else requestedDate?.let { runCatching { LocalDate.parse(it) }.getOrNull() }
/**
 * When a booked visit happens, for a list row or a detail header: "Mon, 8:00
 * AM" by the clock (Exact times mode), "Mon, Midday (11 AM to 3 PM)" when the
 * server names a window (Time Blocks mode, #1863), or for a night still
 * waiting on its start (#1098) "Fri night · Start time set by your Auntie".
 * With [withDate], the month and day follow the weekday ("Mon, Nov 16, 8:00
 * AM"), and the year too when it is not this one.
 * Mirrors `visitWhenLine` in mytribe/web/src/lib/portalFormat.ts.
 */
fun bookingWhenLabel(
    b: Booking,
    timeZone: TimeZone = TimeZone.currentSystemDefault(),
    withDate: Boolean = false,
    nowMillis: Long = Clock.System.now().toEpochMilliseconds(),
): String {
    if (!b.startTimePending) {
        // #1301 / #1863: a block visit is shown as its window and its weekday,
        // "Tue, Midday (11 AM to 3 PM)", the same as the web row. Never the
        // relative time: "in 45m" counts down to the start the office set,
        // which is the clock a household in Time Blocks mode must not see.
        // Exact times mode: "Mon, 8:00 AM", the clock the household picked, as
        // the web row and the mocks print it.
        // `withDate` is for a place with no date badge beside the line (Home,
        // a booking's visit list, the visit header): "Sat, Nov 21, 8:00 AM".
        val ms = b.startTimeMs ?: return bookingBlockText(b) ?: ""
        val local = Instant.fromEpochMilliseconds(ms).toLocalDateTime(timeZone)
        val day = if (withDate) {
            val nowYear = Instant.fromEpochMilliseconds(nowMillis).toLocalDateTime(timeZone).year
            val monthDay = "${MONTH_ABBREV[local.month.ordinal]} ${local.day}"
            "${WEEKDAY_ABBREV[local.dayOfWeek.ordinal]}, " + if (local.year == nowYear) monthDay else "$monthDay, ${local.year}"
        } else {
            WEEKDAY_ABBREV[local.dayOfWeek.ordinal]
        }
        val block = bookingBlockText(b) ?: return "$day, ${weekdayTime(ms, timeZone).substringAfter(", ")}"
        return "$day, $block"
    }
    val night = b.requestedNight() ?: return AUNTIE_SETS_START_TIME
    return "${NightWeekdays[night.dayOfWeek.ordinal]} night · $AUNTIE_SETS_START_TIME"
}
/**
 * #1301: "Midday (11 AM to 3 PM)" for a visit booked into a window, "Midday"
 * when the window has since been removed, null for a by-the-clock visit.
 * Mirrors `visitBlockText` in mytribe/web/src/lib/portalFormat.ts.
 */
fun bookingBlockText(b: Booking): String? {
    val label = b.timeBlockLabel ?: return null
    val start = b.timeBlockStartTime
    val end = b.timeBlockEndTime
    return if (start != null && end != null) "$label (${com.kinfolk.portal.screens.schedule.formatClockRange12(start, end)})" else label
}
/**
 * #1863: the time a household ASKED to move a visit to, the way it is shown
 * everywhere else: "Tue, Evening (4 PM to 7 PM)" in Time Blocks mode (the
 * server names the block), "Tue, 4:00 PM" in Exact times mode, "" with no ask.
 * Mirrors `rescheduleAskWhen` in mytribe/web/src/lib/portalFormat.ts.
 */
fun rescheduleAskWhen(b: Booking, timeZone: TimeZone = TimeZone.currentSystemDefault()): String {
    val ms = b.rescheduleRequestedStartTimeMs ?: return ""
    val label = b.rescheduleRequestedTimeBlockLabel ?: return weekdayTime(ms, timeZone)
    val start = b.rescheduleRequestedTimeBlockStartTime
    val end = b.rescheduleRequestedTimeBlockEndTime
    val window = if (start != null && end != null) {
        "$label (${com.kinfolk.portal.screens.schedule.formatClockRange12(start, end)})"
    } else {
        label
    }
    val weekday = WEEKDAY_ABBREV[Instant.fromEpochMilliseconds(ms).toLocalDateTime(timeZone).dayOfWeek.ordinal]
    return "$weekday, $window"
}
/**
 * The instant a booked visit sorts at: its start, or for a night still waiting
 * on its start (#1098) the last millisecond of that night's day, or null.
 */
fun bookingSortMs(b: Booking, tz: TimeZone = TimeZone.currentSystemDefault()): Long? {
    if (!b.startTimePending) return b.startTimeMs
    val night = b.requestedNight() ?: return b.startTimeMs
    return LocalDateTime(night.plus(1, DateTimeUnit.DAY), LocalTime(0, 0)).toInstant(tz).toEpochMilliseconds() - 1
}
