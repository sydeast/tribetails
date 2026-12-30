package com.tribetails.auntieos.web.screens.directory

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.onAllNodesWithContentDescription
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test

/** #2903: on a household profile, a Kin that is not in care says so on its row. */
@OptIn(ExperimentalTestApi::class)
class KinRowStatusRenderTest {

    @Test
    fun onlyAKinOutOfCareCarriesAChip() = runDesktopComposeUiTest {
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                Column {
                    KinRowEnd(status = "active", onClick = {})
                    KinRowEnd(status = "", onClick = {})
                    KinRowEnd(status = "Inactive", onClick = {})
                }
            }
        }
        onAllNodesWithContentDescription("Open kin", useUnmergedTree = true).assertCountEquals(3)
        onAllNodesWithText("inactive", ignoreCase = true, useUnmergedTree = true).assertCountEquals(1)
        onAllNodesWithText("active", ignoreCase = true, useUnmergedTree = true).assertCountEquals(0)
    }
}
