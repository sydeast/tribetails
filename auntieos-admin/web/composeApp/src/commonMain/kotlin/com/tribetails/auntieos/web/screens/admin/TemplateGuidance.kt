package com.tribetails.auntieos.web.screens.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.TemplateService.TemplateSection
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.screens.cutWhole

/**
 * #2535: a template's usage instructions and its sections, the admin-only
 * notes the web editor has always had. Same rules as the web
 * (`auntieos-admin/src/lib/templateFormat.ts`) and admin Android
 * (`ui/admin/TemplateGuidance.kt`): an empty section row is dropped on save,
 * and a row with a description and no title stops the save with a sentence at
 * that row (#2084), because dropping it would lose text the operator typed.
 */
internal const val SECTION_TITLE_REQUIRED = "Give this section a title, or remove it."
internal const val USAGE_INSTRUCTIONS_MAX = 2000
internal const val SECTION_TITLE_MAX = 200
internal const val SECTION_DESCRIPTION_MAX = 1000

/** Trimmed rows, the empty ones dropped. Run only after [templateSectionTitleErrors] is empty. */
internal fun parseTemplateSections(sections: List<TemplateSection>): List<TemplateSection> =
    sections
        .map { TemplateSection(it.title.trim(), it.description.trim()) }
        .filter { it.title.isNotEmpty() }

/** The rows that would lose typed text on save, by index. */
internal fun templateSectionTitleErrors(sections: List<TemplateSection>): Map<Int, String> =
    sections.withIndex()
        .filter { (_, s) -> s.title.isBlank() && s.description.isNotBlank() }
        .associate { (i, _) -> i to SECTION_TITLE_REQUIRED }

/**
 * What a save writes for the two fields. An editor that left both as loaded
 * keeps the loaded values, null included: a template decoded from a server
 * that does not send them is saved without them, so the stored ones survive.
 */
internal fun guidanceToSave(
    loadedUsage: String?,
    loadedSections: List<TemplateSection>?,
    usage: String,
    sections: List<TemplateSection>,
): Pair<String?, List<TemplateSection>?> =
    if (usage == loadedUsage.orEmpty() && sections == loadedSections.orEmpty()) {
        loadedUsage to loadedSections
    } else {
        usage.trim() to parseTemplateSections(sections)
    }

@Composable
internal fun TemplateGuidanceFields(
    usage: String,
    onUsageChange: (String) -> Unit,
    sections: List<TemplateSection>,
    onSectionsChange: (List<TemplateSection>) -> Unit,
    sectionErrors: Map<Int, String>,
    enabled: Boolean = true,
) {
    val c = AuntieTheme.colors
    MultilineField(
        value = usage,
        // MultilineField has no `enabled` param; the callback is guarded instead.
        onValueChange = { if (enabled) onUsageChange(cutWhole(it, USAGE_INSTRUCTIONS_MAX)) },
        label = "Usage instructions (optional)",
        placeholder = "When and how to use this template",
        minLines = 3,
        modifier = Modifier.fillMaxWidth(),
    )
    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        AuntieFieldLabel(text = "Sections", optionalNote = "optional")
        Text(
            "Describe the parts of this template for other admins. Each section needs a title. Empty ones are dropped.",
            style = AuntieTheme.typography.bodySmall,
            color = c.textDim,
        )
        sections.forEachIndexed { index, section ->
            key(index) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                    BottomBorderField(
                        value = section.title,
                        onValueChange = { v ->
                            onSectionsChange(
                                sections.toMutableList().also { it[index] = section.copy(title = cutWhole(v, SECTION_TITLE_MAX)) },
                            )
                        },
                        label = "Section ${index + 1} title",
                        enabled = enabled,
                        isError = sectionErrors.containsKey(index),
                        errorMessage = sectionErrors[index],
                        modifier = Modifier.fillMaxWidth(),
                    )
                    MultilineField(
                        value = section.description,
                        onValueChange = { v ->
                            if (enabled) {
                                onSectionsChange(
                                    sections.toMutableList().also {
                                        it[index] = section.copy(description = cutWhole(v, SECTION_DESCRIPTION_MAX))
                                    },
                                )
                            }
                        },
                        label = "Section ${index + 1} description",
                        placeholder = "What this section covers",
                        minLines = 2,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    GhostButton(
                        label = "Remove section ${index + 1}",
                        enabled = enabled,
                        onClick = { onSectionsChange(sections.filterIndexed { i, _ -> i != index }) },
                    )
                }
            }
        }
        GhostButton(
            label = "Add section",
            enabled = enabled,
            onClick = { onSectionsChange(sections + TemplateSection("", "")) },
        )
    }
}
