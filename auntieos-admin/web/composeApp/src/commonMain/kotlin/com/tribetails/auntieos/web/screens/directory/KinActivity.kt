package com.tribetails.auntieos.web.screens.directory

import com.tribetails.auntieos.web.data.ActivityLogEntry
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive

/**
 * #2018: adding a Kin, saving an edit and changing its tags left no Activity
 * Log line on the console (archive and restore are the `setKinArchived`
 * callable's). The kinds are the ones web and Android write: `CREATE_KIN`,
 * `UPDATE_KIN`, `UPDATE_KIN_TAGS`. Callers write the kind as a literal in the
 * `logActivity(...)` call itself, so the server-only scan
 * (`serverOnlyAuditEvents.test.ts`) reads it.
 *
 * The words for a Kin's line, the same as web's `kinActivityWords`: "Added Kin
 * Biscuit", "Updated Kin Biscuit", "Changed tags on Kin Biscuit". The name only
 * when it is a name, never the Kin's id.
 */
internal fun kinActivityWords(kind: String, kinId: String, kinName: String): String {
    val verb = when (kind) {
        "CREATE_KIN" -> "Added"
        "UPDATE_KIN_TAGS" -> "Changed tags on"
        else -> "Updated"
    }
    val name = kinName.trim()
    return if (name.isNotEmpty() && name != kinId) "$verb Kin $name" else "$verb a Kin"
}

/** The line itself: the Kin, its household, and the facts the server accepts on a Kin line. */
internal fun kinActivityEntry(
    kind: String,
    kinId: String,
    kinName: String,
    kinfolkId: String,
    changedFields: List<String> = emptyList(),
    tagsBefore: List<String>? = null,
    tagsAfter: List<String>? = null,
): ActivityLogEntry {
    val facts = buildMap {
        put("kinId", JsonPrimitive(kinId))
        if (kinfolkId.isNotBlank()) put("kinfolkId", JsonPrimitive(kinfolkId))
        if (changedFields.isNotEmpty()) put("changedFields", words(changedFields))
        if (tagsAfter != null) {
            val before = tagsBefore.orEmpty()
            put("tags", words(tagsAfter))
            put("addedTags", words(tagsAfter.filter { it !in before }))
            put("removedTags", words(before.filter { it !in tagsAfter }))
        }
    }
    return ActivityLogEntry(
        actionType       = kind,
        description      = kinActivityWords(kind, kinId, kinName),
        status           = "SUCCESS",
        targetId         = kinId,
        targetCollection = "kin",
        familyId         = kinfolkId,
        payload          = JsonObject(facts),
    )
}

/**
 * #2669: the words for a household's tag-change line, the same as web's
 * `kinfolkTagWords`. The name only when it is a name, never the id.
 */
internal fun kinfolkTagWords(kinfolkId: String, householdName: String): String {
    val name = householdName.trim()
    return if (name.isNotEmpty() && name != kinfolkId && name != "Unnamed Kinfolk") {
        "Changed tags on Kinfolk $name"
    } else {
        "Changed tags on a Kinfolk household"
    }
}

/**
 * #2669: a household tag change's line, naming the household and the tags
 * added and removed, as a Kin's does (#2018). The caller writes the kind
 * (`UPDATE_KINFOLK_TAGS`) as a literal in its own call.
 */
internal fun kinfolkTagActivityEntry(
    kind: String,
    kinfolkId: String,
    householdName: String,
    tagsBefore: List<String>,
    tagsAfter: List<String>,
): ActivityLogEntry = ActivityLogEntry(
    actionType       = kind,
    description      = kinfolkTagWords(kinfolkId, householdName),
    status           = "SUCCESS",
    targetId         = kinfolkId,
    targetCollection = "kinfolk",
    familyId         = kinfolkId,
    payload          = JsonObject(
        mapOf(
            "kinfolkId" to JsonPrimitive(kinfolkId),
            "tags" to words(tagsAfter),
            "addedTags" to words(tagsAfter.filter { it !in tagsBefore }),
            "removedTags" to words(tagsBefore.filter { it !in tagsAfter }),
        ),
    ),
)

private fun words(list: List<String>) = JsonArray(list.map { JsonPrimitive(it) })
