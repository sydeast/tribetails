package com.tribetails.auntieos.ui.admin.scheduling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Row
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.data.model.BookingTimeSlot
import com.tribetails.auntieos.data.model.TimeSlotSource
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.theme.AuntieTheme

/**
 * #2025: what a blocked time is called on the Schedule: the reason typed for
 * it ("Vet appointment"), or "Busy" when none was. A Google Calendar mirror is
 * always "Busy": the importer stores only a placeholder in its notes. Same rule
 * as admin web's `busySlotName` and the desktop console's.
 */
internal fun busySlotName(slot: BookingTimeSlot): String {
    val reason = slot.notes.trim()
    return if (reason.isNotEmpty() && slot.source != TimeSlotSource.GOOGLE_BUSY_IMPORT) reason else "Busy"
}

/** #2025: the month cell's line for its blocks: the one block's name, or "Busy ×N". */
internal fun monthBusyLine(slots: List<BookingTimeSlot>): String =
    if (slots.size == 1) busySlotName(slots[0]) else "Busy ×${slots.size}"

/** #2025: the words on the block form, making a block or changing one. */
internal data class BlockFormLabels(
    val action: String,
    val busy: String,
    val errorTitle: String,
    val override: String,
)

internal fun blockFormLabels(editing: Boolean): BlockFormLabels =
    if (editing) {
        BlockFormLabels("Save changes", "Saving…", "Couldn’t save the change", "Save anyway")
    } else {
        BlockFormLabels("Block Time", "Blocking…", "Couldn’t block the time", "Block anyway")
    }

/**
 * #2025: Unblock asks first. It used to remove the block on the first press,
 * with no way back. The question sits on the row itself.
 */
@Composable
internal fun UnblockControl(enabled: Boolean, onUnblock: () -> Unit) {
    var asking by remember { mutableStateOf(false) }
    if (!asking) {
        GhostButton(label = "Unblock", onClick = { asking = true }, enabled = enabled)
        return
    }
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
        Text("Unblock this time?", style = AuntieTheme.typography.labelSmall, color = AuntieTheme.colors.textDim)
        GhostButton(label = "Keep it", onClick = { asking = false })
        GhostButton(
            label = "Yes, unblock",
            onClick = {
                asking = false
                onUnblock()
            },
            enabled = enabled,
        )
    }
}
