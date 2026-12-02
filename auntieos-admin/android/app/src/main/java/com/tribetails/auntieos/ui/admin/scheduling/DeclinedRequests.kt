package com.tribetails.auntieos.ui.admin.scheduling

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableIntStateOf
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.data.contracts.ListDeclinedBookingRequestsResultVisit
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieStatusPill
import com.tribetails.auntieos.ui.components.AuntieStatusTone
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.components.GlassSurface
import com.tribetails.auntieos.ui.theme.AuntieTheme
import java.time.Instant
import java.time.LocalDate
import java.time.ZoneId
import java.time.format.DateTimeFormatter
import java.util.Locale

/**
 * #2031: the requests the office declined, under History on Bookings.
 *
 * A request declined before it was approved has no visit record, so the
 * History built from visit records cannot hold it. `listDeclinedBookingRequests`
 * reads the household's own copy of each visit, where the decline and the note
 * sent with it are kept. Same panel as admin web and the desktop console.
 */

private val DAY = DateTimeFormatter.ofPattern("MMM d, yyyy", Locale.US)
private val WHEN = DateTimeFormatter.ofPattern("MMM d, yyyy HH:mm", Locale.US)

/** "Nov 19, 2026 09:00", "Nov 26, 2026, Midday (11 AM to 3 PM)", "Nov 26, 2026", or "No date on the request". */
internal fun declinedAskedLabel(v: ListDeclinedBookingRequestsResultVisit, zone: ZoneId): String {
    val day: String? = v.requestedDate?.let { runCatching { LocalDate.parse(it).format(DAY) }.getOrNull() }
        ?: v.startTimeMs?.let { Instant.ofEpochMilli(it).atZone(zone).format(DAY) }
    val block = v.timeBlockLabel?.takeIf { it.isNotBlank() }
    if (block != null) return if (day != null) "$day, $block" else block
    v.startTimeMs?.let { return Instant.ofEpochMilli(it).atZone(zone).format(WHEN) }
    return day ?: "No date on the request"
}

/** "Declined Nov 10, 2026 12:00", or null when the time is not known. */
internal fun declinedAtLabel(v: ListDeclinedBookingRequestsResultVisit, zone: ZoneId): String? =
    v.declinedAtMs?.let { "Declined ${Instant.ofEpochMilli(it).atZone(zone).format(WHEN)}" }

internal fun declinedNoteLine(v: ListDeclinedBookingRequestsResultVisit): String =
    v.declineNote?.trim()?.takeIf { it.isNotEmpty() }?.let { "Note sent: $it" } ?: "No note was sent."

private sealed interface DeclinedState {
    data object Loading : DeclinedState
    data class Failed(val message: String) : DeclinedState
    data class Ready(val visits: List<ListDeclinedBookingRequestsResultVisit>) : DeclinedState
}

@Composable
internal fun DeclinedRequestsSection(
    zone: ZoneId,
    refreshKey: Any?,
    load: suspend () -> Result<List<ListDeclinedBookingRequestsResultVisit>>,
) {
    val c = AuntieTheme.colors
    var attempt by remember { mutableIntStateOf(0) }
    var state by remember { mutableStateOf<DeclinedState>(DeclinedState.Loading) }
    LaunchedEffect(refreshKey, attempt) {
        state = DeclinedState.Loading
        state = load().fold(
            onSuccess = { DeclinedState.Ready(it) },
            onFailure = { DeclinedState.Failed(it.message?.takeIf { m -> m.isNotBlank() } ?: "Something went wrong.") },
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
        Text("Declined requests", style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
        when (val s = state) {
            DeclinedState.Loading -> EmptyHint("Loading the declined requests…")
            is DeclinedState.Failed -> AuntieBanner(
                tone = AuntieBannerTone.Error,
                title = "Could not load the declined requests",
                trailing = { GhostButton(label = "Try again", onClick = { attempt++ }) },
            ) { Text(s.message, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            is DeclinedState.Ready ->
                if (s.visits.isEmpty()) {
                    EmptyHint("No declined requests.")
                } else {
                    s.visits.forEach { v ->
                        GlassSurface(cornerRadius = 18.dp, modifier = Modifier.fillMaxWidth()) {
                            Column(
                                modifier = Modifier.padding(14.dp),
                                verticalArrangement = Arrangement.spacedBy(4.dp),
                            ) {
                                Row(
                                    verticalAlignment = Alignment.CenterVertically,
                                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                                ) {
                                    Text(
                                        text = v.kinfolkName?.takeIf { it.isNotBlank() } ?: "Unnamed Kinfolk",
                                        style = AuntieTheme.typography.titleSmall,
                                        color = c.textPrimary,
                                        modifier = Modifier.weight(1f),
                                    )
                                    AuntieStatusPill(label = "DECLINED", tone = AuntieStatusTone.Muted, mono = true)
                                }
                                Text(
                                    text = listOfNotNull(v.serviceType?.takeIf { it.isNotBlank() }, declinedAskedLabel(v, zone)).joinToString(" · "),
                                    style = AuntieTheme.typography.bodySmall,
                                    color = c.textDim,
                                )
                                declinedAtLabel(v, zone)?.let {
                                    Text(it, style = AuntieTheme.typography.labelSmall, color = c.textDim)
                                }
                                Text(declinedNoteLine(v), style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            }
                        }
                    }
                }
        }
    }
}
