package com.tribetails.auntieos.ui.members

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.repository.MembersRepository
import com.tribetails.auntieos.data.repository.portalInviteMessage
import com.tribetails.auntieos.data.repository.portalInviteSent
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * Household members and invites. (B1)
 *
 * The flat data-class UiState + Kotlin `Result` idiom used by
 * `CoveragePackageViewModel` and `AdminSettingsViewModel`. The React mirror is
 * `auntieos-admin/src/screens/HouseholdMembers.tsx`; the two screens call the
 * same callables and have to move together, including `inviteKinfolkToPortal`
 * (the claim link that hands somebody the household). The contacts list the
 * 2026-09-12 ruling added is gone under the operator's 2026-09-27 ruling on
 * #829 ("there is no true 'Contact List'"), and #1042 removed its callables,
 * so this ViewModel holds no contact state. `mintInvite` is not called either: the typed-address "Invite a primary by email" dialog is gone (issue
 * #684), so this ViewModel has no mint state and no mint handler any more.
 *
 * FAIL LOUD, AND SEPARATELY. Each write carries its own error field and its
 * own in-flight marker rather than sharing one `error: String?`. A failed
 * revoke and a failed permission save are different things to fix, and a
 * screen that reports "Save failed" for either tells the operator nothing. A
 * permission toggle is optimistic and REVERTS on failure.
 *
 * `loadError` is deliberately per-list too. The member roster failing must not
 * blank the invite list, and an unreadable list must never render as an empty
 * one: `membersLoaded` / `invitesLoaded` say whether the empty state has been
 * earned.
 */
data class HouseholdMembersUiState(
    val members: List<MembersRepository.Member> = emptyList(),
    val invites: List<MembersRepository.Invite> = emptyList(),
    val membersLoading: Boolean = false,
    val invitesLoading: Boolean = false,
    /** True only after a load that actually succeeded. Gates the empty state. */
    val membersLoaded: Boolean = false,
    val invitesLoaded: Boolean = false,
    val membersError: String? = null,
    val invitesError: String? = null,
    /** "<uid>:<PermissionKey>" while that one toggle is in flight. */
    val savingPermission: String? = null,
    val permissionError: String? = null,
    val revokingInviteId: String? = null,
    val revokeError: String? = null,
    val removingUid: String? = null,
    val removeError: String? = null,
    val portalInviteBusy: Boolean = false,
    /** #1602: the household's email on file, named in the invite confirm. */
    val householdEmail: String = "",
    /** #1602: true once [householdEmail] was read; an unread one never disables the invite. */
    val householdEmailLoaded: Boolean = false,
    /**
     * #1957 (ruling 2026-12-01): the household is archived, so Invite to portal
     * stays in place but off with "Household archived.", as on the profile.
     */
    val householdArchived: Boolean = false,
    val portalInviteError: String? = null,
    /**
     * A portal-invite answer that emailed NOBODY. `already_active` and
     * `no_email` are successes that sent nothing, so they get a banner the
     * operator has to dismiss rather than a toast that congratulates them.
     */
    val portalInviteNotice: String? = null,
    /** One-shot confirmation text for a write that landed. */
    val toast: String? = null,
    /**
     * Secondary kinfolk person records (2026-09-27 Q3), people with no portal
     * account yet. Same fail-loud rules as the roster: `peopleLoaded` earns the
     * empty state, `peopleError` names a failed read.
     */
    val people: List<MembersRepository.SecondaryPerson> = emptyList(),
    val peopleLoading: Boolean = false,
    val peopleLoaded: Boolean = false,
    val peopleError: String? = null,
    /** The add/edit dialog's draft; null when the dialog is closed. */
    val personDraft: MembersRepository.SecondaryPersonDraft? = null,
    val personSaving: Boolean = false,
    /** The server's refusal on the dialog, verbatim. */
    val personError: String? = null,
    /** #1593: each field's own refusal, shown under that field. */
    val personFieldErrors: SecondaryKinfolkFieldErrors = SecondaryKinfolkFieldErrors(),
    val removingPersonId: String? = null,
    val personRemoveError: String? = null,
)

/** #1602/#1957: what the Members hero reads off the household record. */
data class HouseholdContact(val email: String, val status: String)
class HouseholdMembersViewModel(
    val kinfolkId: String,
    private val householdName: String,
    private val repository: MembersRepository = MembersRepository(),
    /**
     * #1602: the household's email on file, the address Invite to portal
     * mails, so the confirm can name it, and (#1957) its status, so an
     * archived household's invite is off. Null when it cannot be read.
     */
    private val householdLoader: suspend (String) -> HouseholdContact? = { id ->
        com.tribetails.auntieos.AuntieOSApp.instance.repository.getKinfolkById(id).getOrNull()
            ?.let { HouseholdContact(email = it.email, status = it.status) }
    },
) : ViewModel() {

    private val _uiState = MutableStateFlow(HouseholdMembersUiState())
    val uiState: StateFlow<HouseholdMembersUiState> = _uiState.asStateFlow()

    fun load() {
        loadMembers()
        loadInvites()
        loadPeople()
        loadHouseholdEmail()
    }

    /** #1602: the address the portal invite goes to; null until read, "" when none is on file. */
    fun loadHouseholdEmail() {
        viewModelScope.launch {
            val household = runCatching { householdLoader(kinfolkId) }.getOrNull()
            _uiState.value = _uiState.value.copy(
                householdEmail = household?.email?.trim() ?: "",
                householdEmailLoaded = household != null,
                householdArchived = household != null &&
                    com.tribetails.auntieos.ui.directory.isKinfolkArchived(household.status),
            )
        }
    }
    fun loadPeople() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(peopleLoading = true, peopleError = null)
            repository.listSecondaryKinfolk(kinfolkId).fold(
                onSuccess = { rows ->
                    _uiState.value = _uiState.value.copy(people = rows, peopleLoading = false, peopleLoaded = true)
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        peopleLoading = false,
                        peopleError = "Could not load: ${err.message ?: "Load failed"}",
                    )
                },
            )
        }
    }
    /** Opens the dialog empty (add) or seeded from [person] exactly as stored (edit). */
    fun startPersonEdit(person: MembersRepository.SecondaryPerson?) {
        _uiState.value = _uiState.value.copy(
            personDraft = if (person == null) {
                MembersRepository.SecondaryPersonDraft()
            } else {
                MembersRepository.SecondaryPersonDraft(person.personId, person.name, person.phone.orEmpty(), person.email.orEmpty())
            },
            personError = null,
            personFieldErrors = SecondaryKinfolkFieldErrors(),
        )
    }
    fun updatePersonDraft(draft: MembersRepository.SecondaryPersonDraft) {
        if (_uiState.value.personSaving) return
        val before = _uiState.value.personDraft
        val errs = _uiState.value.personFieldErrors
        // Editing a field clears that field's message, and only that one.
        val cleared = errs.copy(
            name = errs.name.takeIf { before?.name == draft.name },
            phone = errs.phone.takeIf { before?.phone == draft.phone },
            email = errs.email.takeIf { before?.email == draft.email },
        )
        _uiState.value = _uiState.value.copy(personDraft = draft, personError = null, personFieldErrors = cleared)
    }
    fun cancelPersonEdit() {
        if (_uiState.value.personSaving) return
        _uiState.value = _uiState.value.copy(
            personDraft = null,
            personError = null,
            personFieldErrors = SecondaryKinfolkFieldErrors(),
        )
    }
    /**
     * Adds or edits a secondary kinfolk: no invite, no portal access (the admin
     * never invites a secondary). Pessimistic: the dialog stays open and busy
     * until the server answers, and a refusal keeps the typing under the
     * server's own words.
     */
    fun savePerson() {
        val draft = _uiState.value.personDraft ?: return
        if (_uiState.value.personSaving) return
        // #1593: name, phone and email are checked here first, not 4 s later by the server.
        val fieldErrors = secondaryKinfolkFieldErrors(draft.name, draft.phone, draft.email)
        if (fieldErrors.any) {
            _uiState.value = _uiState.value.copy(personError = null, personFieldErrors = fieldErrors)
            return
        }
        _uiState.value = _uiState.value.copy(
            personSaving = true,
            personError = null,
            personFieldErrors = SecondaryKinfolkFieldErrors(),
        )
        viewModelScope.launch {
            repository.saveSecondaryKinfolk(kinfolkId, draft).fold(
                onSuccess = { saved ->
                    _uiState.value = _uiState.value.copy(
                        personSaving = false,
                        personDraft = null,
                        toast = if (draft.personId == null) "Added ${saved.name} to $householdName." else "Saved ${saved.name}.",
                    )
                    loadPeople()
                },
                onFailure = { err ->
                    val onField = secondaryKinfolkServerFieldErrors(err.message)
                    _uiState.value = _uiState.value.copy(
                        personSaving = false,
                        personError = if (onField != null) {
                            null
                        } else {
                            err.message?.ifBlank { null } ?: "The secondary kinfolk was not saved. Try again."
                        },
                        personFieldErrors = onField ?: SecondaryKinfolkFieldErrors(),
                    )
                },
            )
        }
    }
    fun removePerson(person: MembersRepository.SecondaryPerson, onRemoved: () -> Unit) {
        if (_uiState.value.removingPersonId != null) return
        _uiState.value = _uiState.value.copy(removingPersonId = person.personId, personRemoveError = null)
        viewModelScope.launch {
            repository.removeSecondaryKinfolk(kinfolkId, person.personId).fold(
                onSuccess = {
                    _uiState.value = _uiState.value.copy(removingPersonId = null, toast = "Removed ${person.name} from $householdName.")
                    onRemoved()
                    loadPeople()
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        removingPersonId = null,
                        personRemoveError = err.message?.ifBlank { null } ?: "${person.name} was not removed.",
                    )
                },
            )
        }
    }

    fun loadMembers() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(membersLoading = true, membersError = null)
            repository.listMembers(kinfolkId).fold(
                onSuccess = { rows ->
                    _uiState.value = _uiState.value.copy(
                        members = rows,
                        membersLoading = false,
                        membersLoaded = true,
                    )
                },
                onFailure = { err ->
                    // membersLoaded stays as it was: a failed reload must not
                    // promote an unknown roster into a proven-empty one.
                    _uiState.value = _uiState.value.copy(
                        membersLoading = false,
                        membersError = "Could not load: ${err.message ?: "Load failed"}",
                    )
                },
            )
        }
    }

    fun loadInvites() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(invitesLoading = true, invitesError = null)
            repository.listInvites(kinfolkId).fold(
                onSuccess = { rows ->
                    _uiState.value = _uiState.value.copy(
                        invites = rows,
                        invitesLoading = false,
                        invitesLoaded = true,
                    )
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        invitesLoading = false,
                        invitesError = "Could not load: ${err.message ?: "Load failed"}",
                    )
                },
            )
        }
    }

    /**
     * The household's primary claim link, the one that hands somebody the
     * household: whoever opens the mail manages it and receives its
     * notifications. The Primary Kinfolk needs portal access (ruling
     * 2026-09-27, #829), and this is how the office sends it.
     *
     * Two of the server's three answers emailed nobody, and they surface as a
     * notice rather than a toast for exactly that reason.
     */
    fun invitePortal() {
        if (_uiState.value.portalInviteBusy) return
        _uiState.value = _uiState.value.copy(
            portalInviteBusy = true,
            portalInviteError = null,
            portalInviteNotice = null,
        )
        viewModelScope.launch {
            repository.inviteKinfolkToPortal(kinfolkId).fold(
                onSuccess = { status ->
                    val message = portalInviteMessage(status, householdName)
                    _uiState.value = if (portalInviteSent(status)) {
                        _uiState.value.copy(portalInviteBusy = false, toast = message)
                    } else {
                        _uiState.value.copy(portalInviteBusy = false, portalInviteNotice = message)
                    }
                    if (portalInviteSent(status)) {
                        loadInvites()
                        loadMembers()
                    }
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        portalInviteBusy = false,
                        portalInviteError =
                            "The portal invite was not sent: ${err.message ?: "Try again in a moment."}",
                    )
                },
            )
        }
    }

    /**
     * Flip one permission flag, optimistically, and put it back if the server
     * refuses. A toggle that stays flipped after a rejected write is a lie about
     * what the household member can do.
     */
    fun togglePermission(
        member: MembersRepository.Member,
        key: MembersRepository.PermissionKey,
        next: Boolean,
    ) {
        if (_uiState.value.savingPermission != null) return
        // A primary holds every entitlement by role, no toggle is drawn for one,
        // and the server refuses the write. Belt and braces, so a future row
        // layout cannot reintroduce the gesture quietly.
        if (permissionsFollowRole(member.role)) return
        val before = _uiState.value.members
        _uiState.value = _uiState.value.copy(
            members = before.map { m ->
                if (m.uid == member.uid) m.copy(permissions = applyPermission(m.permissions, key, next)) else m
            },
            savingPermission = "${member.uid}:${key.name}",
            permissionError = null,
        )
        viewModelScope.launch {
            repository.setMemberPermission(kinfolkId, member.uid, key, next).fold(
                onSuccess = {
                    _uiState.value = _uiState.value.copy(
                        savingPermission = null,
                        toast = "${if (next) "Granted" else "Revoked"} ${permissionWords(key)} for ${member.label}.",
                    )
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        members = before,
                        savingPermission = null,
                        permissionError =
                            "Could not save the access for ${member.label}: ${err.message ?: "Save failed"}",
                    )
                },
            )
        }
    }

    fun revokeInvite(invite: MembersRepository.Invite) {
        if (_uiState.value.revokingInviteId != null) return
        _uiState.value = _uiState.value.copy(revokingInviteId = invite.inviteId, revokeError = null)
        viewModelScope.launch {
            repository.revokeInvite(invite.inviteId).fold(
                onSuccess = {
                    _uiState.value = _uiState.value.copy(
                        revokingInviteId = null,
                        toast = "Revoked the invite to ${invite.invitedEmail}.",
                    )
                    loadInvites()
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        revokingInviteId = null,
                        revokeError = "Could not cancel the invite for ${invite.invitedEmail}: " +
                            (err.message ?: "The invite is still live."),
                    )
                },
            )
        }
    }

    fun removeMember(member: MembersRepository.Member, onRemoved: () -> Unit) {
        if (_uiState.value.removingUid != null) return
        _uiState.value = _uiState.value.copy(removingUid = member.uid, removeError = null)
        viewModelScope.launch {
            repository.removeMember(kinfolkId, member.uid).fold(
                onSuccess = {
                    _uiState.value = _uiState.value.copy(
                        removingUid = null,
                        // "Suspended", not "removed": the server keeps the doc
                        // and the row stays in this list.
                        toast = "${member.subject} is suspended on $householdName and signed out.",
                    )
                    onRemoved()
                    loadMembers()
                    // #1018 item 1: a removed ACTIVE secondary's person record may
                    // have just gone back to 'NONE' server-side, so the no-access
                    // list needs a refetch too.
                    loadPeople()
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        removingUid = null,
                        removeError = "Could not remove: ${err.message ?: "The member was not removed."}",
                    )
                },
            )
        }
    }

    fun clearToast() {
        _uiState.value = _uiState.value.copy(toast = null)
    }

    fun clearErrors() {
        _uiState.value = _uiState.value.copy(
            membersError = null,
            invitesError = null,
            permissionError = null,
            revokeError = null,
            removeError = null,
            portalInviteError = null,
            portalInviteNotice = null,
            peopleError = null,
            personRemoveError = null,
        )
    }
}

