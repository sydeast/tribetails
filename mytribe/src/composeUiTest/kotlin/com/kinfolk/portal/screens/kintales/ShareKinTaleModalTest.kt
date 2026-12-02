@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.kintales

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * Covers the one gap this modal shipped with: revoke (PR23, P2 ruling).
 * `revokeShareLink` is deployed and PortalApi.revokeShareLink already
 * exists — this is its first caller. Create/passcode/expiry submit
 * behavior predates this task and isn't re-covered here.
 */
class ShareKinTaleModalTest {

    private fun stubCreate(fake: FakeFunctionsClient, shareId: String = "share-1") {
        fake.stub(
            "createShareLink",
            buildJsonObject {
                put("shareId", shareId)
                put("shareUrl", "https://kinfolk.tribetails.com/share/$shareId")
            },
        )
    }

    @Test
    fun revoke_confirmThenFire_callsRevokeShareLinkWithTheCreatedShareId_andStopsOfferingTheDeadUrl() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubCreate(fake)
        fake.stub("revokeShareLink", buildJsonObject { put("ok", true) })

        setThemedContent {
            ShareKinTaleModal(
                familyId = "fam1",
                kinTaleId = "t1",
                portalApi = PortalApi(fake),
                onDismiss = {},
            )
        }
        waitForIdle()
        onNodeWithText("Generate Link").performClick()
        waitForIdle()
        onNodeWithText("https://kinfolk.tribetails.com/share/share-1").assertIsDisplayed()

        // Revoke link -> confirm step, no call fired yet
        onNodeWithText("Revoke link").performClick()
        waitForIdle()
        onNodeWithText("Yes, revoke").assertIsDisplayed()
        assertTrue(
            fake.calls.none { it.first == "revokeShareLink" },
            "revokeShareLink must not fire before the confirm step is accepted",
        )

        onNodeWithText("Yes, revoke").performClick()
        waitForIdle()

        val revokeCall = fake.calls.last { it.first == "revokeShareLink" }
        assertEquals("share-1", revokeCall.second?.get("shareId")?.jsonPrimitive?.contentOrNull)
        onNodeWithText("This link no longer works.").assertIsDisplayed()
        onNodeWithText("Copy Link").assertDoesNotExist()
        onNodeWithText("https://kinfolk.tribetails.com/share/share-1").assertDoesNotExist()
        // #1925: the head says the link is revoked, not ready.
        onNodeWithText("Link revoked").assertIsDisplayed()
        onNodeWithText("Link ready").assertDoesNotExist()
    }

    @Test
    fun revoke_serverError_showsMessageAndDoesNotClaimTheLinkIsDead() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubCreate(fake)
        fake.stubError("revokeShareLink", IllegalStateException("share not found"))

        setThemedContent {
            ShareKinTaleModal(
                familyId = "fam1",
                kinTaleId = "t1",
                portalApi = PortalApi(fake),
                onDismiss = {},
            )
        }
        waitForIdle()
        onNodeWithText("Generate Link").performClick()
        waitForIdle()

        onNodeWithText("Revoke link").performClick()
        waitForIdle()
        onNodeWithText("Yes, revoke").performClick()
        waitForIdle()

        onNodeWithText("share not found").assertIsDisplayed()
        onNodeWithText("This link no longer works.").assertDoesNotExist()
        onNodeWithText("Link ready").assertIsDisplayed()
        onNodeWithText("Link revoked").assertDoesNotExist()
        onNodeWithText("Copy Link").assertIsDisplayed()
        onNodeWithText("https://kinfolk.tribetails.com/share/share-1").assertIsDisplayed()
    }

    @Test
    fun title_namesTheAction_andCloseIsPresentBeforeAnyLinkExists() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        var dismissed = 0
        setThemedContent {
            ShareKinTaleModal(familyId = "fam1", kinTaleId = "t1", portalApi = PortalApi(fake), onDismiss = { dismissed++ })
        }
        waitForIdle()
        onNodeWithText("Share this KinTale").assertIsDisplayed()
        onNodeWithContentDescription("Close").performClick()
        waitForIdle()
        assertEquals(1, dismissed)
    }
    @Test
    fun close_isAlsoThereOnceTheLinkIsMade() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        stubCreate(fake)
        var dismissed = 0
        setThemedContent {
            ShareKinTaleModal(familyId = "fam1", kinTaleId = "t1", portalApi = PortalApi(fake), onDismiss = { dismissed++ })
        }
        waitForIdle()
        onNodeWithText("Generate Link").performClick()
        waitForIdle()
        onNodeWithContentDescription("Close").performClick()
        waitForIdle()
        assertEquals(1, dismissed)
    }
    @Test
    fun passcode_isHiddenUntilShown() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        setThemedContent {
            ShareKinTaleModal(familyId = "fam1", kinTaleId = "t1", portalApi = PortalApi(fake), onDismiss = {})
        }
        waitForIdle()
        onNodeWithText("Show passcode").assertIsDisplayed()
        onNodeWithText("Show passcode").performClick()
        waitForIdle()
        onNodeWithText("Hide passcode").assertIsDisplayed()
    }

    /** #1504: the dialog opens on the Share tap; that open wakes createShareLink once. */
    @Test
    fun opening_warmsCreateShareLinkOnce_andAFailureStaysOffTheScreen() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("createShareLink", IllegalStateException("UNAVAILABLE: cold start"))
        setThemedContent {
            ShareKinTaleModal(familyId = "fam1", kinTaleId = "t1", portalApi = PortalApi(fake), onDismiss = {})
        }
        waitForIdle()
        assertEquals(listOf("createShareLink"), fake.warmCalls)
        assertTrue(fake.calls.none { it.first == "createShareLink" }, "a warm call creates no link")
        onNodeWithText("UNAVAILABLE", substring = true).assertDoesNotExist()
    }
}
