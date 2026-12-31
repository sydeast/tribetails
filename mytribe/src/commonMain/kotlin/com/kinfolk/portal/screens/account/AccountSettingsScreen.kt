package com.kinfolk.portal.screens.account

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.PaddingValues
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.width
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.verticalScroll
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.OutlinedTextField
import androidx.compose.material3.Text
import androidx.compose.material3.TextButton
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.text.input.PasswordVisualTransformation
import androidx.compose.ui.unit.dp
import com.kinfolk.portal.auth.AuthRepository
import com.kinfolk.portal.util.formatPhone
import com.kinfolk.portal.util.phoneProblem
import com.kinfolk.portal.components.GlassCard
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinField
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.KinInfoTip
import com.kinfolk.portal.components.LocalBusinessName
import com.kinfolk.portal.components.KinfolkAvatar
import com.kinfolk.portal.components.SchemaFormRenderer
import com.kinfolk.portal.components.ScreenHeader
import com.kinfolk.portal.portal.Account
import com.kinfolk.portal.portal.FormSchema
import com.kinfolk.portal.portal.inviteEmailProblem
import com.kinfolk.portal.portal.isInvitableEmail
import com.kinfolk.portal.portal.inviteFailureLine
import com.kinfolk.portal.portal.PaymentMethodState
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.portal.WarmOnOpen
import com.kinfolk.portal.portal.WarmableSave
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import com.kinfolk.portal.util.openExternalUrl
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.async
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.launch