/**
 * True when this member's entitlements are theirs by ROLE, and the flags on
 * their member doc are inert.
 *
 * RULING (2026-08-04): "admin can edit permissions but not like primary's
 * access to full billing, home access, kin edit, etc. The screen makes it seem
 * like these account must needs can be turned off."
 *
 * They cannot. `requirePerm` and `hasKinfolkPerm` in
 * `mytribe/functions/src/lib/memberGate.ts` both answer for a PRIMARY before
 * they ever read `permissions`, so every flag on a primary is dead data, and
 * `setMemberPermissions` now refuses a primary target outright. The React
 * mirror is `permissionsFollowRole` in `auntieos-admin/src/api/members.ts`.
 */
internal fun permissionsFollowRole(role: MembersRepository.MemberRole): Boolean =
    role == MembersRepository.MemberRole.PRIMARY

/** Pure, so the optimistic flip is testable without a ViewModel. */
internal fun applyPermission(
    permissions: MembersRepository.MemberPermissions,
    key: MembersRepository.PermissionKey,
    value: Boolean,
): MembersRepository.MemberPermissions = when (key) {
    MembersRepository.PermissionKey.BILLING_FULL -> permissions.copy(billingFull = value)
    MembersRepository.PermissionKey.MESSAGING_DIRECT -> permissions.copy(messagingDirect = value)
    MembersRepository.PermissionKey.MESSAGING_GROUP -> permissions.copy(messagingGroup = value)
    MembersRepository.PermissionKey.KIN_EDIT -> permissions.copy(kinEdit = value)
    MembersRepository.PermissionKey.HOME_ACCESS -> permissions.copy(homeAccess = value)
}

/** Reads a flag off the permission shape by key. */
internal fun readPermission(
    permissions: MembersRepository.MemberPermissions,
    key: MembersRepository.PermissionKey,
): Boolean = when (key) {
    MembersRepository.PermissionKey.BILLING_FULL -> permissions.billingFull
    MembersRepository.PermissionKey.MESSAGING_DIRECT -> permissions.messagingDirect
    MembersRepository.PermissionKey.MESSAGING_GROUP -> permissions.messagingGroup
    MembersRepository.PermissionKey.KIN_EDIT -> permissions.kinEdit
    MembersRepository.PermissionKey.HOME_ACCESS -> permissions.homeAccess
}
