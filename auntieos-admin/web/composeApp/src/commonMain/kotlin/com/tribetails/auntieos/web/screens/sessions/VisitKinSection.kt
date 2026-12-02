package com.tribetails.auntieos.web.screens.sessions

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.HouseholdKinRoster
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.savedVisitKinChoice
import com.tribetails.auntieos.web.data.toggleVisitKin
import com.tribetails.auntieos.web.data.visitKinChanged
import com.tribetails.auntieos.web.data.visitKinRows
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieCheckbox
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import kotlinx.coroutines.launch

/** Said under the picker when nothing is ticked. Same words as admin web and Android. */
internal const val VISIT_KIN_NONE_TICKED =
    "Nothing ticked means the whole household: a KinCare covers every Kin in the home unless the booking was narrowed."

internal const val VISIT_KIN_SAVE_FAILED = "Couldn't save the Kin on this visit. Try again."

/**
 * #2351: "Kin on this visit", the visit's own Kin picker, as on admin web's
 * visit detail and admin Android. Drawn only when the server says Kin can be
 * chosen (the "Choose Kin for a visit" feature flag) and the household has
 * Kin in care; with the flag off, or while the roster cannot be read, nothing
 * is offered and the visit keeps every Kin.
 *
 * A Kin already on the visit that is no longer in care is listed after the
 * Kin in care, ticked, and a save keeps it unless it is unticked. The save
 * sends `kinIds` alone ([save]); the server names them in the same write, and
 * the visit's live read shows the change.
 */
@Composable
internal fun VisitKinSection(
    sessionId: String,
    kinfolkId: String,
    storedIds: List<String>,
    kinNameFor: (String) -> String?,
    loadRoster: suspend (String) -> WriteResult<HouseholdKinRoster>,
    save: suspend (sessionId: String, kinIds: List<String>) -> WriteResult<Unit>,
    onSaved: () -> Unit = {},
) {
    var roster by remember(sessionId, kinfolkId) { mutableStateOf<HouseholdKinRoster?>(null) }
    LaunchedEffect(sessionId, kinfolkId) {
        if (kinfolkId.isNotBlank()) (loadRoster(kinfolkId) as? WriteResult.Ok)?.let { roster = it.value }
    }
    val r = roster ?: return
    if (!r.chooseKin || r.kin.isEmpty()) return

    val rows = remember(r, storedIds) { visitKinRows(storedIds, r.kin, kinNameFor) }
    val saved = remember(r, storedIds) { savedVisitKinChoice(storedIds, r.kin, rows) }
    var selected by remember(saved) { mutableStateOf(saved) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()
    val c = AuntieTheme.colors

    DenPanel(title = "Kin on this visit", modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
            rows.forEach { row ->
                AuntieCheckbox(
                    checked = row.id in selected,
                    onCheckedChange = { selected = toggleVisitKin(selected, row.id) },
                    label = row.label,
                    enabled = !saving,
                )
            }
            if (selected.isEmpty()) {
                Text(VISIT_KIN_NONE_TICKED, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            error?.let { Text(it, style = AuntieTheme.typography.bodySmall, color = c.error) }
            PrimaryButton(
                label = if (saving) "Saving…" else "Save Kin",
                loading = saving,
                enabled = !saving && visitKinChanged(selected, saved),
                onClick = {
                    scope.launch {
                        saving = true
                        error = null
                        when (save(sessionId, selected)) {
                            is WriteResult.Ok -> onSaved()
                            is WriteResult.Err -> error = VISIT_KIN_SAVE_FAILED
                        }
                        saving = false
                    }
                },
            )
        }
    }
    Spacer(Modifier.height(18.dp))
}
