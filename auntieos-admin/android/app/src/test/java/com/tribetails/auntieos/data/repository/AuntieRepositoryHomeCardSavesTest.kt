package com.tribetails.auntieos.data.repository

import com.google.android.gms.tasks.Tasks
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.functions.HttpsCallableReference
import com.google.firebase.functions.HttpsCallableResult
import com.tribetails.auntieos.data.api.N8nApi
import io.mockk.every
import io.mockk.mockk
import io.mockk.slot
import kotlinx.coroutines.runBlocking
import org.junit.Assert.assertEquals
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/**
 * THE WIRE for #2285: the Supplies and Expiration cards' saves. The view-model
 * tests mock these methods out, so only a FirebaseFunctions-level test sees the
 * callable name and the exact payload. The household assertion matters most:
 * the server stores what it is given, so a payload that dropped `kinfolkId`
 * on an edit would clear the row's household.
 */
class AuntieRepositoryHomeCardSavesTest {

    private val n8nApi = mockk<N8nApi>()

    private fun repoWith(functions: FirebaseFunctions): AuntieRepository {
        val gate = mockk<AuthGate>()
        every { gate.ensureAuthenticated() } returns Unit
        return AuntieRepository(n8n = n8nApi, authGate = gate, functionsOverride = functions)
    }

    private fun stub(functions: FirebaseFunctions, name: String, data: Any?): io.mockk.CapturingSlot<Any> {
        val ref = mockk<HttpsCallableReference>()
        val result = mockk<HttpsCallableResult>(relaxed = true)
        every { result.getData() } returns data
        val sent = slot<Any>()
        every { ref.call(capture(sent)) } returns Tasks.forResult(result)
        every { functions.getHttpsCallable(name) } returns ref
        return sent
    }

    @Test
    fun `a new supply goes to upsertSupply with every field and no id`() = runBlocking {
        val functions = mockk<FirebaseFunctions>()
        val sent = stub(functions, "upsertSupply", mapOf("id" to "s1"))

        val id = repoWith(functions).upsertSupply(null, "Poop bags", "rolls", 4, 10).getOrThrow()

        assertEquals("s1", id)
        assertEquals(mapOf("name" to "Poop bags", "unit" to "rolls", "onHand" to 4, "par" to 10), sent.captured)
    }

    @Test
    fun `an edited supply carries its id`() = runBlocking {
        val functions = mockk<FirebaseFunctions>()
        val sent = stub(functions, "upsertSupply", mapOf("id" to "s9"))

        repoWith(functions).upsertSupply("s9", "Treats", "bags", 40, 6).getOrThrow()

        assertEquals("s9", (sent.captured as Map<*, *>)["supplyId"])
    }

    @Test
    fun `an expiration always sends its household, empty for none`() = runBlocking {
        val functions = mockk<FirebaseFunctions>()
        val sent = stub(functions, "upsertExpiration", mapOf("id" to "e4"))

        repoWith(functions).upsertExpiration("e4", "Rabies cert", "2027-01-15", "vetRecord", "").getOrThrow()

        val payload = sent.captured as Map<*, *>
        assertTrue(payload.containsKey("kinfolkId"))
        assertEquals("", payload["kinfolkId"])
        assertEquals("e4", payload["expirationId"])
    }

    @Test
    fun `a new expiration sends no id`() = runBlocking {
        val functions = mockk<FirebaseFunctions>()
        val sent = stub(functions, "upsertExpiration", mapOf("id" to "e9"))

        repoWith(functions).upsertExpiration(null, "Side gate code", "2027-03-01", "gateCode", "kf1").getOrThrow()

        assertEquals(
            mapOf("label" to "Side gate code", "dateIso" to "2027-03-01", "kind" to "gateCode", "kinfolkId" to "kf1"),
            sent.captured,
        )
    }

    @Test
    fun `an answer with no id is a failure, never a fake success`() = runBlocking {
        val functions = mockk<FirebaseFunctions>()
        stub(functions, "upsertSupply", mapOf("ok" to true))

        assertFalse(repoWith(functions).upsertSupply(null, "Bags", "rolls", 1, 1).isSuccess)
    }
}
