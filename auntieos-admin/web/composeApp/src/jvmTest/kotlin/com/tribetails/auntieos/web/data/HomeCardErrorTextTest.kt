package com.tribetails.auntieos.web.data

import kotlinx.coroutines.runBlocking
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse

/**
 * #2288: the Supplies and Expiration cards never print a decoder's message or
 * a function name. An answer the console cannot read says so in plain words.
 */
class HomeCardErrorTextTest {

    private val client = FirestoreClient()

    @BeforeTest
    fun setUp() = JvmFirestoreFixtures.clear()

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    @Test
    fun anUnreadableAnswerOnEitherCardReadsAsPlainWords() {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listSupplies" to "not json",
            "adjustSupply" to "not json",
            "listExpirations" to "not json",
        )
        val results = runBlocking {
            listOf(client.listSupplies(), client.adjustSupply("s1", 1), client.listExpirations())
        }
        for (r in results) {
            val message = (r as WriteResult.Err).message
            assertEquals(HOME_CARD_UNREADABLE, message)
            assertFalse(Regex("[a-z][A-Za-z]+[A-Z][a-z]+").containsMatchIn(message), "no function name: $message")
        }
    }
}
