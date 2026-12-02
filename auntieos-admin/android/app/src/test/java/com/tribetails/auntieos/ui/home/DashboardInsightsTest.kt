package com.tribetails.auntieos.ui.home

import com.tribetails.auntieos.data.model.Expense
import com.tribetails.auntieos.data.model.ExpirationItem
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.Supply
import com.tribetails.auntieos.ui.inbox.ConversationSummary
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * AO-24: android parity for the A8 insight compute logic. Mirror of the web
 * DashboardInsightsTest — same cases, android models + JUnit4.
 */
class DashboardInsightsTest {

    private fun visit(date: String, status: String = "SCHEDULED", kinId: String = "a", name: String = "the Bs") =
        KinCareSession(kinfolkId = kinId, kinfolkName = name, startTime = date, status = status)

    // ── Weekly capacity ─────────────────────────────────────────────────────

    @Test
    fun capacity_counts_this_week_against_busiest_of_last_4_weeks() {
        val sessions =
            listOf("2026-06-22", "2026-06-23", "2026-06-25").map { visit(it) } +
            listOf("2026-06-15", "2026-06-16", "2026-06-17", "2026-06-18", "2026-06-19")
                .map { visit(it, status = "COMPLETED") } +
            listOf("2026-06-08", "2026-06-09").map { visit(it, status = "COMPLETED") }
        val cap = weeklyCapacity(sessions, "2026-06-24")!!
        assertEquals(3, cap.booked)
        assertEquals(5, cap.capacity)
        assertEquals(3f / 5f, cap.fraction, 1e-4f)
    }

    @Test
    fun cancelled_never_count_and_a_record_week_caps_the_bar_at_full() {
        val sessions =
            listOf("2026-06-22", "2026-06-23", "2026-06-24", "2026-06-25").map { visit(it) } +
            listOf(visit("2026-06-23", status = "CANCELLED")) +
            listOf("2026-06-15", "2026-06-16").map { visit(it, status = "COMPLETED") }
        val cap = weeklyCapacity(sessions, "2026-06-24")!!
        assertEquals(4, cap.booked)
        assertEquals(2, cap.record)
        assertEquals(4, cap.capacity)
        assertEquals(1f, cap.fraction, 1e-4f)
        assertTrue(cap.beatingRecord)
    }

    @Test
    fun no_history_floors_capacity_at_1_and_bad_today_returns_null() {
        val cap = weeklyCapacity(emptyList(), "2026-06-24")!!
        assertEquals(0, cap.booked)
        assertEquals(1, cap.capacity)
        assertEquals(0f, cap.fraction, 1e-4f)
        assertNull(weeklyCapacity(emptyList(), "not-a-date"))
    }

    // ── Overdue visits ──────────────────────────────────────────────────────

