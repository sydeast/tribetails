@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.notifications

import androidx.compose.ui.semantics.SemanticsProperties
import androidx.compose.ui.semantics.getOrNull
import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.SemanticsMatcher
import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotDisplayed
import androidx.compose.ui.test.assertIsNotSelected
import androidx.compose.ui.test.assertIsSelected
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.hasText
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.notifications.NotificationCatalogRepository
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.push.PushRegistrationCoordinator
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.coroutines.CompletableDeferred
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.cancel
import kotlinx.coroutines.launch
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class NotificationSettingsScreenTest {

    // #1545: the real store survives the test run (the JVM user preferences
    // node), so every render gets its own in-memory one and no test can fold a
    // section for the next.
    private class MemoryFoldStore(initial: Set<String> = emptySet()) : SectionFoldStore {
        var saved: Set<String> = initial
        override fun load(): Set<String> = saved
        override fun save(collapsed: Set<String>) {
            saved = collapsed
        }
    }

    // #1545: a section title is on screen twice, on its shortcut chip and on the
    // card head, so a title lookup names which one it means.
    private fun isSectionHead() = SemanticsMatcher("is a section head") {
        it.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("notif-section-head-") == true
    }

    private fun isJumpChip() = SemanticsMatcher("is a section shortcut") {
        it.config.getOrNull(SemanticsProperties.TestTag)?.startsWith("notif-jump-") == true
    }

    private fun ComposeUiTest.sectionHead(title: String) = onNode(hasText(title) and isSectionHead())

    private fun hasStateDescription(value: String) =
        SemanticsMatcher.expectValue(SemanticsProperties.StateDescription, value)

    @Test
    fun load_rendersAllSixCategories() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        // Titles are the shipped KINFOLK_CATEGORIES titles. The schedule category
        // shows its relabeled "Schedule Reminders" title because the relabel flag
        // defaults on (D12).
        sectionHead("KinCare Updates").assertExists()
        sectionHead("KinTales").assertExists()
        sectionHead("Invoices & Payments").assertExists()
        sectionHead("Schedule Reminders").assertExists()
        sectionHead("Home & Kin").assertExists()
        sectionHead("Newsletters & Community").assertExists()
        onNodeWithText("Each change saves as soon as you make it.").assertExists()
    }

    // ---- #1545: section shortcuts and folding ----

    @Test
    fun shortcutRow_listsEveryCatalogSectionInOrder_withTheTitleItsCardShows() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("notif-jump").assertExists()
        val chips = onAllNodes(isJumpChip()).fetchSemanticsNodes()
            .map { it.config[SemanticsProperties.TestTag].removePrefix("notif-jump-") }
        // #1874: the fallback lists Messages, as the live catalog does.
        assertEquals(listOf("visit", "kintale", "messages", "invoice", "schedule", "home", "marketing"), chips)
        onNodeWithTag("notif-jump-visit").assertTextEquals("KinCare Updates")
        onNodeWithTag("notif-jump-schedule").assertTextEquals("Schedule Reminders")
        onNodeWithTag("notif-jump-marketing").assertTextEquals("Newsletters & Community")
        // The first section is current until a chip is tapped.
        onNodeWithTag("notif-jump-visit").assertIsSelected()
        onNodeWithTag("notif-jump-schedule").assertIsNotSelected()
    }

    @Test
    fun shortcutTap_marksTheChipCurrent_andScrollsThatSectionIntoView() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        val rowTop = onNodeWithTag("notif-jump").fetchSemanticsNode().boundsInRoot.top
        val rowBottom = onNodeWithTag("notif-jump").fetchSemanticsNode().boundsInRoot.bottom
        // #1553: sections scroll in the area under the pinned row.
        val scrollTop = onNodeWithTag("notif-scroll").fetchSemanticsNode().boundsInRoot.top
        assertTrue(scrollTop >= rowBottom, "the scrolling area starts below the row")
        // Six open sections are taller than the host window: the later ones start below it.
        onNodeWithTag("notif-section-schedule").assertIsNotDisplayed()
        onNodeWithTag("notif-jump-schedule").performClick()
        waitForIdle()
        onNodeWithTag("notif-jump-schedule").assertIsSelected()
        onNodeWithTag("notif-jump-schedule").assert(hasStateDescription("Current section"))
        onNodeWithTag("notif-jump-visit").assertIsNotSelected()
        onNodeWithTag("notif-section-schedule").assertIsDisplayed()
        assertEquals(scrollTop, onNodeWithTag("notif-section-schedule").fetchSemanticsNode().boundsInRoot.top, 1f, "the section lands at the top of the scrolling area")
        // #1553: the row is pinned. After the jump it is where it was, on screen,
        // and the next jump needs no scrolling back to it. The offsets are
        // content positions, not screen positions, so the second jump lands too.
        onNodeWithTag("notif-jump").assertIsDisplayed()
        assertEquals(rowTop, onNodeWithTag("notif-jump").fetchSemanticsNode().boundsInRoot.top, 0.5f, "the row did not move")
        onNodeWithTag("notif-jump-kintale").performClick()
        waitForIdle()
        onNodeWithTag("notif-jump-kintale").assertIsSelected()
        onNodeWithTag("notif-jump-schedule").assertIsNotSelected()
        onNodeWithTag("notif-section-kintale").assertIsDisplayed()
        assertEquals(scrollTop, onNodeWithTag("notif-section-kintale").fetchSemanticsNode().boundsInRoot.top, 1f, "the section lands at the top of the scrolling area")
        assertEquals(rowTop, onNodeWithTag("notif-jump").fetchSemanticsNode().boundsInRoot.top, 0.5f, "the row did not move")
    }

    @Test
    fun sectionHead_foldsThePerKeyControls_andTheDeviceRemembersIt() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        val catalog = NotificationCatalogRepository(fake)
        val store = MemoryFoldStore()
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = store) }
        waitForIdle()
        // Open by default: the per-key chips are on screen without a tap.
        onNodeWithTag("notif-section-head-visit").assert(hasStateDescription("Expanded"))
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").assertExists()
        onNodeWithTag("notif-section-head-visit").performClick()
        waitForIdle()
        onNodeWithTag("notif-section-head-visit").assert(hasStateDescription("Collapsed"))
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").assertDoesNotExist()
        // The "All in category" row is not part of the fold.
        onNodeWithTag("catchip-visit-sms").assertExists()
        assertEquals(setOf("visit"), store.saved)
        onNodeWithTag("notif-section-head-visit").performClick()
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").assertExists()
        assertEquals(emptySet(), store.saved)
    }

    @Test
    fun foldedSection_opensFolded_fromTheDeviceStore_andAShortcutTapOpensIt() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        val catalog = NotificationCatalogRepository(fake)
        val store = MemoryFoldStore(initial = setOf("visit"))
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = store) }
        waitForIdle()
        onNodeWithTag("notif-section-head-visit").assert(hasStateDescription("Collapsed"))
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").assertDoesNotExist()
        onNodeWithTag("notif-jump-visit").performClick()
        waitForIdle()
        onNodeWithTag("notif-section-head-visit").assert(hasStateDescription("Expanded"))
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").assertExists()
        assertEquals(emptySet(), store.saved)
    }

    @Test
    fun loaded_showsAllChannelLabels() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        // Each per-channel category renders an Email/SMS/Push row. Marketing is an
        // opt-in category with no per-channel toggles, so the count is one per
        // non-marketing category.
        val emailNodes = onAllNodesWithText("Email").fetchSemanticsNodes().size
        assertTrue(emailNodes >= 5, "expected at least 5 Email labels (one per per-channel category), got $emailNodes")
    }

    @Test
    fun error_rendersErrorMessage() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyNotificationPrefs", IllegalStateException("prefs unavailable"))
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("prefs unavailable").assertExists()
    }

    // I3: a failed load used to leave the editor and the Save button live with
    // all three maps EMPTY. Saving from there does not mean "no change" — the
    // Firestore SDK puts an explicitly sent empty map into the update mask, so
    // one click wiped the kinfolk's whole preference document. The save path
    // has to be unreachable until the prefs actually arrived. Web is safe by
    // construction: prefs.isError short-circuits to <LaunchError>.
    @Test
    fun failedLoad_leavesNoWayToSaveOverTheStoredPreferences() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyNotificationPrefs", IllegalStateException("prefs unavailable"))
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()

        onNodeWithText("prefs unavailable").assertExists()
        // The editor itself is gone too, so there is nothing to edit into the
        // empty state either.
        onNodeWithText("Marketing Opt-Ins").assertDoesNotExist()
        onNodeWithText("KinCare Updates").assertDoesNotExist()
        assertTrue(
            fake.calls.none { it.first == "saveMyNotificationPrefs" },
            "a failed load must never reach the save callable",
        )
    }

    // D12: the "schedule" category is always relabeled to "Schedule Reminders".
    // Same id/key/prefs.
    @Test
    fun scheduleReminders_showsRelabeledTitle() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore())
        }
        waitForIdle()
        sectionHead("Schedule Reminders").assertExists()
        // #1545: the shortcut chip reads the same as its card.
        onNodeWithTag("notif-jump-schedule").assertTextEquals("Schedule Reminders")
        // #1554: the description is no text line in the card; the title's
        // info tip carries it as its content description.
        onNodeWithText(
            "Reminders before upcoming and pending KinCare sessions on your calendar.",
        ).assertDoesNotExist()
        onNodeWithContentDescription(
            "Reminders before upcoming and pending KinCare sessions on your calendar.",
        ).assertExists()
        onNodeWithText("Upcoming Care").assertDoesNotExist()
    }

    // Run-4 #13: when the business operator LOCKS a delivery channel on, the
    // kinfolk must see it pinned on AND read a clear reason, not just an icon.
    // The catalog (getNotificationCatalog) reports the lock via lockedChannels;
    // the screen surfaces it as a "Set by Tribe Tails Pet Care" line and the chip
    // stays read-only (the dispatcher enforces the lock server-side).
    //
    // #451: the line names who decides. It does not say "always on", which the
    // operator can falsify at any time by switching the row off in the gate.
    @Test
    fun lockedChannel_showsSetByTheBusinessReason() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        // Business-gated catalog: one Visit key with SMS locked on by the business.
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 1)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Real-time status")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.auntie.on_my_way")
                            put("title", "Auntie On Her Way")
                            put("description", "When your Auntie is en route.")
                            put("allowedChannels", buildJsonArray { add("email"); add("sms"); add("push") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { add("sms") })
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        // #1545: sections open by default, so the per-key chips and the lock reason are already on screen.
        onNodeWithText("Set by your Auntie, can't be changed here: SMS").assertExists()
    }

    // #1381: the same lock line names the business from settings.
    @Test
    fun lockedChannel_namesTheBusinessFromSettings() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        // Business-gated catalog: one Visit key with SMS locked on by the business.
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 1)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Real-time status")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.auntie.on_my_way")
                            put("title", "Auntie On Her Way")
                            put("description", "When your Auntie is en route.")
                            put("allowedChannels", buildJsonArray { add("email"); add("sms"); add("push") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { add("sms") })
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent {
            androidx.compose.runtime.CompositionLocalProvider(
                com.kinfolk.portal.components.LocalBusinessName provides "Test Business",
            ) { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        }
        waitForIdle()
        // #1545: sections open by default, so the per-key chips and the lock reason are already on screen.
        onNodeWithText("Set by Test Business, can't be changed here: SMS").assertExists()
        onNodeWithText("Set by your Auntie, can't be changed here: SMS").assertDoesNotExist()
    }

    // Notification revamp: when the operator authored a lockReason, the kinfolk
    // reads that reason instead of the stock "Set by Tribe Tails Pet Care" line.
    @Test
    fun lockReason_showsOperatorReasonInsteadOfDefaultLine() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 2)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Real-time status")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.auntie.on_my_way")
                            put("title", "Auntie On Her Way")
                            put("description", "When your Auntie is en route.")
                            put("allowedChannels", buildJsonArray { add("email"); add("sms"); add("push") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { add("sms") })
                            put("lockReason", "We text when your Auntie is en route so nobody misses her arrival.")
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("We text when your Auntie is en route so nobody misses her arrival.").assertExists()
        onNodeWithText("Set by your Auntie, can't be changed here: SMS").assertDoesNotExist()
    }

    // Notification revamp: always-on keys (e.g. password reset, receipts) now
    // arrive with every channel locked. A category made only of those keys must
    // say so and must NOT offer the "All in category" select-all chips — they
    // would write byCategory with zero effect on the locked chips.
    //
    // #451: what it says is "Set by Tribe Tails Pet Care. Can't be changed
    // here." and never "Always on". The catalog's alwaysEnabled flag is
    // advisory (ruling #7, warn-but-allow-off), so the operator can switch any
    // of these rows off; a household told "Always on" about a row that is off
    // has been told something false. This test pins both halves: the honest
    // sentence is present, and the old promise is gone.
    @Test
    fun fullyLockedCategory_saysWhoDecides_withoutSelectAllChips() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 2)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "account")
                    put("title", "Account & Security")
                    put("description", "Notices that keep your account safe.")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "auth.password.reset")
                            put("title", "Password Reset")
                            put("description", "Your reset link.")
                            put("allowedChannels", buildJsonArray { add("email") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { add("email") })
                            put("lockReason", JsonNull)
                            put("marketingCategory", JsonNull)
                        })
                        add(buildJsonObject {
                            put("key", "auth.account.locked")
                            put("title", "Account Locked")
                            put("description", "If sign-in gets locked.")
                            put("allowedChannels", buildJsonArray { add("email"); add("sms") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { add("email"); add("sms") })
                            put("lockReason", JsonNull)
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        // Open by default (#1545): each fully locked key carries the same
        // sentence (3 in all: the category note plus one per key), the select-all
        // row is replaced by that note, and none of them says "always".
        onNodeWithText("All in category:").assertDoesNotExist()
        onNodeWithText("Always on. Required by Tribe Tails.").assertDoesNotExist()
        val honestLines = onAllNodesWithText(
            "Set by your Auntie. Can't be changed here.",
        ).fetchSemanticsNodes().size
        assertTrue(honestLines == 3, "expected the category note plus both key lines, got $honestLines")
        val oldPromise = onAllNodesWithText(
            "Always on. Required by Tribe Tails (can't be changed here).",
        ).fetchSemanticsNodes().size
        assertTrue(oldPromise == 0, "the always-on promise came back on $oldPromise key lines")
        // Folded: only the category note stays.
        onNodeWithTag("notif-section-head-account").performClick()
        waitForIdle()
        onNodeWithText("Set by your Auntie. Can't be changed here.").assertExists()
        val foldedLines = onAllNodesWithText(
            "Set by your Auntie. Can't be changed here.",
        ).fetchSemanticsNodes().size
        assertTrue(foldedLines == 1, "expected only the category note once folded, got $foldedLines")
    }

    // ---- task 27a: override revert + category-control semantics ----
    //
    // One "visit" category, two keys: kincare.auntie.on_my_way (push/email/
    // sms, all toggleable) and kincare.checkin.push_only (push only, exists
    // purely so a save can prove it was left untouched). Category defaults:
    // push on, email on, sms off — matching web's NotificationSettings.test.tsx
    // BASE_PREFS fixture so both clients pin the same scenario.

    private fun stubVisitPrefs(fake: FakeFunctionsClient) {
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {
                put("byCategory", buildJsonObject {
                    put("visit", buildJsonObject {
                        put("push", true)
                        put("email", true)
                        put("sms", false)
                    })
                })
            })
            put("updatedAtMs", JsonNull)
        })
    }

    private fun stubVisitCatalog(fake: FakeFunctionsClient) {
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 2)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Check ins and visit notices.")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.auntie.on_my_way")
                            put("title", "Auntie On The Way")
                            put("description", "When your Auntie is en route.")
                            put("allowedChannels", buildJsonArray { add("push"); add("email"); add("sms") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { })
                            put("marketingCategory", JsonNull)
                        })
                        add(buildJsonObject {
                            put("key", "kincare.checkin.push_only")
                            put("title", "Live Check-In")
                            put("description", "A live ping the moment your Auntie checks in.")
                            put("allowedChannels", buildJsonArray { add("push") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { })
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
    }

    private fun patches(fake: FakeFunctionsClient) =
        fake.calls.filter { it.first == "saveMyNotificationPrefs" }
            .map { it.second?.get("patch")?.jsonObject }
    @Test
    fun noSaveButton_andNoPrefsObjectIsEverSent() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("Save Notification Preferences").assertDoesNotExist()
        onNodeWithTag("catchip-visit-sms").performClick()
        waitForIdle()
        val sent = fake.calls.last { it.first == "saveMyNotificationPrefs" }.second
        assertNull(sent?.get("prefs"), "a toggle must send a patch, never the whole prefs object")
    }
    @Test
    fun categoryChannelChip_sendsOnlyThatChannel() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("catchip-visit-sms").performClick() // false -> true
        waitForIdle()
        val patch = patches(fake).single()!!
        val visit = patch["byCategory"]?.jsonObject?.get("visit")?.jsonObject
        assertEquals(setOf("sms"), visit?.keys)
        assertEquals(true, visit?.get("sms")?.jsonPrimitive?.booleanOrNull)
        assertNull(patch["byKey"], "a category tap must not name byKey")
        onNodeWithText("Saved.").assertExists()
    }
    @Test
    fun untouchedEmailCategoryChip_readsOnLikeTheDispatcherDefault() = runComposeUiTest {
        // No stored choice for email: the dispatcher sends email, so the chip is
        // ON, and the first tap turns it OFF (it used to read off and send true).
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("catchip-visit-email").performClick()
        waitForIdle()
        val visit = patches(fake).single()!!["byCategory"]?.jsonObject?.get("visit")?.jsonObject
        assertEquals(false, visit?.get("email")?.jsonPrimitive?.booleanOrNull)
    }
    @Test
    fun perKeyOverride_toggledBackToInheritedValue_sendsNullToClearTheOverride() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        // #1545: sections open by default, so the per-key chips are already on screen.
        // sms inherits false from the category default.
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick() // override: true
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick() // undo: back to false
        waitForIdle()
        val all = patches(fake)
        assertEquals(2, all.size)
        val first = all[0]!!["byKey"]?.jsonObject?.get("kincare.auntie.on_my_way")?.jsonObject
        assertEquals(true, first?.get("sms")?.jsonPrimitive?.booleanOrNull)
        val second = all[1]!!["byKey"]?.jsonObject?.get("kincare.auntie.on_my_way")?.jsonObject
        assertTrue(second?.containsKey("sms") == true, "the clear must name the channel")
        assertEquals(JsonNull, second?.get("sms"), "reverting to the inherited value clears the override with null")
    }
    @Test
    fun perKeyOverride_toDifferentValue_stillWritesAnExplicitOverride() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick() // false -> true, diverges from category
        waitForIdle()
        val override = patches(fake).single()!!["byKey"]?.jsonObject?.get("kincare.auntie.on_my_way")?.jsonObject
        assertEquals(true, override?.get("sms")?.jsonPrimitive?.booleanOrNull)
    }
    @Test
    fun patch_namesOnlyTheKeyThatWasTouched() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-push").performClick() // touch exactly one key/channel
        waitForIdle()
        val byKey = patches(fake).single()!!["byKey"]?.jsonObject
        assertEquals(setOf("kincare.auntie.on_my_way"), byKey?.keys)
        assertNull(byKey?.get("kincare.checkin.push_only"))
    }
    @Test
    fun categoryChannelChip_doesNotClearExistingPerKeyOverrides() = runComposeUiTest {
        // Task 27a defect #2: byKey always wins over byCategory, so a category
        // change must only affect keys nobody has overridden: its patch never
        // names byKey at all.
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick() // override: sms true
        waitForIdle()
        onNodeWithTag("catchip-visit-sms").performClick() // flip the category's sms default
        waitForIdle()
        val all = patches(fake)
        assertEquals(2, all.size)
        assertNull(all[1]!!["byKey"], "the category control must not touch any per-key override")
    }
    @Test
    fun failedSave_leavesTheChipWhereItWasAndSaysSo() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stubError("saveMyNotificationPrefs", IllegalStateException("network down"))
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick()
        waitForIdle()
        onNodeWithTag("notif-save-error").assertExists()
        onNodeWithText("Saved.").assertDoesNotExist()
        // Still off: tapping again sends the same "true", not a clearing null.
        onNodeWithTag("perkey-chip-kincare.auntie.on_my_way-sms").performClick()
        waitForIdle()
        val last = patches(fake).last()!!["byKey"]?.jsonObject?.get("kincare.auntie.on_my_way")?.jsonObject
        assertEquals(true, last?.get("sms")?.jsonPrimitive?.booleanOrNull)
    }
    @Test
    fun marketingOptIn_savesOnTap() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        fake.stub("saveMyNotificationPrefs", buildJsonObject { put("ok", true) })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithTag("mkt-chip-newsletter").performClick()
        waitForIdle()
        val patch = patches(fake).single()!!
        assertEquals(true, patch["marketingOptIn"]?.jsonObject?.get("newsletter")?.jsonPrimitive?.booleanOrNull)
        assertNull(patch["byCategory"])
    }
    @Test
    fun keyDescriptionThatRepeatsTheTitleIsNotShown() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 2)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Check ins.")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.booking.confirmed")
                            put("title", "KinCare booking confirmed")
                            put("description", "KinCare booking confirmed.")
                            put("allowedChannels", buildJsonArray { add("email") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { })
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("KinCare booking confirmed").assertExists()
        onNodeWithText("KinCare booking confirmed.").assertDoesNotExist()
    }
    @Test
    fun categoryCard_keepsThePerKeyOverrideNoteBehindAnInfoIcon() = runComposeUiTest {
        // #1359: no explanatory copy sits under a panel; the note shows on tap.
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        stubVisitCatalog(fake)
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("Notices you set one by one below keep their own choice.").assertDoesNotExist()
        onNodeWithTag("catinfo-visit").assertExists()
        onNodeWithTag("catinfo-visit").performClick()
        waitForIdle()
        onNodeWithTag("catinfo-note-visit").assertExists()
        onNodeWithText("Notices you set one by one below keep their own choice.").assertExists()
        onNodeWithTag("catinfo-visit").performClick()
        waitForIdle()
        onNodeWithTag("catinfo-note-visit").assertDoesNotExist()
    }
    @Test
    fun keyRow_showsTheHouseholdWordingNotTheOperatorText() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubVisitPrefs(fake)
        fake.stub("getNotificationCatalog", buildJsonObject {
            put("schemaVersion", 2)
            put("categories", buildJsonArray {
                add(buildJsonObject {
                    put("id", "visit")
                    put("title", "KinCare Updates")
                    put("description", "Check ins.")
                    put("keys", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "kincare.changed")
                            put("title", "KinCare updated or change requested")
                            put("description", "Kinfolk/Auntie updated, deleted, or requested changes to KinCare.")
                            put("householdDescription", "When a KinCare visit on your schedule is changed.")
                            put("householdTitle", "A KinCare session on your schedule changed")
                            put("allowedChannels", buildJsonArray { add("email") })
                            put("required", buildJsonArray { })
                            put("lockedChannels", buildJsonArray { })
                            put("marketingCategory", JsonNull)
                        })
                    })
                })
            })
        })
        val catalog = NotificationCatalogRepository(fake)
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), catalog, sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        onNodeWithText("When a KinCare visit on your schedule is changed.").assertExists()
        onNodeWithText("Kinfolk/Auntie updated, deleted, or requested changes to KinCare.").assertDoesNotExist()
        // #1372: the title is the household's too, not the operator's.
        onNodeWithText("A KinCare session on your schedule changed").assertExists()
        onNodeWithText("KinCare updated or change requested").assertDoesNotExist()
    }

    /** #1504: the toggles go live once prefs load, and the first tap saves at once, so the save is woken on open. */
    @Test
    fun opening_warmsSaveMyNotificationPrefsOnce() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        assertEquals(listOf("saveMyNotificationPrefs"), fake.warmCalls)
    }
    @Test
    fun aFailedPrefsLoad_warmsNothing() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyNotificationPrefs", IllegalStateException("internal"))
        setThemedContent { NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore()) }
        waitForIdle()
        assertEquals(emptyList<String>(), fake.warmCalls)
    }

    // ---- #1787: this device's push registration ----
    private fun prefsOnlyFake() = FakeFunctionsClient().apply {
        stub("getMyNotificationPrefs", buildJsonObject {
            put("prefs", buildJsonObject {})
            put("updatedAtMs", JsonNull)
        })
        stub("registerFcmToken", buildJsonObject {})
    }
    @Test
    fun aFailedPushRegistration_showsTheFinishCardWithTheCodedError_andRetryRegistersAgain() = runComposeUiTest {
        val fake = prefsOnlyFake()
        var fail = true
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake),
            platform = "test-mytribe",
            tokenProvider = { if (fail) throw IllegalStateException("SERVICE_NOT_AVAILABLE") else "tok-1" },
            logger = {},
        )
        coordinator.onSignedIn()
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithText("Finish turning on notifications").assertExists()
        onNodeWithTag("device-push-error")
            .assertTextEquals("Could not enable notifications: IllegalStateException: SERVICE_NOT_AVAILABLE (token)")
        fail = false
        onNodeWithTag("device-push-retry").performClick()
        // #1809: Retry runs in the coordinator's scope, off the composition.
        waitUntil(timeoutMillis = 5_000) { !coordinator.retrying.value }
        waitForIdle()
        assertTrue(fake.calls.any { it.first == "registerFcmToken" })
        onNodeWithText("Finish turning on notifications").assertDoesNotExist()
    }
    @Test
    fun aRetryThatFailsAgain_keepsTheCardAndTheButton() = runComposeUiTest {
        val fake = prefsOnlyFake()
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake),
            platform = "test-mytribe",
            tokenProvider = { throw IllegalStateException("still down") },
            logger = {},
        )
        coordinator.onSignedIn()
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithTag("device-push-retry").performClick()
        waitUntil(timeoutMillis = 5_000) { !coordinator.retrying.value }
        waitForIdle()
        onNodeWithText("Finish turning on notifications").assertExists()
        onNodeWithTag("device-push-retry").assertExists()
        onNodeWithTag("device-push-retry").assertIsEnabled()
    }
    // ---- #1809: an attempt that never finished is never a blank card here ----
    @Test
    fun aCancelledAttempt_leavesTheFinishCardWithARetry_andTheRetryWorks() = runComposeUiTest {
        val fake = prefsOnlyFake()
        var next: suspend () -> String? = { kotlinx.coroutines.awaitCancellation() }
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake), platform = "test-mytribe", tokenProvider = { next() }, logger = {},
        )
        // The sign-in attempt's scope goes away mid-fetch, as the card's own scope used to on Home.
        val owner = CoroutineScope(Dispatchers.Default)
        owner.launch { coordinator.onSignedIn() }
        waitUntil(timeoutMillis = 5_000) { coordinator.state.value == com.kinfolk.portal.push.DevicePushState.Registering }
        owner.cancel()
        waitUntil(timeoutMillis = 5_000) { coordinator.state.value is com.kinfolk.portal.push.DevicePushState.Failed }
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithText("Finish turning on notifications").assertExists()
        onNodeWithTag("device-push-error")
            .assertTextEquals("Could not enable notifications: CancellationException: stopped before it finished (token)")
        onNodeWithTag("device-push-retry").assertIsEnabled()
        next = { "tok-1" }
        onNodeWithTag("device-push-retry").performClick()
        waitUntil(timeoutMillis = 5_000) { onAllNodesWithTag("device-push-on").fetchSemanticsNodes().isNotEmpty() }
        assertTrue(fake.calls.any { it.first == "registerFcmToken" })
    }
    @Test
    fun aRegisteredDevice_saysNotificationsAreOnForThisDevice() = runComposeUiTest {
        // #1808: this used to be a blank, the same blank as signing up, unsupported or a bug.
        val fake = prefsOnlyFake()
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake), platform = "test-mytribe", tokenProvider = { "tok-1" }, logger = {},
        )
        coordinator.onSignedIn()
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithTag("device-push-card").assertExists()
        onNodeWithTag("device-push-on").assertTextEquals("Notifications are on for this device.")
        onNodeWithTag("device-push-retry").assertDoesNotExist()
        onNodeWithTag("device-push-dismiss").assertDoesNotExist()
    }
    @Test
    fun aSignUpStillRunning_saysSigningUpThisDevice_thenOn() = runComposeUiTest {
        val fake = prefsOnlyFake()
        val release = CompletableDeferred<String?>()
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake), platform = "test-mytribe", tokenProvider = { release.await() }, logger = {},
        )
        val signIn = CoroutineScope(Dispatchers.Default).launch { coordinator.onSignedIn() }
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitUntil(timeoutMillis = 5_000) { onAllNodesWithTag("device-push-signing-up").fetchSemanticsNodes().isNotEmpty() }
        onNodeWithTag("device-push-signing-up").assertTextEquals("Signing up this device…")
        onNodeWithTag("device-push-spinner").assertExists()
        onNodeWithTag("device-push-on").assertDoesNotExist()
        release.complete("tok-1")
        waitUntil(timeoutMillis = 5_000) { onAllNodesWithTag("device-push-on").fetchSemanticsNodes().isNotEmpty() }
        onNodeWithTag("device-push-signing-up").assertDoesNotExist()
        assertTrue(fake.calls.any { it.first == "registerFcmToken" })
        signIn.cancel()
    }
    @Test
    fun aPlatformWithNoToken_showsNoCard() = runComposeUiTest {
        val fake = prefsOnlyFake()
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake), platform = "test-mytribe", tokenProvider = { null }, logger = {},
        )
        coordinator.onSignedIn()
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithTag("device-push-card").assertDoesNotExist()
    }
    @Test
    fun aBlockedDevice_showsTheBlockedCardOnNotificationSettings() = runComposeUiTest {
        val fake = prefsOnlyFake()
        val gate = object : com.kinfolk.portal.push.NotificationPermissionGate {
            override val state = kotlinx.coroutines.flow.MutableStateFlow<com.kinfolk.portal.push.NotificationPermissionState>(
                com.kinfolk.portal.push.NotificationPermissionState.Denied,
            )
            override fun refresh() = Unit
            override fun requestPermission() = Unit
            override fun openSystemSettings() = Unit
        }
        val coordinator = PushRegistrationCoordinator(
            portalApi = PortalApi(fake), platform = "test-mytribe", tokenProvider = { "tok-1" }, logger = {}, permissionGate = gate,
        )
        coordinator.onSignedIn()
        setThemedContent {
            NotificationSettingsScreen("The Foster", PortalApi(fake), sectionFolds = MemoryFoldStore(), pushCoordinator = coordinator)
        }
        waitForIdle()
        onNodeWithText("Notifications are blocked").assertExists()
        onNodeWithTag("device-push-open-settings").assertExists()
    }
}
