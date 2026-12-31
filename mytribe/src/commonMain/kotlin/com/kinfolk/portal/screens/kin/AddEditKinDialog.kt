package com.kinfolk.portal.screens.kin

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.heightIn
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.rememberScrollState
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.foundation.verticalScroll
import androidx.compose.material.icons.Icons
import androidx.compose.material.icons.filled.BrokenImage
import androidx.compose.material3.AlertDialog
import androidx.compose.material3.Checkbox
import androidx.compose.material3.CheckboxDefaults
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Icon
import androidx.compose.material3.RadioButton
import androidx.compose.material3.RadioButtonDefaults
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
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.layout.ContentScale
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.unit.dp
import coil3.compose.SubcomposeAsyncImage
import com.kinfolk.portal.components.KinButton
import com.kinfolk.portal.components.KinField
import com.kinfolk.portal.components.KinGhostButton
import com.kinfolk.portal.components.KinfolkRemoteImage
import com.kinfolk.portal.components.SchemaFormRenderer
import com.kinfolk.portal.media.KinPhotoPolicy
import com.kinfolk.portal.media.PickedImage
import com.kinfolk.portal.media.rememberPhotoPicker
import com.kinfolk.portal.portal.FormSchema
import com.kinfolk.portal.portal.Kin
import com.kinfolk.portal.portal.KinPayload
import com.kinfolk.portal.portal.KinRemovalOption
import com.kinfolk.portal.portal.KinRemovalOptions
import com.kinfolk.portal.portal.KinRemovalRequest
import com.kinfolk.portal.portal.kinRemovalOption
import com.kinfolk.portal.portal.removalDateLabel
import com.kinfolk.portal.portal.KinStatus
import com.kinfolk.portal.portal.VetClinic
import com.kinfolk.portal.portal.VetClinicSummary
import com.kinfolk.portal.screens.tribe.clinicTitle
import com.kinfolk.portal.screens.tribe.vetClinicChoices
import com.kinfolk.portal.theme.KinfolkBrand
import com.kinfolk.portal.theme.KinfolkShapes
import com.kinfolk.portal.theme.KinfolkSpacing
import com.kinfolk.portal.theme.LocalKinfolkTypography
import kotlin.coroutines.cancellation.CancellationException
import kotlinx.coroutines.launch
import com.kinfolk.portal.util.cutWhole

