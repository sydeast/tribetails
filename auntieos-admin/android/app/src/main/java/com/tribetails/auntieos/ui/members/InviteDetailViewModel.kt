package com.tribetails.auntieos.ui.members

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.data.repository.MembersRepository
import com.tribetails.auntieos.data.repository.inviteDate
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

/**
 * ONE invite (#1339). The Android mirror of
 * `auntieos-admin/src/screens/InviteDetail.tsx`; the two move together.
 *
 * Reached by tapping a row on [InvitesScreen]. The app registers no https
 * deep link for the admin domain (only `auntieos://calls`, behind a signature
 * permission), so the `invite.auntie-notify` email link opens admin web, and
 * this is the same screen reached from the list.
 *
 * FAIL LOUD, AND DO NOT DEMOTE WHAT WAS READ. A failed reload keeps the invite
 * already on screen and sets [InviteDetailUiState.error] beside it.
 */
data class InviteDetailUiState(
    val invite: MembersRepository.InviteDetail? = null,
    val loading: Boolean = false,
    val error: String? = null,
    /**
     * #2678: the row [InvitesScreen] already held, drawn until [invite] is in.
     * Null when the screen was opened any other way.
     */
    val row: MembersRepository.AdminInvite? = null,
)

/**
 * #2678 (operator ruling 2026-12-02, option show-row): the invite list hands
 * the row it already holds to the invite's own screen, so the invite shows at
 * once and only the names `getInvite` looks up (who sent it, who claimed it)
 * wait. The route carries only the id, so the row goes through here. Mirrors
 * `holdInviteRow` on web.
 */
object InviteRowHandoff {
    private val rows = java.util.concurrent.ConcurrentHashMap<String, MembersRepository.AdminInvite>()

    fun hold(row: MembersRepository.AdminInvite) {
        rows[row.invite.inviteId] = row
    }

    fun held(inviteId: String): MembersRepository.AdminInvite? = rows[inviteId]

    internal fun clear() = rows.clear()
}

class InviteDetailViewModel(
    private val inviteId: String,
    private val repository: MembersRepository = MembersRepository(),
    heldRow: MembersRepository.AdminInvite? = InviteRowHandoff.held(inviteId),
) : ViewModel() {

    private val _uiState = MutableStateFlow(InviteDetailUiState(row = heldRow))
    val uiState: StateFlow<InviteDetailUiState> = _uiState.asStateFlow()

    fun load() {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(loading = true, error = null)
            repository.getInvite(inviteId).fold(
                onSuccess = { detail ->
                    _uiState.value = _uiState.value.copy(invite = detail, loading = false)
                },
                onFailure = { err ->
                    _uiState.value = _uiState.value.copy(
                        loading = false,
                        error = "Could not load: ${err.message ?: "Load failed"}",
                    )
                },
            )
        }
    }
}

private fun partyLabel(party: MembersRepository.InviteParty): String = when {
    party.displayName != null && party.email != null -> "${party.displayName} (${party.email})"
    else -> party.displayName ?: party.email ?: "Account not found"
}

/** Who sent it, in words. Mirrors `invitedByLabel` on web. */
internal fun invitedByLabel(detail: MembersRepository.InviteDetail): String = when {
    // #1916: no fixed brand name (it read "TribeTails (admin invite)"). Mirrors web.
    detail.invitedByAuntie -> "Staff, from auntieOS"
    detail.invitedBy == null -> "Household primary (account not recorded)"
    else -> "${partyLabel(detail.invitedBy)}, household primary"
}

/**
 * When and by whom it was claimed. Mirrors `claimedLabel` on web. #2020: a claim
 * with no recorded date names the person first ("By Jane (jane@...), date not
 * recorded") rather than opening on the missing date.
 */
internal fun claimedLabel(detail: MembersRepository.InviteDetail): String {
    if (detail.admin.invite.effectiveStatus != MembersRepository.InviteStatus.ACCEPTED) return "Not claimed"
    val whenText = inviteDate(detail.acceptedAt)
    val by = detail.acceptedBy ?: return "Claimed, ${whenText ?: "date not recorded"}"
    if (whenText == null) return "By ${partyLabel(by)}, date not recorded"
    return "$whenText, by ${partyLabel(by)}"
}

/**
 * #2020: "the Joneses" takes a bare apostrophe ("the Joneses’"), any other name
 * takes "’s". It read "the Joneses's". Mirrors `possessive` on web.
 */
