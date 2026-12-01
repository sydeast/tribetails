package com.tribetails.auntieos.ui.admin

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.text.KeyboardOptions
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.key
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.draw.clip
import androidx.compose.ui.focus.FocusRequester
import androidx.compose.ui.focus.focusRequester
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import androidx.compose.ui.text.input.KeyboardType
import androidx.compose.ui.unit.dp
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Plus
import com.composables.icons.lucide.Trash2
import com.tribetails.auntieos.data.model.BusinessSettings
import com.tribetails.auntieos.ui.components.AuntieBanner
import com.tribetails.auntieos.ui.components.AuntieBannerTone
import com.tribetails.auntieos.ui.components.AuntieChip
import com.tribetails.auntieos.ui.components.AuntieDashedAddButton
import com.tribetails.auntieos.ui.components.AuntieField
import com.tribetails.auntieos.ui.components.AuntieIconButton
import com.tribetails.auntieos.ui.components.AuntieSaveBar
import com.tribetails.auntieos.ui.components.AuntieToggle
import com.tribetails.auntieos.ui.components.DenInfoTip
import com.tribetails.auntieos.ui.components.DenPanel
import com.tribetails.auntieos.ui.components.EmptyHint
import com.tribetails.auntieos.ui.components.SegmentedPicker
import com.tribetails.auntieos.ui.theme.AuntieTheme

