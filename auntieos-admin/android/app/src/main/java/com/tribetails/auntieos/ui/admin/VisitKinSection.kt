package com.tribetails.auntieos.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.selection.toggleable
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.semantics.Role
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.domain.HouseholdKinRoster
import com.tribetails.auntieos.domain.savedVisitKinChoice
import com.tribetails.auntieos.domain.toggleVisitKin
import com.tribetails.auntieos.domain.visitKinChanged
import com.tribetails.auntieos.domain.visitKinRows
import com.tribetails.auntieos.ui.components.AuntieCheckbox
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.theme.AuntieTheme
import kotlinx.coroutines.launch

/** Said under the picker when nothing is ticked. Same words as admin web. */
internal const val VISIT_KIN_NONE_TICKED =
    "Nothing ticked means the whole household: a KinCare covers every Kin in the home unless the booking was narrowed."

internal const val VISIT_KIN_SAVE_FAILED = "Couldn't save the Kin on this visit. Try again."

/**
 * #2351: "Kin on this visit", the visit's own Kin picker, as on admin web's
 * visit detail and the desktop console. Drawn only when the server says Kin
 * can be chosen (the "Choose Kin for a visit" feature flag) and the household
 * has Kin in care; with the flag off, or while the roster cannot be read,
 * nothing is offered and the visit keeps every Kin.
 *
 * A Kin already on the visit that is no longer in care is listed after the
 * Kin in care, ticked, and a save keeps it unless it is unticked. The save
 * sends `kinIds` alone ([save]); the server names them in the same write.
 */
@Composable
internal fun VisitKinSection(
    sessionId: String,
    kinfolkId: String,
    storedIds: List<String>,
    kinNameFor: (String) -> String?,
    loadRoster: suspend (String) -> Result<HouseholdKinRoster>,
    save: suspend (sessionId: String, kinIds: List<String>) -> Result<Unit>,
    onSaved: () -> Unit,
) {
    var roster by remember(sessionId, kinfolkId) { mutableStateOf<HouseholdKinRoster?>(null) }
    LaunchedEffect(sessionId, kinfolkId) {
        if (kinfolkId.isNotBlank()) loadRoster(kinfolkId).onSuccess { roster = it }
    }
    val r = roster ?: return
    if (!r.chooseKin || r.kin.isEmpty()) return

    val rows = remember(r, storedIds) { visitKinRows(storedIds, r.kin, kinNameFor) }
    val saved = remember(r, storedIds) { savedVisitKinChoice(storedIds, r.kin, rows) }
    var selected by remember(saved) { mutableStateOf(saved) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val scope = rememberCoroutineScope()

    DenPanel(title = "Kin on this visit", modifier = Modifier.fillMaxWidth()) {
        Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
            rows.forEach { row ->
                val checked = row.id in selected
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    modifier = Modifier.toggleable(
                        value = checked,
                        enabled = !saving,
                        role = Role.Checkbox,
                        onValueChange = { selected = toggleVisitKin(selected, row.id) },
                    ),
                ) {
                    AuntieCheckbox(
                        checked = checked,
                        onCheckedChange = { selected = toggleVisitKin(selected, row.id) },
                        enabled = !saving,
                    )
                    Spacer(Modifier.width(10.dp))
                    Text(row.label, style = AuntieTheme.typography.bodyMedium, color = AuntieTheme.colors.textPrimary)
                }
            }
            if (selected.isEmpty()) EmptyHint(VISIT_KIN_NONE_TICKED)
            error?.let { EmptyHint(it, error = true) }
            PrimaryButton(
                label = if (saving) "Saving…" else "Save Kin",
                loading = saving,
                enabled = !saving && visitKinChanged(selected, saved),
                onClick = {
                    scope.launch {
                        saving = true
                        error = null
                        save(sessionId, selected)
                            .onSuccess { onSaved() }
                            .onFailure { error = VISIT_KIN_SAVE_FAILED }
                        saving = false
                    }
                },
            )
        }
    }
}