/** #1476: the sentence that sat under the Secondary Kinfolk title, now behind its info tip. */
const val SECONDARY_KINFOLK_TIP = "A backup person we can reach if we cannot reach you during a KinCare session."
@Composable
fun AccountSettingsScreen(
    familyName: String,
    portalApi: PortalApi,
    kinfolkId: String? = null,
    onSignOut: () -> Unit = {},
    repo: AuthRepository? = null,
    /**
     * The Stripe card-setup hand-off, injectable so a test can drive "Add a
     * card" without the suite launching a browser. Same seam as
     * `SecureResetScreen`'s `openUrl`.
     */
    openUrl: (String) -> Unit = { openExternalUrl(it) },
    /**
     * #1005: false for a member without billing access. The Billing Details
     * card is not drawn and the card on file is never asked for.
     */
    billingAccess: Boolean = true,
    /** Fires with the account the server returned after a save, so the header avatar can follow a renamed person (#1290). */
    onAccountSaved: (Account) -> Unit = {},
    /**
     * #2427: Stripe sent the household back to this app from its card page.
     * The card on file is read again from Stripe, once per return, and
     * [onCardSetupReturnSeen] is told so the host can forget it.
     */
    cardSetupReturn: CardSetupReturn? = null,
    onCardSetupReturnSeen: () -> Unit = {},
) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    var loaded by remember { mutableStateOf<Account?>(null) }
    var error by remember { mutableStateOf<String?>(null) }
    var status by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }

    var showSignOutConfirm by remember { mutableStateOf(false) }

    var displayName by remember { mutableStateOf("") }
    var phone by remember { mutableStateOf("") }
    var photoUrl by remember { mutableStateOf("") }
    var backupEmail by remember { mutableStateOf("") }
    var backupPhone by remember { mutableStateOf("") }
    var secondaryEmail by remember { mutableStateOf("") }
    var secondaryLabel by remember { mutableStateOf("") }
    var inviting by remember { mutableStateOf(false) }
    // Card on file (#399 item 3). Separate from `loaded.hasPaymentMethod`,
    // which is a bare boolean: this carries the brand/last4 the household needs
    // to tell one card from another.
    var paymentMethod by remember { mutableStateOf<PaymentMethodState?>(null) }
    var loadingBilling by remember { mutableStateOf(false) }
    var startingCardSetup by remember { mutableStateOf(false) }
    var removingCard by remember { mutableStateOf(false) }
    var confirmingCardRemoval by remember { mutableStateOf(false) }
    var billingStatus by remember { mutableStateOf<String?>(null) }
    var billingError by remember { mutableStateOf<String?>(null) }
    // #2427: each read of the card from Stripe takes a number, and only the
    // newest one's answer is kept. A return from Stripe can open this screen
    // while its first read (the stored card) is still out, and that older
    // answer must not land on top of Stripe's newer one.
    val cardReads = remember { intArrayOf(0) }
    // Asks Stripe what is on file now. "Refresh card" and a return from
    // Stripe's card page (#2427) both come here. [force] is the return: it
    // reads even while another read is out, and its answer wins.
    fun refreshCard(force: Boolean = false) {
        if (loadingBilling && !force) return
        val read = ++cardReads[0]
        loadingBilling = true
        billingError = null
        scope.launch {
            try {
                val state = portalApi.syncMyPaymentMethod(kinfolkId)
                if (read != cardReads[0]) return@launch
                paymentMethod = state
                billingStatus = if (state.hasPaymentMethod) {
                    "Card on file."
                } else {
                    "Stripe has no card for this tribe yet."
                }
            } catch (c: CancellationException) {
                throw c
            } catch (t: Throwable) {
                if (read == cardReads[0]) billingError = t.message ?: "Could not reach Stripe. Try again in a moment."
            } finally {
                if (read == cardReads[0]) loadingBilling = false
            }
        }
    }
    // #2427: back from Stripe's card page. The link says nothing about the
    // card; the read does. Without billing access there is no card to read.
    LaunchedEffect(cardSetupReturn) {
        if (cardSetupReturn == null) return@LaunchedEffect
        onCardSetupReturnSeen()
        if (billingAccess) refreshCard(force = true)
    }

    /** Optional admin-driven schema. When present, schema-rendered values replace
     *  the static editable fields; persistence stays typed via saveMyAccount. */
    var accountSchema by remember { mutableStateOf<FormSchema?>(null) }
    var accountValues by remember { mutableStateOf<Map<String, String>>(emptyMap()) }

    // #1289: caught on the field in plain words; the server repeats the same
    // sentence for a number that slips past this floor. The schema-driven form
    // keeps its values in a map, so it is checked the same way.
    val phoneError = phoneProblem(if (accountSchema != null) accountValues["phone"].orEmpty() else phone)
    val backupPhoneError = phoneProblem(if (accountSchema != null) accountValues["backupPhone"].orEmpty() else backupPhone)
    // #1504: the form is open once the account has loaded; wake the save's
    // instance so Save lands on a running one. After the screen's reads (#1561).
    WarmOnOpen(portalApi, WarmableSave.SaveMyAccount, enabled = loaded != null)
    // #1282: the three reads start together. They used to run one after the
    // other, and two of them (getFormSchema, getMyPaymentMethod) carry no
    // minInstances, so a first open paid two cold starts back to back. Only
    // the schema SEEDING needs the account answer, so the fetch runs alongside
    // it and the seeding waits for both below.
    LaunchedEffect(Unit) { coroutineScope {
        val schemaFetch = async {
            try {
                portalApi.getFormSchema("account")
            } catch (c: CancellationException) {
                throw c
            } catch (_: Throwable) {
                null // admin has not set up schema yet, keep static fields
            }
        }
        // Card on file. Best-effort: a member without billing access is refused
        // by the callable (cards take billing access, the PRIMARY or a
        // SECONDARY granted it, D-2026-09-28-BILLING-ACCESS-PAYS), and that
        // refusal is a fact about
        // this screen's billing card, not a reason to fail the whole account
        // load, so it lands in `billingError` and nowhere else.
        if (billingAccess) {
            launch {
                // The stored card, read without taking a number of its own:
                // any read from Stripe started since, in either order, wins.
                val read = cardReads[0]
                if (read != 0) return@launch
                loadingBilling = true
                try {
                    val state = portalApi.getMyPaymentMethod(kinfolkId)
                    if (read == cardReads[0]) paymentMethod = state
                } catch (c: CancellationException) {
                    throw c
                } catch (t: Throwable) {
                    if (read == cardReads[0]) billingError = t.message ?: "Could not read your billing details."
                } finally {
                    if (read == cardReads[0]) loadingBilling = false
                }
            }
        }
        try {
            val a = portalApi.getMyAccount()
            loaded = a
            // Older accounts seeded displayName with the email (onAuthUserCreate);
            // never pre-fill the name field with the email — start blank so the
            // "First & Last Name" label acts as the prompt.
            displayName = a.displayName?.takeIf { it != a.email }.orEmpty()
            phone = formatPhone(a.phone)
            photoUrl = a.photoUrl.orEmpty()
            backupEmail = a.backupEmail.orEmpty()
            backupPhone = formatPhone(a.backupPhone)
            error = null
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            error = t.message ?: "Could not load account"
        }
        // Best-effort schema load. Fall back silently to static fields if missing.
        val s = schemaFetch.await()
        if (s != null) {
            accountSchema = s
            // Seed schema values from the current account. secondaryEmail/secondaryRole
            // start blank (they drive the invite flow, not stored account fields).
            accountValues = mapOf(
                "displayName" to displayName,
                "phone" to phone,
                "secondaryEmail" to secondaryEmail,
                "secondaryRole" to secondaryLabel,
                "backupEmail" to backupEmail,
                "backupPhone" to backupPhone,
            )
        }
    } }

    Column(
        modifier = Modifier.fillMaxSize().verticalScroll(rememberScrollState()),
        verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.m),
    ) {
        ScreenHeader(title = "Account Settings", kicker = "Account")
        // #1465: the "Tribe profile" quick link is gone; Tribe is a bar tab.
        if (loaded == null && error == null) {
            Box(modifier = Modifier.fillMaxWidth().padding(KinfolkSpacing.l), contentAlignment = Alignment.Center) {
                CircularProgressIndicator(color = KinfolkBrand.KinfolkOrange)
            }
            return@Column
        }
        if (error != null) {
            Text(error!!, style = type.sansBody, modifier = Modifier.padding(horizontal = KinfolkSpacing.l))
            return@Column
        }

        // Editable contact fields. Admin schema (when present) drives the form;
        // otherwise the static three-card stack. Both paths feed the same typed save.
        val schema = accountSchema
        if (schema != null) {
            SchemaFormRenderer(
                schema = schema,
                values = accountValues,
                onChange = { accountValues = it },
            )
            // The email + avatar are not schema fields, so they ride alongside the
            // schema-rendered Profile section.
            GlassCard(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                    Text(loaded?.email ?: "Not set", style = type.sansBody)
                    AvatarPickerRow(
                        portalApi = portalApi,
                        photoUrl = photoUrl,
                        onPhotoUrl = { photoUrl = it },
                        onError = { msg -> status = msg },
                    )
                }
            }
            // Send Invite stays as a dedicated action against the schema's secondary
            // contact values (the schema renders only the fields, not the button).
            KinButton(
                label = if (inviting) "Sending…" else "Send Invite",
                onClick = {
                    inviting = true
                    status = null
                    // #1018 item 3: addSecondaryContact really sends this email now
                    // (functions/src/portal/addSecondaryContact.ts); captured before
                    // the field is cleared, so the confirmation names the address.
                    // Lowercased: the server lowercases invitedEmail before sending,
                    // so this is the address the mail actually goes to.
                    val sentTo = accountValues["secondaryEmail"].orEmpty().trim().lowercase()
                    scope.launch {
                        try {
                            portalApi.addSecondaryContact(
                                kinfolkId = kinfolkId,
                                invitedEmail = sentTo,
                                secondaryLabel = accountValues["secondaryRole"].orEmpty().trim().ifBlank { null },
                            )
                            accountValues = accountValues + ("secondaryEmail" to "") + ("secondaryRole" to "")
                            status = "Invite sent to $sentTo."
                        } catch (c: CancellationException) {
                            throw c
                        } catch (t: Throwable) {
                            // #1277: a missing backend setting never shows its name.
                            status = inviteFailureLine(t)
                        } finally {
                            inviting = false
                        }
                    }
                },
                enabled = !inviting && isInvitableEmail(accountValues["secondaryEmail"].orEmpty()),
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
            )
            // #1326: Send Invite stays disabled on a bad address; say why.
            inviteEmailProblem(accountValues["secondaryEmail"].orEmpty())?.let {
                Text(
                    it,
                    style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                    modifier = Modifier.padding(horizontal = KinfolkSpacing.l),
                )
            }
        } else {
            GlassCard(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                    Text("Profile", style = type.sansLabel)
                    Text(loaded?.email ?: "Not set", style = type.sansBody)
                    KinField(
                        value = displayName,
                        onValueChange = { displayName = it },
                        label = "First & Last Name *",
                        modifier = Modifier.fillMaxWidth(),
                    )
                    // Save is gated on a name; say so instead of a silently dead button.
                    if (displayName.isBlank()) {
                        Text(
                            "Add your name to save.",
                            style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                        )
                    }
                    KinField(
                        value = phone,
                        onValueChange = { phone = it },
                        label = "Phone",
                        fieldTestTag = "account-phone",
                        isError = phoneError != null,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    phoneError?.let {
                        Text(it, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
                    }
                    AvatarPickerRow(
                        portalApi = portalApi,
                        photoUrl = photoUrl,
                        onPhotoUrl = { photoUrl = it },
                        onError = { msg -> status = msg },
                    )
                }
            }

            // Secondary-Kinfolk invite moved to the Tribe page (per smoke-test).
            // The schema-driven path below still offers it for admin-schema accounts.

            Text("Recovery Contacts", style = type.heritageSection, modifier = Modifier.padding(start = KinfolkSpacing.l, end = KinfolkSpacing.l, top = KinfolkSpacing.m))
            GlassCard(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                    // #1469: web's card title under the "Recovery Contacts" section label.
                    // #1476: the explanation sits behind an info tip, not a subtitle.
                    Row(verticalAlignment = Alignment.CenterVertically) {
                        Text("Secondary Kinfolk", style = type.heritageTitle)
                        Spacer(Modifier.width(KinfolkSpacing.xs))
                        KinInfoTip(SECONDARY_KINFOLK_TIP)
                    }
                    KinField(
                        value = backupEmail,
                        onValueChange = { backupEmail = it },
                        label = "Backup Email",
                        modifier = Modifier.fillMaxWidth(),
                    )
                    KinField(
                        value = backupPhone,
                        onValueChange = { backupPhone = it },
                        label = "Backup Phone",
                        fieldTestTag = "account-backup-phone",
                        isError = backupPhoneError != null,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    backupPhoneError?.let {
                        Text(it, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
                    }
                }
            }
        }

        if (repo != null) SecuritySection(repo)

        // #1005: the Billing Details card is only for a member with billing access.
        if (billingAccess) {
            Text("Billing Details", style = type.heritageSection, modifier = Modifier.padding(start = KinfolkSpacing.l, end = KinfolkSpacing.l, top = KinfolkSpacing.m))
            GlassCard(
                modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
                contentPadding = PaddingValues(KinfolkSpacing.l),
            ) {
                Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                    val cardOnFile = paymentMethod?.hasPaymentMethod ?: (loaded?.hasPaymentMethod == true)
                    Text(
                        text = if (cardOnFile) "Payment method on file" else "No payment method on file",
                        style = type.sansBody,
                    )
                    Text(
                        text = paymentMethod?.card?.display()
                            ?: if (cardOnFile) {
                                "Charges run through your care team."
                            } else {
                                "Settle up with your Auntie directly until a card is on file."
                            },
                        style = type.sansMeta,
                    )
                    if (billingError != null) {
                        Text(billingError!!, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
                    } else if (billingStatus != null) {
                        Text(billingStatus!!, style = type.sansLabel.copy(color = KinfolkBrand.KinTeal))
                    }
                    if (loadingBilling) {
                        Text("Checking what is on file…", style = type.sansMeta)
                    }
                    // The app leaves for Stripe's hosted page in the browser. Stripe
                    // sends the household back to an address this app claims
                    // (#2427, CardSetupReturn.kt), and the card is read again then.
                    // The address never says a card was saved; the read does.
                    // "Refresh card" is the same read, and it is deliberately always
                    // present: the browser can keep the page, the household can come
                    // back by hand, and a card added on the web lands here too.
                    KinButton(
                        label = when {
                            startingCardSetup -> "Opening Stripe…"
                            cardOnFile -> "Replace card"
                            else -> "Add a card"
                        },
                        onClick = {
                            if (!startingCardSetup) {
                                startingCardSetup = true
                                billingError = null
                                billingStatus = null
                                scope.launch {
                                    try {
                                        // #2427: not the web portal's /account, which
                                        // needs a web sign-in this browser rarely has.
                                        val (successUrl, cancelUrl) = cardSetupReturnUrls()
                                        val session = portalApi.createBillingSetupSession(
                                            successUrl = successUrl,
                                            cancelUrl = cancelUrl,
                                            kinfolkId = kinfolkId,
                                        )
                                        if (session.checkoutUrl.isNotBlank()) {
                                            openUrl(session.checkoutUrl)
                                            billingStatus = "Finish at Stripe, then tap Refresh card."
                                        } else {
                                            billingError = "Stripe did not return a link. Try again in a moment."
                                        }
                                    } catch (c: CancellationException) {
                                        throw c
                                    } catch (t: Throwable) {
                                        billingError = t.message ?: "Could not open Stripe. Try again in a moment."
                                    } finally {
                                        startingCardSetup = false
                                    }
                                }
                            }
                        },
                        enabled = !startingCardSetup && !removingCard && !loadingBilling,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    KinGhostButton(
                        label = if (loadingBilling) "Refreshing…" else "Refresh card",
                        onClick = { refreshCard() },
                        enabled = !startingCardSetup && !removingCard,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    if (cardOnFile) {
                        if (confirmingCardRemoval) {
                            Text(
                                "Removing the card leaves any unpaid invoices exactly as they are. " +
                                    "You will settle them another way until a new card is added.",
                                style = type.sansMeta,
                            )
                            KinButton(
                                label = if (removingCard) "Removing…" else "Yes, take it off",
                                onClick = {
                                    if (!removingCard) {
                                        removingCard = true
                                        billingError = null
                                        scope.launch {
                                            try {
                                                val alreadyEmpty = portalApi.removeMyPaymentMethod(kinfolkId)
                                                paymentMethod = PaymentMethodState(false, null, null)
                                                loaded = loaded?.copy(hasPaymentMethod = false)
                                                billingStatus = if (alreadyEmpty) {
                                                    "There was no card on file."
                                                } else {
                                                    "Card removed."
                                                }
                                                confirmingCardRemoval = false
                                            } catch (c: CancellationException) {
                                                throw c
                                            } catch (t: Throwable) {
                                                billingError = t.message ?: "Could not remove the card. Try again in a moment."
                                            } finally {
                                                removingCard = false
                                            }
                                        }
                                    }
                                },
                                enabled = !removingCard,
                                modifier = Modifier.fillMaxWidth(),
                            )
                            KinGhostButton(
                                label = "Never mind",
                                onClick = { confirmingCardRemoval = false },
                                enabled = !removingCard,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        } else {
                            KinGhostButton(
                                label = "Remove card",
                                onClick = { confirmingCardRemoval = true },
                                enabled = !startingCardSetup && !loadingBilling,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                    }
                }
            }
        }

        // #1476: web's title-only "Cared for by" card. The business name is the
        // one the shell footer reads; unset reads "Your Auntie", as on web.
        Text("Cared for by", style = type.heritageSection, modifier = Modifier.padding(start = KinfolkSpacing.l, end = KinfolkSpacing.l, top = KinfolkSpacing.m))
        GlassCard(
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
            contentPadding = PaddingValues(KinfolkSpacing.l),
        ) {
            Text(LocalBusinessName.current.trim().ifEmpty { "Your Auntie" }, style = type.heritageTitle)
        }
        if (accountSchema != null) {
            (phoneError ?: backupPhoneError)?.let {
                Text(it, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral), modifier = Modifier.padding(horizontal = KinfolkSpacing.l))
            }
        }
        if (status != null) {
            Text(status!!, style = type.sansLabel.copy(color = KinfolkBrand.KinTeal), modifier = Modifier.padding(horizontal = KinfolkSpacing.l))
        }
        KinButton(
            label = if (saving) "Saving…" else "Save Changes",
            onClick = {
                saving = true
                status = null
                scope.launch {
                    try {
                        // Persistence stays typed: read the schema values map when the
                        // schema drives the form, otherwise the static field state.
                        // #1336: diffed against the loaded account, so an emptied
                        // field is sent as a clear and an untouched one not at all.
                        // A key the schema map lacks falls back to the static field,
                        // which still holds the seeded value, so it reads as untouched.
                        val schema = accountSchema
                        val changes = if (schema != null) {
                            accountChanges(
                                loaded = loaded,
                                displayName = accountValues["displayName"] ?: displayName,
                                phone = accountValues["phone"] ?: phone,
                                photoUrl = photoUrl,
                                backupEmail = accountValues["backupEmail"] ?: backupEmail,
                                backupPhone = accountValues["backupPhone"] ?: backupPhone,
                            )
                        } else {
                            accountChanges(loaded, displayName, phone, photoUrl, backupEmail, backupPhone)
                        }
                        portalApi.saveMyAccount(
                            displayName = changes.displayName,
                            phone = changes.phone,
                            photoUrl = changes.photoUrl,
                            backupEmail = changes.backupEmail,
                            backupPhone = changes.backupPhone,
                            clearFields = changes.clearFields,
                        )
                        // Verify persistence by reloading from the server, so a
                        // silent write failure surfaces instead of a false "Saved."
                        val fresh = portalApi.getMyAccount()
                        loaded = fresh
                        onAccountSaved(fresh)
                        val freshName = fresh.displayName?.takeIf { it != fresh.email }.orEmpty()
                        displayName = freshName
                        phone = formatPhone(fresh.phone)
                        photoUrl = fresh.photoUrl.orEmpty()
                        backupEmail = fresh.backupEmail.orEmpty()
                        backupPhone = formatPhone(fresh.backupPhone)
                        if (accountSchema != null) {
                            accountValues = accountValues + mapOf(
                                "displayName" to freshName,
                                "phone" to phone,
                                "backupEmail" to backupEmail,
                                "backupPhone" to backupPhone,
                            )
                        }
                        status = "Saved."
                    } catch (c: CancellationException) {
                        throw c
                    } catch (t: Throwable) {
                        status = "Save failed: ${t.message ?: t}"
                    } finally {
                        saving = false
                    }
                }
            },
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l, vertical = KinfolkSpacing.s),
            // "First & Last Name" is required: block save when it's blank.
            enabled = !saving && phoneError == null && backupPhoneError == null &&
                (if (accountSchema != null) accountValues["displayName"].orEmpty() else displayName).isNotBlank(),
        )

        KinGhostButton(
            label = "Sign out",
            onClick = { showSignOutConfirm = true },
            modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l, vertical = KinfolkSpacing.s),
        )
        Spacer(Modifier.height(KinfolkSpacing.l))
    }

    // Confirm before ending the session — a stray tap shouldn't log anyone out.
    if (showSignOutConfirm) {
        AlertDialog(
            onDismissRequest = { showSignOutConfirm = false },
            title = { Text("Sign out of MyTribe?") },
            confirmButton = {
                TextButton(onClick = {
                    showSignOutConfirm = false
                    onSignOut()
                }) { Text("Yes, sign out") }
            },
            dismissButton = {
                TextButton(onClick = { showSignOutConfirm = false }) { Text("Cancel") }
            },
        )
    }
}

@Composable
private fun AvatarPickerRow(
    portalApi: com.kinfolk.portal.portal.PortalApi,
    photoUrl: String,
    onPhotoUrl: (String) -> Unit,
    onError: (String) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    var uploading by remember { mutableStateOf(false) }

    val launchPicker = com.kinfolk.portal.media.rememberPhotoPicker { picked ->
        if (picked == null) return@rememberPhotoPicker
        // Parity with Kin photos: enforce the same 2MB / image-type cap before upload
        // (the kinfolk avatar previously had no client-side limit at all).
        com.kinfolk.portal.media.KinPhotoPolicy.validate(picked)?.let { problem ->
            onError(problem)
            return@rememberPhotoPicker
        }
        scope.launch {
            uploading = true
            try {
                val signed = portalApi.signKinfolkAvatar()
                if (signed.cloudName.isBlank()) {
                    onError("Photo uploads aren't available right now. Try again later.")
                    return@launch
                }
                val secureUrl = com.kinfolk.portal.media.uploadImageToCloudinary(signed, picked)
                if (secureUrl.isNullOrBlank()) {
                    onError("Upload failed, try again")
                    return@launch
                }
                onPhotoUrl(secureUrl)
            } catch (c: CancellationException) {
                throw c
            } catch (t: Throwable) {
                onError("Upload failed: ${t.message ?: t}")
            } finally {
                uploading = false
            }
        }
    }

    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
        Text("Profile Photo", style = type.sansLabel)
        KinfolkAvatar(
            url = photoUrl,
            contentDescription = "Profile photo",
            size = 96.dp,
        )
        Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            KinGhostButton(
                label = if (uploading) "Uploading…" else if (photoUrl.isBlank()) "Pick Photo" else "Replace Photo",
                onClick = launchPicker,
                enabled = !uploading,
                modifier = Modifier.weight(1f),
            )

            if (photoUrl.isNotBlank()) {
                KinGhostButton(
                    label = "Clear",
                    onClick = { onPhotoUrl("") },
                    enabled = !uploading,
                )
            }
        }
    }
}

