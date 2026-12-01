package com.tribetails.auntieos.web.screens.trainingdocs

import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

/** #2073: the Tribal Intel screen speaks in owner words, never stored ones. */
class TribalIntelWordsTest {
    @Test
    fun kindChipsReadAsWords() {
        assertEquals("Note", commTypeLabel("note"))
        assertEquals("Vet visit", commTypeLabel("vet_visit"))
        assertEquals("", commTypeLabel("  "))
    }

    @Test
    fun nightlyUpdateChipsReadAsWords() {
        assertEquals("WAITING", reconcileChipLabel("pending"))
        assertEquals("ADDED", reconcileChipLabel("Applied"))
        assertEquals("UNKNOWN", reconcileChipLabel("weird"))
        assertNull(reconcileChipLabel(""))
    }

    @Test
    fun noPipelineWordsInTheSaveOrDeleteCopy() {
        listOf(TRIBAL_INTEL_QUEUED_MESSAGE, TRIBAL_INTEL_DELETE_CAVEAT).forEach {
            assertFalse(Regex("reconcile|unmerge|pipeline", RegexOption.IGNORE_CASE).containsMatchIn(it))
        }
    }
}