@Composable
fun AddEditKinDialog(
    initial: Kin?,
    onClose: () -> Unit,
    onSubmit: suspend (KinPayload, KinPhotoChange) -> String?,
    schema: FormSchema? = null,
    dogBreeds: List<String> = emptyList(),
    catBreeds: List<String> = emptyList(),
    /** #1291. True while the controller's photo upload runs, for the Save label. */
    photoUploading: Boolean = false,
    /**
     * #1311. Edit only: marks the Kin no longer with us (`restore` false) or
     * restores it (true). Returns null on success, else an inline message.
     * Null (the Add dialog) hides the action.
     */
    onArchive: (suspend (restore: Boolean) -> String?)? = null,
    /**
     * #1314 / #1408. Edit only: asks the server how this Kin may be removed.
     * `canDelete` (nothing on file) shows the delete row; otherwise the
     * "Request removal" row, or the pending / declined state of a request
     * already made. A failed check says so and offers a retry. Null hides both.
     */
    removalOptions: (suspend () -> KinRemovalOptions)? = null,
    /**
     * #1314. Edit only: hard-deletes the Kin. Returns null on success, else an
     * inline message (the server's refusal sentence when history exists).
     */
    onDelete: (suspend () -> String?)? = null,
    /**
     * #1408. Edit only: asks the office to remove a Kin with history, with an
     * optional reason. Success carries the recorded request (the dialog stays
     * open on its pending state); failure carries the sentence to show inline.
     */
    onRequestRemoval: (suspend (reason: String) -> Result<KinRemovalRequest>)? = null,
    /**
     * #1908 kin-vet. The household's vet (Tribe Profile), shown read-only as
     * the vet this Kin goes to unless "Different vet for this Kin" is ticked;
     * [vetClinics] is the area list that box opens. [vetsLoading] shows the
     * wait, [vetsError] a list that would not load.
     */
    householdVet: VetClinicSummary? = null,
    vetClinics: List<VetClinic> = emptyList(),
    vetsLoading: Boolean = false,
    vetsError: String? = null,
) {
    val type = LocalKinfolkTypography.current
    val scope = rememberCoroutineScope()
    var saving by remember { mutableStateOf(false) }
    var submitError by remember { mutableStateOf<String?>(null) }
    // #1311 memorial action state. `archiving` locks Save and dismiss the way
    // `saving` locks the action, so only one write is ever in flight.
    var confirmingArchive by remember { mutableStateOf(false) }
    var archiving by remember { mutableStateOf(false) }
    var archiveError by remember { mutableStateOf<String?>(null) }
    // #1314 delete state, same shape. The row shows only once the server
    // answered `canDelete`, so it never shows before the check.
    var confirmingDelete by remember { mutableStateOf(false) }
    var deleting by remember { mutableStateOf(false) }
    var deleteError by remember { mutableStateOf<String?>(null) }
    // #1408 removal options: the server's answer, whether it is loading or
    // failed (with a retry), and the request row's own confirm/busy/error.
    var removal by remember { mutableStateOf<KinRemovalOptions?>(null) }
    var removalLoading by remember { mutableStateOf(false) }
    var removalCheckFailed by remember { mutableStateOf(false) }
    var removalAttempt by remember { mutableStateOf(0) }
    var confirmingRemoval by remember { mutableStateOf(false) }
    var removalReason by remember { mutableStateOf("") }
    var requestingRemoval by remember { mutableStateOf(false) }
    var removalError by remember { mutableStateOf<String?>(null) }
    val busy = saving || archiving || deleting || requestingRemoval
    LaunchedEffect(initial?.id, removalAttempt) {
        if (initial == null || removalOptions == null) {
            removal = null
            return@LaunchedEffect
        }
        removalLoading = true
        removalCheckFailed = false
        removal = try {
            removalOptions()
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) {
            removalCheckFailed = true
            null
        }
        removalLoading = false
    }
    val removalOption = removal?.let { kinRemovalOption(it) }
    val deleteAllowed = removalOption == KinRemovalOption.Delete
    var name by remember { mutableStateOf(initial?.name.orEmpty()) }
    var species by remember { mutableStateOf(initial?.species.orEmpty()) }
    var breed by remember { mutableStateOf(initial?.breed.orEmpty()) }
    var ageText by remember { mutableStateOf(ageSeedText(initial?.ageYears)) }
    var feed by remember { mutableStateOf(initial?.feedingInstructions.orEmpty()) }
    var walk by remember { mutableStateOf(initial?.walkingInstructions.orEmpty()) }
    var meds by remember { mutableStateOf(initial?.medications.orEmpty()) }
    var allergies by remember { mutableStateOf(initial?.allergies.orEmpty()) }
    var emergency by remember { mutableStateOf(initial?.emergencyNotes.orEmpty()) }
    var sitter by remember { mutableStateOf(initial?.sitterNotes.orEmpty()) }
    var sex by remember { mutableStateOf(initial?.sex.orEmpty()) }
    var weight by remember { mutableStateOf(initial?.weight.orEmpty()) }
    // #1583: age and weight are numbers. A value left as it loaded passes, so a
    // pet that already holds old free text stays editable.
    val ageProblem = validateKinAgeText(ageText, ageSeedText(initial?.ageYears))
    val weightProblem = validateKinWeight(weight, initial?.weight)
    var markings by remember { mutableStateOf(initial?.colorMarkings.orEmpty()) }
    var fixed by remember { mutableStateOf(initial?.spayedNeutered ?: false) }
    // #1908 (owner ruling 2026-11-11): the care facts the admin always kept.
    var staysAs by remember { mutableStateOf(initial?.staysAs.orEmpty()) }
    var routine by remember { mutableStateOf(initial?.routine.orEmpty()) }
    var training by remember { mutableStateOf(initial?.trainingCommands.orEmpty()) }
    var foodBrand by remember { mutableStateOf(initial?.feedingBrand.orEmpty()) }
    var vaccinations by remember { mutableStateOf(initial?.vaccinations.orEmpty()) }
    // #1908 kin-vet: the household's vet unless this box is ticked.
    var ownVetTicked by remember { mutableStateOf(initial?.ownVetClinicId.orEmpty().isNotBlank()) }
    var ownVetId by remember { mutableStateOf(initial?.ownVetClinicId.orEmpty()) }
    val medsProblem = medicationsProblem(meds)

    // Photo: picked locally, uploaded by the controller after the kin write
    // succeeds (add needs the new kinId before the Storage path exists).
    var pickedPhoto by remember { mutableStateOf<PickedImage?>(null) }
    // #1291: Remove marks the saved photo for clearing on Save (edit only).
    var removePhoto by remember { mutableStateOf(false) }
    var photoError by remember { mutableStateOf<String?>(null) }
    val launchPhotoPicker = rememberPhotoPicker { picked ->
        if (picked == null) return@rememberPhotoPicker // cancelled — keep current state
        val problem = KinPhotoPolicy.validate(picked)
        if (problem != null) {
            photoError = problem
        } else {
            photoError = null
            pickedPhoto = picked
            removePhoto = false
        }
    }
    val savedPhotoUrl = initial?.photoUrl.orEmpty()

    // Schema-driven edit values, seeded from the existing Kin. Name stays a
    // dedicated control above the schema since the payload requires it.
    var kinValues by remember {
        mutableStateOf(
            mapOf(
                "species" to species,
                "breed" to breed,
                "ageYears" to ageText,
                "feedingInstructions" to feed,
                "walkingInstructions" to walk,
                "medications" to meds,
                "allergies" to allergies,
                "emergencyNotes" to emergency,
                "sitterNotes" to sitter,
            )
        )
    }

    AlertDialog(
        onDismissRequest = { if (!busy) onClose() },
        containerColor = KinfolkBrand.Cream,
        shape = KinfolkShapes.card,
        title = { Text(if (initial == null) "Add Kin" else "Edit ${initial.name ?: "Kin"}", style = type.heritageTitle) },
        text = {
            Column(
                modifier = Modifier.verticalScroll(rememberScrollState()),
                verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
            ) {
                KinField(value = name, onValueChange = { name = it }, label = "Name")

                // -- Photo --
                Text("PHOTO", style = type.sansMeta)
                Row(
                    horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    val previewShape = RoundedCornerShape(12.dp)
                    val picked = pickedPhoto
                    if (picked != null) {
                        Box(
                            modifier = Modifier
                                .size(72.dp)
                                .clip(previewShape)
                                .background(KinfolkBrand.GlassSurface),
                            contentAlignment = Alignment.Center,
                        ) {
                            // A freshly-picked file rarely fails to decode, but "rarely"
                            // is not "never" (a corrupt file, a format Coil can't read),
                            // and a plain AsyncImage with no error slot renders an empty
                            // box on that failure -- Compose has no OS-level broken-image
                            // glyph the way a browser <img> does. SubcomposeAsyncImage's
                            // error slot is the same pattern RemoteImage.kt already
                            // established for every other portal photo surface (S9).
                            SubcomposeAsyncImage(
                                model = picked.bytes,
                                contentDescription = "New photo for ${name.ifBlank { "this Kin" }}",
                                modifier = Modifier.fillMaxSize(),
                                contentScale = ContentScale.Crop,
                                error = {
                                    Icon(
                                        imageVector = Icons.Filled.BrokenImage,
                                        contentDescription = "New photo for ${name.ifBlank { "this Kin" }}",
                                        tint = KinfolkBrand.NavyMuted,
                                    )
                                },
                            )
                        }
                    } else {
                        KinfolkRemoteImage(
                            url = if (removePhoto) "" else savedPhotoUrl,
                            contentDescription = "Current photo",
                            modifier = Modifier.size(72.dp),
                        )
                    }
                    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
                        KinGhostButton(
                            label = when {
                                pickedPhoto != null -> "Change Photo"
                                savedPhotoUrl.isNotBlank() && !removePhoto -> "Replace Photo"
                                else -> "Add Photo"
                            },
                            onClick = { if (!saving) launchPhotoPicker() },
                        )
                        if (pickedPhoto != null || (savedPhotoUrl.isNotBlank() && !removePhoto)) {
                            KinGhostButton(
                                label = "Remove Photo",
                                onClick = {
                                    if (!saving) {
                                        if (pickedPhoto != null) {
                                            pickedPhoto = null
                                        } else {
                                            removePhoto = true
                                        }
                                        photoError = null
                                    }
                                },
                            )
                        }
                        if (removePhoto && pickedPhoto == null) {
                            Text(text = "Photo will be removed when you save", style = type.sansMeta)
                        }
                        val picked2 = pickedPhoto
                        if (picked2 != null) {
                            Text(
                                text = "${picked2.fileName.ifBlank { "photo" }} (uploads when you save)",
                                style = type.sansMeta,
                            )
                        }
                    }
                }
                photoError?.let { problem ->
                    Text(text = problem, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
                }

                if (schema != null) {
                    // Admin schema drives the profile + care fields.
                    SchemaFormRenderer(
                        schema = schema,
                        values = kinValues,
                        onChange = { kinValues = it },
                    )
                } else {
                    SpeciesRadioGroup(
                        selected = species,
                        onSelect = { next ->
                            // Typing in the Other box edits the same species; only a
                            // change of picker entry resets the breed.
                            if (!next.equals(species, ignoreCase = true) && speciesChoice(next) != SPECIES_OTHER) breed = ""
                            species = next
                        },
                    )
                    BreedField(
                        species = species,
                        breed = breed,
                        onBreedChange = { breed = it },
                        dogBreeds = dogBreeds,
                        catBreeds = catBreeds,
                    )
                    KinField(
                        value = ageText,
                        onValueChange = { ageText = it.filter { c -> c.isDigit() } },
                        label = "Age (years)",
                        isError = ageProblem != null,
                    )
                    KinFieldProblem(ageProblem)
                    KinField(value = feed, onValueChange = { feed = it }, label = "Feeding Instructions", singleLine = false)
                    KinField(value = walk, onValueChange = { walk = it }, label = "Walking Instructions", singleLine = false)
                    KinField(value = meds, onValueChange = { meds = it }, label = "Medications / health notes", singleLine = false, isError = medsProblem != null)
                    KinFieldProblem(medsProblem)
                    KinField(value = allergies, onValueChange = { allergies = it }, label = "Allergies", singleLine = false)
                    KinField(value = emergency, onValueChange = { emergency = it }, label = "Emergency Notes", singleLine = false)
                    KinField(value = sitter, onValueChange = { sitter = it }, label = "Notes for your Auntie", singleLine = false)
                }
                // The facts shared with the admin (#1310). Outside the schema branch so a
                // schema-driven form still carries them.
                SexRadioGroup(selected = sex, onSelect = { sex = it })
                KinField(value = weight, onValueChange = { weight = it }, label = "Weight", isError = weightProblem != null)
                KinFieldProblem(weightProblem)
                KinField(value = markings, onValueChange = { markings = it }, label = "Color / markings")
                Row(
                    modifier = Modifier.fillMaxWidth().clickable { fixed = !fixed },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    Checkbox(
                        checked = fixed,
                        onCheckedChange = { fixed = it },
                        colors = CheckboxDefaults.colors(checkedColor = KinfolkBrand.KinfolkOrange),
                    )
                    Text("Spayed / neutered", style = type.sansBody)
                }
                // #1908: the care facts the household now fills, outside the
                // schema branch for the same reason as the facts above.
                KinField(value = staysAs, onValueChange = { staysAs = it }, label = "Stays as", singleLine = false, fieldTestTag = "kin-staysAs")
                KinField(value = routine, onValueChange = { routine = it }, label = "Routine", singleLine = false, fieldTestTag = "kin-routine")
                KinField(value = training, onValueChange = { training = it }, label = "Training / commands", singleLine = false, fieldTestTag = "kin-training")
                KinField(value = foodBrand, onValueChange = { foodBrand = it }, label = "Food / brand", singleLine = false, fieldTestTag = "kin-foodBrand")
                KinField(value = vaccinations, onValueChange = { vaccinations = it }, label = "Vaccinations", singleLine = false, fieldTestTag = "kin-vaccinations")
                // #1908 kin-vet: no free-text vet box. The household's vet, read
                // only, unless this Kin goes to a different one from the list.
                KinVetPicker(
                    householdVet = householdVet,
                    clinics = vetClinics,
                    loading = vetsLoading,
                    error = vetsError,
                    ticked = ownVetTicked,
                    onTickedChange = { ownVetTicked = it },
                    selectedId = ownVetId,
                    onSelect = { ownVetId = it },
                    enabled = !busy,
                )
                submitError?.let { problem ->
                    Text(text = problem, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
                }

                // #1311: the memorial action, edit only, last in the form behind a
                // hairline. Memorial first, then delete (#1314, only when the
                // server found nothing on file); #1408 adds "Request removal"
                // below for a Kin with history. AlertDialog draws Save / Cancel in
                // its own chrome under this column, so "last control" here means
                // last in the body.
                if (initial != null && onArchive != null) {
                    Box(Modifier.fillMaxWidth().height(1.dp).background(KinfolkBrand.NavyHairline))
                    MemorialAction(
                        kinName = initial.name,
                        memorial = initial.status == KinStatus.NoLongerWithUs,
                        busy = archiving,
                        enabled = !busy,
                        error = archiveError,
                        confirming = confirmingArchive,
                        onConfirmingChange = { confirmingArchive = it },
                        onArchive = { restore ->
                            scope.launch {
                                archiving = true
                                archiveError = null
                                val err = onArchive(restore)
                                archiving = false
                                if (err == null) onClose() else archiveError = err
                            }
                        },
                    )
                }
                // #1314: delete, edit only, only when the server found nothing on file.
                if (initial != null && onDelete != null && deleteAllowed) {
                    if (onArchive == null) {
                        Box(Modifier.fillMaxWidth().height(1.dp).background(KinfolkBrand.NavyHairline))
                    }
                    DeleteAction(
                        kinName = initial.name,
                        busy = deleting,
                        enabled = !busy,
                        error = deleteError,
                        confirming = confirmingDelete,
                        onConfirmingChange = { confirmingDelete = it },
                        onDelete = {
                            scope.launch {
                                deleting = true
                                deleteError = null
                                val err = onDelete()
                                deleting = false
                                if (err == null) onClose() else deleteError = err
                            }
                        },
                    )
                }
                // #1408: removal options load from the server; say so, and say
                // so when the check fails, with a retry.
                if (initial != null && removalOptions != null && removalLoading) {
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        CircularProgressIndicator(color = KinfolkBrand.KinfolkOrange, modifier = Modifier.size(16.dp))
                        Text("Checking removal options…", style = type.sansMeta)
                    }
                }
                if (initial != null && removalOptions != null && removalCheckFailed && !removalLoading) {
                    Text("Couldn't check how this Kin can be removed.", style = type.sansMeta)
                    KinGhostButton(
                        label = "Try again",
                        onClick = { removalAttempt += 1 },
                        enabled = !busy,
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
                // #1408: a Kin with history is removed by the office, on request.
                if (initial != null && onRequestRemoval != null && removalOption != null && removalOption != KinRemovalOption.Delete) {
                    RemovalRequestAction(
                        kinName = initial.name,
                        option = removalOption,
                        busy = requestingRemoval,
                        enabled = !busy,
                        error = removalError,
                        confirming = confirmingRemoval,
                        onConfirmingChange = { confirmingRemoval = it },
                        reason = removalReason,
                        onReasonChange = { removalReason = cutWhole(it, 500) },
                        onSend = {
                            scope.launch {
                                requestingRemoval = true
                                removalError = null
                                val result = onRequestRemoval(removalReason)
                                requestingRemoval = false
                                result.fold(
                                    onSuccess = { request ->
                                        removal = removal?.copy(request = request) ?: KinRemovalOptions(canDelete = false, request = request)
                                        confirmingRemoval = false
                                        removalReason = ""
                                    },
                                    onFailure = { removalError = it.message ?: "Could not send the request" },
                                )
                            }
                        },
                    )
                }
            }
        },
        confirmButton = {
            val submit = {
                    // Typed save: read schema values when the schema drives the form,
                    // otherwise the static field state. #1336: both are diffed against
                    // the loaded Kin (kinCareFieldsPayload). A key the schema map lacks
                    // falls back to the static field, which still holds the seed.
                    val payload = if (schema != null) {
                        kinCareFieldsPayload(
                            initial = initial,
                            name = name,
                            species = kinValues["species"] ?: species,
                            breed = kinValues["breed"] ?: breed,
                            ageText = kinValues["ageYears"] ?: ageText,
                            feed = kinValues["feedingInstructions"] ?: feed,
                            walk = kinValues["walkingInstructions"] ?: walk,
                            meds = kinValues["medications"] ?: meds,
                            allergies = kinValues["allergies"] ?: allergies,
                            emergency = kinValues["emergencyNotes"] ?: emergency,
                            sitter = kinValues["sitterNotes"] ?: sitter,
                        )
                    } else {
                        kinCareFieldsPayload(
                            initial = initial,
                            name = name,
                            species = species,
                            breed = breed,
                            ageText = ageText,
                            feed = feed,
                            walk = walk,
                            meds = meds,
                            allergies = allergies,
                            emergency = emergency,
                            sitter = sitter,
                        )
                    }
                    val facts = sharedFactsPayload(
                        initial = initial,
                        sex = sex,
                        weight = weight,
                        markings = markings,
                        fixed = fixed,
                    )
                    val care = careFactsPayload(
                        initial = initial,
                        staysAs = staysAs,
                        routine = routine,
                        training = training,
                        foodBrand = foodBrand,
                        vaccinations = vaccinations,
                        ownVetTicked = ownVetTicked,
                        ownVetId = ownVetId,
                    )
                    val finalPayload = payload.copy(
                        sex = facts.sex,
                        weight = facts.weight,
                        colorMarkings = facts.colorMarkings,
                        spayedNeutered = facts.spayedNeutered,
                        staysAs = care.staysAs,
                        routine = care.routine,
                        trainingCommands = care.trainingCommands,
                        feedingBrand = care.feedingBrand,
                        vaccinations = care.vaccinations,
                        ownVetClinicId = care.ownVetClinicId,
                    )
                    scope.launch {
                        saving = true
                        submitError = null
                        val err = onSubmit(finalPayload, KinPhotoChange.of(pickedPhoto, removePhoto))
                        saving = false
                        if (err == null) onClose() else submitError = err
                    }
                    Unit
            }
            KinButton(
                label = when {
                    saving && photoUploading -> "Uploading photo…"
                    saving -> "Saving…"
                    initial == null -> "Add Kin"
                    else -> "Save"
                },
                onClick = submit,
                enabled = name.isNotBlank() && ageProblem == null && weightProblem == null && medsProblem == null && !busy,
            )
        },
        dismissButton = { TextButton(onClick = { if (!busy) onClose() }) { Text("Cancel") } },
    )
}

/**
 * #1311. Mark / restore control at the foot of the edit form. An active Kin
 * gets "Mark No Longer With Us" behind a confirm step; a memorial Kin gets
 * "Restore as Active" one tap, in the same slot. Purple solid / coral outline
 * match the web KinEdit buttons.
 */
@Composable
private fun MemorialAction(
    kinName: String?,
    memorial: Boolean,
    busy: Boolean,
    enabled: Boolean,
    error: String?,
    confirming: Boolean,
    onConfirmingChange: (Boolean) -> Unit,
    onArchive: (restore: Boolean) -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
        when {
            memorial -> OutlinePillButton(
                label = if (busy) "Restoring…" else "Restore as Active",
                color = KinfolkBrand.SnuggleCoral,
                onClick = { if (enabled) onArchive(true) },
                modifier = Modifier.fillMaxWidth(),
            )
            confirming -> {
                Text(
                    "Mark ${kinName ?: "this Kin"} as no longer with us? You can restore the profile from here.",
                    style = type.sansMeta,
                )
                SolidPillButton(
                    label = if (busy) "Saving…" else "Yes, mark No Longer With Us",
                    color = KinfolkBrand.FamilyPurple,
                    onClick = { if (enabled) onArchive(false) },
                    modifier = Modifier.fillMaxWidth(),
                )
                KinGhostButton(
                    label = "Never mind",
                    onClick = { onConfirmingChange(false) },
                    enabled = enabled,
                    modifier = Modifier.fillMaxWidth(),
                )
            }
            else -> SolidPillButton(
                label = "Mark No Longer With Us",
                color = KinfolkBrand.FamilyPurple,
                onClick = { if (enabled) onConfirmingChange(true) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        error?.let { problem ->
            Text(text = problem, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
        }
    }
}

/**
 * #1314. Delete control under the memorial action, shown only when the server
 * found nothing on file for this Kin. Coral outline, behind a confirm step,
 * matching the web KinEdit row.
 */
@Composable
private fun DeleteAction(
    kinName: String?,
    busy: Boolean,
    enabled: Boolean,
    error: String?,
    confirming: Boolean,
    onConfirmingChange: (Boolean) -> Unit,
    onDelete: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
        if (confirming) {
            Text(
                "Delete ${kinName ?: "this Kin"}? The profile is removed for good.",
                style = type.sansMeta,
            )
            OutlinePillButton(
                label = if (busy) "Deleting…" else "Yes, delete this Kin",
                color = KinfolkBrand.SnuggleCoral,
                onClick = { if (enabled) onDelete() },
                modifier = Modifier.fillMaxWidth(),
            )
            KinGhostButton(
                label = "Never mind",
                onClick = { onConfirmingChange(false) },
                enabled = enabled,
                modifier = Modifier.fillMaxWidth(),
            )
        } else {
            OutlinePillButton(
                label = "Delete this Kin",
                color = KinfolkBrand.SnuggleCoral,
                onClick = { if (enabled) onConfirmingChange(true) },
                modifier = Modifier.fillMaxWidth(),
            )
        }
        error?.let { problem ->
            Text(text = problem, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
        }
    }
}

/**
 * #1408. "Request removal" in the delete row's slot, for a Kin with history.
 * Coral outline behind a confirm step with an optional reason, matching the
 * web KinEdit row. A pending request shows its date and nothing to tap; a
 * declined one shows the office's note above the button, which asks again.
 */
@Composable
private fun RemovalRequestAction(
    kinName: String?,
    option: KinRemovalOption,
    busy: Boolean,
    enabled: Boolean,
    error: String?,
    confirming: Boolean,
    onConfirmingChange: (Boolean) -> Unit,
    reason: String,
    onReasonChange: (String) -> Unit,
    onSend: () -> Unit,
) {
    val type = LocalKinfolkTypography.current
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
        when (option) {
            is KinRemovalOption.Pending -> {
                val date = removalDateLabel(option.request.requestedAtMs)
                Text(if (date != null) "Removal requested on $date." else "Removal requested.", style = type.sansMeta)
                option.request.reason?.let { Text("Your reason: $it", style = type.sansMeta) }
            }
            is KinRemovalOption.Request -> {
                option.declined?.let { declined ->
                    val date = removalDateLabel(declined.resolvedAtMs)
                    val head = if (date != null) "Removal declined on $date." else "Removal declined."
                    Text(listOfNotNull(head, declined.resolutionNote).joinToString(" "), style = type.sansMeta)
                }
                if (confirming) {
                    Text(
                        "Ask to have ${kinName ?: "this Kin"} removed? KinCare, invoices and KinTales on file are kept.",
                        style = type.sansMeta,
                    )
                    KinField(
                        value = reason,
                        onValueChange = onReasonChange,
                        label = "Reason (optional)",
                        singleLine = false,
                        enabled = enabled,
                        fieldTestTag = "kin-removal-reason",
                    )
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s),
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        if (busy) CircularProgressIndicator(color = KinfolkBrand.SnuggleCoral, modifier = Modifier.size(16.dp))
                        OutlinePillButton(
                            label = if (busy) "Sending…" else "Send request",
                            color = KinfolkBrand.SnuggleCoral,
                            onClick = { if (enabled) onSend() },
                            modifier = Modifier.weight(1f),
                        )
                    }
                    KinGhostButton(
                        label = "Never mind",
                        onClick = { onConfirmingChange(false) },
                        enabled = enabled,
                        modifier = Modifier.fillMaxWidth(),
                    )
                } else {
                    OutlinePillButton(
                        label = "Request removal",
                        color = KinfolkBrand.SnuggleCoral,
                        onClick = { if (enabled) onConfirmingChange(true) },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
            KinRemovalOption.Delete -> Unit
        }
        error?.let { problem ->
            Text(text = problem, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
        }
    }
}

// ---- Small brand buttons (purple solid / coral outline, per the kin-detail mockup) ----

@Composable
private fun SolidPillButton(label: String, color: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val type = LocalKinfolkTypography.current
    Box(
        modifier = modifier
            .clip(KinfolkShapes.pill)
            .background(color)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.l, vertical = 13.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = type.sansButton)
    }
}

@Composable
private fun OutlinePillButton(label: String, color: Color, onClick: () -> Unit, modifier: Modifier = Modifier) {
    val type = LocalKinfolkTypography.current
    Box(
        modifier = modifier
            .clip(KinfolkShapes.pill)
            .border(1.dp, color.copy(alpha = 0.5f), KinfolkShapes.pill)
            .clickable { onClick() }
            .padding(horizontal = KinfolkSpacing.l, vertical = 13.dp),
        contentAlignment = Alignment.Center,
    ) {
        Text(label, style = type.sansButton.copy(color = color))
    }
}

private val SEX_OPTIONS = listOf("Male", "Female", "Unknown")

/** #1852: the one word for this field on every client. The stored field stays `sex`. */
internal const val KIN_GENDER_LABEL = "GENDER"

/**
 * The choices the Gender control offers. A stored value outside the three ("F")
 * is kept as its own choice, so opening and saving the form never rewrites it.
 */
internal fun kinGenderOptions(selected: String): List<String> =
    if (selected.isNotBlank() && SEX_OPTIONS.none { it == selected }) SEX_OPTIONS + selected else SEX_OPTIONS

/** The age the dialog shows for a stored age (whole years), and diffs against. */
internal fun ageSeedText(ageYears: Double?): String = ageYears?.toInt()?.toString().orEmpty()

/**
 * #1336. The name and the parent-owned fields, diffed against what the dialog
 * seeded from [initial]: an untouched field is left null (not sent), a changed
 * one carries its trimmed value, and one the household emptied is named in
 * [KinPayload.clearFields] so it goes as JSON `null` and clears on the server.
 * Before this every field was rebuilt from form state and a blank became a
 * null that was never sent, so a cleared medication came back on reload.
 *
 * [initial] null (Add) diffs against blanks: only filled fields are sent.
 * An age that does not parse is left alone rather than cleared. The name is
 * always sent (the payload requires it).
 */
internal fun kinCareFieldsPayload(
    initial: com.kinfolk.portal.portal.Kin?,
    name: String,
    species: String,
    breed: String,
    ageText: String,
    feed: String,
    walk: String,
    meds: String,
    allergies: String,
    emergency: String,
    sitter: String,
): KinPayload {
    val clears = mutableSetOf<String>()
    fun text(key: String, now: String, before: String?): String? {
        val next = now.trim()
        if (next == before.orEmpty().trim()) return null
        if (next.isEmpty()) {
            clears += key
            return null
        }
        return next
    }
    val ageNow = ageText.trim()
    val ageYears: Double? = when {
        ageNow == ageSeedText(initial?.ageYears) -> null
        ageNow.isEmpty() -> { clears += "ageYears"; null }
        else -> ageNow.toDoubleOrNull()
    }
    return KinPayload(
        name = name.trim(),
        species = text("species", species, initial?.species),
        breed = text("breed", breed, initial?.breed),
        ageYears = ageYears,
        feedingInstructions = text("feedingInstructions", feed, initial?.feedingInstructions),
        walkingInstructions = text("walkingInstructions", walk, initial?.walkingInstructions),
        medications = text("medications", meds, initial?.medications),
        allergies = text("allergies", allergies, initial?.allergies),
        emergencyNotes = text("emergencyNotes", emergency, initial?.emergencyNotes),
        sitterNotes = text("sitterNotes", sitter, initial?.sitterNotes),
        legacyKinId = initial?.id?.takeIf { it.matches(Regex("\\d+")) },
        clearFields = clears,
    )
}

/**
 * What the dialog sends for the shared descriptive facts: null = leave alone,
 * "" = clear. The old free-text vet note is not one of them any more (#1908
 * kin-vet): it is never an input, so a save never sends it.
 */
internal data class SharedFacts(
    val sex: String?,
    val weight: String?,
    val colorMarkings: String?,
    val spayedNeutered: Boolean?,
)

/**
 * Diff each shared fact against what the kin carried. An untouched field sends
 * null, so a save never rewrites a value this form did not change; a field the
 * household emptied sends "" to clear it. [initial] null (Add) sends only what
 * was filled in.
 */
internal fun sharedFactsPayload(
    initial: com.kinfolk.portal.portal.Kin?,
    sex: String,
    weight: String,
    markings: String,
    fixed: Boolean,
): SharedFacts {
    fun text(now: String, before: String?): String? {
        val next = now.trim()
        val prev = before.orEmpty().trim()
        return if (next == prev) null else next
    }
    return SharedFacts(
        sex = text(sex, initial?.sex),
        weight = text(weight, initial?.weight),
        colorMarkings = text(markings, initial?.colorMarkings),
        spayedNeutered = if (fixed == (initial?.spayedNeutered ?: false)) null else fixed,
    )
}
/** #1908: what the dialog sends for the care facts the household now fills, and the Kin's own vet. */
internal data class CareFacts(
    val staysAs: String?,
    val routine: String?,
    val trainingCommands: String?,
    val feedingBrand: String?,
    val vaccinations: String?,
    val ownVetClinicId: String?,
)
/**
 * #1908. Diffed against the loaded Kin like [sharedFactsPayload]: untouched
 * sends null, emptied sends "" (the server refuses null for these, the admin
 * models read text as never null).
 *
 * The Kin's own vet is the picked clinic while "Different vet for this Kin" is
 * ticked, and "" (the household's vet) when it is not, or ticked with nothing
 * picked. Sent only when that differs from what the Kin had.
 */
internal fun careFactsPayload(
    initial: com.kinfolk.portal.portal.Kin?,
    staysAs: String,
    routine: String,
    training: String,
    foodBrand: String,
    vaccinations: String,
    ownVetTicked: Boolean,
    ownVetId: String,
): CareFacts {
    fun text(now: String, before: String?): String? {
        val next = now.trim()
        return if (next == before.orEmpty().trim()) null else next
    }
    val vetNow = if (ownVetTicked) ownVetId.trim() else ""
    return CareFacts(
        staysAs = text(staysAs, initial?.staysAs),
        routine = text(routine, initial?.routine),
        trainingCommands = text(training, initial?.trainingCommands),
        feedingBrand = text(foodBrand, initial?.feedingBrand),
        vaccinations = text(vaccinations, initial?.vaccinations),
        ownVetClinicId = if (vetNow == initial?.ownVetClinicId.orEmpty().trim()) null else vetNow,
    )
}
/** #1908 kin-meds: Medications is one field with the office's notes, and the server takes up to this many characters. */
internal const val KIN_MEDICATIONS_MAX = 4000
/** The inline problem for a Medications text the server would refuse, else null. */
internal fun medicationsProblem(meds: String): String? =
    if (meds.trim().length > KIN_MEDICATIONS_MAX) "Keep this under $KIN_MEDICATIONS_MAX characters." else null
/**
 * #1908 kin-vet. The Kin's vet in the form: the household's vet read only
 * ("From your Tribe Profile"), and a "Different vet for this Kin" box
 * (unticked by default) that opens the area vet list, all of it, narrowed by
 * typing.
 */
@Composable
private fun KinVetPicker(
    householdVet: VetClinicSummary?,
    clinics: List<VetClinic>,
    loading: Boolean,
    error: String?,
    ticked: Boolean,
    onTickedChange: (Boolean) -> Unit,
    selectedId: String,
    onSelect: (String) -> Unit,
    enabled: Boolean,
) {
    val type = LocalKinfolkTypography.current
    var query by remember { mutableStateOf("") }
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
        Text("VET", style = type.sansMeta)
        Text(
            text = when {
                loading && householdVet == null -> "Loading your Tribe Profile vet…"
                householdVet != null -> "From your Tribe Profile: ${clinicTitle(householdVet.name, householdVet.isEmergency)}"
                else -> "No vet on your Tribe Profile yet."
            },
            style = type.sansBody,
            modifier = Modifier.testTag("kin-vet-household"),
        )
        Row(
            modifier = Modifier
                .fillMaxWidth()
                .clickable(enabled = enabled) { onTickedChange(!ticked) }
                .testTag("kin-vet-own-toggle"),
            verticalAlignment = Alignment.CenterVertically,
        ) {
            Checkbox(
                checked = ticked,
                onCheckedChange = if (enabled) onTickedChange else null,
                colors = CheckboxDefaults.colors(checkedColor = KinfolkBrand.KinfolkOrange),
            )
            Text("Different vet for this Kin", style = type.sansBody)
        }
        if (ticked) {
            val chosen = clinics.firstOrNull { it.id == selectedId }
            when {
                chosen != null -> Text(
                    "This Kin goes to: ${clinicTitle(chosen.name, chosen.isEmergency)}",
                    style = type.sansBody,
                    modifier = Modifier.testTag("kin-vet-own-chosen"),
                )
                selectedId.isNotBlank() && !loading -> Text(
                    "The vet on file for this Kin is no longer on the list. Pick another.",
                    style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral),
                    modifier = Modifier.testTag("kin-vet-own-missing"),
                )
                else -> Text("Pick this Kin's vet from the list.", style = type.sansMeta)
            }
            if (loading) {
                Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s), verticalAlignment = Alignment.CenterVertically) {
                    CircularProgressIndicator(color = KinfolkBrand.KinfolkOrange, modifier = Modifier.size(16.dp))
                    Text("Loading vets…", style = type.sansMeta)
                }
            }
            error?.let { Text(it, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral), modifier = Modifier.testTag("kin-vet-error")) }
            KinField(value = query, onValueChange = { query = it }, label = "Search vets", fieldTestTag = "kin-vet-search")
            Column(
                modifier = Modifier.fillMaxWidth().heightIn(max = 240.dp).verticalScroll(rememberScrollState()),
            ) {
                vetClinicChoices(query, clinics).forEach { c ->
                    val selected = c.id == selectedId
                    Column(
                        modifier = Modifier
                            .fillMaxWidth()
                            .clip(RoundedCornerShape(8.dp))
                            .background(if (selected) KinfolkBrand.KinfolkOrange.copy(alpha = 0.12f) else Color.Transparent)
                            .clickable(enabled = enabled) { onSelect(c.id) }
                            .padding(vertical = KinfolkSpacing.xs, horizontal = KinfolkSpacing.xs)
                            .testTag("kin-vet-option-${c.id}"),
                    ) {
                        Text(clinicTitle(c.name, c.isEmergency), style = type.sansBody)
                        if (c.address.isNotBlank()) Text(c.address, style = type.sansMeta)
                    }
                }
            }
        }
    }
}

