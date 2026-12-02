package com.tribetails.auntieos.web.screens.settings

import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.ui.Modifier
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.AuthClient
import com.tribetails.auntieos.web.data.AuthUser
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.UserProfile
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/**
 * #1950: the console's Profile panel names the signed-in account by name, title and
 * sign-in email. It never draws the account's stored id (the old `uid: ` line).
 */
@OptIn(ExperimentalTestApi::class)
class ProfilePanelStoredIdTest {

    private val uid = "nppJN0a4x2QRSTUVwxyz12345678"

    @Test
    fun profilePanelShowsNameTitleAndEmailButNoStoredId() = runDesktopComposeUiTest {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                Column(Modifier.verticalScroll(rememberScrollState())) {
                    ProfilePanel(
                        authUser = AuthUser(uid = uid, email = "e2e-admin@tribetails.com"),
                        auth = AuthClient(),
                        client = FirestoreClient(),
                        scope = rememberCoroutineScope(),
                        displayName = "Auntie Nora", onDisplayName = {},
                        firstName = "Nora", onFirstName = {},
                        lastName = "", onLastName = {},
                        profilePhone = "", onProfilePhone = {},
                        profileTitle = "Head of Care", onProfileTitle = {},
                        profileBio = "", onProfileBio = {},
                        photoUrl = "", onPhotoUrl = {},
                        profileLoad = ProfileLoad.Loaded(UserProfile(uid = uid, displayName = "Auntie Nora")),
                        onRetryProfile = {},
                        retryingProfile = false,
                        onProfileSaved = {},
                        savingProfile = false, onSavingProfile = {},
                        profileToast = null, onProfileToast = {},
                        signingOut = false, onSigningOut = {},
                    )
                }
            }
        }
        waitUntil(timeoutMillis = 10_000) {
            onAllNodesWithText("e2e-admin@tribetails.com").fetchSemanticsNodes().isNotEmpty()
        }
        assertTrue(onAllNodesWithText("Head of Care").fetchSemanticsNodes().isNotEmpty())
        assertEquals(0, onAllNodesWithText("uid", substring = true, ignoreCase = true).fetchSemanticsNodes().size)
        assertEquals(0, onAllNodesWithText(uid.take(8), substring = true).fetchSemanticsNodes().size)
    }
}