/**
 * The KinCare types editor, laid out as its mock
 * (`auntieos-admin/ui-ideas/auntieos-kincare-types-2026-05-27.html`, issue
 * #755): a rows panel with a name, duration and rate field per type and a
 * trash button, a dashed "Add KinCare type" that appends a blank row and puts
 * the cursor in its name, a second panel previewing the label the booking
 * wizard's picker renders from these rows, and one save bar under both with
 * the mock's "Unsaved changes" light. The web `KinCareRatesEditor` is the
 * same three pieces in the same order.
 *
 * Saves through [onSettingsChange], which is the ViewModel's diff-and-save:
 * only `serviceRates`, `serviceDurations` and `serviceStartTimeBooking`
 * reach the server, which writes them as whole maps so a removed type stays
 * removed. Each field carries the server's sentence under it while it would be
 * refused ([kinCareRowProblems], #1593), and Save stays off until none is left.
 * The mock's grip glyph is not drawn: nothing here drags.
 *
 * Every row is a two-line card on a phone, the mock's own narrow layout: name
 * and remove on the first line, duration and rate on the second, and the
 * "You set the start time" switch (#1092, #1098) on the third.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun KinCareTypesPanel(
    settings: BusinessSettings,
    isLoading: Boolean,
    onSettingsChange: (BusinessSettings) -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val baseline = remember(settings) {
        kinCareRows(settings.serviceRates, settings.serviceDurations, settings.serviceStartTimeBooking)
    }
    var rows by remember(settings) { mutableStateOf(baseline) }
    // The "needs a length" refusal. Set by Save, cleared by the next edit.
    var blocked by remember(settings) { mutableStateOf<String?>(null) }
    var sortKey by remember { mutableStateOf(KinCareSortKey.BOOKING) }
    // The stored index of a row "Add KinCare type" just appended, so its name
    // field takes focus once it exists. Cleared the moment it has been used.
    var focusPending by remember { mutableStateOf<Int?>(null) }

    val editedRates = foldKinCareRates(rows)
    val editedDurations = foldKinCareDurations(rows)
    val editedStartTimes = foldKinCareStartTime(rows)
    // #1783: the maps go out whole and only the ones that changed are sent
    // (the diff compares them), so a row's sentence holds Save back only when
    // the map it belongs to changed.
    val ratesChanged = editedRates != settings.serviceRates
    val durationsChanged = editedDurations != settings.serviceDurations
    val startTimesChanged = editedStartTimes != settings.serviceStartTimeBooking.filterValues { it }
    val dirty = ratesChanged || durationsChanged || startTimesChanged
    val view = sortedKinCareView(rows, sortKey)
    val preview = kinCareBookingView(rows)
    // #1593: what the server would refuse, under each field as it is typed.
    // Save stays off while any of it is on screen.
    val problems = kinCareRowProblems(rows)
    val countProblem = kinCareCountProblem(rows)

    fun updateRow(index: Int, transform: (KinCareTypeRow) -> KinCareTypeRow) {
        rows = rows.mapIndexed { i, row -> if (i == index) transform(row) else row }
        blocked = null
    }

    Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {
        DenPanel(
            title = "Your KinCare types",
            subtitle = "Add, rename, re-rate, or remove. Most operators go by length of visit (30 min, 60 min, Overnight) but you can name them anything. Saving updates the booking screen for new requests. A greyed duration is what the name implies; it is never saved unless you type it.",
            detail = if (rows.isEmpty()) null else kinCareTypeCount(rows.size),
        ) {
            Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                if (rows.isEmpty()) {
                    EmptyHint("No KinCare types yet. Add one below.")
                }

                if (rows.size > 1) {
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("SORT BY", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                        Spacer(Modifier.width(dims.space2))
                        SegmentedPicker(
                            options = KinCareSortKey.entries,
                            selected = sortKey,
                            onSelect = { sortKey = it },
                            label = { it.label },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }

                // Keyed by STORED index, so a re-sort moves each card with its
                // focus requester instead of leaving the state behind.
                view.forEach { (index, row) -> key(index) {
                    val nameFocus = remember { FocusRequester() }
                    LaunchedEffect(focusPending) {
                        if (focusPending == index) {
                            nameFocus.requestFocus()
                            focusPending = null
                        }
                    }
                    val removeLabel = row.type.trim().let { if (it.isEmpty()) "Remove" else "Remove $it" }
                    val rowProblems = problems[index]
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(14.dp))
                            .background(c.surface)
                            .border(1.dp, c.borderSoft, RoundedCornerShape(14.dp))
                            .padding(dims.space3),
                        verticalArrangement = Arrangement.spacedBy(dims.space2),
                    ) {
                        Row(
                            verticalAlignment = Alignment.Bottom,
                            horizontalArrangement = Arrangement.spacedBy(dims.space2),
                        ) {
                            AuntieField(
                                value = row.type,
                                onValueChange = { next -> updateRow(index) { it.copy(type = next) } },
                                label = "Type name",
                                placeholder = "e.g. 30 min",
                                enabled = !isLoading,
                                isError = rowProblems?.name != null,
                                modifier = Modifier.weight(1f),
                                fieldModifier = Modifier.focusRequester(nameFocus),
                            )
                            AuntieIconButton(
                                icon = Lucide.Trash2,
                                contentDescription = removeLabel,
                                onClick = { rows = rows.filterIndexed { i, _ -> i != index } },
                                destructive = true,
                                enabled = !isLoading,
                                size = 34.dp,
                            )
                        }
                        SettingsFieldProblem(rowProblems?.name)
                        Row(horizontalArrangement = Arrangement.spacedBy(dims.space2)) {
                            Column(modifier = Modifier.weight(1f)) {
                                AuntieField(
                                    value = row.duration,
                                    onValueChange = { next -> updateRow(index) { it.copy(duration = next) } },
                                    label = "Duration (min)",
                                    placeholder = kinCareDurationPlaceholder(row),
                                    enabled = !isLoading,
                                    isError = rowProblems?.duration != null,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Number),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                SettingsFieldProblem(rowProblems?.duration)
                            }
                            Column(modifier = Modifier.weight(1f)) {
                                AuntieField(
                                    value = row.rate,
                                    onValueChange = { next -> updateRow(index) { it.copy(rate = next) } },
                                    label = "Rate",
                                    placeholder = "0.00",
                                    enabled = !isLoading,
                                    isError = rowProblems?.rate != null,
                                    keyboardOptions = KeyboardOptions(keyboardType = KeyboardType.Decimal),
                                    modifier = Modifier.fillMaxWidth(),
                                )
                                SettingsFieldProblem(rowProblems?.rate)
                            }
                        }
                        Row(
                            verticalAlignment = Alignment.CenterVertically,
                            horizontalArrangement = Arrangement.spacedBy(dims.space2),
                        ) {
                            val switchLabel = kinCareStartTimeSwitchName(row.type)
                            AuntieToggle(
                                checked = row.startTime,
                                onCheckedChange = { next -> updateRow(index) { it.copy(startTime = next) } },
                                enabled = !isLoading,
                                modifier = Modifier.semantics { contentDescription = switchLabel },
                            )
                            Text(KIN_CARE_START_TIME_LABEL, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            DenInfoTip(KIN_CARE_START_TIME_TIP)
                        }
                    }
                } }

                AuntieDashedAddButton(
                    text = "Add KinCare type",
                    onClick = {
                        // A row left blank is dropped by foldKinCareRates, so an
                        // abandoned add never reaches the document and never
                        // makes the bar read dirty.
                        focusPending = rows.size
                        rows = rows + KinCareTypeRow.BLANK
                    },
                    leadingIcon = Lucide.Plus,
                    modifier = Modifier.fillMaxWidth(),
                )
                SettingsFieldProblem(countProblem)
            }
        }

        DenPanel(
            title = "How it looks on the booking screen",
            subtitle = "The chip picked on New visit, in the order a booking offers the types: shortest first, then by name. The first one shows selected for illustration. Sorting the table above does not change it.",
        ) {
            Column {
                Text("KINCARE TYPE", style = AuntieTheme.typography.labelSmall, color = c.textDim)
                Spacer(Modifier.height(dims.space3))
                if (preview.isEmpty()) {
                    EmptyHint("No KinCare types yet. Add one above.")
                } else {
                    FlowRow(
                        horizontalArrangement = Arrangement.spacedBy(dims.space2),
                        verticalArrangement = Arrangement.spacedBy(dims.space2),
                    ) {
                        preview.forEachIndexed { position, (_, row) ->
                            // A picture of the picker's row, not the picker: the
                            // chip takes no tap.
                            AuntieChip(
                                selected = position == 0,
                                onClick = {},
                                label = kinCarePreviewLabel(row),
                            )
                        }
                    }
                }
            }
        }

        blocked?.let { message ->
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Not saved") {
                Text(message, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
            }
        }
        AuntieSaveBar(
            dirty = dirty,
            saveEnabled = dirty && !isLoading && !kinCareBlocksSave(problems, countProblem, ratesChanged, durationsChanged),
            onCancel = {
                rows = baseline
                blocked = null
            },
            onSave = {
                // Refused before anything is written: the server ends a
                // start-time visit by the type's length (#1092).
                val missing = if (durationsChanged || startTimesChanged) kinCareStartTimeMissingLength(rows) else null
                if (missing != null) {
                    blocked = kinCareNeedsLengthMessage(missing)
                } else {
                    blocked = null
                    // `copy` of the loaded settings, never a rebuild: every
                    // field this panel does not edit rides through untouched.
                    onSettingsChange(
                        settings.copy(
                            serviceRates = editedRates,
                            serviceDurations = editedDurations,
                            serviceStartTimeBooking = editedStartTimes,
                        ),
                    )
                }
            },
            saveLabel = "Save KinCare types",
            dirtyLabel = "Unsaved changes",
            savedLabel = "Saved",
        )
    }
}
