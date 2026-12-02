package com.tribetails.auntieos.ui.admin

import androidx.activity.compose.BackHandler
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.semantics.heading
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.data.repository.TemplateRepository
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.theme.AuntieTheme

/** What the Bank and this screen say about a notification whose email was deleted. Same words on web and desktop. */
internal const val EMAIL_DELETED_NOTE =
    "The email for this notification was deleted. Its text message and push notification are still sent, and can be changed here."
internal const val EMAIL_DELETED_PILL = "Email deleted"
internal const val EMAIL_DELETED_SUBJECT_LINE = "Text message and push notification only"
internal const val KEPT_WORDING_TAG = "kept-wording"

/**
 * #2098 (operator ruling 2026-12-01, option keep): the Template Bank entry for a
 * notification whose email template was deleted. Only the email went; the
 * text message and push wording are kept and still sent, so this screen shows
 * those two with the template editor's own [TemplateChannelWording] and no
 * email form.
 */
@Composable
internal fun KeptWordingScreen(
    template: TemplateRepository.EmailTemplate,
    onDismiss: () -> Unit,
    channelWording: @Composable () -> Unit,
) {
    BackHandler(onBack = onDismiss)
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier
            .fillMaxSize()
            .verticalScroll(rememberScrollState())
            .padding(16.dp)
            .testTag(KEPT_WORDING_TAG),
        verticalArrangement = Arrangement.spacedBy(16.dp),
    ) {
        GhostButton(label = "Back to Template bank", onClick = onDismiss)
        Text(
            template.title,
            style = AuntieTheme.typography.headlineSmall,
            color = c.textPrimary,
            modifier = Modifier.semantics { heading() },
        )
        AuntieStatusPill(label = EMAIL_DELETED_PILL, tone = AuntieStatusTone.Warning, compact = true)
        Text(EMAIL_DELETED_NOTE, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
        Column(Modifier.fillMaxWidth()) { channelWording() }
    }
}
