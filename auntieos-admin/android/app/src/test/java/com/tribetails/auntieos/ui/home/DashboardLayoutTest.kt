package com.tribetails.auntieos.ui.home

import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** 17.3 Dashboard customization pure-helper tests (android). Mirror of web. */
class DashboardLayoutTest {

    @Test
    fun empty_tokens_resolve_to_default_layout() {
        assertEquals(
            listOf(
                DashWidget(DashKey.STATS, DashSize.WIDE),
                DashWidget(DashKey.TODAYS_PACK, DashSize.COMPACT),
                DashWidget(DashKey.KINTALES, DashSize.COMPACT),
            ),
            resolvedDashboard(emptyList()),
        )
    }

    @Test
    fun parse_reads_tokens_drops_unknown_dedupes_first_wins() {
        val r = parseDashboard(listOf("bogus:wide", "kintales:compact", "kintales:wide"))
        assertEquals(listOf(DashWidget(DashKey.KINTALES, DashSize.COMPACT)), r)
    }

    @Test
    fun parse_forces_stats_wide_and_unknown_size_compact() {
        assertEquals(listOf(DashWidget(DashKey.STATS, DashSize.WIDE)), parseDashboard(listOf("stats:compact")))
        assertEquals(listOf(DashWidget(DashKey.KINTALES, DashSize.COMPACT)), parseDashboard(listOf("kintales:huge")))
    }

    @Test
    fun toTokens_round_trips() {
        val w = listOf(DashWidget(DashKey.TODAYS_PACK, DashSize.WIDE), DashWidget(DashKey.KINTALES, DashSize.COMPACT))
        assertEquals(w, parseDashboard(w.toTokens()))
    }

    @Test
    fun hiddenKeys_is_known_minus_shown_in_enum_order() {
        assertEquals(
            // Every DashKey except the one shown (KINTALES), in enum order. Kept in
            // sync with the DashKey enum as widgets are added (AO-24 / AO-35..41).
            listOf(
                DashKey.STATS, DashKey.TODAYS_PACK, DashKey.CASH_FLOW, DashKey.GATEKEEPER,
                DashKey.WEATHER_WATCHDOG, DashKey.HEAT_INDEX,
                DashKey.WEEKLY_CAPACITY, DashKey.OVERDUE_TRACKER, DashKey.PET_BREAKDOWN,
                DashKey.FREQUENT_FLYERS, DashKey.HOLIDAY_RUNWAY, DashKey.UNREAD_MESSAGES,
                DashKey.SAFEBOX, DashKey.CARE_FLAGS, DashKey.EXPIRATIONS,
                DashKey.ROUTE_OPTIMIZER, DashKey.EXPENSE_LOG, DashKey.SUPPLIES,
            ),
            hiddenKeys(listOf(DashWidget(DashKey.KINTALES, DashSize.COMPACT))),
        )
    }

    @Test
    fun packRows_wide_solo_compacts_pair() {
        val rows = packRows(DEFAULT_DASHBOARD)
        assertEquals(2, rows.size)
        assertEquals(1, rows[0].size)
        assertEquals(2, rows[1].size)
    }

    @Test
    fun packRows_trailing_lone_compact_solo() {
        val shown = listOf(
            DashWidget(DashKey.TODAYS_PACK, DashSize.COMPACT),
            DashWidget(DashKey.KINTALES, DashSize.COMPACT),
            DashWidget(DashKey.STATS, DashSize.WIDE),
        )
        val rows = packRows(shown)
        assertEquals(2, rows[0].size)
        assertEquals(1, rows[1].size)
    }

    @Test
    fun move_down_then_up_restores_and_bounds_noop() {
        val moved = moveWidgetDown(DEFAULT_DASHBOARD, 0)
        assertEquals(DashKey.TODAYS_PACK, moved[0].key)
        assertEquals(DEFAULT_DASHBOARD, moveWidgetUp(moved, 1))
        assertEquals(DEFAULT_DASHBOARD, moveWidgetUp(DEFAULT_DASHBOARD, 0))
        assertEquals(DEFAULT_DASHBOARD, moveWidgetDown(DEFAULT_DASHBOARD, DEFAULT_DASHBOARD.lastIndex))
    }

    @Test
    fun setSize_changes_target_keeps_stats_wide() {
        assertEquals(DashSize.WIDE, setWidgetSize(DEFAULT_DASHBOARD, DashKey.TODAYS_PACK, DashSize.WIDE).first { it.key == DashKey.TODAYS_PACK }.size)
        assertEquals(DashSize.WIDE, setWidgetSize(DEFAULT_DASHBOARD, DashKey.STATS, DashSize.COMPACT).first { it.key == DashKey.STATS }.size)
    }

    @Test
    fun hide_then_show_round_trips_appended() {
        val hidden = hideWidget(DEFAULT_DASHBOARD, DashKey.KINTALES)
        assertFalse(hidden.any { it.key == DashKey.KINTALES })
        val shown = showWidget(hidden, DashKey.KINTALES)
        assertTrue(shown.any { it.key == DashKey.KINTALES })
        assertEquals(DashKey.KINTALES, shown.last().key)
    }

    // ── Screen-reader announcements ──────────────────────────────────────────
    // The controls always had a contentDescription; nothing said what the tap DID.
    // The exact strings are asserted rather than their shape, because the point of
    // them is that this surface and the React admin read identically, and only a
    // literal comparison catches the two drifting apart.

