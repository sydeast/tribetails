package com.tribetails.auntieos.ui.directory

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.data.model.FormSchema
import com.tribetails.auntieos.data.model.Kin
import com.tribetails.auntieos.data.model.Kin411
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.TagDef
import com.tribetails.auntieos.data.model.TagScope
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.KinRemovalRequestRepository
import com.tribetails.auntieos.data.repository.KinRemovalRequestRow
import com.tribetails.auntieos.domain.coversKin
import com.tribetails.auntieos.domain.horizonIso
import com.tribetails.auntieos.domain.recentTalesFor
import com.tribetails.auntieos.domain.upcomingVisitsFor
import com.tribetails.auntieos.util.AuntieLog
import kotlinx.coroutines.async
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch
import java.time.Instant
import com.tribetails.auntieos.util.runCatchingCancellable

/**
 * What the Kin (pet) detail screen holds.
 *
 * Each feed carries its own error string rather than one page-level error,
 * because each is its own read: a 411 that fails must say so on its own panel
 * while the rest of the page stands. That is how the React twin
 * (`src/screens/KinView.tsx`) is built, one `AsyncRegion` per panel, and it is
 * the fail-loud rule in `AGENTS.md` applied at panel granularity rather than
 * collapsing four reads into one banner.
 *
 * [error] is reserved for the one failure that leaves nothing to draw: the pet
 * itself could not be read.
 */
data class KinDetailUiState(
    val kin: Kin? = null,
    val kin411: Kin411? = null,
    val kin411Error: String? = null,
    /** The owning household, for the trail's middle step and the "belongs to" line. */
    val householdId: String = "",
    val householdName: String = "",
    val tales: List<KinCareReport> = emptyList(),
    /** Every SENT tale about this pet, before the five the panel shows. */
    val taleCount: Int = 0,
    val talesError: String? = null,
    val upcomingVisits: List<KinCareSession> = emptyList(),
    val visitsError: String? = null,
    /** KIN-placed form_schemas, so the structured care checklist renders read-only. */
    val kinSchemas: List<FormSchema> = emptyList(),
    val schemaError: String? = null,
    /**
     * #1408: the household's pending request to remove this pet, read by the
     * flat id. Its own read with its own loading and error, like every panel.
     */
    val removalRequests: List<KinRemovalRequestRow> = emptyList(),
    val removalLoading: Boolean = false,
    val removalError: String? = null,
    /** The request an answer is in flight for; every removal control locks meanwhile. */
    val removalInFlight: String? = null,
    /** The server's refusal of the last answer, shown on the card. */
    val removalActionError: String? = null,
    /** The request [removalActionError] belongs to. */
    val removalActionErrorFor: String? = null,
    /** What the last answer did, for the success banner. */
    val removalMessage: String? = null,
    /**
     * #1908 kin-vet: the vet this Kin goes to (its own, else the household's),
     * or null while it has not been read. A failed read leaves it null rather
     * than showing a stale vet.
     */
    val kinVet: KinVet? = null,
    /**
     * #2015: the pet tag vocabulary, so a tag in the band says what it is (an
     * allergy reads with its icon and colour, as in the Tags panel). Empty when
     * the read fails: each tag still shows by name.
     */
    val tagVocab: List<TagDef> = emptyList(),
    /**
     * #1822: upcoming visits of this household that do not carry this Kin
     * (`addKinToUpcomingVisits`), or null while unread. Its own read, loading
     * and error, like every panel.
     */
    val missingVisits: Int? = null,
    val missingLoading: Boolean = false,
    val missingError: String? = null,
    /** True while the owner's "Add <Kin>" is in flight; the button locks meanwhile. */
    val addingToVisits: Boolean = false,
    /** The server's refusal of the last add, shown on the card. */
    val addToVisitsError: String? = null,
    /** What the last add did, for the success banner. */
    val addToVisitsMessage: String? = null,
    val isLoading: Boolean = true,
    val error: String? = null,
)

