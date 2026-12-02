package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithContentDescription
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.data.model.UserProfile
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Assert.assertTrue
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/**
 * The account screen's two panels that touch no repository, plus the hero's
 * pure helpers (#755 sweep, User profile). The hero and the notification
 * switches read `AuntieOSApp.instance.repository`; their logic is in
 * `AccountChannelSwitchTest` and the helpers below.
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w1080dp-h4000dp-xhdpi")
class AccountSettingsScreenTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    // ── hero helpers ──────────────────────────────────────────────────────────

    @Test
    fun roleLineIsTheTitleThenTheWebRoleLabel() {
        assertEquals("Head of Care · Operator (full admin)", accountRoleLine("Head of Care", sandbox = false))
        assertEquals("Operator (full admin)", accountRoleLine("  ", sandbox = false))
        assertEquals("Test admin (sandbox)", accountRoleLine("", sandbox = true))
    }

    @Test
    fun heroPillsCarryNoStoredId() {
        // #1950: the mock's `uid:` pill is not drawn; a stored id never goes on screen.
        assertEquals(
            listOf("Active" to AuntieStatusTone.Orange, "Sole admin" to AuntieStatusTone.Purple),
            accountHeroPills(soleAdmin = true),
        )
        assertEquals(listOf("Active" to AuntieStatusTone.Orange), accountHeroPills(soleAdmin = false))
        assertTrue(accountHeroPills(soleAdmin = true).none { (label, _) -> label.contains("uid", ignoreCase = true) })
    }

    @Test
    fun initialsTakeTheFirstAndLastWord() {
        assertEquals("AB", accountInitials("Auntie Beasley"))
        assertEquals("AB", accountInitials("Auntie Nora Beasley"))
        assertEquals("A", accountInitials("auntie"))
        assertEquals("?", accountInitials("   "))
    }

    // ── Profile panel ─────────────────────────────────────────────────────────

    @Test
    fun profilePanelLaysTheFieldsOutInTheMockOrderAndEditsThroughTheCallback() {
        var latest: UserProfile? = null
        val profile = UserProfile(uid = "op-1", firstName = "Nora", lastName = "Brooks", displayName = "Auntie Nora")
        composeRule.setContent {
            AuntieOSTheme {
                ProfilePanel(
                    profile = profile,
                    onProfileField = { transform -> latest = transform(profile) },
                )
            }
        }
        composeRule.waitForIdle()

        for (label in listOf("First name", "Last name", "Display name", "Email address", "Phone", "Title / Role", "Bio")) {
            composeRule.onNodeWithContentDescription(label).assertIsDisplayed()
        }
        // The avatar row and the Save button moved into the hero.
        composeRule.onNodeWithText("Change Picture").assertDoesNotExist()
        composeRule.onNodeWithText("Save Profile").assertDoesNotExist()
        composeRule.onNodeWithText("Save profile").assertDoesNotExist()

        composeRule.onNodeWithContentDescription("Title / Role").performTextInput("Owner")
        composeRule.waitForIdle()
        assertEquals("Owner", latest?.title)
        assertEquals("Nora", latest?.firstName)
    }

    // ── Business profile panel ────────────────────────────────────────────────

    @Test
    fun businessProfileSaveWaitsForAnEditThenSavesTheTrimmedCopy() {
        var saved: BusinessSettings? = null
        val settings = BusinessSettings(
            businessName = "Tribe Tails Pet Care",
            businessEmail = "hello@tribetails.com",
            businessPhone = "512-555-0199",
            businessAddress = "100 Creekside Ln",
            privacyPolicyUrl = "https://example.com/privacy",
            weatherLocation = "Austin, TX",
        )
        composeRule.setContent {
            AuntieOSTheme {
                BusinessProfilePanel(settings = settings, onSave = { saved = it })
            }
        }
        composeRule.waitForIdle()

        // The name is the one required field (#1409), which the field announces.
        for (label in listOf("Business name, required", "Email", "Phone", "Address", "Privacy policy link", "Weather area")) {
            composeRule.onNodeWithContentDescription(label).assertIsDisplayed()
        }
        // Nothing typed yet, so there is nothing to save.
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
        assertNull(saved)

        composeRule.onNodeWithContentDescription("Phone").performTextInput(" ")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Save").assertIsEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()

        // Trimmed, and every other field carried through unchanged.
        assertEquals("512-555-0199", saved?.businessPhone)
        assertEquals("Tribe Tails Pet Care", saved?.businessName)
        assertEquals("hello@tribetails.com", saved?.businessEmail)
        assertEquals("100 Creekside Ln", saved?.businessAddress)
        assertEquals("https://example.com/privacy", saved?.privacyPolicyUrl)
        assertEquals("Austin, TX", saved?.weatherLocation)
    }

    /**
     * #1410: a link the rules would refuse keeps Save off and says why beside the
     * field; a full https link saves, trimmed, with every other field untouched.
     */
    @Test
    fun businessProfileRefusesANonHttpsPrivacyPolicyLinkAndSavesAnHttpsOne() {
        var saved: BusinessSettings? = null
        val settings = BusinessSettings(businessName = "Tribe Tails Pet Care", businessPhone = "512-555-0199")
        composeRule.setContent {
            AuntieOSTheme {
                BusinessProfilePanel(settings = settings, onSave = { saved = it })
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithContentDescription("Privacy policy link").performTextInput("http://example.com/privacy")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter a full https:// link.").assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
        assertNull(saved)

        composeRule.onNodeWithContentDescription("Privacy policy link").performTextClearance()
        composeRule.onNodeWithContentDescription("Privacy policy link").performTextInput(" https://example.com/privacy ")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter a full https:// link.").assertDoesNotExist()
        composeRule.onNodeWithText("Save").assertIsEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()

        assertEquals("https://example.com/privacy", saved?.privacyPolicyUrl)
        assertEquals("Tribe Tails Pet Care", saved?.businessName)
        assertEquals("512-555-0199", saved?.businessPhone)
    }

    /**
     * #1409: the name is required. A stored blank says "Enter the business name."
     * the moment the panel opens and keeps Save off even once another field
     * changes; spaces alone are still blank; a typed name clears the refusal and
     * saves trimmed.
     */
    @Test
    fun businessProfileShowsTheMissingNameOnOpenAndRefusesSaveUntilOneIsTyped() {
        var saved: BusinessSettings? = null
        val settings = BusinessSettings(businessName = "", businessPhone = "512-555-0199")
        composeRule.setContent {
            AuntieOSTheme {
                BusinessProfilePanel(settings = settings, onSave = { saved = it })
            }
        }
        composeRule.waitForIdle()

        composeRule.onNodeWithText("Enter the business name.").assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()

        composeRule.onNodeWithContentDescription("Phone").performTextClearance()
        composeRule.onNodeWithContentDescription("Phone").performTextInput("512-555-0100")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
        assertNull(saved)

        composeRule.onNodeWithContentDescription("Business name, required").performTextInput("   ")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter the business name.").assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()

        composeRule.onNodeWithContentDescription("Business name, required").performTextClearance()
        composeRule.onNodeWithContentDescription("Business name, required").performTextInput(" Sunny Paws ")
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter the business name.").assertDoesNotExist()
        composeRule.onNodeWithText("Save").assertIsEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()

        assertEquals("Sunny Paws", saved?.businessName)
        assertEquals("512-555-0100", saved?.businessPhone)
    }

    /** #1409: clearing a saved name is refused the same way, with nothing written. */
    @Test
    fun businessProfileRefusesClearingASavedName() {
        var saved: BusinessSettings? = null
        val settings = BusinessSettings(businessName = "Tribe Tails Pet Care")
        composeRule.setContent {
            AuntieOSTheme {
                BusinessProfilePanel(settings = settings, onSave = { saved = it })
            }
        }
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter the business name.").assertDoesNotExist()

        composeRule.onNodeWithContentDescription("Business name, required").performTextClearance()
        composeRule.waitForIdle()
        composeRule.onNodeWithText("Enter the business name.").assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        assertNull(saved)
    }

    // ── A stored bad value (#1783) ────────────────────────────────────────────
    private fun openWithStoredBadEmail(onSave: (BusinessSettings) -> Unit) {
        val settings = BusinessSettings(
            businessName = "Tribe Tails Pet Care",
            businessEmail = "not an email",
            businessPhone = "512-555-0199",
        )
        composeRule.setContent { AuntieOSTheme { BusinessProfilePanel(settings = settings, onSave = onSave) } }
        composeRule.waitForIdle()
    }
    @Test
    fun businessProfileShowsAStoredBadEmailOnOpen() {
        openWithStoredBadEmail {}
        composeRule.onNodeWithText(EMAIL_INVALID).assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
    }
    @Test
    fun businessProfileSavesADifferentFieldAndLeavesTheStoredEmailOutOfTheSave() {
        var saved: BusinessSettings? = null
        openWithStoredBadEmail { saved = it }
        composeRule.onNodeWithContentDescription("Address").performTextInput("1 Elsewhere Rd")
        composeRule.waitForIdle()
        composeRule.onNodeWithText(EMAIL_INVALID).assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        assertEquals("1 Elsewhere Rd", saved?.businessAddress)
        // Untouched, so it goes out exactly as stored and the diff sees no change.
        assertEquals("not an email", saved?.businessEmail)
    }
    @Test
    fun businessProfileRefusesTheStoredEmailEditedToAnotherBadValueAndSavesAGoodOne() {
        var saved: BusinessSettings? = null
        openWithStoredBadEmail { saved = it }
        composeRule.onNodeWithContentDescription("Email").performTextInput("!")
        composeRule.waitForIdle()
        composeRule.onNodeWithText(EMAIL_INVALID).assertIsDisplayed()
        composeRule.onNodeWithText("Save").assertIsNotEnabled()
        composeRule.onNodeWithContentDescription("Email").performTextClearance()
        composeRule.onNodeWithContentDescription("Email").performTextInput(" hello@tribetails.com ")
        composeRule.waitForIdle()
        composeRule.onNodeWithText(EMAIL_INVALID).assertDoesNotExist()
        composeRule.onNodeWithText("Save").assertIsEnabled()
        composeRule.onNodeWithText("Save").performClick()
        composeRule.waitForIdle()
        assertEquals("hello@tribetails.com", saved?.businessEmail)
    }
}