@Composable
private fun SexRadioGroup(selected: String, onSelect: (String) -> Unit) {
    val type = LocalKinfolkTypography.current
    val options = kinGenderOptions(selected)
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
        Text(KIN_GENDER_LABEL, style = type.sansMeta)
        Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
            options.forEach { opt ->
                Row(
                    modifier = Modifier.clickable { onSelect(opt) },
                    verticalAlignment = Alignment.CenterVertically,
                ) {
                    RadioButton(
                        selected = selected == opt,
                        onClick = { onSelect(opt) },
                        colors = RadioButtonDefaults.colors(selectedColor = KinfolkBrand.KinfolkOrange),
                    )
                    Text(opt, style = type.sansBody)
                }
            }
        }
    }
}

/** Species the breed banks support today. Dog/Cat get a searchable breed list;
 *  the rest keep a free-text breed until their banks are seeded. */
private val SPECIES_OPTIONS = listOf("Dog", "Cat", "Rabbit", "Small Animal", "Reptile", "Fish", "Bird", "Turtle")
/** The picker entry for a stored species: "Other" is a picker entry, never a stored value. */
internal const val SPECIES_OTHER = "Other"
/**
 * Which radio a stored species belongs to: a listed species (any case), else
 * [SPECIES_OTHER] when something non-blank is stored (a legacy "Ferret" keeps its
 * text), else null when unset.
 */
