package com.tribetails.auntieos.ui.admin

import androidx.activity.ComponentActivity
import androidx.compose.ui.test.assertTextContains
import androidx.compose.ui.test.junit4.v2.createAndroidComposeRule
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import com.tribetails.auntieos.data.repository.PushChannel
import com.tribetails.auntieos.data.repository.SmsChannel
import com.tribetails.auntieos.data.repository.TemplateChannels
import com.tribetails.auntieos.data.repository.TemplateRepository
import com.tribetails.auntieos.ui.theme.AuntieOSTheme
import org.junit.Assert.assertEquals
import org.junit.Rule
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.annotation.Config

/** #2098: the Bank entry kept for a notification whose email was deleted. */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35], qualifiers = "w400dp-h3000dp")
class KeptWordingScreenUiTest {

    @get:Rule
    val composeRule = createAndroidComposeRule<ComponentActivity>()

    private val kept = TemplateRepository.EmailTemplate(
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

    private val channels = TemplateChannels(
        notificationLabel = "KinCare booking confirmed",
        fields = listOf("kinName"),
        sms = SmsChannel(true, true, "Booked for {{kinName}}.", 1600),
        push = PushChannel(true, true, "Booked", "Tap.", 100, 500),
    )

    @Test
    fun `says the email was deleted and shows the kept text message and push to edit`() {
        var closed = 0
        val asked = mutableListOf<String>()
        composeRule.setContent {
            AuntieOSTheme {
                KeptWordingScreen(
                    template = kept,
                    onDismiss = { closed++ },
                    channelWording = {
                        TemplateChannelWording(
                            templateId = kept.templateId,
                            load = { asked += it; Result.success(channels) },
                            save = { _, _, _ -> Result.success(channels) },
                        )
                    },
                )
            }
        }
        composeRule.waitForIdle()
        composeRule.onNodeWithText(EMAIL_DELETED_NOTE).assertExists()
        composeRule.onNodeWithText(EMAIL_DELETED_PILL).assertExists()
        composeRule.onNodeWithTag(TEXT_FIELD_TAG).assertTextContains("Booked for {{kinName}}.")
        composeRule.onNodeWithTag(PUSH_TITLE_FIELD_TAG).assertTextContains("Booked")
        composeRule.onNodeWithText("Save template").assertDoesNotExist()
        assertEquals(listOf("kincare.booking.confirm"), asked)
        composeRule.onNodeWithText("Back to Template bank").performClick()
        assertEquals(1, closed)
    }
}
