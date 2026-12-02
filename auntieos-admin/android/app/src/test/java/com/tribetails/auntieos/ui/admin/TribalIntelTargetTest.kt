package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kinfolk
import com.tribetails.auntieos.data.model.TrainingDocument
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * The three Tribal Intel targets (issue #393), Android side.
 *
 * Mirrors `auntieos-admin/src/lib/tribalIntelFormat.test.ts` case for case, so a
 * divergence between the two clients fails a test on the client that drifted
 * rather than showing up as two different words for one entry.
 */
class TribalIntelTargetTest {

    private val roster = listOf(
        Kinfolk(id = "kf1", firstName = "Jane", lastName = "Halbrook"),
        Kinfolk(id = "kf2", firstName = "Sam", lastName = ""),
    )
    private val pets = listOf(
        Kin(id = "k9", kinfolkId = "kf1", name = "Rufus"),
        Kin(id = "k10", kinfolkId = "kf1", name = ""),
    )

    private fun doc(
        targetType: String = "",
        targetKinfolkId: String = "",
        targetKinId: String = "",
        kinfolkRef: String = "",
    ) = TrainingDocument(
        id = "d1",
        targetType = targetType,
        targetKinfolkId = targetKinfolkId,
        targetKinId = targetKinId,
        kinfolkRef = kinfolkRef,
    )

    // ── classification ───────────────────────────────────────────────────

    @Test
    fun `reads a HOUSEHOLD entry as the household it names`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.HOUSEHOLD, "kf1"),
            tribalIntelTarget(doc(targetType = "HOUSEHOLD", targetKinfolkId = "kf1")),
        )
    }

    @Test
    fun `reads a KINFOLK entry as one human client, not the whole house`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.KINFOLK, "kf1"),
            tribalIntelTarget(doc(targetType = "KINFOLK", targetKinfolkId = "kf1")),
        )
    }

    @Test
    fun `reads a KIN entry as the one animal it names`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.KIN, "k9"),
            tribalIntelTarget(doc(targetType = "KIN", targetKinfolkId = "kf1", targetKinId = "k9")),
        )
    }

    @Test
    fun `is case- and whitespace-insensitive about the stored text`() {
        assertEquals(
            TribalIntelTargetKind.KINFOLK,
            tribalIntelTarget(doc(targetType = " kinfolk ", targetKinfolkId = "kf1")).kind,
        )
        assertEquals(
            TribalIntelTargetKind.KIN,
            tribalIntelTarget(doc(targetType = "kin", targetKinfolkId = "kf1", targetKinId = "k9")).kind,
        )
    }

    @Test
    fun `defaults a legacy entry with no target type to the household it is filed under`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.HOUSEHOLD, "demo-family-002"),
            tribalIntelTarget(doc(kinfolkRef = "demo-family-002")),
        )
    }

    @Test
    fun `defaults an unrecognized target type to household rather than guessing`() {
        assertEquals(
            TribalIntelTargetKind.HOUSEHOLD,
            tribalIntelTarget(doc(targetType = "FAMILY", targetKinfolkId = "kf1")).kind,
        )
    }

    @Test
    fun `falls back to household for a KIN entry that names no kin`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.HOUSEHOLD, "kf1"),
            tribalIntelTarget(doc(targetType = "KIN", targetKinfolkId = "kf1", targetKinId = "  ")),
        )
    }

    @Test
    fun `falls back to household for a KINFOLK entry that names nobody`() {
        assertEquals(
            TribalIntelTarget(TribalIntelTargetKind.HOUSEHOLD, ""),
            tribalIntelTarget(doc(targetType = "KINFOLK")),
        )
    }

    @Test
    fun `prefers targetKinfolkId over the legacy kinfolkRef when both are present`() {
        assertEquals(
            "kf1",
            tribalIntelTarget(doc(targetType = "HOUSEHOLD", targetKinfolkId = "kf1", kinfolkRef = "stale")).id,
        )
    }

    // ── wording, byte-identical to the web admin ─────────────────────────

    @Test
    fun `offers exactly household, kinfolk and kin, widest first`() {
        assertEquals(listOf("HOUSEHOLD", "KINFOLK", "KIN"), TRIBAL_INTEL_TARGET_TYPES)
        assertEquals("HOUSEHOLD", TRIBAL_INTEL_DEFAULT_TARGET_TYPE)
    }

    @Test
    fun `names each target with the operator's own word`() {
        assertEquals("Household", targetTypeLabel("HOUSEHOLD"))
        assertEquals("Kinfolk", targetTypeLabel("KINFOLK"))
        assertEquals("Kin", targetTypeLabel("KIN"))
    }

    @Test
    fun `explains the three targets in the same sentence the web admin uses`() {
        assertEquals(
            "Household is everyone under one roof. Kinfolk is one person. Kin is one animal.",
            TRIBAL_INTEL_TARGET_HINT,
        )
    }

    // ── name resolution ──────────────────────────────────────────────────

    @Test
    fun `names a household by the surname it shares`() {
        assertEquals(
            "Household: Jane Halbrook",
            tribalIntelTargetLabel(doc(targetType = "HOUSEHOLD", targetKinfolkId = "kf1"), roster, pets),
        )
    }

    @Test
    fun `names a kinfolk by their own name, never as a household`() {
        assertEquals(
            "Kinfolk: Jane Halbrook",
            tribalIntelTargetLabel(doc(targetType = "KINFOLK", targetKinfolkId = "kf1"), roster, pets),
        )
    }

    @Test
    fun `names a kin by their own name`() {
        assertEquals(
            "Kin: Rufus",
            tribalIntelTargetLabel(
                doc(targetType = "KIN", targetKinfolkId = "kf1", targetKinId = "k9"),
                roster,
                pets,
            ),
        )
    }

    @Test
    fun `pluralizes a sibilant surname without doubling the s`() {
        assertEquals("the Brookses", householdLabel("Brooks"))
        assertEquals("the Halbrooks", householdLabel("Halbrook"))
        assertEquals("", householdLabel("   "))
    }

    @Test
    fun `uses the person name for a household with no surname on file`() {
        assertEquals(
            "Household: Sam",
            tribalIntelTargetLabel(doc(targetType = "HOUSEHOLD", targetKinfolkId = "kf2"), roster, pets),
        )
    }

    @Test
    fun `shows the raw id when the roster holds no match, never a blank`() {
        assertEquals(
            "Household: gone",
            tribalIntelTargetLabel(doc(targetType = "HOUSEHOLD", targetKinfolkId = "gone"), roster, pets),
        )
        // #2451: a Kin on the roster with no name reads in words, never its id.
        assertEquals(
            "Kin: Unnamed Kin",
            tribalIntelTargetLabel(
                doc(targetType = "KIN", targetKinfolkId = "kf1", targetKinId = "k10"),
                roster,
                pets,
            ),
        )
    }

    @Test
    fun `is null when the entry names nobody, so the row draws no target line`() {
        assertNull(tribalIntelTargetLabel(doc(), roster, pets))
    }
    // -- the stale target (issue #460) --------------------------------------
    private val rosterIds = listOf("kf1", "kf2")
    @Test
    fun `says nothing about an id the roster holds`() {
        assertNull(tribalIntelStaleTargetMessage("kf1", rosterIds, TribalIntelTargetNoun.HOUSEHOLD))
    }
    @Test
    fun `says nothing about a blank value, because an unset target is a different complaint`() {
        assertNull(tribalIntelStaleTargetMessage("", rosterIds, TribalIntelTargetNoun.HOUSEHOLD))
        assertNull(tribalIntelStaleTargetMessage("   ", rosterIds, TribalIntelTargetNoun.HOUSEHOLD))
    }
    @Test
    fun `says nothing while the directory is empty, because that means not loaded yet`() {
        assertNull(
            tribalIntelStaleTargetMessage("Jane Halbrook", emptyList(), TribalIntelTargetNoun.HOUSEHOLD),
        )
    }
    @Test
    fun `names the stored value and the fix when the reference is a person name`() {
        val msg = tribalIntelStaleTargetMessage("Jane Halbrook", rosterIds, TribalIntelTargetNoun.HOUSEHOLD)
        assertEquals(
            "This entry points at \"Jane Halbrook\", which is not a household on the roster. " +
                "Pick the right household. It cannot be saved as it stands.",
            msg,
        )
    }
    @Test
    fun `uses the noun each picker uses`() {
        assertEquals(
            true,
            tribalIntelStaleTargetMessage("x", rosterIds, TribalIntelTargetNoun.KINFOLK)!!
                .contains("kinfolk on the roster"),
        )
        assertEquals(
            true,
            tribalIntelStaleTargetMessage("x", rosterIds, TribalIntelTargetNoun.KIN)!!
                .contains("Kin on the roster"),
        )
    }
    @Test
    fun `labels the stale value with the value itself`() {
        assertEquals("Unresolved: \"Jane Halbrook\"", tribalIntelStaleOptionLabel("Jane Halbrook"))
    }
    @Test
    fun `the anchor picker is the kinfolk one only under a KINFOLK target`() {
        assertEquals(TribalIntelTargetNoun.KINFOLK, anchorNounFor("KINFOLK"))
        assertEquals(TribalIntelTargetNoun.HOUSEHOLD, anchorNounFor("HOUSEHOLD"))
        assertEquals(TribalIntelTargetNoun.HOUSEHOLD, anchorNounFor("KIN"))
        assertEquals(TribalIntelTargetNoun.HOUSEHOLD, anchorNounFor(""))
    }

    // ── agreement with the nightly job (issue #461) ───────────────────────
    //
    // The screen and the pipeline must classify an entry the same way, because
    // the classification now decides WHERE the entry is written, not just what
    // word the chip shows. The pipeline half of each case below is
    // `resolve_target_type` in
    // `auntieos-admin/web/functions-python/reconcile_comms.py`, pinned by
    // `test_reconcile_note.py`. One kind, one destination:
    //
    //   HOUSEHOLD -> household_bank/{householdId}
    //   KINFOLK   -> dossiers/{kinfolkId}
    //   KIN       -> the_411/411_{kinId}

    @Test
    fun `a kinfolk-targeted entry classifies as one person, so it folds into that dossier`() {
        val target = tribalIntelTarget(doc(targetType = "KINFOLK", targetKinfolkId = "kf1"))
        assertEquals(TribalIntelTargetKind.KINFOLK, target.kind)
        assertEquals("kf1", target.id)
    }

    @Test
    fun `a kin-targeted entry classifies as one animal, so it folds into that 411`() {
        val target = tribalIntelTarget(doc(targetType = "KIN", targetKinfolkId = "kf1", targetKinId = "k9"))
        assertEquals(TribalIntelTargetKind.KIN, target.kind)
        assertEquals("k9", target.id)
    }

    @Test
    fun `a household-targeted entry classifies as the home, so it folds into the bank`() {
        val target = tribalIntelTarget(doc(targetType = "HOUSEHOLD", targetKinfolkId = "kf1"))
        assertEquals(TribalIntelTargetKind.HOUSEHOLD, target.kind)
        assertEquals("kf1", target.id)
    }

    @Test
    fun `a legacy row with no target type is the household, the same answer the pipeline gives`() {
        val target = tribalIntelTarget(doc(kinfolkRef = "kf1"))
        assertEquals(TribalIntelTargetKind.HOUSEHOLD, target.kind)
        assertEquals("kf1", target.id)
    }

    @Test
    fun `a KIN row naming no animal falls to the household rather than routing to a pet`() {
        val target = tribalIntelTarget(doc(targetType = "KIN", targetKinfolkId = "kf1"))
        assertEquals(TribalIntelTargetKind.HOUSEHOLD, target.kind)
    }

    @Test
    fun `a KINFOLK row naming no anchor falls to the household rather than routing to a person`() {
        val target = tribalIntelTarget(doc(targetType = "KINFOLK"))
        assertEquals(TribalIntelTargetKind.HOUSEHOLD, target.kind)
    }

    // #2072: a note is found by its Notes line and by the name its row prints.
    @Test
    fun `search reaches the Notes line and who the note is about`() {
        val d = TrainingDocument(id = "d1", title = "Gate code", notes = "Ask before the weekend")
        assertEquals(true, tribalIntelMatches(d, "weekend", null))
        assertEquals(true, tribalIntelMatches(d, "halbrook", "Household: Jane Halbrook"))
        assertEquals(false, tribalIntelMatches(d, "nobody", "Household: Jane Halbrook"))
        assertEquals(true, tribalIntelMatches(d, "  ", null))
    }
    // #2073: owner words on the chips, never the stored words.
    @Test
    fun `kind and nightly update chips read as words`() {
        assertEquals("Note", commTypeLabel("note"))
        assertEquals("Vet visit", commTypeLabel("vet_visit"))
        assertEquals("WAITING", reconcileChipLabel("pending"))
        assertEquals("ADDED", reconcileChipLabel("Applied"))
        assertNull(reconcileChipLabel(""))
    }
}