    // #2003: the card lists what Auntie Time files under OVERDUE, and the
    // banner's count is the same number over the same list.
    @Test
    fun lists_booked_visits_more_than_a_day_past_their_date_newest_first() {
        val now = "2026-06-24T12:00:00"
        val sessions = listOf(
            KinCareSession(id = "s1", kinfolkName = "the Bs", startTime = "2026-06-20T08:00:00",
                endTime = "2026-06-20T09:00:00", status = "SCHEDULED"),
            KinCareSession(id = "s2", kinfolkName = "the Cs", startTime = "2026-06-10T10:00:00",
                endTime = "2026-06-10T11:00:00", status = "SCHEDULED"),
            KinCareSession(id = "s3", kinfolkName = "the Ds", startTime = "2026-06-20T08:00:00",
                endTime = "2026-06-20T09:00:00", status = "COMPLETED"),
            KinCareSession(id = "s4", kinfolkName = "the Es", startTime = "2026-06-23T14:00:00",
                endTime = "2026-06-23T15:00:00", status = "SCHEDULED"),
        )
        val overdue = overdueVisits(sessions, now)
        assertEquals(listOf("s1", "s2"), overdue.map { it.sessionId })
        assertEquals("the Bs", overdue[0].kinfolkName)
    }
    @Test
    fun leaves_out_visits_under_way_and_cancelled_and_keeps_old_misses() {
        val now = "2026-06-24T12:00:00"
        val sessions = listOf(
            KinCareSession(id = "s1", kinfolkName = "the Bs", startTime = "2026-06-20T08:00:00", status = "ON_MY_WAY"),
            KinCareSession(id = "s2", kinfolkName = "the Cs", startTime = "2026-06-20T08:00:00", status = "DEPARTED"),
            KinCareSession(id = "s3", kinfolkName = "the Ds", startTime = "2026-06-20T08:00:00", status = "CANCELLED"),
            KinCareSession(id = "s4", kinfolkName = "the Fs", startTime = "2025-01-01T08:00:00", status = "SCHEDULED"),
        )
        assertEquals(listOf("s4"), overdueVisits(sessions, now).map { it.sessionId })
    }
    @Test
    fun card_count_matches_the_todays_pack_banner() {
        val zone = java.time.ZoneId.of("America/Chicago")
        val sessions = listOf(
            KinCareSession(id = "a", startTime = "2026-07-01T09:00:00Z", status = "SCHEDULED"),
            KinCareSession(id = "b", startTime = "2026-03-01T09:00:00Z", status = "SCHEDULED"),
            KinCareSession(id = "c", startTime = "2026-07-19T09:00:00Z", status = "DEPARTED"),
            KinCareSession(id = "d", startTime = "2026-07-21T15:00:00Z", status = "SCHEDULED"),
        )
        val count = com.tribetails.auntieos.ui.admin.overdueOnAuntieTime(sessions, "2026-07-22", zone)
        assertEquals(count, overdueVisits(sessions, "2026-07-22T17:00:00Z", zone = zone).size)
        assertEquals(2, count)
    }
    // #2095: "now" given as a wall clock or as a UTC instant names the same business day.
    @Test
    fun now_reads_on_the_business_day_in_either_stored_shape() {
        val zone = java.time.ZoneId.of("America/Chicago")
        val sessions = listOf(
            // Nov 9 in Chicago, stored as a UTC instant: two days back, overdue.
            KinCareSession(id = "late", kinfolkName = "the Wrens", startTime = "2026-11-10T03:30:00Z",
                endTime = "2026-11-10T04:00:00Z", status = "SCHEDULED"),
            // Nov 10 in Chicago: yesterday, not yet overdue.
            KinCareSession(id = "yday", kinfolkName = "the Rowans", startTime = "2026-11-11T05:00:00Z",
                endTime = "2026-11-11T05:30:00Z", status = "SCHEDULED"),
        )
        // 10:30 PM Nov 11 in Chicago, as the business wall clock.
        assertEquals(listOf("late"), overdueVisits(sessions, "2026-11-11T22:30:00", zone = zone).map { it.sessionId })
        // The same moment as a UTC instant, and with fractional seconds as Home hands it.
        assertEquals(listOf("late"), overdueVisits(sessions, "2026-11-12T04:30:00Z", zone = zone).map { it.sessionId })
        assertEquals(listOf("late"), overdueVisits(sessions, "2026-11-12T04:30:00.123456Z", zone = zone).map { it.sessionId })
    }
    // ── Pets by type ────────────────────────────────────────────────────────

    @Test
    fun groups_active_kin_by_normalized_species_biggest_first() {
        val kin = listOf(
            Kin(name = "Rex", species = "dog"),
            Kin(name = "Fido", species = "Dog"),
            Kin(name = "Tom", species = "CAT"),
            Kin(name = "Old Yeller", species = "Dog", status = "archived"),
            Kin(name = "Mystery", species = "  "),
        )
        val slices = speciesBreakdown(kin)
        assertEquals(listOf("Dog" to 2, "Cat" to 1, "Unknown" to 1), slices.map { it.species to it.count })
        assertEquals(4, slices.sumOf { it.count })
    }

    // ── Frequent flyers ─────────────────────────────────────────────────────

    @Test
    fun ranks_households_by_completed_visits_in_trailing_90_days() {
        val sessions =
            (1..4).map { visit("2026-06-0$it", status = "COMPLETED", kinId = "a", name = "the Bs") } +
            (1..2).map { visit("2026-06-1$it", status = "COMPLETED", kinId = "b", name = "the Cs") } +
            listOf(
                visit("2026-06-20", status = "SCHEDULED", kinId = "b", name = "the Cs"),
                visit("2025-06-01", status = "COMPLETED", kinId = "c", name = "the Ds"),
            )
        val flyers = frequentFlyers(sessions, "2026-06-24")
        assertEquals(listOf("the Bs" to 4, "the Cs" to 2), flyers.map { it.household to it.visits })
    }

    @Test
    fun frequent_flyers_respects_the_limit() {
        val sessions = (1..8).map { visit("2026-06-1$it".take(10), status = "COMPLETED", kinId = "k$it", name = "fam$it") }
        assertEquals(3, frequentFlyers(sessions, "2026-06-24", limit = 3).size)
    }

    // ── Holiday runway ──────────────────────────────────────────────────────

