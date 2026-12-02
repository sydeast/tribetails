package com.tribetails.auntieos.web.screens.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.ExpirationItem
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.data.SupplyItem
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.observability.rememberReportingScope
import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieDatePickerDialog
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.AuntieSelectField
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import kotlinx.coroutines.launch
import kotlinx.datetime.LocalDate

/**
 * #2285: the Supplies card's add/edit form. Every stored field is here: name,
 * unit, on-hand count and reorder level. The owner and an Auntie both use it
 * (ruling 2026-11-14, #2208). A supply carries no money field. [save] is the
 * upsertSupply call; a failed save keeps the form open with the server's words.
 * Mirrors web SupplyDialog and Android SupplyEditorDialog.
 */
@Composable
internal fun SupplyEditorDialog(
    editing: SupplyItem?,
    onDismiss: () -> Unit,
    save: suspend (name: String, unit: String, onHand: Int, par: Int) -> WriteResult<String>,
    onSaved: () -> Unit,
) {
    val scope = rememberReportingScope("supplyEditor")
    var name by remember(editing) { mutableStateOf(editing?.name.orEmpty()) }
    var unit by remember(editing) { mutableStateOf(editing?.unit.orEmpty()) }
    var onHand by remember(editing) { mutableStateOf(editing?.onHand?.toString().orEmpty()) }
    var par by remember(editing) { mutableStateOf(editing?.par?.toString().orEmpty()) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val onHandN = supplyCountOrNull(onHand)
    val parN = supplyCountOrNull(par)
    val countError = (onHand.isNotBlank() && onHandN == null) || (par.isNotBlank() && parN == null)
    val canSave = name.isNotBlank() && name.trim().length <= 200 &&
        unit.isNotBlank() && unit.trim().length <= 40 &&
        onHandN != null && parN != null && !saving
    val c = AuntieTheme.colors

    fun submit() {
        if (!canSave || onHandN == null || parN == null) return
        saving = true
        error = null
        scope.launch {
            when (val r = save(name.trim(), unit.trim(), onHandN, parN)) {
                is WriteResult.Ok -> { saving = false; onSaved() }
                is WriteResult.Err -> { saving = false; error = r.message }
            }
        }
    }

    AuntieDialog(
        visible = true,
        title = if (editing == null) "Add supply" else "Edit supply",
        onDismiss = { if (!saving) onDismiss() },
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", onClick = onDismiss, enabled = !saving)
            PrimaryButton(
                label = if (saving) "Saving…" else if (editing == null) "Add supply" else "Save changes",
                onClick = { submit() },
                enabled = canSave,
                loading = saving,
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            BottomBorderField(value = name, onValueChange = { name = it.take(200) }, label = "Name", required = true, enabled = !saving)
            BottomBorderField(
                value = unit,
                onValueChange = { unit = it.take(40) },
                label = "Unit",
                placeholder = "rolls, bags, boxes",
                required = true,
                enabled = !saving,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                BottomBorderField(
                    value = onHand,
                    onValueChange = { onHand = it.take(7) },
                    label = "On hand",
                    keyboardType = KeyboardType.Number,
                    isError = onHand.isNotBlank() && onHandN == null,
                    enabled = !saving,
                    modifier = Modifier.weight(1f),
                )
                BottomBorderField(
                    value = par,
                    onValueChange = { par = it.take(7) },
                    label = "Reorder level",
                    keyboardType = KeyboardType.Number,
                    isError = par.isNotBlank() && parN == null,
                    enabled = !saving,
                    modifier = Modifier.weight(1f),
                )
            }
            if (countError) {
                Text("Counts are whole numbers from 0 up.", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
            error?.let {
                Text("Couldn't save the supply: $it", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
        }
    }
}

/**
 * #2285: the Expiration card's add/edit form. Every stored field is here: what
 * expires, kind, date and household. "No household" takes a household off a
 * row: the save always sends it, "" for none. [households] is the console's
 * live kinfolk list (null while it loads). Mirrors web ExpirationDialog.
 */
@Composable
internal fun ExpirationEditorDialog(
    editing: ExpirationItem?,
    households: List<Kinfolk>?,
    householdsFailed: Boolean,
    today: LocalDate,
    onDismiss: () -> Unit,
    save: suspend (label: String, dateIso: String, kind: String, kinfolkId: String) -> WriteResult<String>,
    onSaved: () -> Unit,
) {
    val scope = rememberReportingScope("expirationEditor")
    var label by remember(editing) { mutableStateOf(editing?.label.orEmpty()) }
    var kind by remember(editing) { mutableStateOf(editing?.kind?.takeIf { it in EXPIRATION_KINDS } ?: "other") }
    var dateIso by remember(editing) {
        mutableStateOf(editing?.dateIso?.takeIf { d -> runCatchingCancellable { LocalDate.parse(d) }.isSuccess }.orEmpty())
    }
    var kinfolkId by remember(editing) { mutableStateOf(editing?.kinfolkId.orEmpty()) }
    var picking by remember { mutableStateOf(false) }
    var saving by remember { mutableStateOf(false) }
    var error by remember { mutableStateOf<String?>(null) }
    val choices = householdChoices(households, householdsFailed, editing?.kinfolkId.orEmpty())
    val canSave = label.isNotBlank() && label.trim().length <= 200 && dateIso.isNotBlank() && !saving
    val c = AuntieTheme.colors

    fun submit() {
        if (!canSave) return
        saving = true
        error = null
        scope.launch {
            when (val r = save(label.trim(), dateIso, kind, kinfolkId)) {
                is WriteResult.Ok -> { saving = false; onSaved() }
                is WriteResult.Err -> { saving = false; error = r.message }
            }
        }
    }

    AuntieDatePickerDialog(
        visible = picking,
        selectedDate = dateIso.takeIf { it.isNotBlank() }?.let { runCatchingCancellable { LocalDate.parse(it) }.getOrNull() },
        today = today,
        onPick = { picked ->
            dateIso = picked.toString()
            picking = false
        },
        onDismiss = { picking = false },
    )

    AuntieDialog(
        visible = !picking,
        title = if (editing == null) "Add expiration" else "Edit expiration",
        onDismiss = { if (!saving) onDismiss() },
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", onClick = onDismiss, enabled = !saving)
            PrimaryButton(
                label = if (saving) "Saving…" else if (editing == null) "Add expiration" else "Save changes",
                onClick = { submit() },
                enabled = canSave,
                loading = saving,
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            BottomBorderField(
                value = label,
                onValueChange = { label = it.take(200) },
                label = "What expires",
                placeholder = "Side gate code",
                required = true,
                enabled = !saving,
            )
            AuntieSelectField(
                label = "Kind",
                options = EXPIRATION_KINDS,
                selected = kind,
                onSelect = { kind = it },
                optionLabel = ::expirationKindLabel,
                enabled = !saving,
            )
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Expires on", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                GhostButton(label = dateIso.ifBlank { "Pick a date" }, onClick = { picking = true }, enabled = !saving)
            }
            AuntieSelectField(
                label = "Household",
                options = choices,
                selected = choices.firstOrNull { it.id == kinfolkId } ?: choices.first(),
                onSelect = { kinfolkId = it.id },
                optionLabel = { it.label },
                enabled = !saving,
            )
            if (householdsFailed) {
                Text(
                    "Couldn't load the households. The household stays as it is.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.error,
                )
            }
            error?.let {
                Text("Couldn't save the expiration: $it", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
        }
    }
}
