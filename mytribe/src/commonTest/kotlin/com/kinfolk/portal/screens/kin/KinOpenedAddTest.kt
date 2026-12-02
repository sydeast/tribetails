package com.kinfolk.portal.screens.kin

import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.KinPayload
import com.kinfolk.portal.portal.PortalApi
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFalse
import kotlin.test.assertNull

/**
 * #2446: when the office and the household add the same Kin within a minute,
 * the add becomes the office's Kin unless the household had already opened
 * that Kin's page. The app tells the server which pages it opened.
 */
class KinOpenedAddTest {

    private fun fake(kinId: String = "new-1") = FakeFunctionsClient().apply {
        stub("addKin", buildJsonObject { put("kinId", kinId) })
        stub("getMyKin", buildJsonObject { put("kin", buildJsonArray { }) })
    }

    @Test
    fun `addKin sends no opened list when there is none, as before`() = runTest {
        val fns = fake()
        PortalApi(fns).addKin(kinfolkId = "fam1", kin = KinPayload(name = "Rex"))
        val (name, args) = fns.calls.single()
        assertEquals("addKin", name)
        assertFalse(args!!.containsKey("openedKinIds"))
    }

    @Test
    fun `addKin sends the opened Kin ids`() = runTest {
        val fns = fake()
        PortalApi(fns).addKin(kinfolkId = "fam1", kin = KinPayload(name = "Rex"), openedKinIds = listOf("k1", "k2"))
        val sent = fns.calls.single().second!!["openedKinIds"]!!.jsonArray
        assertEquals(listOf("k1", "k2"), sent.map { it.jsonPrimitive.content })
    }

    @Test
    fun `a Kin page opened here goes with the next add, once`() = runTest {
        val fns = fake()
        val controller = KinController("fam1", PortalApi(fns), this)
        controller.noteOpened("k-office")
        controller.noteOpened("k-office")
        controller.noteOpened("")
        assertNull(controller.addAndReload(KinPayload(name = "Biscuit")))
        val add = fns.calls.first { it.first == "addKin" }.second!!
        assertEquals(listOf("k-office"), (add["openedKinIds"] as JsonArray).map { it.jsonPrimitive.content })
    }

    @Test
    fun `an add that became the office Kin reloads the roster and reports no error`() = runTest {
        val fns = fake(kinId = "office-1")
        val controller = KinController("fam1", PortalApi(fns), this)
        assertNull(controller.addAndReload(KinPayload(name = "Biscuit")))
        assertEquals(listOf("addKin", "getMyKin"), fns.calls.map { it.first })
        assertFalse(fns.calls.first().second!!.containsKey("openedKinIds"))
    }
}
