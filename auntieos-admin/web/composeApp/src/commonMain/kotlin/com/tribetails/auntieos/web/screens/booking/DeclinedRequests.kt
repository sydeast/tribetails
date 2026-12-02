@file:OptIn(kotlin.time.ExperimentalTime::class)

package com.tribetails.auntieos.web.screens.booking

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
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.ui.AdminTime
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.EmptyHint
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.GlassSurface
import com.tribetails.auntieos.web.theme.AuntieTheme
import kotlin.time.Instant
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.longOrNull

/**
 * #2031: the requests the office declined, under History on Bookings.
 *
 * A request declined before it was approved has no visit record, so the
 * History built from `kin_care_sessions` cannot hold it. The
 * `listDeclinedBookingRequests` callable reads the household's own copy of
 * each visit, where the decline and the note sent with it are kept. Same
 * panel as admin web and admin Android.
 */
data class DeclinedRequestRow(
    val kinfolkId: String,
    val batchId: String,
    val visitId: String,
    val kinfolkName: String?,
    val serviceType: String?,
    val startTimeMs: Long?,
    val requestedDate: String?,
    val timeBlockLabel: String?,
    val declinedAtMs: Long?,
    val declineNote: String?,
)

private val declinedJson = Json { ignoreUnknownKeys = true }

private fun JsonObject.text(key: String): String? =
    this[key]?.let { runCatching { it.jsonPrimitive.contentOrNull }.getOrNull() }?.takeIf { it.isNotBlank() }

private fun JsonObject.millis(key: String): Long? =
    this[key]?.let { runCatching { it.jsonPrimitive.longOrNull }.getOrNull() }

/** The callable's answer as rows; a row missing its ids is dropped. */
internal fun parseDeclinedRequests(raw: String): List<DeclinedRequestRow> {
    val visits = declinedJson.parseToJsonElement(raw).jsonObject["visits"]?.jsonArray ?: return emptyList()
    return visits.mapNotNull { el ->
        val o = runCatching { el.jsonObject }.getOrNull() ?: return@mapNotNull null
        DeclinedRequestRow(
            kinfolkId = o.text("kinfolkId") ?: return@mapNotNull null,
            batchId = o.text("batchId") ?: return@mapNotNull null,
            visitId = o.text("visitId") ?: return@mapNotNull null,
            kinfolkName = o.text("kinfolkName"),
            serviceType = o.text("serviceType"),
            startTimeMs = o.millis("startTimeMs"),
            requestedDate = o.text("requestedDate"),
            timeBlockLabel = o.text("timeBlockLabel"),
            declinedAtMs = o.millis("declinedAtMs"),
            declineNote = o.text("declineNote"),
        )
    }
}

private fun dayOf(ms: Long, zone: TimeZone): String {
    val at = Instant.fromEpochMilliseconds(ms).toLocalDateTime(zone)
    return AdminTime.date(at.year, at.monthNumber, at.dayOfMonth)
}

private fun whenOf(ms: Long, zone: TimeZone): String =
    AdminTime.dateTime(Instant.fromEpochMilliseconds(ms).toLocalDateTime(zone))

/** "Nov 19, 2026 09:00", "Nov 26, 2026, Midday (11 AM to 3 PM)", "Nov 26, 2026", or "No date on the request". */
internal fun declinedAskedLabel(v: DeclinedRequestRow, zone: TimeZone): String {
    val day = v.requestedDate?.let { AdminTime.dayKeyLabel(it) } ?: v.startTimeMs?.let { dayOf(it, zone) }
    val block = v.timeBlockLabel
    if (block != null) return if (day != null) "$day, $block" else block
    v.startTimeMs?.let { return whenOf(it, zone) }
    return day ?: "No date on the request"
}

internal fun declinedAtLabel(v: DeclinedRequestRow, zone: TimeZone): String? =
    v.declinedAtMs?.let { "Declined ${whenOf(it, zone)}" }

internal fun declinedNoteLine(v: DeclinedRequestRow): String =
    v.declineNote?.let { "Note sent: $it" } ?: "No note was sent."

private sealed interface DeclinedState {
    data object Loading : DeclinedState
    data class Failed(val message: String) : DeclinedState
    data class Ready(val rows: List<DeclinedRequestRow>) : DeclinedState
}

@Composable
internal fun DeclinedRequestsPanel(
    zone: TimeZone,
    refreshKey: Any?,
    load: suspend () -> WriteResult<List<DeclinedRequestRow>>,
) {
    val c = AuntieTheme.colors
    var attempt by remember { mutableIntStateOf(0) }
    var state by remember { mutableStateOf<DeclinedState>(DeclinedState.Loading) }
    LaunchedEffect(refreshKey, attempt) {
        state = DeclinedState.Loading
        state = when (val r = load()) {
            is WriteResult.Ok -> DeclinedState.Ready(r.value)
            is WriteResult.Err -> DeclinedState.Failed(r.message.ifBlank { "Something went wrong." })
        }
    }
    DenPanel(title = "Declined requests") {
        when (val s = state) {
            DeclinedState.Loading -> EmptyHint("Loading the declined requests…")
            is DeclinedState.Failed -> AuntieBanner(
                tone = AuntieBannerTone.Error,
                title = "Could not load the declined requests",
                trailing = { GhostButton(label = "Try again", onClick = { attempt++ }) },
            ) { Text(s.message, style = AuntieTheme.typography.bodySmall, color = c.textDim) }
            is DeclinedState.Ready ->
                if (s.rows.isEmpty()) {
                    EmptyHint("No declined requests.")
                } else {
                    Column(verticalArrangement = Arrangement.spacedBy(10.dp)) {
                        s.rows.forEach { v ->
                            GlassSurface(cornerRadius = 16.dp, modifier = Modifier.fillMaxWidth()) {
                                Column(
                                    modifier = Modifier.padding(14.dp),
                                    verticalArrangement = Arrangement.spacedBy(4.dp),
                                ) {
                                    Row(
                                        verticalAlignment = Alignment.CenterVertically,
                                        horizontalArrangement = Arrangement.spacedBy(8.dp),
                                    ) {
                                        Text(
                                            text = v.kinfolkName ?: "Unnamed Kinfolk",
                                            style = AuntieTheme.typography.titleSmall,
                                            color = c.textPrimary,
                                            modifier = Modifier.weight(1f),
                                        )
                                        AuntieStatusPill(label = "DECLINED", tone = AuntieStatusTone.Muted)
                                    }
                                    Text(
                                        text = listOfNotNull(v.serviceType, declinedAskedLabel(v, zone)).joinToString(" · "),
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
}
