package com.tribetails.auntieos.web.screens.admin

import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.TemplateService
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.coroutines.runBlocking
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** #2098: the Bank entry kept for a notification whose email was deleted. */
@OptIn(ExperimentalTestApi::class)
class KeptWordingRenderTest {

    @AfterTest
    fun tearDown() {
        JvmFirestoreFixtures.clear()
    }

    private val kept = TemplateService.EmailTemplate(
        templateId = "kincare.booking.confirm",
        subject = "",
        body = "",
        html = null,
        title = "KinCare booking confirmed",
        description = null,
        tags = emptyList(),
        category = null,
        emailDeleted = true,
    )

    @Test
    fun theListReadsTheKeptMarkAndTheCardSaysWhatIsStillSent() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listTemplates" to
                """{"templates":[{"templateId":"kincare.booking.confirm","title":"KinCare booking confirmed",
                    "subject":"","body":"","emailDeleted":true},{"templateId":"my.own","subject":"Hi","body":"B"}],
                    "nextCursor":null,"total":2}""",
        )
        val r = TemplateService().listTemplates()
        assertTrue(r is WriteResult.Ok)
        val list = (r as WriteResult.Ok).value
        assertEquals(listOf(true, false), list.map { it.emailDeleted })
        assertEquals(EMAIL_DELETED_SUBJECT_LINE, bankCardSubjectLine(list[0]))
        assertEquals("Hi", bankCardSubjectLine(list[1]))
    }

    @Test
    fun theDialogSaysTheEmailWasDeletedAndShowsTheKeptWordingToEdit() = runDesktopComposeUiTest {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "getTemplateChannels" to
                """{"templateId":"kincare.booking.confirm","notificationLabel":"KinCare booking confirmed","fields":["kinName"],
                    "sms":{"supported":true,"set":true,"text":"Booked for {{kinName}}.","maxLength":1600},
                    "push":{"supported":true,"set":true,"title":"Booked","body":"Tap.","titleMaxLength":100,"bodyMaxLength":500}}""",
        )
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                KeptWordingDialog(template = kept, templateService = TemplateService(), onDismiss = {})
            }
        }
        waitUntil(timeoutMillis = 5_000) { onAllNodesWithText("Save text message").fetchSemanticsNodes().isNotEmpty() }
        onNodeWithText(EMAIL_DELETED_NOTE).assertExists()
        onNodeWithText(EMAIL_DELETED_PILL).assertExists()
        onNodeWithText("Save push notification").assertExists()
        onNodeWithText("Save template").assertDoesNotExist()
    }
}
