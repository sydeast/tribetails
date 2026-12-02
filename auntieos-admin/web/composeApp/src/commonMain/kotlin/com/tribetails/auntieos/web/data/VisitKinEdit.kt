package com.tribetails.auntieos.web.data

/**
 * #2351: changing the Kin of a visit that already exists, with the "Choose
 * Kin for a visit" feature flag on. Same rules as admin web's visit detail
 * (`visitKinRows` in `lib/kinChoice.ts`) and admin Android
 * (`domain/VisitKinEdit.kt`).
 *
 * The roster (`getHouseholdKinRoster`) lists the Kin in care today. A Kin
 * already on an older visit that has since passed or been archived is not on
 * it, so the picker lists it after them, ticked, as "<name> (no longer in
 * care)". A save keeps it unless it is unticked; the server
 * (`kinRosterForVisitEdit`) keeps it the same way.
 */
data class VisitKinRow(val id: String, val label: String, val inCare: Boolean)

private fun RosterKin.answersTo(id: String): Boolean = this.id == id || householdId == id

/**
 * The picker's rows: every Kin in care, then each id on the visit the roster
 * does not answer to. [nameFor] names an off-roster id; null reads as
 * "Unnamed Kin".
 */
fun visitKinRows(storedIds: List<String>, roster: List<RosterKin>, nameFor: (String) -> String?): List<VisitKinRow> {
    val rows = roster.map { VisitKinRow(it.id, it.label, inCare = true) }.toMutableList()
    storedIds.filter { it.isNotBlank() }.distinct().forEach { id ->
        if (roster.none { it.answersTo(id) }) {
            val name = nameFor(id)?.takeIf { it.isNotBlank() } ?: "Unnamed Kin"
            rows += VisitKinRow(id, "$name (no longer in care)", inCare = false)
        }
    }
    return rows
}

/** The ids ticked when the picker opens: the visit's Kin in care, then its Kin no longer in care. */
fun savedVisitKinChoice(storedIds: List<String>, roster: List<RosterKin>, rows: List<VisitKinRow>): List<String> {
    val inCare = roster.filter { k -> storedIds.any { k.answersTo(it) } }.map { it.id }
    return inCare + rows.filter { !it.inCare }.map { it.id }
}

/**
 * The name the visit record gives [id]: its `kinNames` entry at the same
 * place when there is one name per id (a nameless Kin adds no name, so the
 * lists can differ in length and then cannot be matched).
 */
fun storedKinName(id: String, storedIds: List<String>, storedNames: List<String>): String? {
    if (storedNames.size != storedIds.size) return null
    val i = storedIds.indexOf(id)
    return if (i < 0) null else storedNames[i].takeIf { it.isNotBlank() }
}

/** Ticks or unticks [id] in [selected], keeping the order rows were drawn in. */
fun toggleVisitKin(selected: List<String>, id: String): List<String> =
    if (id in selected) selected - id else selected + id

/** Whether [selected] differs from what the visit started with. */
fun visitKinChanged(selected: List<String>, saved: List<String>): Boolean = selected.toSet() != saved.toSet()