    @Test
    fun computes_the_standard_us_pet_care_holiday_dates_for_2026() {
        val dates = usPetCareHolidays(2026).associate { it.name to it.date.toString() }
        assertEquals("2026-01-01", dates["New Year's Day"])
        assertEquals("2026-05-25", dates["Memorial Day"])
        assertEquals("2026-07-04", dates["July 4th"])
        assertEquals("2026-09-07", dates["Labor Day"])
        assertEquals("2026-11-26", dates["Thanksgiving"])
        assertEquals("2026-12-25", dates["Christmas"])
    }

    @Test
    fun runway_lists_next_3_holidays_with_countdown_and_booked_in_window() {
        val sessions = listOf(
            visit("2026-07-03"), visit("2026-07-04"), visit("2026-07-06"),
            visit("2026-07-08"),
            visit("2026-07-05", status = "CANCELLED"),
            visit("2026-09-06"),
        )
        val runway = holidayRunway(sessions, "2026-07-02")
        assertEquals(listOf("July 4th", "Labor Day", "Thanksgiving"), runway.map { it.name })
        assertEquals(2, runway[0].daysUntil)
        assertEquals(3, runway[0].bookedVisits)
        assertEquals(1, runway[1].bookedVisits)
        assertEquals(0, runway[2].bookedVisits)
    }

    @Test
    fun runway_rolls_into_next_year_and_counts_a_today_holiday_as_0() {
        val runway = holidayRunway(emptyList(), "2026-12-25")
        assertEquals(listOf("Christmas", "New Year's Day"), runway.take(2).map { it.name })
        assertEquals(0, runway[0].daysUntil)
        assertEquals("2027-01-01", runway[1].dateIso)
        assertEquals(7, runway[1].daysUntil)
    }

    // ── AO-38 / W6 unread client messages ──────────────────────────────────────

    private fun conv(
        id: String = "k1",
        name: String = "Rivera",
        preview: String = "Hi Auntie",
        atMs: Long = 1_000,
        unread: Boolean = true,
    ) = ConversationSummary(
        kinfolkId = id,
        kinfolkName = name,
        lastMessagePreview = preview,
        lastMessageAtMs = atMs,
        lastSenderRole = "kinfolk",
        unreadForAdmin = unread,
        messageCount = 2,
    )

    @Test
    fun `unread keeps only unread threads, newest first`() {
        val rows = listOf(
            conv(id = "a", atMs = 100, unread = true),
            conv(id = "b", atMs = 300, unread = true),
            conv(id = "c", atMs = 200, unread = false),
        )
        assertEquals(listOf("b", "a"), unreadClientMessages(rows).map { it.kinfolkId })
    }

    @Test
    fun `unread caps display but count is the full unread total`() {
        val rows = (0 until 8).map { conv(id = "k$it", atMs = it.toLong(), unread = true) }
        assertEquals(3, unreadClientMessages(rows, limit = 3).size)
        assertEquals(8, unreadClientMessageCount(rows))
    }

    @Test
    fun `unread says a household, never the id, for a blank name and trims a blank preview`() {
        val row = unreadClientMessages(listOf(conv(id = "k9", name = "   ", preview = "  "))).first()
        assertEquals("A household", row.household)
        assertEquals("", row.preview)
    }

    @Test
    fun `unread count is zero for an all-read list`() {
        assertEquals(0, unreadClientMessageCount(listOf(conv(unread = false), conv(unread = false))))
    }

    // ── AO-36 / W3 key & code safebox ───────────────────────────────────────────

    @Test
    fun `next upcoming picks the earliest future non-cancelled non-completed visit`() {
        val sessions = listOf(
            visit("2026-07-21T09:00:00Z", kinId = "a"),
            visit("2026-07-20T08:00:00Z", kinId = "b"),
            visit("2026-07-18T09:00:00Z", kinId = "c"),
        )
        assertEquals("b", nextUpcomingSession(sessions, "2026-07-19T12:00:00Z")?.kinfolkId)
    }

    @Test
    fun `next upcoming skips cancelled and completed even when soonest`() {
        val sessions = listOf(
            visit("2026-07-20T07:00:00Z", status = "CANCELLED", kinId = "cx"),
            visit("2026-07-20T07:30:00Z", status = "COMPLETED", kinId = "done"),
            visit("2026-07-20T09:00:00Z", status = "SCHEDULED", kinId = "real"),
        )
        assertEquals("real", nextUpcomingSession(sessions, "2026-07-19T12:00:00Z")?.kinfolkId)
    }

