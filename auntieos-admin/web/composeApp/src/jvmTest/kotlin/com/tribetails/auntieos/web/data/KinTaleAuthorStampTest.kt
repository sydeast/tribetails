package com.tribetails.auntieos.web.data

import kotlinx.coroutines.runBlocking
import kotlin.test.AfterTest
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * A KinTale the desktop console makes records who made it, as admin web and
 * Android already do: the signed-in uid as `authorId`. It used to go out as
 * the model's default "".
 */
class KinTaleAuthorStampTest {

    @AfterTest
    fun tearDown() {
        JvmFirestoreFixtures.createdKinTaleReports = null
        FirebaseRestAuth.authState.value = null
    }

    @Test
    fun `a new KinTale is written with the signed-in uid as its author`() {
        val created = mutableListOf<KinCareReport>()
        JvmFirestoreFixtures.createdKinTaleReports = created
        FirebaseRestAuth.authState.value = AuthUser(uid = "auntie-1", email = null)

        val r = runBlocking { FirestoreClient().createKinTaleReport(KinCareReport(sessionId = "s1", kinfolkId = "k1")) }

        assertEquals(WriteResult.Ok("r-created-1"), r)
        assertEquals("auntie-1", created.single().authorId)
    }

    @Test
    fun `an author the caller already set is kept`() {
        assertEquals("owner-1", stampKinTaleAuthor(KinCareReport(authorId = "owner-1"), "auntie-1").authorId)
    }

    @Test
    fun `nobody signed in leaves it blank`() {
        assertEquals("", stampKinTaleAuthor(KinCareReport(), "").authorId)
    }
}
