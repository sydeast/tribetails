@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.tribe

import androidx.compose.ui.test.assert
import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.performScrollTo
import androidx.compose.ui.test.performTextClearance
import androidx.compose.ui.test.performTextInput
import androidx.compose.ui.test.performTextReplacement
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.firebase.FunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonArray
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue

class TribeScreenTest {

    /** #829: the Emergency Contacts card reads through its own callable. */
    private fun FakeFunctionsClient.stubEmergencyContacts(canEdit: Boolean = true, withRae: Boolean = false) {
        stub("listEmergencyContacts", buildJsonObject {
            put("contacts", buildJsonArray {
                if (withRae) add(buildJsonObject {
                    put("name", "Rae Mercer"); put("phone", "+18055550199"); put("relationship", JsonNull)
                    put("recordedAt", JsonNull); put("updatedAt", JsonNull)
                })
            })
            put("canEdit", canEdit); put("legacy", false)
        })
    }

    @Test
    fun loadsProfileAndHomeAccess() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "The Foster")
                put("customFields", buildJsonArray {})
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", "1234")
                put("keyLocation", "Under frog statue")
                put("wifiPassword", "TribeNet_5G")
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
        })
        fake.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Tribe Profile").assertIsDisplayed()
        onNodeWithText("Home Information").assertIsDisplayed()
        onNodeWithText("Family Display Name").assertIsDisplayed()
        // Save sits at the bottom of a tall scrollable settings form.
        onNodeWithText("Save Changes").performScrollTo().assertIsDisplayed()
    }
    /** #1915, #2273: a card title and the page title carry no sentence under them (ruling 2026-09-11). */
    @Test
    fun noSentenceUnderAnyTitle() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "The Foster")
                put("customFields", buildJsonArray {})
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", "1234")
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
        })
        fake.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Home Information").assertIsDisplayed()
        listOf(
            "The details your Aunties rely on",
            "How your household shows up across MyTribe",
            "Shared only with the Aunties booked for your visits",
            "The first call your Auntie makes if something is off",
            "Adjust what each member of your Tribe can see and do",
            "Add a partner, family member, or trusted friend to your Tribe",
        ).forEach { line -> onAllNodesWithText(line, substring = true).assertCountEquals(0) }
    }

    private fun FakeFunctionsClient.stubProfileWithSavedField(canEditHomeDetails: Boolean? = null) {
        stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "X")
                put("customFields", buildJsonArray {
                    add(buildJsonObject {
                        put("key", "k1")
                        put("label", "Anniversary")
                        put("value", "Oct 14")
                    })
                })
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull)
                put("keyLocation", JsonNull)
                put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
            // Optional: existing callers that don't care about Home access leave
            // this null and the field is omitted, same as before this parameter
            // existed (#933 item 3).
            if (canEditHomeDetails != null) put("canEditHomeDetails", canEditHomeDetails)
        })
    }

    @Test
    fun customFields_readOnlyDisplay_noAddControls() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        // Saved field still shows read-only (no data is hidden).
        onNodeWithText("Anniversary").assertIsDisplayed()
        onNodeWithText("Oct 14").assertIsDisplayed()
        // Read-only fields say who owns them instead of looking broken.
        onNodeWithText("Set by your Auntie. Ask them to update these.").assertIsDisplayed()
        // The legacy add-field editor was removed: a kinfolk can never add fields.
        onNodeWithText("Add Profile Field").assertDoesNotExist()
        onNodeWithText("Add Home Field").assertDoesNotExist()
    }

    @Test
    fun blankDisplayName_showsSaveHelper() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "")
                put("customFields", buildJsonArray {})
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull)
                put("keyLocation", JsonNull)
                put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
        })
        fake.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        // Save is gated on a display name; the gate explains itself inline.
        onNodeWithText("Add a display name to save.").assertIsDisplayed()
    }

    private fun FakeFunctionsClient.stubProfileWithVetClinicFields() {
        stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "The Foster")
                put("customFields", buildJsonArray {
                    add(buildJsonObject { put("key", "vetClinicName"); put("label", "Vet Clinic"); put("value", "Ridgeline Animal Hospital") })
                    add(buildJsonObject { put("key", "vetClinicPhone"); put("label", "Vet Clinic Phone"); put("value", "805-555-0170") })
                    add(buildJsonObject { put("key", "vetClinicAddress"); put("label", "Vet Clinic Address"); put("value", "12 Ridge Rd") })
                })
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull)
                put("keyLocation", JsonNull)
                put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
        })
    }

    /**
     * #872: a household with a saved vet clinic used to see it twice on
     * Android. Each value must render exactly once. After #1378 the free-text
     * rows are legacy: shown read-only in the Vet Clinic card, never as a second
     * "Set by your Auntie" copy.
     */
    @Test
    fun vetClinicCustomFields_showOnlyInTheVetClinicCard_neverAsAReadOnlyDuplicate() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetClinicFields()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Ridgeline Animal Hospital").performScrollTo().assertIsDisplayed()
        assertEquals(1, onAllNodesWithText("Ridgeline Animal Hospital").fetchSemanticsNodes().size)
        assertEquals(1, onAllNodesWithText("(805) 555-0170 \u00b7 12 Ridge Rd").fetchSemanticsNodes().size)
        onNodeWithTag("vet-legacy").assertExists()
        onNodeWithText("Set by your Auntie. Ask them to update these.").assertDoesNotExist()
        onNodeWithText("PROFILE FIELDS").assertDoesNotExist()
    }
    // ---- #1378: the Vet Clinic card picks a catalog clinic by id, like portal web ----
    private fun clinicJson(id: String, name: String, phone: String = "", address: String = "", emergency: Boolean = false) =
        buildJsonObject {
            put("id", id); put("name", name); put("phone", phone); put("address", address)
            put("website", ""); put("googleMapsUrl", ""); put("isEmergency", emergency)
        }
    private fun FakeFunctionsClient.stubCatalog(vararg clinics: JsonObject) =
        stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray { clinics.forEach { add(it) } }) })
    private fun FakeFunctionsClient.stubProfileWithVetRows(vararg rows: Triple<String, String, String>) {
        stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3"); put("displayName", "The Foster")
                put("customFields", buildJsonArray {
                    rows.forEach { (k, l, v) -> add(buildJsonObject { put("key", k); put("label", l); put("value", v) }) }
                })
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull); put("keyLocation", JsonNull); put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {}); put("updatedAtMs", JsonNull)
            })
        })
        stubEmergencyContacts()
        stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        stub("setHouseholdVet", buildJsonObject { put("ok", true); put("vetClinic", JsonNull) })
    }
    /** #1917: the clinic ids setHouseholdVet was called with, in order. */
    private fun FakeFunctionsClient.householdVetCalls(): List<String> =
        calls.filter { it.first == "setHouseholdVet" }.map { it.second!!["clinicId"]!!.jsonPrimitive.content }
    private fun FakeFunctionsClient.savedProfile(): Pair<List<Pair<String, String>>, List<String>> {
        val payload = calls.last { it.first == "saveTribeProfile" }.second!!
        val rows = payload["customFields"]!!.jsonArray.map {
            it.jsonObject["key"]!!.jsonPrimitive.content to it.jsonObject["value"]!!.jsonPrimitive.content
        }
        val removed = (payload["removeCustomFieldKeys"] as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty()
        return rows to removed
    }
    @Test
    fun vetClinic_linkedId_showsNameFormattedPhoneAndAddress_neverTheId() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("vetClinicId", "Vet Clinic", "c-77"))
        fake.stubCatalog(clinicJson("c-77", "Ridgeline Animal Hospital", "+18055550170", "12 Ridge Rd", emergency = true))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-on-file").performScrollTo().assertIsDisplayed()
        onNodeWithText("Ridgeline Animal Hospital \u00b7 24hr").assertExists()
        onNodeWithText("(805) 555-0170 \u00b7 12 Ridge Rd").assertExists()
        assertEquals(0, onAllNodesWithText("c-77").fetchSemanticsNodes().size)
    }
    /** #1917: a pick is saved the moment it is made, and the page Save leaves the clinic alone. */
    @Test
    fun vetClinic_searchAndPick_savesAtOnce_andSaveDoesNotSendTheRow() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("allergy", "Allergies", "Chicken"))
        fake.stubCatalog(clinicJson("c-1", "Ridgeline Animal Hospital", "8055550170", "12 Ridge Rd"), clinicJson("c-2", "Harbor Vet"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performTextInput("ridge")
        waitForIdle()
        onNodeWithTag("vet-match-c-1").performScrollTo().performClick()
        waitForIdle()
        assertEquals(listOf("c-1"), fake.householdVetCalls(), "saved on the pick, before any Save")
        assertTrue(fake.calls.none { it.first == "saveTribeProfile" }, "the pick needs no page Save")
        onNodeWithTag("vet-on-file").performScrollTo().assertIsDisplayed()
        onNodeWithText("(805) 555-0170 \u00b7 12 Ridge Rd").assertExists()
        onNodeWithTag("vet-saved").assertExists()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val (rows, removed) = fake.savedProfile()
        assertTrue(rows.none { it.first == "vetClinicId" }, "the page Save never sends the clinic row: $rows")
        assertTrue(rows.none { it.first == "vetClinicName" || it.first == "vetClinicPhone" || it.first == "vetClinicAddress" }, "sent $rows")
        assertTrue("allergy" to "Chicken" in rows, "the unrelated field rides along: $rows")
        assertEquals(emptyList(), removed)
        assertTrue(fake.calls.none { it.first == "submitVetClinic" })
        assertEquals(1, fake.householdVetCalls().size, "Save made no second vet call")
    }
    /** #1908 kin-vet: the dropdown lists the whole area list as soon as the search box is focused. */
    @Test
    fun vetClinic_listOpensOnFocus_withEveryClinic() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows()
        fake.stubCatalog(clinicJson("c-1", "Ridgeline Animal Hospital"), clinicJson("c-2", "Harbor Vet"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performClick()
        waitForIdle()
        onNodeWithTag("vet-match-c-1").assertExists()
        onNodeWithTag("vet-match-c-2").assertExists()
    }
    /** #1917: a pick the server refuses says so and leaves the card as it was. */
    @Test
    fun vetClinic_pickRefused_showsTheErrorAndKeepsTheOldClinic() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows()
        fake.stubCatalog(clinicJson("c-1", "Ridgeline Animal Hospital"))
        fake.stubError("setHouseholdVet", IllegalStateException("That vet is not on the list."))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performTextInput("ridge")
        waitForIdle()
        onNodeWithTag("vet-match-c-1").performScrollTo().performClick()
        waitForIdle()
        onNodeWithTag("vet-save-error").assertExists()
        onNodeWithTag("vet-on-file").assertDoesNotExist()
    }
    @Test
    fun vetClinic_remove_savesAtOnce_andKeepsLegacyRows() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(
            Triple("vetClinicId", "Vet Clinic", "c-1"),
            Triple("vetClinicName", "Vet Clinic", "Old Typed Name"),
        )
        fake.stubCatalog(clinicJson("c-1", "Ridgeline Animal Hospital"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-clear").performScrollTo().performClick()
        waitForIdle()
        assertEquals(listOf(""), fake.householdVetCalls())
        onNodeWithTag("vet-on-file").assertDoesNotExist()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val (rows, removed) = fake.savedProfile()
        assertEquals(emptyList(), removed, "the page Save does not remove the clinic row")
        assertTrue(rows.none { it.first == "vetClinicId" }, "sent $rows")
        assertTrue("vetClinicName" to "Old Typed Name" in rows, "the legacy row is kept as stored: $rows")
    }
    @Test
    fun vetClinic_legacyRowsOnly_areShownReadOnly_andASaveLeavesThemAlone() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(
            Triple("vetClinicName", "Vet Clinic", "Old Typed Name"),
            Triple("vetClinicPhone", "Vet Clinic Phone", "805-555-0170"),
        )
        fake.stubCatalog()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-legacy").performScrollTo().assertIsDisplayed()
        onNodeWithText("Old Typed Name").assertExists()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val (rows, removed) = fake.savedProfile()
        assertTrue("vetClinicName" to "Old Typed Name" in rows, "sent $rows")
        assertTrue("vetClinicPhone" to "805-555-0170" in rows, "sent $rows")
        assertEquals(emptyList(), removed)
    }
    @Test
    fun vetClinic_addNew_createdLinksTheId_andSavesIt() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("allergy", "Allergies", "Chicken"))
        fake.stubCatalog(clinicJson("c-2", "Harbor Vet"))
        fake.stub("submitVetClinic", buildJsonObject {
            put("status", "created"); put("clinicId", "new-9"); put("created", true); put("pending", true)
            put("candidates", buildJsonArray {})
        })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performTextInput("Brand New Clinic")
        waitForIdle()
        onNodeWithTag("vet-add-new").performScrollTo().performClick()
        waitForIdle()
        val submitted = fake.calls.last { it.first == "submitVetClinic" }.second!!
        assertEquals("Brand New Clinic", submitted["name"]!!.jsonPrimitive.content)
        assertEquals(0, submitted["acknowledgedMatchIds"]!!.jsonArray.size)
        onNodeWithTag("vet-on-file").performScrollTo().assertIsDisplayed()
        onNodeWithText("Brand New Clinic").assertExists()
        onNodeWithTag("vet-message").assertExists()
        // #1917: the new clinic is the household's at once, not on the page Save.
        assertEquals(listOf("new-9"), fake.householdVetCalls())
    }
    @Test
    fun vetClinic_addNew_nearMatchOffersAChoice_andWritesNothingUntilTheHouseholdDecides() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("allergy", "Allergies", "Chicken"))
        fake.stubCatalog()
        fake.stub("submitVetClinic", buildJsonObject {
            put("status", "needs_choice"); put("clinicId", ""); put("created", false); put("pending", false)
            put("candidates", buildJsonArray {
                add(buildJsonObject {
                    put("id", "c-5"); put("name", "Ridgeline Animal Hospital"); put("address", "12 Ridge Rd")
                    put("phone", "8055550170"); put("isEmergency", false); put("verified", true); put("reason", "name")
                })
            })
        })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performTextInput("Ridgeline Animal Hosp")
        waitForIdle()
        onNodeWithTag("vet-add-new").performScrollTo().performClick()
        waitForIdle()
        onNodeWithTag("vet-candidates-note").performScrollTo().assertIsDisplayed()
        onNodeWithTag("vet-on-file").assertDoesNotExist()
        // Create anyway echoes the ids it was shown.
        onNodeWithTag("vet-add-anyway").performScrollTo().performClick()
        waitForIdle()
        val second = fake.calls.last { it.first == "submitVetClinic" }.second!!
        assertEquals(listOf("c-5"), second["acknowledgedMatchIds"]!!.jsonArray.map { it.jsonPrimitive.content })
    }
    @Test
    fun vetClinic_addNew_pickingACandidateLinksItWithoutAnotherCall() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("allergy", "Allergies", "Chicken"))
        fake.stubCatalog()
        fake.stub("submitVetClinic", buildJsonObject {
            put("status", "needs_choice"); put("clinicId", ""); put("created", false); put("pending", false)
            put("candidates", buildJsonArray {
                add(buildJsonObject {
                    put("id", "c-5"); put("name", "Ridgeline Animal Hospital"); put("address", "12 Ridge Rd")
                    put("phone", "8055550170"); put("isEmergency", false); put("verified", false); put("reason", "name")
                })
            })
        })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-search").performScrollTo().performTextInput("Ridgeline")
        waitForIdle()
        onNodeWithTag("vet-add-new").performScrollTo().performClick()
        waitForIdle()
        onNodeWithTag("vet-candidate-c-5").performScrollTo().performClick()
        waitForIdle()
        assertEquals(1, fake.calls.count { it.first == "submitVetClinic" })
        // #1917: the chosen candidate is saved as the household's clinic at once.
        assertEquals(listOf("c-5"), fake.householdVetCalls())
        onNodeWithTag("vet-on-file").performScrollTo().assertIsDisplayed()
        onNodeWithText("(805) 555-0170 \u00b7 12 Ridge Rd").assertExists()
    }
    @Test
    fun vetClinic_catalogLoadFailure_isShown_notSwallowed() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("allergy", "Allergies", "Chicken"))
        fake.stubError("getVetClinics", IllegalStateException("catalog down"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-load-error").performScrollTo().assertIsDisplayed()
    }
    @Test
    fun vetClinic_linkedIdMissingFromTheCatalog_saysSo_andKeepsTheLinkOnSave() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithVetRows(Triple("vetClinicId", "Vet Clinic", "gone-1"))
        fake.stubCatalog(clinicJson("c-2", "Harbor Vet"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("vet-missing").performScrollTo().assertIsDisplayed()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        // #1917: the page Save leaves the clinic link alone: neither sent nor removed.
        val (rows, removed) = fake.savedProfile()
        assertTrue(rows.none { it.first == "vetClinicId" }, "sent $rows")
        assertTrue("vetClinicId" !in removed, "removed $removed")
        assertTrue(fake.householdVetCalls().isEmpty())
    }
    /**
     * #933 item 3. The After-hours block itself always renders (its header and
     * blurb are unconditional), but the editable "Emergency Clinic" fields only
     * show when the viewer has Home access (#919's `canEditHomeDetails`); without
     * it they are replaced by [HOME_DETAILS_LOCKED]. This was named
     * `afterHoursVet_alwaysVisible` and only passed because its fixture omitted
     * `canEditHomeDetails`, which `?: true` reads as allowed. It never pinned
     * the no-access half of the rule.
     */
    @Test
    fun afterHoursVet_visibleWheneverViewerHasHomeAccess() = runComposeUiTest {
        val withHomeAccess = FakeFunctionsClient()
        withHomeAccess.stubProfileWithSavedField(canEditHomeDetails = true)
        withHomeAccess.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(withHomeAccess)) }
        waitForIdle()
        // The after-hours block lives inside the vet clinic card, below the fold.
        onNodeWithText("After-hours").performScrollTo().assertIsDisplayed()
        onNodeWithText("Emergency Clinic").performScrollTo().assertIsDisplayed()
        onNodeWithText("Emergency Clinic Phone").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun afterHoursVet_lockedWithoutHomeAccess() = runComposeUiTest {
        val withoutHomeAccess = FakeFunctionsClient()
        withoutHomeAccess.stubProfileWithSavedField(canEditHomeDetails = false)
        withoutHomeAccess.stubEmergencyContacts(canEdit = false)
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(withoutHomeAccess)) }
        waitForIdle()
        // The header stays visible, but the editable fields do not.
        onNodeWithText("After-hours").performScrollTo().assertIsDisplayed()
        onNodeWithTag("after-hours-locked").performScrollTo().assertIsDisplayed()
        onNodeWithText("Emergency Clinic").assertDoesNotExist()
        onNodeWithText("Emergency Clinic Phone").assertDoesNotExist()
    }

    @Test
    fun error_rendersErrorMessage() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyTribeProfile", IllegalStateException("read failed"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("read failed").assertIsDisplayed()
    }

    /**
     * A profile as `getMyTribeProfile` serves it to an ACTIVE member after #829:
     * slot 1 still rides along as the legacy `emergencyContact*` rows, for old
     * clients. This client must neither show nor resend them.
     */
    private fun FakeFunctionsClient.stubProfileWithLegacyEmergencyRows() {
        stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "The Foster")
                put("customFields", buildJsonArray {
                    add(buildJsonObject { put("key", "emergencyContactName"); put("label", "Emergency Contact"); put("value", "Rae Halbrook") })
                    add(buildJsonObject { put("key", "emergencyContactPhone"); put("label", "Emergency Contact Phone"); put("value", "805-555-0142") })
                    add(buildJsonObject { put("key", "emergencyContactRelation"); put("label", "Emergency Contact Relation"); put("value", "Neighbor") })
                    add(buildJsonObject { put("key", "k1"); put("label", "Anniversary"); put("value", "Oct 14") })
                })
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull)
                put("keyLocation", JsonNull)
                put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
            put("canEditHomeDetails", false)
        })
    }

    // #829 / #844: the lock now comes from listEmergencyContacts.canEdit, and the
    // list is read-only with the sentence saying who can change it.
    @Test
    fun emergencyContacts_readOnlyWithoutHomeAccess() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithLegacyEmergencyRows()
        fake.stubEmergencyContacts(canEdit = false, withRae = true)
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Only someone with Home access can change the Emergency Contact.").performScrollTo().assertIsDisplayed()
        onNodeWithText("Rae Mercer").performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithTag("ec-0-name").fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithText("Save Emergency Contacts").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun emergencyContacts_editableWithHomeAccess() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithLegacyEmergencyRows()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Only someone with Home access can change the Emergency Contact.").assertDoesNotExist()
        onNodeWithTag("ec-0-name").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun theLegacyEmergencyRowsAreNeverShown() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithLegacyEmergencyRows()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Oct 14").assertIsDisplayed()
        assertTrue(onAllNodesWithText("Rae Halbrook", substring = true).fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithText("805-555-0142", substring = true).fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithText("Emergency Contact Relation").fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun theHomeAccessTogglesNameEmergencyContacts() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Home access (gate code, Wi-Fi, Emergency Contacts)").performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("Home access (gate code, Wi-Fi)").fetchSemanticsNodes().isEmpty())
    }

    // #829, ruling 2026-09-27: "there is no true 'Contact List'". The Tribe
    // screen draws no contacts card and never asks for one (#1042 removed the
    // callables, so any call by that name would be to a function that is gone).
    @Test
    fun thereIsNoContactsCard() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Home access (gate code, Wi-Fi, Emergency Contacts)").performScrollTo().assertIsDisplayed()
        for (text in listOf("Contacts Without an Account", "Add a contact", "Save contact")) {
            assertTrue(onAllNodesWithText(text, ignoreCase = true).fetchSemanticsNodes().isEmpty(), text)
        }
        assertTrue(fake.calls.none { it.first.contains("HouseholdContact") }, "called ${fake.calls.map { it.first }}")
    }

    @Test
    fun theProfileSaveCarriesNoEmergencyContactKey() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithLegacyEmergencyRows()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val keys = fake.calls.last { it.first == "saveTribeProfile" }.second!!["customFields"]!!.jsonArray.map { it.jsonObject["key"]!!.jsonPrimitive.content }
        assertTrue(keys.none { it.startsWith("emergencyContact") }, "sent $keys")
        assertTrue("k1" in keys, "the unrelated field still rides along: $keys")
        assertTrue(fake.calls.none { it.first == "saveEmergencyContacts" })
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }

    // #1324: one save model. The Emergency Contacts card draws no Save of its own;
    // the page's Save Changes sends its edit through saveEmergencyContacts.
    @Test
    fun anEditedEmergencyContactIsSavedByThePageSave() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        fake.stub("saveEmergencyContacts", buildJsonObject {
            put("contacts", buildJsonArray {
                add(buildJsonObject {
                    put("name", "Rae Mercer Jr"); put("phone", "+18055550199"); put("relationship", JsonNull)
                    put("recordedAt", JsonNull); put("updatedAt", JsonNull)
                })
            })
        })
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        assertTrue(onAllNodesWithText("Save Emergency Contacts").fetchSemanticsNodes().isEmpty())
        onNodeWithTag("ec-0-name").performScrollTo().performTextReplacement("Rae Mercer Jr")
        waitForIdle()
        onNodeWithText("Unsaved changes. Press Save Changes at the bottom of the page.").performScrollTo().assertIsDisplayed()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val sent = fake.calls.last { it.first == "saveEmergencyContacts" }.second!!["contacts"]!!.jsonArray
        assertEquals("Rae Mercer Jr", sent[0].jsonObject["name"]!!.jsonPrimitive.content)
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
        onNodeWithText("Unsaved changes. Press Save Changes at the bottom of the page.").assertDoesNotExist()
    }
    @Test
    fun anUntouchedEmergencyContactIsNeverSent() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertTrue(fake.calls.none { it.first == "saveEmergencyContacts" })
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }
    @Test
    fun aRefusedEmergencyContactIsNamedOnTheStatusLine_andTheProfileStillSaved() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts(canEdit = true, withRae = true)
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        fake.stubError("saveEmergencyContacts", IllegalStateException("An Emergency Contact has to be someone outside the household."))
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("ec-0-name").performScrollTo().performTextReplacement("Rae Mercer Jr")
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText(
            "The rest of your Tribe Profile saved. Emergency Contacts did not save: " +
                "An Emergency Contact has to be someone outside the household. Your edits there are still on this page.",
        ).performScrollTo().assertIsDisplayed()
    }
    @Test
    fun cardFailureLine_dropsTheTrailingPeriodSoTheSentenceReadsOnce() {
        assertEquals(
            "Secondary Kinfolk did not save: nope. Your edits there are still on this page.",
            cardFailureLine("Secondary Kinfolk", "nope. "),
        )
    }
    @Test
    fun pageSaveOutcome_aCardThatDidNotSave_turnsAFullSaveIntoAFailure() {
        val out = pageSaveOutcome(SaveHalf.Saved, SaveHalf.Skipped, listOf(cardFailureLine("Emergency Contacts", "nope")))
        assertEquals(false, out.ok)
        assertEquals("The rest of your Tribe Profile saved. Emergency Contacts did not save: nope. Your edits there are still on this page.", out.text)
        val both = pageSaveOutcome(SaveHalf.Failed(IllegalStateException("bad")), SaveHalf.Skipped, listOf(cardFailureLine("Emergency Contacts", "nope")))
        assertEquals(false, both.ok)
        assertTrue(both.text.contains("Emergency Contacts did not save: nope."))
    }
    // ---- #1325: the vet clinic is shown by name, never as its database id ----
    private fun FakeFunctionsClient.stubProfileWithClinic(id: String = "m5rTfebiqMxckecn4OCM") {
        stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3")
                put("displayName", "X")
                put("customFields", buildJsonArray {
                    add(buildJsonObject { put("key", "vetClinicId"); put("label", "Vet Clinic"); put("value", id) })
                })
            })
            put("vetClinic", buildJsonObject {
                put("id", id); put("name", "Banfield Pet Hospital"); put("phone", "+18055550123")
                put("address", "1 Main St"); put("isEmergency", false)
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull); put("keyLocation", JsonNull); put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {}); put("updatedAtMs", JsonNull)
            })
        })
    }
    @Test
    fun theChosenClinicShowsByNameAddressAndFormattedPhone_andTheIdNeverAppears() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithClinic()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        // #1378 picker UI: the linked clinic is not in the (empty) catalog, so it
        // shows from the server's summary as the clinic on file, not as missing.
        onNodeWithTag("vet-on-file").performScrollTo().assertIsDisplayed()
        onNodeWithText("Banfield Pet Hospital").assertIsDisplayed()
        onNodeWithText("(805) 555-0123 · 1 Main St").assertIsDisplayed()
        assertTrue(onAllNodesWithTag("vet-missing").fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithText("m5rTfebiqMxckecn4OCM", substring = true).fetchSemanticsNodes().isEmpty())
        assertTrue(onAllNodesWithText("PROFILE FIELDS").fetchSemanticsNodes().isEmpty())
    }
    @Test
    fun savingKeepsTheChosenClinicLinked() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithClinic()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        setThemedContent { TribeScreen("X", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val keep = fake.calls.last { it.first == "saveTribeProfile" }.second!!
        val rows = keep["customFields"]!!.jsonArray.associate { it.jsonObject["key"]!!.jsonPrimitive.content to it.jsonObject["value"]!!.jsonPrimitive.content }
        // #1917: the clinic was saved when it was picked (setHouseholdVet), so the
        // page Save neither sends its row nor removes it, and the link stands.
        assertTrue("vetClinicId" !in rows, "sent $rows")
        val removed = (keep["removeCustomFieldKeys"] as? JsonArray)?.map { it.jsonPrimitive.content }.orEmpty()
        assertTrue("vetClinicId" !in removed, "removed $removed")
        assertTrue(fake.calls.none { it.first == "setHouseholdVet" })
        // #1378: there are no free-text clinic fields to type over any more;
        // unlinking is the picker's clear action (vetClinic_clearLink_* above).
    }
    // ---- #873: a schema-mode save keeps the rows it does not edit ----

    /**
     * Answers getFormSchema by schemaId, which [FakeFunctionsClient] cannot, and
     * hands every other call to [fake] so its call log still records the saves.
     */
    private class SchemaFunctions(
        private val fake: FakeFunctionsClient,
        private val schemas: Map<String, JsonObject>,
    ) : FunctionsClient {
        override suspend fun call(name: String, payload: JsonObject?): JsonObject {
            if (name == "getFormSchema") {
                val id = payload?.get("schemaId")?.jsonPrimitive?.content
                return schemas[id] ?: throw IllegalStateException("not-found")
            }
            return fake.call(name, payload)
        }
    }

    private fun schemaJson(id: String, vararg fields: Pair<String, String>, defaults: Map<String, String> = emptyMap()) = buildJsonObject {
        put("id", id); put("name", id); put("version", 1)
        put("sections", buildJsonArray {
            add(buildJsonObject {
                put("title", "Details for $id")
                put("fields", buildJsonArray {
                    fields.forEach { (key, label) ->
                        add(buildJsonObject {
                            put("key", key); put("label", label); put("type", "text")
                            defaults[key]?.let { put("defaultValue", it) }
                        })
                    }
                })
            })
        })
    }

    private fun row(key: String, label: String, value: String) = Triple(key, label, value)
    private val office = row("gateNote", "Set by Auntie", "Side gate sticks")
    private val allergy = row("allergy", "Allergies", "Chicken")
    private val vet = row("vetClinicId", "Vet Clinic", "clinic-1")
    private val shed = row("shed", "Set by Auntie", "Left of the gate")
    private val alarm = row("alarm", "Alarm Code", "5678")
    private val afterPhone = row("afterHoursVetPhone", "After-hours Phone", "805-555-0100")

    private fun rowsJson(vararg rows: Triple<String, String, String>) = buildJsonArray {
        rows.forEach { (k, l, v) -> add(buildJsonObject { put("key", k); put("label", l); put("value", v) }) }
    }

    private fun schemaHousehold(): Pair<FakeFunctionsClient, PortalApi> {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3"); put("displayName", "The Foster")
                put("customFields", rowsJson(office, allergy, vet))
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", "4242"); put("keyLocation", JsonNull); put("wifiPassword", JsonNull)
                put("customFields", rowsJson(shed, alarm, afterPhone))
                put("updatedAtMs", JsonNull)
            })
        })
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        val schemas = mapOf(
            "tribeProfile" to schemaJson("tribeProfile", "displayName" to "Family Display Name", "allergy" to "Allergies", "color" to "Favorite color"),
            "homeAccess" to schemaJson("homeAccess", "gateCode" to "Gate / Door Code", "alarm" to "Alarm Code", "pool" to "Pool gate"),
        )
        return fake to PortalApi(SchemaFunctions(fake, schemas))
    }

    private fun FakeFunctionsClient.sent(name: String): Pair<List<Triple<String, String, String>>, List<String>?> {
        val payload = calls.last { it.first == name }.second!!
        val rows = payload["customFields"]!!.jsonArray.map {
            val o = it.jsonObject
            Triple(o["key"]!!.jsonPrimitive.content, o["label"]!!.jsonPrimitive.content, o["value"]!!.jsonPrimitive.content)
        }
        val removed = (payload["removeCustomFieldKeys"] as? JsonArray)?.map { it.jsonPrimitive.content }
        return rows to removed
    }

    @Test
    fun schemaSave_untouched_sendsEveryStoredRowAsStored_andNoEmptyRowForAnUnstoredField() = runComposeUiTest {
        val (fake, api) = schemaHousehold()
        setThemedContent { TribeScreen("The Foster", "3", api) }
        waitForIdle()
        onNodeWithText("Chicken").performScrollTo().assertIsDisplayed()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertEquals(listOf(office, allergy) to emptyList<String>(), fake.sent("saveTribeProfile"))
        // #868: nothing in the home details changed, so no home access call.
        assertTrue(fake.calls.none { it.first == "saveHomeAccess" }, "calls: ${fake.calls.map { it.first }}")
    }

    @Test
    fun schemaSave_clearedSchemaField_isSentAsARealClear_andNothingElseChanges() = runComposeUiTest {
        val (fake, api) = schemaHousehold()
        setThemedContent { TribeScreen("The Foster", "3", api) }
        waitForIdle()
        onNodeWithText("Chicken").performScrollTo().performTextClearance()
        onNodeWithText("5678").performScrollTo().performTextClearance()
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertEquals(listOf(office, allergy.copy(third = "")) to emptyList<String>(), fake.sent("saveTribeProfile"))
        assertEquals(listOf(shed, alarm.copy(third = ""), afterPhone) to emptyList<String>(), fake.sent("saveHomeAccess"))
    }

    @Test
    fun schemaSave_clearedAfterHoursPhone_isRemovedByName() = runComposeUiTest {
        val (fake, api) = schemaHousehold()
        setThemedContent { TribeScreen("The Foster", "3", api) }
        waitForIdle()
        onNodeWithText("805-555-0100").performScrollTo().performTextClearance()
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertEquals(listOf(shed, alarm) to listOf("afterHoursVetPhone"), fake.sent("saveHomeAccess"))
        assertEquals(listOf(office, allergy) to emptyList<String>(), fake.sent("saveTribeProfile"))
    }

    @Test
    fun save_refusedForTheHourlyLimit_saysSoPlainly() = runComposeUiTest {
        val (fake, api) = schemaHousehold()
        // What the native Android SDK hands back for lib/rateLimit.ts's refusal.
        fake.stubError("saveTribeProfile", IllegalStateException("Too many attempts. Try again later."))
        setThemedContent { TribeScreen("The Foster", "3", api) }
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText(PROFILE_SAVE_RATE_LIMITED_MESSAGE).performScrollTo().assertIsDisplayed()
        onNodeWithText("Tribe Profile saved.").assertDoesNotExist()
    }

    /**
     * #901. A schema `defaultValue` is a HINT, not a value.
     *
     * Portal web seeded an empty schema field with the default as its VALUE while
     * the save sent nothing for a key that was never stored, so the screen and the
     * record disagreed. This client never applied defaults at all, so what it
     * STORES is unchanged; it now shows the same hint web does, which is what
     * makes the two clients consistent.
     */
    private fun defaultsHousehold(): Pair<FakeFunctionsClient, PortalApi> {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3"); put("displayName", "The Foster"); put("customFields", rowsJson(allergy))
            })
            put("homeAccess", buildJsonObject {
                put("gateCode", JsonNull); put("keyLocation", JsonNull); put("wifiPassword", JsonNull)
                put("customFields", buildJsonArray {}); put("updatedAtMs", JsonNull)
            })
        })
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        val schemas = mapOf(
            "tribeProfile" to schemaJson(
                "tribeProfile",
                "displayName" to "Family Display Name",
                "allergy" to "Allergies",
                "feeding" to "Feeding notes",
                defaults = mapOf("feeding" to "Twice a day"),
            ),
        )
        return fake to PortalApi(SchemaFunctions(fake, schemas))
    }

    @Test
    fun schemaDefault_showsAsAHint_andIsNeverStored() = runComposeUiTest {
        val (fake, api) = defaultsHousehold()
        setThemedContent { TribeScreen("The Foster", "3", api) }
        waitForIdle()
        // The default is nowhere on screen as a VALUE (it rides on the field's
        // placeholder, which Material only paints while the field has focus).
        assertTrue(
            onAllNodesWithText("Twice a day").fetchSemanticsNodes().isEmpty(),
            "the default is showing as a value",
        )
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        // And the save stores nothing for that key, so the screen and the record agree.
        val (rows, removed) = fake.sent("saveTribeProfile")
        assertTrue(rows.none { it.first == "feeding" }, "rows: $rows")
        assertEquals(emptyList<String>(), removed)
        assertEquals(listOf(allergy), rows)
    }

    // ---- #868: the home details follow Home access, and a partial save says so ----

    /** A household as getMyTribeProfile serves it to a viewer with or without Home access. */
    private fun viewer(canEditHome: Boolean, keyLocation: String? = null, wifiPassword: String? = null): FakeFunctionsClient {
        val fake = FakeFunctionsClient()
        fake.stub("getMyTribeProfile", buildJsonObject {
            put("profile", buildJsonObject {
                put("kinfolkId", "3"); put("displayName", "Foster Household"); put("customFields", buildJsonArray {})
            })
            put("homeAccess", buildJsonObject {
                // The server sends no home values without the grant (getMyTribeProfile.ts).
                if (canEditHome) put("gateCode", "4242") else put("gateCode", JsonNull)
                put("keyLocation", if (canEditHome) keyLocation else null)
                put("wifiPassword", if (canEditHome) wifiPassword else null)
                put("customFields", if (canEditHome) rowsJson(afterPhone) else buildJsonArray {})
                put("updatedAtMs", JsonNull)
            })
            put("canEditHomeDetails", canEditHome)
        })
        fake.stubEmergencyContacts(canEdit = canEditHome)
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        return fake
    }

    private val refused = "You need Home access to change the home details. Ask your primary kinfolk to give you Home access."

    @Test
    fun primary_familyOnlyEdit_savesTheProfile_andMakesNoHomeAccessCall() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("home-locked").assertDoesNotExist()
        onNodeWithText("Foster Household").performScrollTo().performTextReplacement("Foster Two")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertEquals("Foster Two", fake.calls.last { it.first == "saveTribeProfile" }.second!!["displayName"]!!.jsonPrimitive.content)
        assertTrue(fake.calls.none { it.first == "saveHomeAccess" }, "calls: ${fake.calls.map { it.first }}")
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun secondaryWithHomeAccess_gateCodeEdit_goesToSaveHomeAccess() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("4242").performScrollTo().performTextReplacement("9001")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val home = fake.calls.last { it.first == "saveHomeAccess" }.second!!
        assertEquals("9001", home["gateCode"]!!.jsonPrimitive.content)
        assertEquals(listOf(afterPhone) to emptyList<String>(), fake.sent("saveHomeAccess"))
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }

    /**
     * #901. Clearing the gate code used to reach the server as nothing at all:
     * PortalApi dropped a null from the payload, saveHomeAccess reads an absent
     * key as "leave it alone", and the screen still said "Saved." while the old
     * code stayed stored. The clear has to arrive as an explicit JSON null, the
     * same clear portal web already sends.
     */
    @Test
    fun clearedGateCode_reachesTheServerAsAnExplicitNull() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("4242").performScrollTo().performTextClearance()
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val home = fake.calls.last { it.first == "saveHomeAccess" }.second!!
        assertTrue(home.containsKey("gateCode"), "gateCode missing from the payload: $home")
        assertEquals(JsonNull, home["gateCode"])
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }

    /**
     * #901. All three scalars ride on every call, so an empty field is never
     * ambiguous between "cleared" and "not part of this save". keyLocation and
     * wifiPassword are unset on this household and are still sent, as nulls the
     * server reads as no change (a sent null matching a missing field).
     */
    @Test
    fun homeAccessSave_alwaysCarriesGateCodeKeyLocationAndWifi() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("4242").performScrollTo().performTextReplacement("9001")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val home = fake.calls.last { it.first == "saveHomeAccess" }.second!!
        assertEquals("9001", home["gateCode"]!!.jsonPrimitive.content)
        assertTrue(home.containsKey("keyLocation"), "keyLocation missing from the payload: $home")
        assertTrue(home.containsKey("wifiPassword"), "wifiPassword missing from the payload: $home")
        assertEquals(JsonNull, home["keyLocation"])
        assertEquals(JsonNull, home["wifiPassword"])
    }

    /** #901: a cleared key location and Wi-Fi password clear too, not just the gate code. */
    @Test
    fun clearedKeyLocationAndWifi_reachTheServerAsExplicitNulls() = runComposeUiTest {
        val fake = viewer(canEditHome = true, keyLocation = "Under the mat", wifiPassword = "TribeNet")
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Under the mat").performScrollTo().performTextClearance()
        onNodeWithText("TribeNet").performScrollTo().performTextClearance()
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val home = fake.calls.last { it.first == "saveHomeAccess" }.second!!
        assertEquals(JsonNull, home["keyLocation"])
        assertEquals(JsonNull, home["wifiPassword"])
        // The gate code was not touched, and rides along unchanged rather than as a clear.
        assertEquals("4242", home["gateCode"]!!.jsonPrimitive.content)
    }

    @Test
    fun secondaryWithoutHomeAccess_homeDetailsLocked_profileSaves_noHomeAccessCall() = runComposeUiTest {
        val fake = viewer(canEditHome = false)
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("home-locked").performScrollTo().assertIsDisplayed()
        // Once in Home Information, once where the after-hours clinic fields were.
        assertEquals(2, onAllNodesWithText(HOME_DETAILS_LOCKED).fetchSemanticsNodes().size)
        onNodeWithTag("after-hours-locked").performScrollTo().assertIsDisplayed()
        onNodeWithText("Gate / Door Code").assertDoesNotExist()
        onNodeWithText("Key Location").assertDoesNotExist()
        onNodeWithText("Wi-Fi Password").assertDoesNotExist()
        onNodeWithText("Emergency Clinic").assertDoesNotExist()
        onNodeWithText("Emergency Clinic Phone").assertDoesNotExist()
        onNodeWithText("Foster Household").performScrollTo().performTextReplacement("Foster Two")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        assertEquals(1, fake.calls.count { it.first == "saveTribeProfile" })
        assertTrue(fake.calls.none { it.first == "saveHomeAccess" }, "calls: ${fake.calls.map { it.first }}")
        onNodeWithText("Tribe Profile saved.").performScrollTo().assertIsDisplayed()
    }

    @Test
    fun partial_homeRefusedAfterTheProfileSaves_saysWhichHalfSaved_andKeepsTheEdit() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        fake.stubError("saveHomeAccess", IllegalStateException(refused))
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("4242").performScrollTo().performTextReplacement("9001")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText(
            "Family and Vet Clinic saved. Home Information and the after-hours clinic did not save: " +
                "$refused Press Save Changes to try again. Your edits there are still on this page.",
        ).performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("Save failed", substring = true).fetchSemanticsNodes().isEmpty())
        onNodeWithText("Tribe Profile saved.").assertDoesNotExist()
        onNodeWithText("9001").performScrollTo().assertIsDisplayed()
        assertEquals(1, fake.calls.count { it.first == "saveTribeProfile" })
    }

    @Test
    fun partial_profileRefusedWhileHomeSaves_namesBothHalves() = runComposeUiTest {
        val fake = viewer(canEditHome = true)
        fake.stubError("saveTribeProfile", IllegalStateException("Too many attempts. Try again later."))
        setThemedContent { TribeScreen("Foster Household", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("4242").performScrollTo().performTextReplacement("9001")
        waitForIdle()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText(
            "Home Information and the after-hours clinic saved. Family and Vet Clinic did not save: " +
                "this household has saved too many times in the last hour. Wait a little, then save again. " +
                "Your edits there are still on this page.",
        ).performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("Save failed", substring = true).fetchSemanticsNodes().isEmpty())
    }

    @Test
    fun pageSaveOutcome_aPartialResultIsAFailure_andAFullSaveIsNot() {
        val boom = IllegalStateException("nope")
        assertEquals(false, pageSaveOutcome(SaveHalf.Saved, SaveHalf.Failed(boom)).ok)
        assertEquals(false, pageSaveOutcome(SaveHalf.Failed(boom), SaveHalf.Saved).ok)
        assertEquals(PageSaveStatus("Save failed: nope", ok = false), pageSaveOutcome(SaveHalf.Failed(boom), SaveHalf.Skipped))
        assertEquals(PageSaveStatus(PAGE_SAVED, ok = true), pageSaveOutcome(SaveHalf.Saved, SaveHalf.Skipped))
        assertEquals(PageSaveStatus(PAGE_SAVED, ok = true), pageSaveOutcome(SaveHalf.Saved, SaveHalf.Saved))
    }

    /** #930: reporting only the profile half's reason drops the home access one. */
    @Test
    fun pageSaveOutcome_bothHalvesFailingForDifferentReasons_namesBoth() {
        val profileError = IllegalStateException("nope")
        val homeError = IllegalStateException("kaput")
        val outcome = pageSaveOutcome(SaveHalf.Failed(profileError), SaveHalf.Failed(homeError))
        assertEquals(false, outcome.ok)
        assertTrue(outcome.text.contains("Family and Vet Clinic did not save: nope."))
        assertTrue(outcome.text.contains("Home Information and the after-hours clinic did not save: kaput."))
    }

    /**
     * #930: a Save click sends both callables together, so both hitting the same
     * rate limit at once is the common case. The reason must not be named twice.
     */
    @Test
    fun pageSaveOutcome_bothHalvesFailingForTheSameReason_statesItOnce() {
        val sameBoom = IllegalStateException("nope")
        val outcome = pageSaveOutcome(SaveHalf.Failed(sameBoom), SaveHalf.Failed(sameBoom))
        assertEquals(
            PageSaveStatus("Save failed: nope. Press Save Changes to try again. Your edits are still on this page.", ok = false),
            outcome,
        )
        assertEquals(1, Regex("Press Save Changes to try again").findAll(outcome.text).count())
    }

    /**
     * #868: the row building around the two callables is not inside either half's
     * catch. Left unattributed it would fall through to "Saved." over a save that
     * never happened, which is the bug this issue is about, in the other direction.
     */
    @Test
    fun blameUnfinishedHalf_attributesAThrowBetweenTheCallsToTheHalfItWasBuildingFor() {
        val boom = IllegalStateException("nope")
        // Before either call: the profile half never happened.
        assertEquals(SaveHalf.Failed(boom) to SaveHalf.Skipped, blameUnfinishedHalf(SaveHalf.Skipped, SaveHalf.Skipped, boom))
        // After the profile saved: the home half never happened.
        assertEquals(SaveHalf.Saved to SaveHalf.Failed(boom), blameUnfinishedHalf(SaveHalf.Saved, SaveHalf.Skipped, boom))
        // Both settled already: nothing left to blame.
        assertEquals(SaveHalf.Saved to SaveHalf.Saved, blameUnfinishedHalf(SaveHalf.Saved, SaveHalf.Saved, boom))
        assertEquals(SaveHalf.Failed(boom) to SaveHalf.Saved, blameUnfinishedHalf(SaveHalf.Failed(boom), SaveHalf.Saved, boom))

        val (profile, home) = blameUnfinishedHalf(SaveHalf.Skipped, SaveHalf.Skipped, boom)
        assertEquals(PageSaveStatus("Save failed: nope", ok = false), pageSaveOutcome(profile, home))
    }

    // ---- 2026-09-27 Q3: secondary kinfolk with no invite and no portal access ----
    private fun person(id: String, name: String, access: String, email: String? = null, phone: String? = null) = buildJsonObject {
        put("personId", id); put("name", name)
        if (phone == null) put("phone", JsonNull) else put("phone", phone)
        if (email == null) put("email", JsonNull) else put("email", email)
        put("access", access); put("memberUid", JsonNull); put("createdAt", JsonNull)
    }
    private fun secondaryHousehold(vararg people: JsonObject): FakeFunctionsClient {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        fake.stub("getVetClinics", buildJsonObject { put("clinics", buildJsonArray {}) })
        fake.stub("listMembers", buildJsonObject { put("members", buildJsonArray {}) })
        fake.stub("listSecondaryKinfolk", buildJsonObject { put("people", buildJsonArray { people.forEach { add(it) } }) })
        fake.stub("saveTribeProfile", buildJsonObject { put("ok", true) })
        fake.stub("saveHomeAccess", buildJsonObject { put("ok", true) })
        return fake
    }
    @Test
    fun secondaryKinfolk_addWithANameOnly_sendsNoInvite() = runComposeUiTest {
        val fake = secondaryHousehold()
        fake.stub("saveSecondaryKinfolk", buildJsonObject { put("person", person("p1", "Sam Lee", "NONE")); put("created", true) })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Add secondary kinfolk").performScrollTo().performClick()
        onNodeWithText("Phone (optional)").performScrollTo().assertIsDisplayed()
        onNodeWithText("Email (optional)").performScrollTo().assertIsDisplayed()
        onNodeWithTag("sk-name").performTextInput("Sam Lee")
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val payload = fake.calls.last { it.first == "saveSecondaryKinfolk" }.second!!
        assertEquals(setOf("kinfolkId", "name", "phone", "email"), payload.keys)
        assertEquals("Sam Lee", payload["name"]!!.jsonPrimitive.content)
        assertTrue(fake.calls.none { it.first == "addSecondaryContact" })
        // The list is read again after the save.
        assertEquals(2, fake.calls.count { it.first == "listSecondaryKinfolk" })
    }
    @Test
    fun secondaryKinfolk_rowsSayTheirAccess_andAnActiveOneIsLeftToHouseholdMembers() = runComposeUiTest {
        val fake = secondaryHousehold(
            person("p1", "Sam Lee", "NONE", phone = "+18055550177"),
            person("p2", "Jo Park", "INVITED", email = "jo@x.com"),
            person("p3", "Alex Ray", "ACTIVE"),
        )
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Sam Lee").performScrollTo().assertIsDisplayed()
        onNodeWithText(SK_NO_PORTAL_ACCESS).performScrollTo().assertIsDisplayed()
        onNodeWithText("Jo Park").performScrollTo().assertIsDisplayed()
        onNodeWithText(SK_INVITED).performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("Alex Ray").fetchSemanticsNodes().isEmpty())
    }
    @Test
    fun secondaryKinfolk_editSendsThePersonId_andRemoveAsksFirst() = runComposeUiTest {
        val fake = secondaryHousehold(person("p1", "Sam Lee", "NONE", phone = "+18055550177"))
        fake.stub("saveSecondaryKinfolk", buildJsonObject { put("person", person("p1", "Sam Leigh", "NONE")); put("created", false) })
        fake.stub("removeSecondaryKinfolk", buildJsonObject { put("ok", true) })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Edit").performScrollTo().performClick()
        onNodeWithTag("sk-name").performTextReplacement("Sam Leigh")
        onNodeWithTag("sk-phone").performTextClearance()
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        val edit = fake.calls.last { it.first == "saveSecondaryKinfolk" }.second!!
        assertEquals("p1", edit["personId"]!!.jsonPrimitive.content)
        assertEquals("Sam Leigh", edit["name"]!!.jsonPrimitive.content)
        assertEquals("", edit["phone"]!!.jsonPrimitive.content)
        onNodeWithText("Remove").performScrollTo().performClick()
        onNodeWithText("Remove Sam Lee from your household?").assertIsDisplayed()
        assertTrue(fake.calls.none { it.first == "removeSecondaryKinfolk" })
        onNodeWithText("Remove").performClick()
        waitForIdle()
        assertEquals("p1", fake.calls.last { it.first == "removeSecondaryKinfolk" }.second!!["personId"]!!.jsonPrimitive.content)
    }
    @Test
    fun secondaryKinfolk_aRefusalShowsTheServerMessage() = runComposeUiTest {
        val fake = secondaryHousehold()
        fake.stubError("saveSecondaryKinfolk", IllegalStateException("That is the primary kinfolk. A secondary kinfolk is someone else in the household."))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Add secondary kinfolk").performScrollTo().performClick()
        onNodeWithTag("sk-name").performTextInput("Dana Mercer")
        onNodeWithText("Save Changes").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("That is the primary kinfolk. A secondary kinfolk is someone else in the household.").performScrollTo().assertIsDisplayed()
    }
    @Test
    fun secondaryKinfolk_givePortalAccess_fillsTheInvite_andTheInviteCarriesThePerson() = runComposeUiTest {
        val fake = secondaryHousehold(person("p1", "Sam Lee", "NONE", email = "sam@x.com"))
        fake.stub("addSecondaryContact", buildJsonObject { put("inviteId", "i1") })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Give portal access").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Giving portal access to Sam Lee").performScrollTo().assertIsDisplayed()
        onNodeWithTag("invite-email").assert(androidx.compose.ui.test.hasText("sam@x.com"))
        // #1323: the role is a role, not the person's name; it starts empty.
        onNodeWithTag("invite-role").assert(androidx.compose.ui.test.hasText(""))
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        val invite = fake.calls.last { it.first == "addSecondaryContact" }.second!!
        assertEquals("p1", invite["personId"]!!.jsonPrimitive.content)
        assertEquals("sam@x.com", invite["invitedEmail"]!!.jsonPrimitive.content)
        // The people list is read again, so the row can say Invited.
        assertEquals(2, fake.calls.count { it.first == "listSecondaryKinfolk" })
        assertTrue(onAllNodesWithText("Giving portal access to Sam Lee").fetchSemanticsNodes().isEmpty())
        // #1018 item 3: addSecondaryContact really sends this email now, so the
        // confirmation says so and names the address, never a claim link.
        onNodeWithText("Invite sent to sam@x.com.", substring = true).performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("claim?invite", substring = true).fetchSemanticsNodes().isEmpty())
    }
    @Test
    fun secondaryKinfolk_invite_namesTheLowercasedAddressEvenWhenTypedInMixedCase() = runComposeUiTest {
        val fake = secondaryHousehold()
        fake.stub("addSecondaryContact", buildJsonObject { put("inviteId", "i5") })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("invite-email").performScrollTo().performTextInput("Jo@Example.COM")
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Invite sent to jo@example.com.", substring = true).performScrollTo().assertIsDisplayed()
    }
    @Test
    fun secondaryKinfolk_anInviteWithoutGivePortalAccessCarriesNoPerson() = runComposeUiTest {
        val fake = secondaryHousehold()
        fake.stub("addSecondaryContact", buildJsonObject { put("inviteId", "i1") })
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("invite-email").performScrollTo().performTextInput("jo@x.com")
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        assertTrue(!fake.calls.last { it.first == "addSecondaryContact" }.second!!.containsKey("personId"))
    }
    // #1323: Cancel kept the email, the role and the previous error.
    @Test
    fun secondaryKinfolk_givePortalAccess_cancelClearsTheEmailRoleAndLastError() = runComposeUiTest {
        val fake = secondaryHousehold(person("p1", "Sam Lee", "NONE", email = "catch@hanasamku.com"))
        fake.stubError("addSecondaryContact", IllegalStateException("This secondary kinfolk already has portal access."))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Give portal access").performScrollTo().performClick()
        waitForIdle()
        onNodeWithTag("invite-role").performScrollTo().performTextInput("Sister")
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("already has portal access", substring = true).performScrollTo().assertIsDisplayed()
        onNodeWithText("Cancel").performScrollTo().performClick()
        waitForIdle()
        assertTrue(onAllNodesWithText("Giving portal access to Sam Lee").fetchSemanticsNodes().isEmpty())
        onNodeWithTag("invite-email").assert(androidx.compose.ui.test.hasText(""))
        onNodeWithTag("invite-role").assert(androidx.compose.ui.test.hasText(""))
        assertTrue(onAllNodesWithText("already has portal access", substring = true).fetchSemanticsNodes().isEmpty())
    }
    // #1326: a bad address left Send Invite disabled with no reason.
    @Test
    fun secondaryKinfolk_invite_aBadAddressSaysWhySendInviteIsDisabled() = runComposeUiTest {
        val fake = secondaryHousehold()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        assertTrue(onAllNodesWithText("Enter a valid email.").fetchSemanticsNodes().isEmpty())
        onNodeWithTag("invite-email").performScrollTo().performTextInput("bad-email")
        waitForIdle()
        onNodeWithText("Enter a valid email.").performScrollTo().assertIsDisplayed()
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        assertTrue(fake.calls.none { it.first == "addSecondaryContact" })
        onNodeWithTag("invite-email").performTextClearance()
        onNodeWithTag("invite-email").performTextInput("catch@hanasamku.com")
        waitForIdle()
        assertTrue(onAllNodesWithText("Enter a valid email.").fetchSemanticsNodes().isEmpty())
    }
    // #1277: Tribe Profile › Invite a Kinfolk showed "AUNTIE_OS_REVIEW_BASE_URL is not configured [400]".
    @Test
    fun secondaryKinfolk_invite_aConfigRefusalNeverShowsTheSettingName() = runComposeUiTest {
        val fake = secondaryHousehold()
        fake.stubError("addSecondaryContact", IllegalStateException("AUNTIE_OS_REVIEW_BASE_URL is not configured [400]"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("invite-email").performScrollTo().performTextInput("catch@hanasamku.com")
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Invites can't be sent right now. It's been reported to Auntie.").performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("is not configured", substring = true).fetchSemanticsNodes().isEmpty())
    }
    // #1277: Give portal access opens the same card and gets the same line.
    @Test
    fun secondaryKinfolk_givePortalAccess_aConfigRefusalNeverShowsTheSettingName() = runComposeUiTest {
        val fake = secondaryHousehold(person("p9", "Pat", "NONE", email = "pawsome@hanasamku.com"))
        fake.stubError("addSecondaryContact", IllegalStateException("CLAIM_LINK_BASE_URL is not configured"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Give portal access").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Send Invite").performScrollTo().performClick()
        waitForIdle()
        onNodeWithText("Invites can't be sent right now. It's been reported to Auntie.").performScrollTo().assertIsDisplayed()
        assertTrue(onAllNodesWithText("CLAIM_LINK_BASE_URL", substring = true).fetchSemanticsNodes().isEmpty())
    }

    /** #1504: the page Save writes two halves, so opening the page wakes both, once each. */
    @Test
    fun opening_warmsBothSaveHalvesOnce() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        assertEquals(listOf("saveTribeProfile", "saveHomeAccess"), fake.warmCalls)
        assertTrue(fake.calls.none { it.first == "saveTribeProfile" || it.first == "saveHomeAccess" })
    }
    @Test
    fun aFailedWarmCall_staysOffTheScreen() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubProfileWithSavedField()
        fake.stubEmergencyContacts()
        fake.stubError("saveTribeProfile", IllegalStateException("UNAVAILABLE: cold start"))
        setThemedContent { TribeScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Tribe Profile").assertIsDisplayed()
        assertTrue(onAllNodesWithText("UNAVAILABLE", substring = true).fetchSemanticsNodes().isEmpty())
    }
}