    @Test
    fun `an evening visit counts in its own business week (#2095)`() {
        val chicago = java.time.ZoneId.of("America/Chicago")
        // Sunday Nov 15 2026 at 11:30 PM Chicago is 05:30 UTC on Monday Nov 16,
        // the next week by its UTC day.
        val sessions = listOf(visit("2026-11-16T05:30:00Z", kinId = "late"))
        assertEquals(1, weeklyCapacity(sessions, "2026-11-12", chicago)?.booked)
        assertEquals(0, weeklyCapacity(sessions, "2026-11-17", chicago)?.booked)
    }
    @Test
    fun `next upcoming compares a wall-clock start as the instant it is (#2095)`() {
        val chicago = java.time.ZoneId.of("America/Chicago")
        val sessions = listOf(
            // 11:30 PM Chicago on Nov 11, stored as the business wall clock.
            visit("2026-11-11T23:30:00", kinId = "late"),
            // 9:00 PM Chicago on Nov 11, stored as an instant (03:00 UTC Nov 12).
            visit("2026-11-12T03:00:00Z", kinId = "evening"),
        )
        assertEquals("evening", nextUpcomingSession(sessions, "2026-11-12T01:00:00Z", chicago)?.kinfolkId)
    }
    @Test
    fun `next upcoming is null when nothing is coming up`() {
        assertNull(nextUpcomingSession(listOf(visit("2026-07-18T09:00:00Z")), "2026-07-19T12:00:00Z"))
    }

    @Test
    fun `safebox lines drop blanks, keep arrival order, flag codes mono`() {
        val k = Kinfolk(
            id = "k1",
            serviceAddress = "12 Oak St",
            gateCode = "4417",
            entryNotes = "Side door",
            wifiName = "Rivera",
            wifiPassword = "hunter2",
        )
        val lines = safeboxAccessLines(k)
        assertEquals(
            listOf("Address", "Gate / door code", "Entry notes", "WiFi network", "WiFi password"),
            lines.map { it.label },
        )
        assertTrue(lines.first { it.label == "Gate / door code" }.mono)
        assertTrue(!lines.first { it.label == "Address" }.mono)
    }

    @Test
    fun `safebox lines are empty for a household with no access notes`() {
        assertTrue(safeboxAccessLines(Kinfolk(id = "k1")).isEmpty())
    }

    // ── AO-37 care flags ────────────────────────────────────────────────────────

    @Test
    fun `care flags emit reactive medication feeding for today's kin, deduped and ordered`() {
        val kinById = mapOf(
            "k1" to Kin(id = "k1", name = "Rex", reactive = true, medicationHealthNotes = "Insulin 2x"),
            "k2" to Kin(id = "k2", name = "Milo", feedingBrand = "Acme Chow"),
        )
        val sessions = listOf(
            KinCareSession(id = "s1", kinfolkName = "the Bs", startTime = "2026-07-18T09:00:00Z", kinIds = listOf("k1", "k2")),
            // a second session for k1 the same day must not double the flags (dedup by kinId+kind)
            KinCareSession(id = "s2", kinfolkName = "the Bs", startTime = "2026-07-18T15:00:00Z", kinIds = listOf("k1")),
        )
        val flags = careFlags(sessions, kinById, "2026-07-18")
        assertEquals(listOf("reactive", "medication", "feeding"), flags.map { it.kind })
        assertEquals("Reactive, handle with care", flags.first { it.kind == "reactive" }.text)
        assertEquals("Insulin 2x", flags.first { it.kind == "medication" }.text)
        assertEquals("Acme Chow", flags.first { it.kind == "feeding" }.text)
    }

    @Test
    fun `care flags skip cancelled sessions and other days`() {
        val kinById = mapOf("k1" to Kin(id = "k1", name = "Rex", reactive = true))
        val sessions = listOf(
            KinCareSession(id = "c", kinfolkName = "the Bs", startTime = "2026-07-18T09:00:00Z", status = "CANCELLED", kinIds = listOf("k1")),
            KinCareSession(id = "y", kinfolkName = "the Cs", startTime = "2026-07-17T09:00:00Z", kinIds = listOf("k1")),
        )
        assertTrue(careFlags(sessions, kinById, "2026-07-18").isEmpty())
    }

    @Test
    fun `care flags fall back to legacy single kinId and skip unknown kin`() {
        val kinById = mapOf("k1" to Kin(id = "k1", name = "Rex", feedingBrand = "Chow"))
        val sessions = listOf(
            KinCareSession(id = "s1", kinfolkName = "the Bs", startTime = "2026-07-18T09:00:00Z", kinId = "k1"),
            KinCareSession(id = "s2", kinfolkName = "the Cs", startTime = "2026-07-18T09:00:00Z", kinIds = listOf("ghost")),
        )
        val flags = careFlags(sessions, kinById, "2026-07-18")
        assertEquals(listOf("feeding"), flags.map { it.kind })
        assertEquals("Rex", flags.first().kinName)
    }

