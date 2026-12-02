package com.tribetails.auntieos.web.screens.admin

import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.TemplateService.TemplateSection
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlin.test.Test
import kotlin.test.assertEquals

/** #2535: the desktop editor's usage and section fields draw, add, remove and show the #2084 sentence. */
@OptIn(ExperimentalTestApi::class)
class TemplateGuidanceRenderTest {

    @Test
    fun rowsAddRemoveAndTheUntitledRowSaysWhy() = runDesktopComposeUiTest {
        var latest: List<TemplateSection> = emptyList()
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                var sections by remember { mutableStateOf(listOf(TemplateSection("", "Typed words"))) }
                Column {
                    TemplateGuidanceFields(
                        usage = "Send with every invoice",
                        onUsageChange = {},
                        sections = sections,
                        onSectionsChange = { sections = it; latest = it },
                        sectionErrors = templateSectionTitleErrors(sections),
                    )
                }
            }
        }
        onNodeWithText("Send with every invoice").assertExists()
        onNodeWithText(SECTION_TITLE_REQUIRED).assertExists()
        onNodeWithText("Add section").performClick()
        waitForIdle()
        assertEquals(2, latest.size)
        onNodeWithText("Remove section 1").performClick()
        waitForIdle()
        assertEquals(listOf(TemplateSection("", "")), latest)
        onNodeWithText(SECTION_TITLE_REQUIRED).assertDoesNotExist()
    }
}
