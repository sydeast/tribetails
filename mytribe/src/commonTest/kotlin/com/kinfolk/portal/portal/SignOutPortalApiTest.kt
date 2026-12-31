package com.kinfolk.portal.portal

import com.kinfolk.portal.firebase.FakeFunctionsClient
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

/** #2909: the Activity Log can only say where a sign-out came from if the app says so. */
class SignOutPortalApiTest {
    @Test
    fun signOutAllDevices_saysWhichAppItCameFrom() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("signOutAllDevices", buildJsonObject { })
        PortalApi(fake).signOutAllDevices()
        val (name, payload) = fake.calls.single()
        assertEquals("signOutAllDevices", name)
        val source = payload!!.getValue("source").jsonPrimitive.content
        // The three values the server knows (functions/src/auth/signOutAllDevices.ts).
        assertTrue(source in setOf("web", "android", "desktop"), source)
    }
}
