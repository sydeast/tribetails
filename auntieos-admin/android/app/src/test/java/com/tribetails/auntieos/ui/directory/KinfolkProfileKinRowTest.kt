package com.tribetails.auntieos.ui.directory

import androidx.compose.foundation.layout.Column
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.junit4.createComposeRule
import androidx.compose.ui.test.onAllNodesWithText
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #2903: on a household profile, a Kin that is not in care says so on its row. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class KinfolkProfileKinRowTest {

    @get:Rule
    val rule = createComposeRule()

    @Test
    fun `only a Kin out of care carries a chip`() {
        rule.setContent {
            AuntieOSTheme {
                Column {
                    KinRow(kin = Kin(id = "a", name = "Willow", status = "active"), kin411 = null, onOpen = {})
                    KinRow(kin = Kin(id = "b", name = "Bramble", status = "inactive"), kin411 = null, onOpen = {})
                }
            }
        }
        rule.onAllNodesWithText("Willow", useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithText("Bramble", useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithText("inactive", ignoreCase = true, useUnmergedTree = true).assertCountEquals(1)
        rule.onAllNodesWithText("active", ignoreCase = true, useUnmergedTree = true).assertCountEquals(0)
    }
}