internal fun speciesChoice(species: String): String? {
    val trimmed = species.trim()
    if (trimmed.isEmpty()) return null
    return SPECIES_OPTIONS.firstOrNull { it.equals(trimmed, ignoreCase = true) } ?: SPECIES_OTHER
}

@Composable
private fun SpeciesRadioGroup(selected: String, onSelect: (String) -> Unit) {
    val type = LocalKinfolkTypography.current
    var otherPicked by remember { mutableStateOf(speciesChoice(selected) == SPECIES_OTHER) }
    val choice = if (otherPicked) SPECIES_OTHER else speciesChoice(selected)
    Column(verticalArrangement = Arrangement.spacedBy(KinfolkSpacing.xs)) {
        Text("SPECIES", style = type.sansMeta)
        (SPECIES_OPTIONS + SPECIES_OTHER).chunked(2).forEach { rowOpts ->
            Row(horizontalArrangement = Arrangement.spacedBy(KinfolkSpacing.s)) {
                rowOpts.forEach { opt ->
                    val pick = {
                        if (opt == SPECIES_OTHER) {
                            otherPicked = true
                            // Keep an already-custom species; clear a listed one.
                            if (speciesChoice(selected) != SPECIES_OTHER) onSelect("")
                        } else {
                            otherPicked = false
                            onSelect(opt)
                        }
                    }
                    Row(
                        modifier = Modifier.weight(1f).clickable { pick() },
                        verticalAlignment = Alignment.CenterVertically,
                    ) {
                        RadioButton(
                            selected = choice == opt,
                            onClick = { pick() },
                            colors = RadioButtonDefaults.colors(selectedColor = KinfolkBrand.KinfolkOrange),
                        )
                        Text(opt, style = type.sansBody)
                    }
                }
            }
        }
        if (otherPicked) {
            KinField(value = selected, onValueChange = { onSelect(it) }, label = "Other species")
        }
    }
}
/** Breed input: a type-to-search list for Dog/Cat (478/103 seeded breeds),
 *  a plain text field for every other species (and before the lists load). */
