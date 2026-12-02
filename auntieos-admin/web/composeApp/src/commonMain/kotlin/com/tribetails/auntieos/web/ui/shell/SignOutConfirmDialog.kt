package com.tribetails.auntieos.web.ui.shell

import androidx.compose.runtime.Composable
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton

internal const val SIGN_OUT_CONFIRM_TITLE = "Sign out of AuntieOS?"
internal const val SIGN_OUT_CONFIRM_LABEL = "Yes, sign out"

/**
 * #2132: asked before a press of Sign out ends the session, the same question
 * admin web, admin Android and the portal ask. A stray click used to sign the
 * operator out at once and lose anything unsaved. The scrim and Cancel keep
 * the session.
 */
@Composable
internal fun SignOutConfirmDialog(visible: Boolean, onCancel: () -> Unit, onConfirm: () -> Unit) {
    AuntieDialog(
        visible = visible,
        title = SIGN_OUT_CONFIRM_TITLE,
        onDismiss = onCancel,
        maxWidth = 420.dp,
        footer = {
            GhostButton(label = "Cancel", onClick = onCancel, modifier = Modifier.weight(1f))
            PrimaryButton(label = SIGN_OUT_CONFIRM_LABEL, onClick = onConfirm, modifier = Modifier.weight(1f))
        },
    ) {}
}
