package com.tribetails.auntieos.data.repository

import com.google.android.gms.tasks.Tasks
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.firestore.CollectionReference
import com.google.firebase.firestore.DocumentReference
import com.google.firebase.firestore.FirebaseFirestore
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.domain.TestMode
import io.mockk.coEvery
import io.mockk.every
import io.mockk.mockk
import io.mockk.verify
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * #2541: saving a KinTale DRAFT writes the KinTale only. It used to append the
 * draft's id to the visit's `reportIds` too, so admin web's visit detail read
 * "KinTales sent 1" for a visit whose only KinTale had never been sent. The
 * `sendKinTaleReport` callable appends the id when the KinTale is sent.
 */
class KinCareRepositoryDraftCreateTest {

    private fun passingAuthGate(): AuthGate {
        val gate = mockk<AuthGate>()
        every { gate.ensureAuthenticated() } returns Unit
        coEvery { gate.requireTestMode() } returns TestMode.OFF
        return gate
    }

    @Test
    fun `saving a draft writes the KinTale and leaves the visit's reportIds alone`() = runBlocking {
        val firestore = mockk<FirebaseFirestore>()
        val reports = mockk<CollectionReference>()
        val docRef = mockk<DocumentReference>()
        every { firestore.collection("kin_care_reports") } returns reports
        every { reports.document() } returns docRef
        every { docRef.id } returns "draft-1"
        every { docRef.set(any()) } returns Tasks.forResult(null)
        val auth = mockk<FirebaseAuth>()
        every { auth.currentUser } returns null

        val repo = KinCareRepository(
            authGate = passingAuthGate(),
            firestoreProvider = { firestore },
            authProvider = { auth },
        )
        val result = repo.createKinCareReport(
            KinCareReport(sessionId = "visit-1", kinfolkId = "kf1", status = "DRAFT"),
        )

        assertTrue(result.isSuccess)
        assertEquals("draft-1", result.getOrNull())
        verify(exactly = 1) { docRef.set(any()) }
        verify(exactly = 0) { firestore.collection("kin_care_sessions") }
    }
}
