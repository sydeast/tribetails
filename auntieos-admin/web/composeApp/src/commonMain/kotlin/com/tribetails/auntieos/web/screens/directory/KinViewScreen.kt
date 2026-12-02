package com.tribetails.auntieos.web.screens.directory

import com.tribetails.auntieos.web.screens.booking.KinRemovalRequestBand
import com.tribetails.auntieos.web.screens.booking.NewBookingMath
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.Kin
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieAvatar
import com.tribetails.auntieos.web.ui.components.AuntieKeyValueRow
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.LoadErrorBanner
import com.tribetails.auntieos.web.ui.components.NotFoundNotice
import com.tribetails.auntieos.web.ui.components.ProfileTagsSection
import com.tribetails.auntieos.web.ui.components.ReadStatusBanner
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.ShimmerCard
import com.tribetails.auntieos.web.ui.components.TagScope
import com.tribetails.auntieos.web.ui.components.rememberLiveRead

/**
 * B4: read-only view of a Kin (pet).
 *
 * Operator complaint: tapping a Kin card on the kinfolk profile dropped straight
 * into the EDIT form with no way to just VIEW. This is that view: a clean
 * read-only render of the pet's fields with an explicit "Edit" button that routes
 * to [KinEditScreen]. Loads the same way the editor does (kinStream → find by id).
 *
 * The one editable thing here is the Tags panel, matching the React admin. Tags
 * are a labelling gesture, not a form field, so they save the moment you add or
 * remove one rather than waiting for a trip through the editor.
 */
