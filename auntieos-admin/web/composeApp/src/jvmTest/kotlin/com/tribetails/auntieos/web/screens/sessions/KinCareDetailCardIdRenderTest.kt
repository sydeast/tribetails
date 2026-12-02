package com.tribetails.auntieos.web.screens.sessions

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.HouseholdCard
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.data.KinCareSession
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.coroutines.runBlocking
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #2538 on the console: a visit stored under a Kin's MyTribe card id shows that
 * Kin only when the household's card owns the record. In a crossed household
 * the record's familyKinPath names the newer card, and the newer card id must
 * NOT open the older Kin.
 */
@OptIn(ExperimentalTestApi::class)
class KinCareDetailCardIdRenderTest {

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun has(text: String, test: androidx.compose.ui.test.ComposeUiTest) =
        test.onAllNodesWithText(text, substring = true, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    // rec1 (Juniper) is the older Kin. A crossing pointed its familyKinPath at
    // the newer card, and both cards stamp rec1. rec2 (Biscuit) is owned by
    // cardOk alone: the control that proves the household's cards were read.
    private fun crossedHousehold() {
        JvmFirestoreFixtures.kinByKinfolk = mapOf(
            "kf1" to listOf(
                Kin(_id = "rec1", kinfolkId = "kf1", name = "Juniper", familyKinPath = "families/kf1/kin/newer"),
                Kin(_id = "rec2", kinfolkId = "kf1", name = "Biscuit", familyKinPath = "families/kf1/kin/cardOk"),
            ),
        )
        JvmFirestoreFixtures.householdCards = mapOf(
            "kf1" to listOf(
                HouseholdCard("older", legacyKinId = "rec1"),
                HouseholdCard("newer", legacyKinId = "rec1"),
                HouseholdCard("cardOk", legacyKinId = "rec2"),
            ),
        )
    }

    @Test
    fun theClientLinksOnlyTheCardThatOwnsItsRecord() {
        crossedHousehold()
        assertEquals(mapOf("cardOk" to "rec2"), runBlocking { FirestoreClient().cardLinks("kf1") })
    }

    @Test
    fun aFailedCardReadLinksNothing() {
        // Records are on file but no card fixture: the real read fails at its
        // token check (nobody is signed in), and no card id resolves.
        JvmFirestoreFixtures.kinByKinfolk = mapOf("kf1" to listOf(Kin(_id = "rec1", kinfolkId = "kf1", familyKinPath = "families/kf1/kin/card1")))
        assertEquals(emptyMap(), runBlocking { FirestoreClient().cardLinks("kf1") })
    }

    @Test
    fun theNewerCardIdOfACrossedPairNeverOpensTheOlderKin() = runDesktopComposeUiTest {
        crossedHousehold()
        JvmFirestoreFixtures.sessions = listOf(
            KinCareSession(_id = "s1", kinfolkId = "kf1", kinfolkName = "The Wrens", kinIds = listOf("newer", "cardOk")),
        )
        setContent { AuntieAppTheme(themeMode = ThemeMode.DARK) { KinCareDetailScreen(kinCareId = "s1", onBack = {}) } }
        // Biscuit shows by its card id, so the household's cards have been read.
        waitUntil(timeoutMillis = 10_000) { has("Biscuit", this) }
        waitForIdle()
        assertTrue(!has("Juniper", this), "the newer card id must not open the older Kin's record")
    }

    @Test
    fun aCardThatOwnsItsRecordShowsThatKin() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.kinByKinfolk = mapOf(
            "kf1" to listOf(Kin(_id = "rec1", kinfolkId = "kf1", name = "Juniper", familyKinPath = "families/kf1/kin/card1")),
        )
        JvmFirestoreFixtures.householdCards = mapOf("kf1" to listOf(HouseholdCard("card1", legacyKinId = "rec1")))
        JvmFirestoreFixtures.sessions = listOf(
            KinCareSession(_id = "s1", kinfolkId = "kf1", kinfolkName = "The Wrens", kinIds = listOf("card1")),
        )
        setContent { AuntieAppTheme(themeMode = ThemeMode.DARK) { KinCareDetailScreen(kinCareId = "s1", onBack = {}) } }
        waitUntil(timeoutMillis = 10_000) { has("Juniper", this) }
    }
}
