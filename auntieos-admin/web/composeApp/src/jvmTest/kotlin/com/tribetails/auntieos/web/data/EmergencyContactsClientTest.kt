package com.tribetails.auntieos.web.data

import kotlinx.coroutines.runBlocking
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class EmergencyContactsClientTest {

    @AfterTest
    fun tearDown() {
        JvmFirestoreFixtures.callableResponses = emptyMap()
        JvmFirestoreFixtures.callableErrors = emptyMap()
        JvmFirestoreFixtures.lastWrite = null
        JvmFirestoreFixtures.lastCallableName = null
        JvmFirestoreFixtures.lastCallablePayloadJson = null
    }

    @Test
    fun listDecodesContactsAndCanEdit() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "listEmergencyContacts" to """{"contacts":[{"name":"Rae","phone":"+18055550199","relationship":null,"recordedAt":null,"updatedAt":null}],"canEdit":true,"legacy":false}""",
        )
        val r = FirestoreClient().listEmergencyContacts("kf1")
        assertTrue(r is WriteResult.Ok)
        assertEquals("Rae", r.value.contacts.single().name)
        assertTrue(r.value.canEdit)
        assertEquals("""{"kinfolkId":"kf1"}""", JvmFirestoreFixtures.lastCallablePayloadJson)
    }

    @Test
    fun saveSendsSlotsInOrderWithRelationshipClearedAsNull() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("saveEmergencyContacts" to """{"contacts":[]}""")
        val r = FirestoreClient().saveEmergencyContacts("kf1", listOf(EmergencyContactDraft(" Rae ", "8055550199", ""), EmergencyContactDraft("Lee", "8055550177", "Neighbour")))
        assertTrue(r is WriteResult.Ok)
        assertEquals("saveEmergencyContacts", JvmFirestoreFixtures.lastCallableName)
        assertEquals(
            Json.parseToJsonElement("""{"kinfolkId":"kf1","contacts":[{"name":"Rae","phone":"8055550199","relationship":null},{"name":"Lee","phone":"8055550177","relationship":"Neighbour"}]}"""),
            Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson!!),
        )
    }

    @Test
    fun anUnreadableAnswerIsAnError() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("listEmergencyContacts" to """{}""", "saveEmergencyContacts" to """{"ok":true}""")
        assertTrue(FirestoreClient().listEmergencyContacts("kf1") is WriteResult.Err)
        assertTrue(FirestoreClient().saveEmergencyContacts("kf1", listOf(EmergencyContactDraft("Rae", "805"))) is WriteResult.Err)
    }

    private val onFile = Kinfolk(
        _id = "kf1",
        firstName = "Dana",
        lastName = "Mercer",
        status = "prospect",
        outstandingBalance = "42.50",
        tags = listOf("VIP"),
        gateCode = "1234",
        emergencyContacts = buildJsonArray { add(buildJsonObject { put("name", "Rae") }) },
        emergencyContactName = "Rae",
    )

    /**
     * #829 review: the desktop update used to send the whole model, so it
     * overwrote concurrent changes to fields the form never touched. An edit that
     * changes one field is now a MERGE naming only that field; unchanged
     * outstandingBalance, status and tags are never in the mask. No token in a
     * test, so the write fails after recording what it was asked to do.
     */
    @Test
    fun anEditChangingOneFieldNamesOnlyThatField() = runBlocking {
        val r = FirestoreClient().updateKinfolk(onFile, onFile.copy(gateCode = "9999"))
        assertTrue(r is WriteResult.Err)
        val w = JvmFirestoreFixtures.lastWrite
        assertEquals("MERGE", w?.op)
        assertEquals("kinfolk", w?.collection)
        assertEquals("kf1", w?.id)
        // #2155: plus the last-change stamp, so Recently Updated moves the household.
        assertEquals(setOf("gateCode", "updatedAt"), w?.fields)
    }

    @Test
    fun aTagSaveNamesOnlyTags() = runBlocking {
        FirestoreClient().updateKinfolkTags(onFile, listOf("VIP", "Cats"))
        assertEquals(setOf("tags", "updatedAt"), JvmFirestoreFixtures.lastWrite?.fields)
    }

    /**
     * #1271: the profile keeps the household it LOADED while its tags panel
     * saves. "Add Cats, then remove it" ends on the list that record already
     * held, and the old diff wrote nothing, so Cats stayed on the household.
     */
    @Test
    fun aTagSaveIsSentEvenWhenItMatchesTheLoadedRecord() = runBlocking {
        FirestoreClient().updateKinfolkTags(onFile, listOf("VIP", "Cats"))
        JvmFirestoreFixtures.lastWrite = null
        FirestoreClient().updateKinfolkTags(onFile, listOf("VIP"))
        val w = JvmFirestoreFixtures.lastWrite
        assertEquals("MERGE", w?.op)
        assertEquals("kinfolk", w?.collection)
        assertEquals(setOf("tags", "updatedAt"), w?.fields)
    }

    @Test
    fun anUnchangedSaveWritesNothing() = runBlocking {
        val r = FirestoreClient().updateKinfolk(onFile, onFile.copy())
        assertEquals(false, (r as WriteResult.Ok).value, "Ok(false): nothing was written")
        assertEquals(null, JvmFirestoreFixtures.lastWrite)
    }

    /**
     * #2155: admin web and Android stamp `updatedAt` on every household edit; this
     * console stamped nothing, so a desktop edit never moved the household under
     * Recently Updated. The stamp is added once, replaces any stale `updatedAt`
     * the diff carried, and an empty diff stays empty (no write, no stamp).
     */
    @Test
    fun theLastChangeStampIsAddedOnceAndNeverToAnEmptyDiff() {
        val gate = KinfolkFieldChange(listOf("gateCode"), kotlinx.serialization.json.JsonPrimitive("9999"))
        val stale = KinfolkFieldChange(listOf("updatedAt"), kotlinx.serialization.json.JsonPrimitive("2020-01-01T00:00:00Z"))
        val stamped = withKinfolkUpdatedAt(listOf(gate, stale), "2026-11-13T10:00:00.000Z")
        assertEquals(listOf(listOf("gateCode"), listOf("updatedAt")), stamped.map { it.path })
        assertEquals("2026-11-13T10:00:00.000Z", stamped.last().value?.jsonPrimitive?.content)
        assertTrue(withKinfolkUpdatedAt(emptyList(), "2026-11-13T10:00:00.000Z").isEmpty())
    }

    @Test
    fun theDiffNeverCarriesAnEmergencyContactKeyOrTheId() {
        val edited = onFile.copy(
            firstName = "Dani",
            emergencyContacts = null,
            emergencyContactName = "",
            emergencyContactPhone = "805",
        )
        assertEquals(listOf(listOf("firstName")), kinfolkChanges(onFile, edited).map { it.path })
        assertTrue(kinfolkChanges(onFile, onFile.copy(_id = "other")).isEmpty())
    }

    private val withCustomFields = onFile.copy(formValues = mapOf("petName" to "Biscuit", "pet.vet" to "Dr Lee", "notes" to "gate sticks"))

    /**
     * #829 review: editing one custom field names only `formValues.<thatKey>`, so
     * another admin's concurrent change to a different key survives.
     */
    @Test
    fun changingOneCustomFieldNamesOnlyThatKey() = runBlocking {
        FirestoreClient().updateKinfolk(withCustomFields, withCustomFields.copy(formValues = withCustomFields.formValues + ("petName" to "Pepper")))
        assertEquals("MERGE", JvmFirestoreFixtures.lastWrite?.op)
        assertEquals(setOf("formValues.petName", "updatedAt"), JvmFirestoreFixtures.lastWrite?.fields)
    }

    @Test
    fun aKeyWithADotIsQuotedAndARemovedKeyIsADelete() = runBlocking {
        val edited = withCustomFields.copy(formValues = mapOf("petName" to "Biscuit", "pet.vet" to "Dr Ruiz"))
        FirestoreClient().updateKinfolk(withCustomFields, edited)
        assertEquals(setOf("formValues.`pet.vet`", "formValues.notes", "updatedAt"), JvmFirestoreFixtures.lastWrite?.fields)
        val changes = kinfolkChanges(withCustomFields, edited)
        assertEquals(null, changes.single { it.path == listOf("formValues", "notes") }.value, "a removed key is a delete")
    }

    /** #890: a create is the createKinfolk callable, never a direct write, and its body has no Emergency Contact key. */
    @Test
    fun aKinfolkCreateGoesThroughTheCallableWithNoEmergencyContactKey() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("createKinfolk" to """{"kinfolkId":"kf-new","duplicateOf":null}""")
        val r = FirestoreClient().createKinfolk(Kinfolk(firstName = "Dana"))
        assertTrue(r is WriteResult.Ok)
        assertEquals(KinfolkCreated("kf-new", null), r.value)
        assertEquals("createKinfolk", JvmFirestoreFixtures.lastCallableName)
        assertNull(JvmFirestoreFixtures.lastWrite, "a create is never a direct write")
        val sent = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson.orEmpty()).jsonObject["kinfolk"]?.jsonObject.orEmpty()
        assertEquals("Dana", sent["firstName"]?.jsonPrimitive?.content)
        for (key in KINFOLK_WRITE_EXCLUDED_KEYS) assertTrue(key !in sent, "$key must not be in the create body")
    }

    /** #2237: the Emergency Contact phones go along to be checked, never inside the household body. */
    @Test
    fun aCreateSendsTheEmergencyContactPhonesToBeChecked() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("createKinfolk" to """{"kinfolkId":"kf-new","duplicateOf":null}""")
        FirestoreClient().createKinfolk(Kinfolk(firstName = "Dana"), null, listOf(" 805-555-0199 ", ""))
        val payload = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson.orEmpty()).jsonObject
        assertEquals(listOf("805-555-0199"), payload["emergencyContactPhones"]?.jsonArray?.map { it.jsonPrimitive.content })
        assertTrue("emergencyContactPhones" !in payload["kinfolk"]?.jsonObject.orEmpty())
        FirestoreClient().createKinfolk(Kinfolk(firstName = "Dana"))
        val bare = Json.parseToJsonElement(JvmFirestoreFixtures.lastCallablePayloadJson.orEmpty()).jsonObject
        assertTrue("emergencyContactPhones" !in bare)
    }

    @Test
    fun aDuplicateOfAnswerNamesTheExistingHousehold() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("createKinfolk" to """{"kinfolkId":"kf-existing","duplicateOf":"kf-existing"}""")
        val r = FirestoreClient().createKinfolk(Kinfolk(firstName = "Dana"))
        assertTrue(r is WriteResult.Ok)
        assertEquals(KinfolkCreated("kf-existing", "kf-existing"), r.value)
    }

    @Test
    fun aCreateAnswerWithNoIdIsAnError() = runBlocking {
        JvmFirestoreFixtures.callableResponses = mapOf("createKinfolk" to """{"duplicateOf":null}""")
        val r = FirestoreClient().createKinfolk(Kinfolk(firstName = "Dana"))
        assertTrue(r is WriteResult.Err)
        assertEquals("createKinfolk returned no household id", r.message)
    }
}