    @Test
    fun `#2538 a visit stored under a Kin's card id flags it, once with one stored under its record id`() {
        val juniper = Kin(id = "rec1", name = "Juniper", reactive = true, familyKinPath = "families/kf1/kin/card1")
        val kinById = com.tribetails.auntieos.domain.kinByEitherId(listOf(juniper), { it.id }, mapOf("card1" to "rec1"))
        val sessions = listOf(
            KinCareSession(id = "s1", kinfolkName = "the Bs", startTime = "2026-07-18T09:00:00Z", kinIds = listOf("card1")),
            KinCareSession(id = "s2", kinfolkName = "the Bs", startTime = "2026-07-18T15:00:00Z", kinIds = listOf("rec1")),
        )
        val flags = careFlags(sessions, kinById, "2026-07-18")
        assertEquals(listOf("reactive"), flags.map { it.kind })
        assertEquals("Juniper", flags.single().kinName)
    }

    // ── AO-39 expiration countdown ──────────────────────────────────────────────

    @Test
    fun `upcoming expirations keeps today through the window, sorted ascending`() {
        val items = listOf(
            ExpirationItem(id = "1", label = "Gate", dateIso = "2026-08-01", kind = "gateCode"),
            ExpirationItem(id = "2", label = "Past", dateIso = "2026-07-10", kind = "card"),
            ExpirationItem(id = "3", label = "Soon", dateIso = "2026-07-18", kind = "license"),
            ExpirationItem(id = "4", label = "Far", dateIso = "2026-12-01", kind = "other"),
        )
        val rows = upcomingExpirations(items, "2026-07-18", withinDays = 60)
        assertEquals(listOf("Soon", "Gate"), rows.map { it.label })
        assertEquals(0, rows.first().daysUntil)
        assertEquals(14, rows[1].daysUntil)
    }

    // ── AO-40 expense quick-log ─────────────────────────────────────────────────

    @Test
    fun `recent expenses are newest first and capped`() {
        val list = listOf(
            Expense(id = "a", occurredAt = "2026-07-10T00:00:00Z", amountCents = 100),
            Expense(id = "b", occurredAt = "2026-07-18T00:00:00Z", amountCents = 200),
            Expense(id = "c", occurredAt = "2026-07-15T00:00:00Z", amountCents = 300),
        )
        assertEquals(listOf("b", "c", "a"), recentExpenses(list).map { it.id })
        assertEquals(2, recentExpenses(list, limit = 2).size)
    }

    @Test
    fun `format cents renders dollars and cents`() {
        assertEquals("\$12.34", formatCents(1234))
        assertEquals("\$0.05", formatCents(5))
        assertEquals("\$0.00", formatCents(0))
        assertEquals("-\$1.50", formatCents(-150))
        assertEquals("\$1,234.50", formatCents(123450))
    }

    // ── AO-41 supplies tracker ──────────────────────────────────────────────────

    @Test
    fun `low supplies keeps at-or-below par, most depleted first`() {
        val list = listOf(
            Supply(id = "ok", name = "Bags", onHand = 10, par = 3),
            Supply(id = "low", name = "Treats", onHand = 1, par = 5),   // -4
            Supply(id = "edge", name = "Leash", onHand = 2, par = 2),   // 0
            Supply(id = "deep", name = "Poop", onHand = 0, par = 6),    // -6
        )
        assertEquals(listOf("deep", "low", "edge"), lowSupplies(list).map { it.id })
    }

    // ── AO-35 route optimizer ───────────────────────────────────────────────────

    @Test
    fun `format miles is one decimal and duration is h m`() {
        assertEquals("12.3 mi", formatMiles(12.34))
        assertEquals("0.0 mi", formatMiles(0.0))
        assertEquals("45m", formatDuration(45))
        assertEquals("1h 05m", formatDuration(65))
        assertEquals("2h 00m", formatDuration(120))
    }

    // ── Today's Pack overdue line (#1590) ────────────────────────────────────
    @Test
    fun `todaysPackOverdueLabel is silent at zero and counts in words otherwise`() {
        assertNull(todaysPackOverdueLabel(0))
        assertEquals("1 overdue visit to close out in Auntie Time", todaysPackOverdueLabel(1))
        assertEquals("6 overdue visits to close out in Auntie Time", todaysPackOverdueLabel(6))
    }
}
