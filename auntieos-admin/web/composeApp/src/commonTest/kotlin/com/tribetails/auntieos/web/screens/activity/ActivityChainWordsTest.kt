package com.tribetails.auntieos.web.screens.activity

import com.tribetails.auntieos.web.data.ChainVerifyResult
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/** #2589: the record check says what it found in plain words, never a hash, code or sequence range. */
class ActivityChainWordsTest {

    private fun done(ok: Boolean, scanned: Int, unchained: Int = 0, code: String? = null, seq: Int? = null) =
        ChainState.Done(
            ChainVerifyResult(
                ok = ok,
                scanned = scanned,
                firstSeq = 1,
                lastSeq = scanned,
                unchainedCount = unchained,
                anomalyCode = code,
                anomalySeq = seq,
            ),
        )

    @Test
    fun checkingSaysWhatItIsDoing() {
        assertEquals("Reading every entry to confirm none was changed.", chainDetailWords(ChainState.Verifying))
    }

    @Test
    fun anIntactRecordSaysHowManyEntriesWereChecked() {
        assertEquals("Record intact · 16 entries checked", chainDetailWords(done(ok = true, scanned = 16)))
    }

    @Test
    fun olderEntriesOutsideTheCheckAreCounted() {
        assertEquals(
            "Record intact · 20 entries checked · 4 older entries outside the check",
            chainDetailWords(done(ok = true, scanned = 20, unchained = 4)),
        )
        assertEquals(
            "Record intact · 1 entry checked · 1 older entry outside the check",
            chainDetailWords(done(ok = true, scanned = 1, unchained = 1)),
        )
    }

    @Test
    fun aBrokenRecordSaysSo() {
        assertEquals("Record not intact. 10 entries checked.", chainDetailWords(done(ok = false, scanned = 10)))
    }

    @Test
    fun noTechnicalWordsOnAnyLine() {
        val lines = listOf(
            chainDetailWords(ChainState.Verifying),
            chainDetailWords(ChainState.Failed("x")),
            chainDetailWords(done(ok = true, scanned = 16, unchained = 2)),
            chainDetailWords(done(ok = false, scanned = 16)),
        )
        for (line in lines) {
            for (word in listOf("SHA", "seq", "legacy", "unchained", "chain", "anomal")) {
                assertFalse(line.contains(word, ignoreCase = true), "\"$line\" says \"$word\"")
            }
        }
    }

    @Test
    fun everyBreakIsSaidInWordsWhateverTheCodesCase() {
        assertEquals("Entry #7 was changed after it was written.", anomalyWords("ENTRY_HASH_MISMATCH", 7))
        assertEquals("An entry is missing before entry #7.", anomalyWords("seq_gap", 7))
        assertEquals("Entry #7 does not follow on from the entry before it.", anomalyWords("prev_hash_mismatch", 7))
        assertEquals("The newest entry does not match the sealed record.", anomalyWords("head_mismatch", null))
        assertEquals("An entry does not match the sealed record.", anomalyWords(null, null))
    }
}