@Composable
private fun BreedField(
    species: String,
    breed: String,
    onBreedChange: (String) -> Unit,
    dogBreeds: List<String>,
    catBreeds: List<String>,
) {
    val type = LocalKinfolkTypography.current
    val options = when {
        species.equals("Dog", ignoreCase = true) -> dogBreeds
        species.equals("Cat", ignoreCase = true) -> catBreeds
        else -> emptyList()
    }
    if (options.isEmpty()) {
        KinField(value = breed, onValueChange = onBreedChange, label = "Breed")
    } else {
        val matches = remember(breed, options) {
            if (breed.isBlank()) emptyList()
            else options.filter { it.contains(breed, ignoreCase = true) && !it.equals(breed, ignoreCase = true) }.take(8)
        }
        Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
            KinField(value = breed, onValueChange = onBreedChange, label = "Breed (type to search)")
            matches.forEach { opt ->
                Text(
                    text = opt,
                    style = type.sansBody.copy(color = KinfolkBrand.KinTeal),
                    modifier = Modifier
                        .fillMaxWidth()
                        .clickable { onBreedChange(opt) }
                        .padding(vertical = 6.dp, horizontal = 4.dp),
                )
            }
        }
    }
}

/** The reason a field was refused, in the portal's error colour, or nothing. */
@Composable
private fun KinFieldProblem(message: String?) {
    if (message == null) return
    val type = LocalKinfolkTypography.current
    Text(text = message, style = type.sansMeta.copy(color = KinfolkBrand.SnuggleCoral))
}