/** Change Password + Change Email via Firebase Auth (re-auth required).
 *  Password fields are masked; email change sends a verification link to the
 *  new address before it takes effect. */
@Composable
private fun SecuritySection(repo: AuthRepository) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    var curPw by remember { mutableStateOf("") }
    var newPw by remember { mutableStateOf("") }
    var pwBusy by remember { mutableStateOf(false) }
    var pwMsg by remember { mutableStateOf<String?>(null) }
    var emailPw by remember { mutableStateOf("") }
    var newEmail by remember { mutableStateOf("") }
    var emailBusy by remember { mutableStateOf(false) }
    var emailMsg by remember { mutableStateOf<String?>(null) }

    Text("Security", style = type.heritageSection, modifier = Modifier.padding(start = KinfolkSpacing.l, end = KinfolkSpacing.l, top = KinfolkSpacing.m))
    GlassCard(
        modifier = Modifier.fillMaxWidth().padding(horizontal = KinfolkSpacing.l),
        contentPadding = PaddingValues(KinfolkSpacing.l),
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            Text("Change Password", style = type.sansLabel)
            OutlinedTextField(
                value = curPw, onValueChange = { curPw = it },
                label = { Text("Current Password") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = newPw, onValueChange = { newPw = it },
                label = { Text("New Password (min 6 chars)") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            KinButton(
                label = if (pwBusy) "Updating…" else "Update Password",
                onClick = {
                    pwBusy = true
                    pwMsg = null
                    scope.launch {
                        try {
                            repo.changePassword(curPw, newPw)
                            curPw = ""; newPw = ""
                            pwMsg = "Password updated."
                        } catch (c: CancellationException) {
                            throw c
                        } catch (t: Throwable) {
                            pwMsg = "Couldn't update: ${t.message ?: t}"
                        } finally {
                            pwBusy = false
                        }
                    }
                },
                enabled = !pwBusy && curPw.isNotBlank() && newPw.length >= 6,
                modifier = Modifier.fillMaxWidth(),
            )
            pwMsg?.let { Text(it, style = type.sansLabel.copy(color = KinfolkBrand.KinTeal)) }

            Spacer(Modifier.height(KinfolkSpacing.s))
            Text("Change Email", style = type.sansLabel)
            OutlinedTextField(
                value = emailPw, onValueChange = { emailPw = it },
                label = { Text("Current Password") },
                visualTransformation = PasswordVisualTransformation(),
                singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            OutlinedTextField(
                value = newEmail, onValueChange = { newEmail = it },
                label = { Text("New Email") },
                singleLine = true, modifier = Modifier.fillMaxWidth(),
            )
            KinButton(
                label = if (emailBusy) "Sending…" else "Update Email",
                onClick = {
                    emailBusy = true
                    emailMsg = null
                    scope.launch {
                        try {
                            repo.changeEmail(emailPw, newEmail)
                            emailPw = ""
                            emailMsg = "Check your new inbox to confirm the change."
                        } catch (c: CancellationException) {
                            throw c
                        } catch (t: Throwable) {
                            emailMsg = "Couldn't update: ${t.message ?: t}"
                        } finally {
                            emailBusy = false
                        }
                    }
                },
                enabled = !emailBusy && emailPw.isNotBlank() && newEmail.contains("@"),
                modifier = Modifier.fillMaxWidth(),
            )
            emailMsg?.let { Text(it, style = type.sansLabel.copy(color = KinfolkBrand.KinTeal)) }
        }
    }
}
