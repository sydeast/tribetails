package com.tribetails.auntieos.ui.admin

import com.tribetails.auntieos.data.admin.ChainVerifyResult
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * Pure-helper tests for [chainVerdict] and [chainVerdictLine] (Phase 11
 * chain-verify, redrawn for the mock's badge in #755): the bold word and the
 * mono line under it must report the real result honestly and never fabricate
 * a pass. The line is word for word the web badge's, so both clients say one
 * thing about one chain.
 */
class ChainVerdictLineTest {

    private fun ok(first: Int?, last: Int?, scanned: Int, unchained: Int = 0) =
        ChainVerifyResult(ok = true, scanned = scanned, firstSeq = first, lastSeq = last, unchainedCount = unchained, anomalyCode = null)

    @Test
    fun idleAndLoadingSayVerifying() {
        assertEquals("Checking the record", chainVerdict(ChainVerifyUiState.Idle))
        assertEquals("Checking the record", chainVerdict(ChainVerifyUiState.Loading))
        assertEquals("Reading every entry to confirm none was changed.", chainVerdictLine(ChainVerifyUiState.Loading))
    }

    @Test
    fun verifiedShowsSeqAndCount() {
        val state = ChainVerifyUiState.Done(ok(first = 1, last = 16, scanned = 16))
        assertEquals("Record intact", chainVerdict(state))
        assertEquals("16 entries checked", chainVerdictLine(state))
    }

    @Test
    fun verifiedNotesLegacyUnchained() {
        val line = chainVerdictLine(ChainVerifyUiState.Done(ok(first = 1, last = 16, scanned = 20, unchained = 4)))
        assertEquals("20 entries checked · 4 older entries outside the check", line)
    }

    @Test
    fun verifiedWithNoRangeLeavesTheRangeOut() {
        val line = chainVerdictLine(ChainVerifyUiState.Done(ok(first = null, last = null, scanned = 0)))
        assertEquals("0 entries checked", line)
    }

    @Test
    fun brokenNamesSeqAndCode() {
        val broken = ChainVerifyResult(ok = false, scanned = 10, firstSeq = 1, lastSeq = 10, unchainedCount = 0, anomalyCode = "entry_hash_mismatch", anomalySeq = 7)
        val state = ChainVerifyUiState.Done(broken)
        assertEquals("Record not intact", chainVerdict(state))
        assertEquals("Entry #7 was changed after it was written. 10 entries checked.", chainVerdictLine(state))
    }

    @Test
    fun errorSurfacesMessage() {
        val state = ChainVerifyUiState.Error("permission denied")
        assertEquals("The check could not run", chainVerdict(state))
        assertTrue(chainVerdictLine(state).contains("permission denied"))
    }

    @Test
    fun everyBreakIsSaidInWordsWithNoStoredCode() {
        // #2589: the stored code never reaches the screen.
        assertEquals("An entry is missing before entry #7.", anomalyWords("seq_gap", 7))
        assertEquals("Entry #7 does not follow on from the entry before it.", anomalyWords("prev_hash_mismatch", 7))
        assertEquals("The newest entry does not match the sealed record.", anomalyWords("head_mismatch", null))
        assertEquals("An entry does not match the sealed record.", anomalyWords("something_new", null))
    }
}