internal fun possessive(name: String): String {
    val n = name.trim()
    return if (n.endsWith("s", ignoreCase = true)) "$n’" else "$n’s"
}

/** #2020: the title is the household the invite is for, never the invited address. */
internal fun inviteTitle(detail: MembersRepository.InviteDetail): String =
    "Invite for ${detail.admin.householdName}"

/** The permission labels this invite grants, in [PERMISSION_ROWS] order. */
internal fun grantedPermissionLabels(p: MembersRepository.MemberPermissions): List<String> =
    PERMISSION_ROWS.filter { row ->
        when (row.key) {
            MembersRepository.PermissionKey.BILLING_FULL -> p.billingFull
            MembersRepository.PermissionKey.MESSAGING_DIRECT -> p.messagingDirect
            MembersRepository.PermissionKey.MESSAGING_GROUP -> p.messagingGroup
            MembersRepository.PermissionKey.KIN_EDIT -> p.kinEdit
            MembersRepository.PermissionKey.HOME_ACCESS -> p.homeAccess
            null -> p.kintalesOnly
        }
    }.map { it.label }

/**
 * The fact rows, label to value, in the order drawn. Pure so the order and the
 * words are tested without a Compose host.
 */
internal fun inviteDetailFacts(detail: MembersRepository.InviteDetail): List<Pair<String, String>> =
    inviteFacts(
        admin = detail.admin,
        invitedBy = invitedByLabel(detail),
        claimed = claimedLabel(detail),
        permissions = detail.permissions,
        pending = "",
        source = detail.source,
    )

/** #2678: the words beside a fact `getInvite` is still looking up. */
internal const val INVITE_FACT_LOADING = "Loading…"
internal const val INVITE_FACT_FAILED = "Could not load"

/**
 * #2678: the same rows drawn from the list's row while `getInvite` is out. What
 * the row holds shows at once; who sent it, who claimed it (when it has been)
 * and, from an older server, the permissions read [INVITE_FACT_LOADING], or
 * [INVITE_FACT_FAILED] once the read has failed.
 */
internal fun inviteRowFacts(row: MembersRepository.AdminInvite, failed: Boolean): List<Pair<String, String>> {
    val pending = if (failed) INVITE_FACT_FAILED else INVITE_FACT_LOADING
    return inviteFacts(
        admin = row,
        invitedBy = pending,
        claimed = if (row.invite.effectiveStatus == MembersRepository.InviteStatus.ACCEPTED) pending else "Not claimed",
        permissions = row.proposedPermissions,
        pending = pending,
        source = null,
    )
}

/** #2678: the title from whichever of the two is on screen. */
internal fun inviteTitle(row: MembersRepository.AdminInvite): String = "Invite for ${row.householdName}"

private fun inviteFacts(
    admin: MembersRepository.AdminInvite,
    invitedBy: String,
    claimed: String,
    permissions: MembersRepository.MemberPermissions?,
    pending: String,
    source: String?,
): List<Pair<String, String>> {
    val invite = admin.invite
    val rows = mutableListOf(
        "Household" to admin.householdName,
        "Invited by" to invitedBy,
        "Invited" to invite.invitedEmail,
        "Role" to roleLabel(invite.proposedRole),
        "Status" to inviteStatusLabel(invite.effectiveStatus),
        "Created" to (inviteDate(invite.createdAt) ?: "unknown"),
        "Sent" to (inviteDate(invite.sentToInviteeAt) ?: "not sent"),
    )
    when (invite.effectiveStatus) {
        MembersRepository.InviteStatus.PENDING,
        MembersRepository.InviteStatus.EMAIL_SENT -> rows += "Expires" to (inviteDate(invite.expiresAt) ?: "unknown")
        MembersRepository.InviteStatus.EXPIRED -> rows += "Expired" to (inviteDate(invite.expiresAt) ?: "unknown")
        MembersRepository.InviteStatus.REVOKED -> rows += "Revoked" to (inviteDate(invite.revokedAt) ?: "unknown")
        MembersRepository.InviteStatus.ACCEPTED -> Unit
    }
    rows += "Claimed" to claimed
    val perms = permissions?.let { grantedPermissionLabels(it) }
    rows += "Permissions" to when {
        perms == null -> pending
        perms.isEmpty() -> "None"
        else -> perms.joinToString(", ")
    }
    source?.let { rows += "Source" to it }
    return rows
}