    @Test
    fun every_key_has_a_label() {
        DashKey.entries.forEach {
            assertTrue("${it.name} has no label, so it cannot be named to a screen reader", dashLabel(it).isNotBlank())
        }
        assertEquals("Key & code safebox", dashLabel(DashKey.SAFEBOX))
        assertEquals("Expense quick-log", dashLabel(DashKey.EXPENSE_LOG))
    }

    @Test
    fun move_announcement_names_the_card_and_the_seat_it_landed_in() {
        // Stats down one: [TODAYS_PACK, STATS, KINTALES].
        val next = moveWidgetDown(DEFAULT_DASHBOARD, 0)
        assertEquals(
            "Stats moved down to position 2 of 3.",
            widgetMovedAnnouncement(next, DashKey.STATS, movedUp = false),
        )
        // The other card moved too, and reads from the same result.
        assertEquals(
            "Today's Pack moved up to position 1 of 3.",
            widgetMovedAnnouncement(next, DashKey.TODAYS_PACK, movedUp = true),
        )
    }

    @Test
    fun move_announcement_stays_silent_when_the_card_is_not_in_the_result() {
        // A card that is not there did not move; announcing "position 0" would be
        // worse than saying nothing.
        assertEquals(
            "",
            widgetMovedAnnouncement(hideWidget(DEFAULT_DASHBOARD, DashKey.STATS), DashKey.STATS, movedUp = true),
        )
    }

    @Test
    fun remove_and_add_announcements_say_where_the_card_went() {
        assertEquals("Key & code safebox removed from Home.", widgetRemovedAnnouncement(DashKey.SAFEBOX))
        val next = showWidget(DEFAULT_DASHBOARD, DashKey.SUPPLIES)
        assertEquals(
            "Supplies tracker added to Home at position 4 of 4.",
            widgetAddedAnnouncement(next, DashKey.SUPPLIES),
        )
    }

    // An Auntie never sees money: admin web's `dashboardForViewer` (#2208), mirrored.
    private val ownerBoard = listOf(
        DashWidget(DashKey.STATS, DashSize.WIDE),
        DashWidget(DashKey.CASH_FLOW, DashSize.COMPACT),
        DashWidget(DashKey.EXPENSE_LOG, DashSize.COMPACT),
        DashWidget(DashKey.SUPPLIES, DashSize.COMPACT),
        DashWidget(DashKey.EXPIRATIONS, DashSize.COMPACT),
        DashWidget(DashKey.GATEKEEPER, DashSize.COMPACT),
    )

    @Test
    fun auntie_board_has_no_cash_flow_or_expense_log() {
        val hers = dashboardForViewer(ownerBoard, isAuntie = true)
        assertFalse(hers.any { it.key == DashKey.CASH_FLOW })
        assertFalse(hers.any { it.key == DashKey.EXPENSE_LOG })
        // Supplies and Expirations are hers too (ruling 2026-11-14); order is kept.
        assertEquals(
            listOf(DashKey.STATS, DashKey.SUPPLIES, DashKey.EXPIRATIONS, DashKey.GATEKEEPER),
            hers.map { it.key },
        )
    }

    @Test
    fun owner_board_still_has_cash_flow_unchanged() {
        val mine = dashboardForViewer(ownerBoard, isAuntie = false)
        assertEquals(ownerBoard, mine)
        assertTrue(mine.any { it.key == DashKey.CASH_FLOW })
    }

    @Test
    fun auntie_board_the_filter_empties_falls_back_to_the_default() {
        val onlyMoney = listOf(DashWidget(DashKey.CASH_FLOW, DashSize.WIDE), DashWidget(DashKey.EXPENSE_LOG, DashSize.COMPACT))
        assertEquals(DEFAULT_DASHBOARD, dashboardForViewer(onlyMoney, isAuntie = true))
        assertEquals(emptyList<DashWidget>(), dashboardForViewer(emptyList(), isAuntie = true))
    }

    @Test
    fun auntie_is_never_offered_the_owner_cards_under_hidden_cards() {
        val hiddenForHer = hiddenKeysFor(DEFAULT_DASHBOARD, isAuntie = true)
        assertFalse(DashKey.CASH_FLOW in hiddenForHer)
        assertFalse(DashKey.EXPENSE_LOG in hiddenForHer)
        assertTrue(DashKey.SUPPLIES in hiddenForHer)
        val hiddenForOwner = hiddenKeysFor(DEFAULT_DASHBOARD, isAuntie = false)
        assertTrue(DashKey.CASH_FLOW in hiddenForOwner)
        assertTrue(DashKey.EXPENSE_LOG in hiddenForOwner)
        assertEquals(hiddenKeys(DEFAULT_DASHBOARD), hiddenForOwner)
    }

    @Test
    fun only_cash_flow_and_expense_log_are_owner_only() {
        assertEquals(setOf(DashKey.CASH_FLOW, DashKey.EXPENSE_LOG), OWNER_ONLY_DASH_KEYS)
        DashKey.entries.forEach { assertTrue(dashKeyVisibleTo(it, isAuntie = false)) }
    }

    /** #2129: brand words. The widget is "Kin by type", as on the admin web, never "Pets". */
    @Test
    fun the_kin_breakdown_widget_says_kin_never_pets() {
        assertEquals("Kin by type", dashLabel(DashKey.PET_BREAKDOWN))
        DashKey.entries.forEach { assertFalse(dashLabel(it).contains("pet", ignoreCase = true)) }
    }
}
