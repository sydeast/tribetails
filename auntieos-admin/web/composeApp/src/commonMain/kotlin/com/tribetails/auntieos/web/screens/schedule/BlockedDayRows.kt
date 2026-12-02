package com.tribetails.auntieos.web.screens.schedule

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.BookingTimeSlot
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.observability.rememberReportingScope
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.GhostButton
import kotlinx.coroutines.launch

/**
 * #2025: the `source` a row must carry (or lack) for Edit and Unblock to be
 * offered. A Google Calendar mirror comes back on the next sync, so the server
 * refuses to change or delete one, and the row says where it came from instead.
 * A row with no source predates the field and is a manual block. Same rule as
 * admin web's `isOperatorBlock`.
 */
internal fun isOperatorBlock(source: String): Boolean =
    source.isBlank() || source == "INTERNAL_MANUAL"

/** #2025: "14:00 to 14:30", the window as the day panel writes it. */
internal fun blockedWindowLabel(slot: BookingTimeSlot): String =
    listOf(slot.startTime, slot.endTime).filter { it.isNotBlank() }.joinToString(" to ")

/**
 * #2025: the selected day's blocked times, under its visits. The desktop
 * console drew blocks only on the grid, so it had no place to take one off or
 * change it. Unblock asks first, as on web and Android; Edit opens the Block
 * time form on the block itself.
 */
@Composable
internal fun BlockedDayRows(
    client: FirestoreClient,
    slots: List<BookingTimeSlot>,
    onEdit: (BookingTimeSlot) -> Unit,
) {
    if (slots.isEmpty()) return
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()
    var asking by remember { mutableStateOf<String?>(null) }
    var removing by remember { mutableStateOf<String?>(null) }
    var error by remember { mutableStateOf<String?>(null) }

    Column(modifier = Modifier.padding(top = 12.dp), verticalArrangement = Arrangement.spacedBy(8.dp)) {
        error?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't remove that block") {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        slots.sortedBy { it.startTime }.forEach { slot ->
            Row(
                modifier = Modifier
                    .fillMaxWidth()
                    .clip(RoundedCornerShape(18.dp))
                    .background(c.surfaceGlass)
                    .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(18.dp))
                    .padding(12.dp),
                horizontalArrangement = Arrangement.spacedBy(12.dp),
                verticalAlignment = Alignment.CenterVertically,
            ) {
                Text(blockedWindowLabel(slot), style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
                Text(
                    busySlotName(slot),
                    style = AuntieTheme.typography.bodyMedium,
                    color = c.textPrimary,
                    modifier = Modifier.weight(1f),
                )
                Text("BLOCKED", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                when {
                    !isOperatorBlock(slot.source) ->
                        Text("From Google Calendar", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                    asking == slot._id || removing == slot._id -> {
                        Text("Unblock this time?", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                        GhostButton(label = "Keep it", onClick = { asking = null }, enabled = removing == null)
                        GhostButton(
                            label = if (removing == slot._id) "Removing…" else "Yes, unblock",
                            enabled = removing == null,
                            onClick = {
                                asking = null
                                removing = slot._id
                                error = null
                                scope.launch {
                                    // The busy-slots stream drops the row once the delete lands.
                                    when (val r = client.deleteBlockedTimeSlot(slot._id)) {
                                        is WriteResult.Ok -> removing = null
                                        is WriteResult.Err -> { error = r.message; removing = null }
                                    }
                                }
                            },
                        )
                    }
                    else -> {
                        GhostButton(label = "Edit", onClick = { onEdit(slot) }, enabled = removing == null)
                        GhostButton(label = "Unblock", onClick = { asking = slot._id }, enabled = removing == null)
                    }
                }
            }
        }
    }
}
