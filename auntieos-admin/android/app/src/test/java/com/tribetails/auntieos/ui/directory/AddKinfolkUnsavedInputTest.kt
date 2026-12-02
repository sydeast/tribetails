package com.tribetails.auntieos.ui.directory

import com.tribetails.auntieos.data.model.EmergencyContactDraft
import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** #1994: leaving Add Kinfolk asks first only when something typed would be lost. */
class AddKinfolkUnsavedInputTest {

    @Test
    fun `a blank form has nothing to lose`() {
        assertFalse(addKinfolkHasUnsavedInput(AddKinfolkUiState()))
    }

    @Test
    fun `any typed household field counts`() {
        assertTrue(addKinfolkHasUnsavedInput(AddKinfolkUiState(firstName = "Jamie")))
        assertTrue(addKinfolkHasUnsavedInput(AddKinfolkUiState(email = "catch@hanasamku.com")))
        assertTrue(addKinfolkHasUnsavedInput(AddKinfolkUiState(serviceAddress = "12 Elm St")))
    }

    @Test
    fun `whitespace alone does not count`() {
        assertFalse(addKinfolkHasUnsavedInput(AddKinfolkUiState(firstName = "  ", phoneNumber = " ")))
    }

    @Test
    fun `a typed Emergency Contact counts`() {
        val state = AddKinfolkUiState(emergencyContacts = listOf(EmergencyContactDraft(name = "Rae")))
        assertTrue(addKinfolkHasUnsavedInput(state))
    }

    @Test
    fun `once the household exists only the contact half counts`() {
        val created = AddKinfolkUiState(firstName = "Jamie", createdKinfolkId = "kf-1")
        assertFalse(addKinfolkHasUnsavedInput(created))
        val withContact = created.copy(emergencyContacts = listOf(EmergencyContactDraft(phone = "5125550199")))
        assertTrue(addKinfolkHasUnsavedInput(withContact))
    }

    @Test
    fun `nothing is asked while a save is in flight`() {
        assertFalse(addKinfolkHasUnsavedInput(AddKinfolkUiState(firstName = "Jamie", isSaving = true)))
    }
}
