package com.tribetails.auntieos.ui.admin

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.key
import androidx.compose.runtime.saveable.Saver
import androidx.compose.runtime.saveable.listSaver
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.data.repository.TemplateRepository.TemplateSection
import com.tribetails.auntieos.ui.components.AuntieField
import com.tribetails.auntieos.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.ui.components.GhostButton
import com.tribetails.auntieos.ui.theme.AuntieTheme
import com.tribetails.auntieos.domain.cutWhole

/**
 * #2535: a template's usage instructions and its sections, the admin-only
 * notes the web editor has always had. Same rules as the web
 * (`auntieos-admin/src/lib/templateFormat.ts`): an empty section row is
 * dropped on save, and a row with a description and no title stops the save
 * with a sentence at that row (#2084), because dropping it would lose text the
 * operator typed.
 */
internal const val SECTION_TITLE_REQUIRED = "Give this section a title, or remove it."
internal const val USAGE_INSTRUCTIONS_MAX = 2000
internal const val SECTION_TITLE_MAX = 200
internal const val SECTION_DESCRIPTION_MAX = 1000

internal fun sectionTitleTag(index: Int) = "template-section-title-$index"
internal fun sectionDescriptionTag(index: Int) = "template-section-description-$index"
internal const val ADD_SECTION_TAG = "template-section-add"
internal const val USAGE_INSTRUCTIONS_TAG = "template-usage-instructions"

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

/** Rotation keeps the rows the operator was typing. */
internal val TemplateSectionsSaver: Saver<List<TemplateSection>, Any> = listSaver(
    save = { rows -> rows.flatMap { listOf(it.title, it.description) } },
    restore = { flat -> flat.chunked(2).map { TemplateSection(it[0] as String, it[1] as String) } },
)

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
    Column {
        AuntieFieldLabel(text = "Usage instructions", optionalNote = "optional")
        Spacer(Modifier.height(6.dp))
        AuntieField(
            value = usage,
            onValueChange = { onUsageChange(cutWhole(it, USAGE_INSTRUCTIONS_MAX)) },
            placeholder = "When and how to use this template",
            singleLine = false,
            minLines = 3,
            enabled = enabled,
            modifier = Modifier.fillMaxWidth(),
            fieldModifier = Modifier.testTag(USAGE_INSTRUCTIONS_TAG),
        )
    }
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        AuntieFieldLabel(text = "Sections", optionalNote = "optional")
        Text(
            "Describe the parts of this template for other admins. Each section needs a title. Empty ones are dropped.",
            style = AuntieTheme.typography.bodySmall,
            color = c.textDim,
        )
        sections.forEachIndexed { index, section ->
            key(index) {
                Column(verticalArrangement = Arrangement.spacedBy(6.dp)) {
                    AuntieField(
                        value = section.title,
                        onValueChange = { v ->
                            onSectionsChange(
                                sections.toMutableList().also { it[index] = section.copy(title = cutWhole(v, SECTION_TITLE_MAX)) },
                            )
                        },
                        placeholder = "Section ${index + 1} title",
                        enabled = enabled,
                        isError = sectionErrors.containsKey(index),
                        modifier = Modifier.fillMaxWidth(),
                        fieldModifier = Modifier.testTag(sectionTitleTag(index)),
                    )
                    AuntieField(
                        value = section.description,
                        onValueChange = { v ->
                            onSectionsChange(
                                sections.toMutableList().also {
                                    it[index] = section.copy(description = cutWhole(v, SECTION_DESCRIPTION_MAX))
                                },
                            )
                        },
                        placeholder = "What section ${index + 1} covers",
                        singleLine = false,
                        minLines = 2,
                        enabled = enabled,
                        modifier = Modifier.fillMaxWidth(),
                        fieldModifier = Modifier.testTag(sectionDescriptionTag(index)),
                    )
                    sectionErrors[index]?.let { Text(it, style = AuntieTheme.typography.bodySmall, color = c.error) }
                    Row(Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                        GhostButton(
                            label = "Remove section ${index + 1}",
                            enabled = enabled,
                            onClick = { onSectionsChange(sections.filterIndexed { i, _ -> i != index }) },
                        )
                    }
                }
            }
        }
        GhostButton(
            label = "Add section",
            enabled = enabled,
            onClick = { onSectionsChange(sections + TemplateSection("", "")) },
            modifier = Modifier.testTag(ADD_SECTION_TAG),
        )
    }
}
