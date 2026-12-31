package com.tribetails.auntieos.ui.members

import com.tribetails.auntieos.data.repository.MembersRepository
import org.junit.Assert.assertEquals
import org.junit.Assert.assertNull
import org.junit.Test

/**
 * #1602: the Members hero's Invite to portal looked usable when it could not
 * succeed, then said the household already had an account. It is now off,
 * with the reason, when there is no email on file or a primary is ACTIVE.
 */
class PortalInviteBlockerTest {

    private fun primary(status: MembersRepository.MemberStatus) = MembersRepository.Member(
        uid = "u1",
        secondaryLabel = null,
        role = MembersRepository.MemberRole.PRIMARY,
        status = status,
        permissions = MembersRepository.MemberPermissions(),
        invitedEmail = null,
    )

    @Test
    fun anActivePrimaryTurnsItOff() {
        val state = HouseholdMembersUiState(
            membersLoaded = true,
            members = listOf(primary(MembersRepository.MemberStatus.ACTIVE)),
            householdEmailLoaded = true,
            householdEmail = "catch@hanasamku.com",
        )
        assertEquals("Already on the portal.", portalInviteBlockerFor(state))
    }

    @Test
    fun noEmailOnFileTurnsItOff() {
        val state = HouseholdMembersUiState(membersLoaded = true, householdEmailLoaded = true, householdEmail = "")
        assertEquals("No email on file, so there is nobody to invite.", portalInviteBlockerFor(state))
    }

    @Test
    fun anArchivedHouseholdTurnsItOff() {
        val state = HouseholdMembersUiState(
            membersLoaded = true,
            householdEmailLoaded = true,
            householdEmail = "catch@hanasamku.com",
            householdArchived = true,
        )
        assertEquals("Household archived.", portalInviteBlockerFor(state))
        // The archive outranks the other reasons, as on the profile.
        assertEquals(
            "Household archived.",
            portalInviteBlockerFor(state.copy(members = listOf(primary(MembersRepository.MemberStatus.ACTIVE)))),
        )
    }
    @Test
    fun anActiveHouseholdKeepsItOn() {
        val state = HouseholdMembersUiState(
            membersLoaded = true,
            householdEmailLoaded = true,
            householdEmail = "catch@hanasamku.com",
            householdArchived = false,
        )
        assertNull(portalInviteBlockerFor(state))
    }
    @Test
    fun anUnreadEmailOrRosterNeverTurnsItOff() {
        assertNull(portalInviteBlockerFor(HouseholdMembersUiState()))
        val suspended = HouseholdMembersUiState(
            membersLoaded = true,
            members = listOf(primary(MembersRepository.MemberStatus.SUSPENDED)),
            householdEmailLoaded = true,
            householdEmail = "catch@hanasamku.com",
        )
        assertNull(portalInviteBlockerFor(suspended))
    }
    // #2901: held off while the roster is read, with the note, so it never looks live and then greys.
    @Test
    fun whileTheRosterIsReadItIsHeldOffWithTheNote() {
        val state = HouseholdMembersUiState()
        assertEquals(true, portalInviteReading(state))
        assertEquals("Checking the portal…", portalInviteNoteFor(state))
        // The reason for a blocker is not hidden behind the wait.
        assertEquals("Household archived.", portalInviteNoteFor(state.copy(householdArchived = true)))
    }
    @Test
    fun aFailedReadLeavesItOnAndSaysNothing() {
        val state = HouseholdMembersUiState(membersError = "Could not load: Load failed")
        assertEquals(false, portalInviteReading(state))
        assertNull(portalInviteNoteFor(state))
    }
    @Test
    fun onceTheRosterLandsTheWaitIsOver() {
        val state = HouseholdMembersUiState(
            membersLoaded = true,
            householdEmailLoaded = true,
            householdEmail = "catch@hanasamku.com",
        )
        assertEquals(false, portalInviteReading(state))
        assertNull(portalInviteNoteFor(state))
    }
}
