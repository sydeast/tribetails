package com.tribetails.auntieos.ui.home

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.DatePicker
import androidx.compose.material3.DatePickerDialog
import androidx.compose.material3.ExperimentalMaterial3Api
import androidx.compose.material3.Text
import androidx.compose.material3.rememberDatePickerState
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.saveable.rememberSaveable
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.ui.components.AuntieDialog
import com.tribetails.auntieos.ui.components.AuntieSelectField
import com.tribetails.auntieos.ui.components.AuntieTextBtn
import com.tribetails.auntieos.ui.components.BottomBorderField
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.PrimaryButton
import com.tribetails.auntieos.ui.theme.AuntieTheme
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneOffset

/**
 * #2285: the Supplies card's add/edit form. Every stored field is here: name,
 * unit, on-hand count and reorder level. The owner and an Auntie both use it
 * (ruling 2026-11-14, #2208). A supply carries no money field. Mirrors web
 * SupplyDialog.
 */
@Composable
internal fun SupplyEditorDialog(
    editor: SupplyEditor,
    onDismiss: () -> Unit,
    onSave: (name: String, unit: String, onHand: Int, par: Int) -> Unit,
) {
    val row = editor.editing
    val key = row?.id ?: "new"
    var name by rememberSaveable(key) { mutableStateOf(row?.name.orEmpty()) }
    var unit by rememberSaveable(key) { mutableStateOf(row?.unit.orEmpty()) }
    var onHand by rememberSaveable(key) { mutableStateOf(row?.onHand?.toString().orEmpty()) }
    var par by rememberSaveable(key) { mutableStateOf(row?.par?.toString().orEmpty()) }
    val onHandN = supplyCountOrNull(onHand)
    val parN = supplyCountOrNull(par)
    val countError = (onHand.isNotBlank() && onHandN == null) || (par.isNotBlank() && parN == null)
    val canSave = name.isNotBlank() && name.trim().length <= 200 &&
        unit.isNotBlank() && unit.trim().length <= 40 &&
        onHandN != null && parN != null && !editor.saving
    val c = AuntieTheme.colors

    AuntieDialog(
        visible = true,
        title = if (row == null) "Add supply" else "Edit supply",
        onDismiss = onDismiss,
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", onClick = onDismiss, enabled = !editor.saving)
            PrimaryButton(
                label = if (editor.saving) "Saving…" else if (row == null) "Add supply" else "Save changes",
                onClick = { if (canSave) onSave(name, unit, onHandN, parN) },
                enabled = canSave,
                loading = editor.saving,
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            BottomBorderField(value = name, onValueChange = { name = it.take(200) }, label = "Name", required = true, enabled = !editor.saving)
            BottomBorderField(
                value = unit,
                onValueChange = { unit = it.take(40) },
                label = "Unit",
                placeholder = "rolls, bags, boxes",
                required = true,
                enabled = !editor.saving,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(12.dp), modifier = Modifier.fillMaxWidth()) {
                BottomBorderField(
                    value = onHand,
                    onValueChange = { onHand = it.take(7) },
                    label = "On hand",
                    keyboardType = KeyboardType.Number,
                    isError = onHand.isNotBlank() && onHandN == null,
                    enabled = !editor.saving,
                    modifier = Modifier.weight(1f),
                )
                BottomBorderField(
                    value = par,
                    onValueChange = { par = it.take(7) },
                    label = "Reorder level",
                    keyboardType = KeyboardType.Number,
                    isError = par.isNotBlank() && parN == null,
                    enabled = !editor.saving,
                    modifier = Modifier.weight(1f),
                )
            }
            if (countError) {
                Text("Counts are whole numbers from 0 up.", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
            editor.error?.let {
                Text("Couldn't save the supply: $it", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
        }
    }
}

/** One choice in the expiration form's household picker; id "" is "No household". */
internal data class HouseholdChoice(val id: String, val label: String)

/**
 * #2285: the households the expiration form offers. Archived households are not
 * offered, but the one the row already belongs to always stays, named when the
 * list has it, so an edit never drops it silently. Sorted by surname. Mirrors web
 * ExpirationDialog.
 */
internal fun householdChoices(households: Result<List<Kinfolk>>?, storedId: String): List<HouseholdChoice> {
    val none = HouseholdChoice("", "No household")
    val list = households?.getOrNull()
    if (list == null) {
        return if (storedId.isBlank()) listOf(none)
        else listOf(none, HouseholdChoice(storedId, if (households == null) "Loading households…" else "Current household"))
    }
    val shown = list.filter { it.status != "archived" || it.id == storedId }
        .sortedWith(compareBy({ it.lastName.lowercase() }, { it.firstName.lowercase() }, { it.id }))
        .map { HouseholdChoice(it.id, "${it.firstName} ${it.lastName}".trim().ifBlank { "Unnamed Kinfolk" }) }
    val missing = storedId.isNotBlank() && shown.none { it.id == storedId }
    return listOf(none) + (if (missing) listOf(HouseholdChoice(storedId, "A household no longer listed")) else emptyList()) + shown
}

/**
 * #2285: the Expiration card's add/edit form. Every stored field is here: what
 * expires, kind, date and household. "No household" takes a household off a
 * row: the save always sends it, "" for none. Mirrors web ExpirationDialog.
 */
@OptIn(ExperimentalMaterial3Api::class)
@Composable
internal fun ExpirationEditorDialog(
    editor: ExpirationEditor,
    households: Result<List<Kinfolk>>?,
    onDismiss: () -> Unit,
    onSave: (label: String, dateIso: String, kind: String, kinfolkId: String) -> Unit,
) {
    val row = editor.editing
    val key = row?.id ?: "new"
    var label by rememberSaveable(key) { mutableStateOf(row?.label.orEmpty()) }
    var kind by rememberSaveable(key) { mutableStateOf(row?.kind?.takeIf { it in EXPIRATION_KINDS } ?: "other") }
    var dateIso by rememberSaveable(key) {
        mutableStateOf(row?.dateIso?.takeIf { runCatching { LocalDate.parse(it) }.isSuccess }.orEmpty())
    }
    var kinfolkId by rememberSaveable(key) { mutableStateOf(row?.kinfolkId.orEmpty()) }
    var picking by remember { mutableStateOf(false) }
    val choices = householdChoices(households, row?.kinfolkId.orEmpty())
    val canSave = label.isNotBlank() && label.trim().length <= 200 && dateIso.isNotBlank() && !editor.saving
    val c = AuntieTheme.colors

    if (picking) {
        val initial = runCatching { LocalDate.parse(dateIso) }.getOrNull() ?: LocalDate.now()
        val pickerState = rememberDatePickerState(
            initialSelectedDateMillis = initial.atStartOfDay(ZoneOffset.UTC).toInstant().toEpochMilli(),
        )
        DatePickerDialog(
            onDismissRequest = { picking = false },
            confirmButton = {
                AuntieTextBtn(onClick = {
                    pickerState.selectedDateMillis?.let { ms ->
                        dateIso = Instant.ofEpochMilli(ms).atZone(ZoneOffset.UTC).toLocalDate().toString()
                    }
                    picking = false
                }) { Text("OK") }
            },
            dismissButton = { AuntieTextBtn(onClick = { picking = false }) { Text("Cancel") } },
        ) { DatePicker(state = pickerState) }
    }

    // The form steps aside while the date picker is up, so the picker is never under it.
    AuntieDialog(
        visible = !picking,
        title = if (row == null) "Add expiration" else "Edit expiration",
        onDismiss = onDismiss,
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", onClick = onDismiss, enabled = !editor.saving)
            PrimaryButton(
                label = if (editor.saving) "Saving…" else if (row == null) "Add expiration" else "Save changes",
                onClick = { if (canSave) onSave(label, dateIso, kind, kinfolkId) },
                enabled = canSave,
                loading = editor.saving,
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
                enabled = !editor.saving,
            )
            AuntieSelectField(
                label = "Kind",
                options = EXPIRATION_KINDS,
                selected = kind,
                onSelect = { kind = it },
                optionLabel = ::expirationKindLabel,
                enabled = !editor.saving,
            )
            Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                Text("Expires on", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                GhostButton(
                    label = dateIso.ifBlank { "Pick a date" },
                    onClick = { picking = true },
                    enabled = !editor.saving,
                )
            }
            AuntieSelectField(
                label = "Household",
                options = choices,
                selected = choices.firstOrNull { it.id == kinfolkId } ?: choices.first(),
                onSelect = { kinfolkId = it.id },
                optionLabel = { it.label },
                enabled = !editor.saving,
            )
            if (households?.isFailure == true) {
                Text(
                    "Couldn't load the households. The household stays as it is.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.error,
                )
            }
            editor.error?.let {
                Text("Couldn't save the expiration: $it", style = AuntieTheme.typography.bodySmall, color = c.error)
            }
        }
    }
}
