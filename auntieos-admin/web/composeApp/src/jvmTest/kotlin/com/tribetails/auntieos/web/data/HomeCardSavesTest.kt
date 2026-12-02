package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.screens.home.allExpirations
import com.tribetails.auntieos.web.screens.home.householdChoices
import com.tribetails.auntieos.web.screens.home.supplyCountOrNull
import com.tribetails.auntieos.web.screens.home.upcomingExpirations
import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.jsonObject
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertIs
import kotlin.test.assertNull

/**
 * #2285: the Supplies and Expiration cards' add/edit saves on the desktop
 * console. The household assertion matters most: the server stores what it is
 * given, so a payload that dropped `kinfolkId` on an edit would clear it.
 */
class HomeCardSavesTest {

    private val client = FirestoreClient()

    @BeforeTest
    fun setUp() = JvmFirestoreFixtures.clear()

    @AfterTest
    fun tearDown() = JvmFirestoreFixtures.clear()

    private fun sent(): JsonObject = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson!!).jsonObject

    @Test
    fun aNewSupplyGoesToUpsertSupplyWithEveryFieldAndNoId() {
        JvmFirestoreFixtures.callableResponses = mapOf("upsertSupply" to """{"id":"s1"}""")
        val r = runBlocking { client.upsertSupply(null, "Poop bags", "rolls", 4, 10) }
        assertEquals("s1", assertIs<WriteResult.Ok<String>>(r).value)
        assertEquals("upsertSupply", JvmFirestoreFixtures.lastCallableName)
        assertEquals(
            JsonObject(
                mapOf(
                    "name" to JsonPrimitive("Poop bags"),
                    "unit" to JsonPrimitive("rolls"),
                    "onHand" to JsonPrimitive(4),
                    "par" to JsonPrimitive(10),
                ),
            ),
            sent(),
        )
    }

    @Test
    fun anEditedSupplyCarriesItsId() {
        JvmFirestoreFixtures.callableResponses = mapOf("upsertSupply" to """{"id":"s9"}""")
        runBlocking { client.upsertSupply("s9", "Treats", "bags", 40, 6) }
        assertEquals(JsonPrimitive("s9"), sent()["supplyId"])
    }

    @Test
    fun anExpirationAlwaysSendsItsHouseholdEmptyForNone() {
        JvmFirestoreFixtures.callableResponses = mapOf("upsertExpiration" to """{"id":"e4"}""")
        runBlocking { client.upsertExpiration("e4", "Rabies cert", "2027-01-15", "vetRecord", "") }
        val payload = sent()
        assertEquals(JsonPrimitive(""), payload["kinfolkId"])
        assertEquals(JsonPrimitive("e4"), payload["expirationId"])
        assertEquals(JsonPrimitive("vetRecord"), payload["kind"])
    }

    @Test
    fun anAnswerWithNoIdIsAFailureInPlainWords() {
        JvmFirestoreFixtures.callableResponses = mapOf("upsertSupply" to """{"ok":true}""", "upsertExpiration" to "not json")
        val a = runBlocking { client.upsertSupply(null, "Bags", "rolls", 1, 1) }
        val b = runBlocking { client.upsertExpiration(null, "Gate", "2027-01-01", "gateCode", "") }
        assertEquals(HOME_CARD_UNREADABLE, assertIs<WriteResult.Err>(a).message)
        assertEquals(HOME_CARD_UNREADABLE, assertIs<WriteResult.Err>(b).message)
    }

    @Test
    fun aCountIsAWholeNumberFromZeroUp() {
        assertEquals(0, supplyCountOrNull("0"))
        assertEquals(12, supplyCountOrNull(" 12 "))
        assertNull(supplyCountOrNull("-1"))
        assertNull(supplyCountOrNull("2.5"))
        assertNull(supplyCountOrNull("1000001"))
    }

    @Test
    fun showAllKeepsLapsedAndFarOffRowsAndEveryRowCarriesItsId() {
        val items = listOf(
            ExpirationItem("far", "Far", "2027-09-30", "", "card"),
            ExpirationItem("vague", "Vague", "Net 30", "", "other"),
            ExpirationItem("past", "Past", "2026-07-10", "", "license"),
        )
        val rows = allExpirations(items, "2026-07-20")
        assertEquals(listOf("past", "far", "vague"), rows.map { it.id })
        assertEquals(-10, rows[0].daysUntil)
        assertEquals(
            "e7",
            upcomingExpirations(listOf(ExpirationItem("e7", "Soon", "2026-07-25", "", "gateCode")), "2026-07-20").single().id,
        )
    }

    @Test
    fun householdChoicesNameEachHouseholdHideArchivedAndKeepTheRowsOwn() {
        val list = listOf(
            Kinfolk(_id = "kf1", firstName = "Ada", lastName = "Brooks"),
            Kinfolk(_id = "kf3", firstName = "Old", lastName = "Gone", status = "archived"),
            Kinfolk(_id = "kf2", firstName = "Cy", lastName = "Adams"),
        )
        assertEquals(listOf("No household", "Cy Adams", "Ada Brooks"), householdChoices(list, false, "").map { it.label })
        assertEquals(listOf("No household", "Cy Adams", "Ada Brooks", "Old Gone"), householdChoices(list, false, "kf3").map { it.label })
        assertEquals("A household no longer listed", householdChoices(list, false, "kf-gone")[1].label)
        assertEquals("Current household", householdChoices(null, true, "kf1")[1].label)
        assertEquals("kf1", householdChoices(null, false, "kf1")[1].id)
    }
}