/**
 * The Kin (pet) detail screen's reads.
 *
 * ITS OWN VIEW MODEL, AND ITS OWN BY-ID READ, on purpose. `DirectoryViewModel`
 * resolves a pet out of `profileState.kinList`, which is populated only by
 * `loadProfile`, so everything that hangs off it works from a household profile
 * and from nowhere else. This screen is reachable cold: from the Directory's Kin
 * tab, and by any deep link that follows. So the pet is fetched by document id
 * (`getKinByIds`, the bulk lookup used with one id rather than a new repository
 * method) and a pet that is not there fails loud instead of rendering blank.
 *
 * Reads and writes go through [AuntieRepository] / [KinCareRepository]; there
 * are no Firestore calls in this file.
 */
class KinDetailViewModel(
    private val repository: AuntieRepository = AuntieOSApp.instance.repository,
    private val kinCareRepository: KinCareRepository = AuntieOSApp.instance.kinCareRepository,
    private val removalRepository: KinRemovalRequestRepository = KinRemovalRequestRepository(),
) : ViewModel() {

    private val _uiState = MutableStateFlow(KinDetailUiState())
    val uiState: StateFlow<KinDetailUiState> = _uiState.asStateFlow()

    fun load(kinId: String) {
        if (kinId.isBlank()) {
            _uiState.value = KinDetailUiState(isLoading = false, error = "No kin id to open.")
            return
        }
        viewModelScope.launch {
            _uiState.value = KinDetailUiState(isLoading = true)

            val kin = repository.getKinByIds(listOf(kinId)).getOrNull()?.get(kinId)
            if (kin == null) {
                AuntieLog.w("Kin $kinId could not be read for detail")
                _uiState.value = KinDetailUiState(isLoading = false, error = "Kin not found: $kinId")
                return@launch
            }

            val kinfolkId = kin.kinfolkId
            // Four independent reads, fired together and each judged on its own.
            val the411Def = async { repository.get411ForKin(kinId) }
            val ownerDef = async {
                if (kinfolkId.isBlank()) Result.success(null) else repository.getKinfolkById(kinfolkId)
            }
            val reportsDef = async { kinCareRepository.getAllKinCareReports() }
            // #1908 kin-vet: the household's vet and the clinic catalog behind it.
            // Each judged on its own: a failure here leaves the vet unshown, never
            // the page down.
            val householdDataDef = async {
                runCatchingCancellable {
                    if (kinfolkId.isBlank()) null else repository.getHouseholdData(kinfolkId).getOrThrow()
                }
            }
            val clinicsDef = async { runCatchingCancellable { repository.getVetClinicsOnce().getOrThrow() } }
            // #2015: the pet tag vocabulary for the band's tags.
            val vocabDef = async { runCatchingCancellable { loadTagVocab(repository, TagScope.PET) } }
            val sessionsDef = async {
                if (kinfolkId.isBlank()) {
                    Result.success(emptyList())
                } else {
                    kinCareRepository.getKinCareSessionsForKinfolk(kinfolkId)
                }
            }

            val the411 = the411Def.await()
            val owner = ownerDef.await().getOrNull()
            val householdData = householdDataDef.await()
            val clinics = clinicsDef.await()
            val kinVet = if (householdData.isSuccess && clinics.isSuccess) {
                val catalog = clinics.getOrDefault(emptyList())
                resolveKinVet(kin.ownVetClinicId, resolveHouseholdVet(householdData.getOrNull(), catalog), catalog)
            } else {
                null
            }

            // The household's own feeds, kept to the rows that cover THIS pet.
            // The reads stay household-scoped because that is the indexed query;
            // a pet is a filter over it, never a second index.
            val now = Instant.now()
            val nowIso = now.toString()
            val throughIso = horizonIso(now)
            val reports = reportsDef.await()
            val sessions = sessionsDef.await()
            // #2538: rows stored under this Kin's MyTribe card id are its own too.
            // Only the card the household's cards confirm as this Kin's: in a crossed
            // pair neither card counts, so the older Kin's page never lists the newer's.
            val cardId = repository.getCardLinks(kinfolkId).getOrDefault(emptyMap())
                .entries.firstOrNull { it.value == kinId }?.key.orEmpty()
            val minePet = { ids: List<String> -> coversKin(ids, kinId, cardId) }
            val mineReports = reports.getOrDefault(emptyList()).filter { minePet(it.kinIds) }
            val mineSessions = sessions.getOrDefault(emptyList()).filter { minePet(it.kinIds) }

            _uiState.value = KinDetailUiState(
                kin = kin,
                kin411 = the411.getOrNull(),
                kin411Error = the411.exceptionOrNull()?.let { it.message ?: "Couldn't load the 411" },
                householdId = kinfolkId,
                householdName = owner?.displayName.orEmpty(),
                tales = recentTalesFor(mineReports, kinfolkId),
                // Counted BEFORE the five the panel shows, so the card can head
                // itself "3 of 8 total" rather than implying five is all there is.
                taleCount = recentTalesFor(mineReports, kinfolkId, limit = Int.MAX_VALUE).size,
                talesError = reports.exceptionOrNull()?.let { it.message ?: "Couldn't load KinTales" },
                upcomingVisits = upcomingVisitsFor(mineSessions, kinfolkId, nowIso, throughIso),
                visitsError = sessions.exceptionOrNull()?.let { it.message ?: "Couldn't load visits" },
                kinVet = kinVet,
                tagVocab = vocabDef.await().getOrDefault(emptyList()),
                isLoading = false,
            )

            // #1408: the household's removal request, after the page is drawable.
            loadRemovalRequests(kinId)
            // #1822: upcoming visits booked before this Kin joined.
            if (kinfolkId.isNotBlank()) loadMissingVisits(kinfolkId, kinId)

            // The KIN form_schemas behind the structured care checklist. Loaded
            // after the page is already drawable, and fail-loud via schemaError
            // rather than a silently empty section.
            val schemas = runCatchingCancellable {
                val summaries = repository.listFormSchemas().getOrThrow()
                kinSchemaIds(summaries).mapNotNull { repository.getFormSchema(it).getOrThrow() }
            }
            _uiState.value = _uiState.value.copy(
                kinSchemas = schemas.getOrDefault(emptyList()),
                schemaError = schemas.exceptionOrNull()?.let { it.message ?: "Couldn't load checklist fields" },
            )
        }
    }

    /** #1408. This pet's pending removal request (by its flat id), fail-loud via removalError. */
    fun loadRemovalRequests(kinId: String) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(removalLoading = true, removalError = null)
            val result = removalRepository.list(flatKinId = kinId)
            _uiState.value = _uiState.value.copy(
                removalLoading = false,
                removalRequests = result.getOrDefault(emptyList()).filter { it.status == "pending" },
                removalError = result.exceptionOrNull()?.let { it.message ?: "Couldn't check for a removal request" },
            )
        }
    }

    /**
     * #1408. Archive the pet or decline. Pessimistic: the card stays, locked,
     * until the server answers. An archive re-reads the pet so the hero shows
     * the archived status the server just wrote.
     */
    fun resolveRemoval(kinId: String, requestId: String, decision: String, note: String) {
        if (_uiState.value.removalInFlight != null) return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(removalInFlight = requestId, removalActionError = null, removalActionErrorFor = null, removalMessage = null)
            val result = removalRepository.resolve(requestId, decision, note)
            result.onSuccess { res ->
                _uiState.value = _uiState.value.copy(
                    removalInFlight = null,
                    removalRequests = _uiState.value.removalRequests.filterNot { it.id == requestId },
                    removalMessage = kinRemovalResolvedMessage(res),
                )
                if (decision == "archive") {
                    repository.getKinByIds(listOf(kinId)).getOrNull()?.get(kinId)?.let { fresh ->
                        _uiState.value = _uiState.value.copy(kin = fresh)
                    }
                }
            }.onFailure { err ->
                _uiState.value = _uiState.value.copy(
                    removalInFlight = null,
                    removalActionError = err.message ?: "That did not go through. Try again.",
                    removalActionErrorFor = requestId,
                )
            }
        }
    }

    /** #1822. How many upcoming visits of [kinfolkId] do not carry [kinId]; fail-loud via missingError. */
    fun loadMissingVisits(kinfolkId: String, kinId: String) {
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(missingLoading = true, missingError = null)
            val result = kinCareRepository.addKinToUpcomingVisits(kinfolkId, kinId, apply = false)
            _uiState.value = _uiState.value.copy(
                missingLoading = false,
                missingVisits = result.getOrNull()?.upcoming,
                missingError = result.exceptionOrNull()?.let { it.message ?: "Couldn't check upcoming visits" },
            )
        }
    }
    /**
     * #1822. The owner confirmed "Add <Kin> to the N upcoming visits". One tap
     * at a time; a refusal stays on the card, and the count is read again after
     * a success so the card goes away once every visit has the Kin.
     */
    fun addToUpcomingVisits(kinfolkId: String, kinId: String, kinName: String) {
        if (_uiState.value.addingToVisits) return
        viewModelScope.launch {
            _uiState.value = _uiState.value.copy(addingToVisits = true, addToVisitsError = null, addToVisitsMessage = null)
            kinCareRepository.addKinToUpcomingVisits(kinfolkId, kinId, apply = true)
                .onSuccess { res ->
                    _uiState.value = _uiState.value.copy(
                        addingToVisits = false,
                        missingVisits = (_uiState.value.missingVisits ?: res.upcoming).minus(res.added).coerceAtLeast(0),
                        addToVisitsMessage = com.tribetails.auntieos.domain.addedKinToVisitsLine(kinName, res.added),
                    )
                    loadMissingVisits(kinfolkId, kinId)
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        addingToVisits = false,
                        addToVisitsError = err.message ?: "That did not go through. Try again.",
                    )
                }
        }
    }
    fun clearAddToVisitsMessage() {
        _uiState.value = _uiState.value.copy(addToVisitsMessage = null)
    }
    fun clearRemovalMessage() {
        _uiState.value = _uiState.value.copy(removalMessage = null)
    }

    /**
     * Replace this pet's tag NAME list.
     *
     * ONE FIELD, never the model. The React admin's `updateKinTags` writes
     * exactly this one key for exactly this reason, and the long form is in
     * `DirectoryFieldChanges.kt`: a save that hands Firestore a whole `Kin`
     * reverts every field the phone happened to read, and a `Kin` rebuilt from
     * screen state writes Kotlin defaults over the fields no control carries.
     * Adding a tag must not be able to touch a medication note.
     *
     * Throws on failure, which is what `ProfileTagsSection` turns into a
     * reverted chip plus a visible banner.
     */
    suspend fun saveTags(kinId: String, kinfolkId: String, tags: List<String>) {
        repository.updateKinFields(kinId, mapOf("tags" to tags)).getOrThrow()
        val current = _uiState.value.kin
        val before = if (current?.id == kinId) current.tagNames() else emptyList()
        // #2018: a tag change leaves its line, naming the Kin and what changed.
        // Fired after the write went through, never awaited, never fails the save.
        com.tribetails.auntieos.data.admin.AuditLog.fire(
            scope            = viewModelScope,
            repository       = repository,
            actionType       = "UPDATE_KIN_TAGS",
            description      = kinActivityWords("UPDATE_KIN_TAGS", kinId, current?.takeIf { it.id == kinId }?.name.orEmpty()),
            targetId         = kinId,
            targetCollection = "kin",
            payload          = kinTagsPayload(kinId, kinfolkId, before, tags),
        )
        if (current != null && current.id == kinId) {
            _uiState.value = _uiState.value.copy(kin = current.copy(tags = tags))
        }
    }
}

/**
 * #2018: the words for a Kin's Activity Log line, the same as web's
 * `kinActivityWords`: "Added Kin Biscuit", "Updated Kin Biscuit", "Changed tags
 * on Kin Biscuit". The name only when it is a name, never the Kin's id.
 */
internal fun kinActivityWords(kind: String, kinId: String, kinName: String): String {
    val verb = when (kind) {
        "CREATE_KIN" -> "Added"
        "UPDATE_KIN_TAGS" -> "Changed tags on"
        else -> "Updated"
    }
    val name = kinName.trim()
    return if (name.isNotEmpty() && name != kinId) "$verb Kin $name" else "$verb a Kin"
}

/** #2018: the facts on a tag-change line: the Kin, its household, the list, and what was added and removed. */
internal fun kinTagsPayload(kinId: String, kinfolkId: String, before: List<String>, after: List<String>): Map<String, Any?> =
    buildMap {
        put("kinId", kinId)
        if (kinfolkId.isNotBlank()) put("kinfolkId", kinfolkId)
        put("tags", after)
        put("addedTags", after.filter { it !in before })
        put("removedTags", before.filter { it !in after })
    }