@Composable
fun KinViewScreen(
    kinfolkId: String,
    kinId: String,
    onBack: () -> Unit,
    onEdit: () -> Unit,
) {
    val client = remember { FirestoreClient() }
    // #898: a stream, not collectAsState directly, so a failed read (first load or a
    // dropped poll) shows its error instead of the same "couldn't be found" message
    // a genuinely deleted kin gets.
    val kinRead = rememberLiveRead(kinfolkId) { client.kinStream(kinfolkId) }
    val kin: Kin? = remember(kinRead.data, kinId) {
        kinRead.data?.firstOrNull { it._id == kinId }
    }
    val c = AuntieTheme.colors
    // #1271: a tag add or remove is a write the server has not answered yet.
    // Back and Edit are held until it settles; the Tags panel shows "Saving…".
    var tagsSaving by remember { mutableStateOf(false) }
    // #1908 kin-vet: the household's vet (`household_data.primaryVetClinicId`)
    // and the area vet list, so the Vet row names the clinic the Kin goes to.
    var householdVetClinicId by remember(kinfolkId) { mutableStateOf("") }
    LaunchedEffect(kinfolkId) {
        (client.getHouseholdData(kinfolkId) as? WriteResult.Ok)?.value?.let { householdVetClinicId = it.primaryVetClinicId }
    }
    val clinicsState by remember { client.vetClinicsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val clinics = (clinicsState as? FirestoreResult.Data)?.value.orEmpty()
    // #2542: the removal band dates the request on the business calendar.
    val settingsState by remember { client.businessSettingsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val removalZone = NewBookingMath.businessTimeZone((settingsState as? FirestoreResult.Data)?.value?.timeZone)

    ScreenScaffold {
        Column(
            modifier = Modifier.fillMaxWidth().padding(horizontal = 4.dp, vertical = 18.dp),
            verticalArrangement = Arrangement.spacedBy(16.dp),
        ) {
            Row(modifier = Modifier.fillMaxWidth(), verticalAlignment = Alignment.CenterVertically) {
                GhostButton(label = "Back", onClick = onBack, enabled = !tagsSaving)
                Spacer(Modifier.weight(1f))
                if (kin != null) GhostButton(label = "Edit", onClick = onEdit, enabled = !tagsSaving)
            }

            when {
                kinRead.snapshot.loading && kin == null -> ShimmerCard(height = 120.dp)
                kinRead.snapshot.failed && kin == null ->
                    LoadErrorBanner("Couldn't load this kin", kinRead.error.orEmpty(), onRetry = kinRead::retry, retrying = kinRead.retrying)
                kin == null -> NotFoundNotice("This kin couldn't be found. It may have been removed.", onBack = onBack)
                else -> {
                    ReadStatusBanner(kinRead, "Kin")
                    // #2542: a waiting removal request from the household, answered
                    // here as on Bookings. A sandbox test admin is refused both
                    // removal callables, so nothing is read for one.
                    if (!FirestoreClient.currentSessionTestMode().active) {
                        KinRemovalRequestBand(flatKinId = kin._id, zone = removalZone)
                    }
                    Row(
                        modifier = Modifier.fillMaxWidth(),
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(14.dp),
                    ) {
                        AuntieAvatar(
                            imageUrl = kin.profilePictureUrl.ifBlank { null },
                            initials = initialsOf(kin.name),
                            size = 64.dp,
                        )
                        Column {
                            Text(
                                text = kin.name.ifBlank { "Unnamed kin" },
                                style = AuntieTheme.typography.headlineLarge,
                                color = c.textPrimary,
                            )
                            val sub = listOf(kin.species, kin.breed).filter { it.isNotBlank() }.joinToString(" · ")
                            if (sub.isNotBlank()) {
                                Text(sub, style = AuntieTheme.typography.bodyMedium, color = c.textDim)
                            }
                        }
                    }

                    // ---- Tags (pet) ----
                    // Names live on this kin doc as a flat `tags` list; the color and
                    // emoji come from the `petTags` vocabulary in business_settings,
                    // resolved at render time. Saving goes through updateKinTags, which
                    // always sends the whole tag list as a tags-only merge (#1271).
                    ProfileTagsSection(
                        scope = TagScope.PET,
                        initialTags = kin.tags,
                        client = client,
                        onSaveTags = { next ->
                            val before = kin.tags
                            client.updateKinTags(kin, next).also { r ->
                                // #2018: a tag change that went through leaves its line.
                                // Sent while Back is still held for the save, so leaving
                                // the screen cannot cancel it; its result is never read,
                                // so a failed line cannot fail the save.
                                if (r is WriteResult.Ok) {
                                    runCatching {
                                        client.logActivity(
                                            kinActivityEntry(
                                                "UPDATE_KIN_TAGS", kin._id, kin.name, kin.kinfolkId,
                                                tagsBefore = before, tagsAfter = next,
                                            ),
                                        )
                                    }
                                }
                            }
                        },
                        onSavingChange = { tagsSaving = it },
                    )

                    // #1822: visits booked before this Kin joined the household.
                    // Draws nothing when every upcoming visit already has the Kin.
                    AddKinToVisitsBlock(client = client, kinfolkId = kinfolkId, kinId = kin._id, kinName = kin.name)

                    DenPanel(title = "Basics") {
                        ViewRow("Species", kin.species)
                        ViewRow("Breed", kin.breed)
                        ViewRow("Gender", kin.sex)
                        ViewRow("Age", kin.age)
                        ViewRow("Weight", kin.weight)
                        ViewRow("Color & markings", kin.colorMarkings)
                        ViewRow("Spayed / neutered", if (kin.spayedNeutered) "Yes" else "")
                        ViewRow("Reactive", if (kin.reactive) "Yes" else "")
                        ViewRow("Status", kin.status)
                    }

                    DenPanel(title = "Care") {
                        ViewRow("Stays as", kin.staysAs)
                        ViewRow("Food / brand", kin.feedingBrand)
                        ViewRow("Feeding instructions", kin.feedingInstructions)
                        ViewRow("Walking instructions", kin.walkingInstructions)
                        ViewRow("Routine", kin.routine)
                        ViewRow("Training / commands", kin.trainingCommands)
                        ViewRow("Notes for the Auntie", kin.sitterNotes)
                    }
                    DenPanel(title = "Health") {
                        ViewRow("Medications / health notes", kin.medicationHealthNotes)
                        ViewRow("Allergies", kin.allergies)
                        ViewRow("Vaccinations", kin.vaccinations)
                        ViewRow("Emergency notes", kin.emergencyNotes)
                        KinVetRows(kin, householdVetClinicId, clinics)
                    }

                    if (kin.officeNotes.isNotBlank()) {
                        DenPanel(title = "Auntie's notes") {
                            Text(kin.officeNotes, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                        }
                    }

                    if (kin.ownerEmail.isNotBlank() || kin.ownerPhone.isNotBlank()) {
                        DenPanel(title = "Kin-specific owner contact") {
                            ViewRow("Email", kin.ownerEmail)
                            ViewRow("Phone", kin.ownerPhone, mono = true)
                        }
                    }
                }
            }
        }
    }
}

/** A labelled read-only row, omitted entirely when the value is blank. */
@Composable
private fun ViewRow(label: String, value: String, mono: Boolean = false) {
    if (value.isBlank()) return
    AuntieKeyValueRow(label = label, value = value, valueMono = mono)
}

private fun initialsOf(name: String): String =
    name.trim().split(Regex("\\s+"))
        .mapNotNull { it.firstOrNull()?.uppercaseChar() }
        .take(2)
        .joinToString("")
        .ifBlank { "?" }
