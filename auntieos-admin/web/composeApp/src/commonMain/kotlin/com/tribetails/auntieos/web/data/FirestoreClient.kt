package com.tribetails.auntieos.web.data

import com.tribetails.auntieos.web.observability.runCatchingCancellable
import com.tribetails.auntieos.web.screens.booking.bulkFailureReason
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.firstOrNull
import kotlinx.coroutines.flow.map
import kotlinx.serialization.KSerializer
import kotlinx.serialization.SerialName
import kotlinx.serialization.Serializable
import kotlinx.serialization.builtins.ListSerializer
import kotlinx.serialization.builtins.serializer
import kotlinx.serialization.descriptors.SerialDescriptor
import kotlinx.serialization.encoding.Decoder
import kotlinx.serialization.encoding.Encoder
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonArray
import kotlinx.serialization.json.JsonDecoder
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonObject
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.contentOrNull
import kotlinx.serialization.json.doubleOrNull
import kotlinx.serialization.json.intOrNull
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive

/**
 * Common-side facade over Firestore. Each stream delegates to a platform-specific
 * [platformXxxStream] expect function. Since #481 removed the wasm admin, jvm is
 * the only actual: it talks to Firestore over REST (see [data/JvmFirestoreRest]),
 * with the mobile-only reads left as fail-loud stubs.
 *
 * Baserow is retired, but the migration it fed left collections sparse, so every
 * screen that reads these flows MUST still handle the empty case explicitly.
 * Firestore is the only source of truth now; do not add Baserow-shaped fields.
 */
class FirestoreClient {
    /**
     * Stage 0I: every kinfolk-related LIST stream below consults [sessionTestMode].
     * When a test admin is signed in (testTribeId claim), the client MUST constrain
     * each query to `where(kinfolkId == testTribeId)` (and the kinfolk collection to
     * the single doc whose id == testTribeId) or Firestore rules return
     * permission-denied. Out of test mode (normal admin) these read the whole
     * collection exactly as before. Set once at the app root via
     * [setSessionTestMode] right after auth resolves the claim, so the dozens of
     * screens that construct their own FirestoreClient() are all scoped from one
     * chokepoint.
     */
    companion object {
        @kotlin.concurrent.Volatile
        private var sessionTestMode: TestMode = TestMode.OFF

        /** App-root sets this once the ID token claim is read. Idempotent. */
        fun setSessionTestMode(mode: TestMode) { sessionTestMode = mode }

        /** Current session test mode (OFF for normal admin). */
        fun currentSessionTestMode(): TestMode = sessionTestMode
    }

    private val testMode: TestMode get() = sessionTestMode

    fun kinfolkStream(): Flow<FirestoreResult<List<Kinfolk>>> {
        val scope = kinfolkScopeFilter(testMode)
        // Test admin: rules allow get of the single own-kinfolk doc but DENY a list
        // of the whole collection, so read only that doc.
        return if (scope != null) platformKinfolkByIdStream(scope).scopeKinfolk(testMode) { it._id }
        else platformKinfolkStream()
    }
    fun kinStream(kinfolkId: String): Flow<FirestoreResult<List<Kin>>> = platformKinStream(kinfolkId)

    /**
     * #2538: which household card ids safely name which admin record, from the
     * household's cards and its whole record set ([confirmedCardLinks]). A read
     * failure links nothing: the Kin keeps the name stored on the visit.
     */
    suspend fun cardLinks(kinfolkId: String): Map<String, String> {
        if (kinfolkId.isBlank()) return emptyMap()
        return runCatchingCancellable {
            confirmedCardLinks(kinfolkId, platformHouseholdCards(kinfolkId), platformHouseholdRecords(kinfolkId))
        }.getOrDefault(emptyMap())
    }

    /** [cardLinks] for several households, merged. */
    suspend fun cardLinksFor(kinfolkIds: List<String>): Map<String, String> =
        kinfolkIds.filter { it.isNotBlank() }.distinct().flatMap { cardLinks(it).entries }.associate { it.key to it.value }
    fun allKinStream(): Flow<FirestoreResult<List<Kin>>> {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformKinStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformAllKinStream()
    }
    fun sessionsStream():   Flow<FirestoreResult<List<KinCareSession>>> {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformSessionsForKinfolkStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformSessionsStream()
    }
    fun sessionsBySourceBookingIdStream(sourceBookingId: String): Flow<FirestoreResult<List<KinCareSession>>> =
        platformSessionsBySourceBookingIdStream(sourceBookingId)
    fun sessionsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareSession>>> =
        platformSessionsForKinfolkStream(kinfolkId)
    fun generatedDraftsStream(): Flow<FirestoreResult<List<GeneratedDraft>>> {
        val scope = kinfolkScopeFilter(testMode)
        // Test admin: rules DENY an unfiltered list of generated_drafts, so constrain
        // the listen to this tribe's own drafts (the doc's snake_case `kinfolk_id`
        // field == testScope; see generate.js). No post-`scopeKinfolk` filter here —
        // the model's camelCase `kinfolkId` does not decode that field, so the
        // server-side `where` is the sole authority. Normal admin path unchanged.
        return if (scope != null) platformGeneratedDraftsForKinfolkStream(scope)
        else platformGeneratedDraftsStream()
    }
    /**
     * Marks a generated draft as approved with the (potentially edited) copy
     * the admin is sending downstream. Writes `status="approved"`, the
     * `generatedCopy`, and an ISO `approvedAt` timestamp to
     * `generated_drafts/{draftId}`. Closes the long-standing
     * CommunicateScreen TODO that previously only pinged the n8n bridge.
     */
    suspend fun approveGeneratedDraft(draftId: String, editedCopy: String): WriteResult<Unit> =
        platformApproveGeneratedDraft(draftId, editedCopy)
    /**
     * #1563: send a KinTale draft to its household through the
     * `publishGeneratedDraft` callable, which writes the SENT `kin_care_reports`
     * doc the portal lists and marks the draft sent in one transaction, and
     * answers a repeat with the first report. Returns that report id.
     */
    suspend fun publishGeneratedDraft(
        draftId: String,
        bodyCopy: String,
        title: String,
        trainsVoices: List<String> = emptyList(),
    ): WriteResult<String> {
        val payload = publishGeneratedDraftPayloadOf(draftId, bodyCopy, title, trainsVoices)
        return when (val r = platformInvokeCallable("publishGeneratedDraft", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> decodePublishedReportId(r.value)
                ?.let { WriteResult.Ok(it) }
                ?: WriteResult.Err("publishGeneratedDraft returned no reportId")
        }
    }
    /**
     * #2061/#2293: send an approved Push draft to its household through the
     * `sendHouseholdPush` callable. The server checks the draft belongs to the
     * household, applies the send gate and the household's settings, and says
     * what happened. Returns the callable's raw answer; decode it with
     * `decodeHouseholdPushResult`.
     */
    suspend fun sendHouseholdPush(
        kinfolkId: String,
        draftId: String,
        body: String,
        trainsVoices: List<String> = emptyList(),
    ): WriteResult<String> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId.trim()))
            put("draftId", JsonPrimitive(draftId.trim()))
            put("body", JsonPrimitive(body.trim()))
            putDraftVoices(trainsVoices)
        }
        return platformInvokeCallable("sendHouseholdPush", callableJson.encodeToString(JsonObject.serializer(), payload))
    }
    /**
     * #2428: approve and send a Communicate Email or Text draft through the
     * `sendGeneratedDraft` callable. The server claims the draft, sends it to
     * the address on the household's own record and stamps the draft sent, so
     * there is no address here and no approve write before it. A repeat for a
     * draft that went out answers `already_sent` and sends nothing. Returns the
     * callable's raw answer; decode it with `decodeDraftSendResult`.
     */
    suspend fun sendGeneratedDraft(
        draftId: String,
        kinfolkId: String,
        body: String,
        subject: String?,
        trainsVoices: List<String> = emptyList(),
    ): WriteResult<String> =
        sendGeneratedDraftCall(draftId, kinfolkId, body, subject, trainsVoices).also { if (it is WriteResult.Ok) RecentSendsSignal.announce() }

    private suspend fun sendGeneratedDraftCall(
        draftId: String,
        kinfolkId: String,
        body: String,
        subject: String?,
        trainsVoices: List<String>,
    ): WriteResult<String> {
        val payload = buildJsonObject {
            put("draftId", JsonPrimitive(draftId.trim()))
            put("kinfolkId", JsonPrimitive(kinfolkId.trim()))
            put("body", JsonPrimitive(body.trim()))
            if (!subject.isNullOrBlank()) put("subject", JsonPrimitive(subject.trim()))
            putDraftVoices(trainsVoices)
        }
        return platformInvokeCallable("sendGeneratedDraft", callableJson.encodeToString(JsonObject.serializer(), payload))
    }
    /** #1563: delete an unsent generated draft. The server refuses one already sent. */
    suspend fun deleteGeneratedDraft(draftId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("draftId", JsonPrimitive(draftId.trim())) }
        return when (val r = platformInvokeCallable("deleteGeneratedDraft", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }
    fun reportsStream():    Flow<FirestoreResult<List<KinCareReport>>>  {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformReportsForKinfolkStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformReportsStream()
    }
    fun voicemailsStream(): Flow<FirestoreResult<List<VoicemailLog>>>   = platformVoicemailsStream()
    fun callsStream():      Flow<FirestoreResult<List<CallLog>>>        = platformCallsStream()
    fun smsStream():        Flow<FirestoreResult<List<SmsMessage>>>     = platformSmsStream()
    fun emailsStream():     Flow<FirestoreResult<List<EmailMessage>>>   = platformEmailsStream()
    fun invoicesStream():   Flow<FirestoreResult<List<Invoice>>> {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformInvoicesForKinfolkStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformInvoicesStream()
    }
    /**
     * #1197: sets the invoice's linked visits through the `linkInvoiceSessions`
     * callable, the one Android's `InvoiceRepository.linkInvoiceSessions` calls.
     * It updates the invoice's `sessionIds` and every touched visit's
     * `invoiceId` in one server transaction and stamps the attribution
     * (`manual` / `manual_unlink`), so either everything changes or nothing does.
     *
     * Until #1197 the console PATCHed `invoices/{id}.sessionIds` over REST and
     * then looped a per-visit write. firestore.rules refuses every client write
     * to `/invoices` (ADR-0002), so the first write was refused and the save
     * could never succeed.
     *
     * [sessionIds] is the FULL new set, not a delta; `[]` unlinks everything.
     * The server's refusal comes back verbatim.
     */
    suspend fun linkInvoiceSessions(invoiceId: String, sessionIds: Collection<String>): WriteResult<InvoiceSessionLinkOutcome> {
        val payload = linkInvoiceSessionsPayloadOf(invoiceId, sessionIds)
        return when (val r = platformInvokeCallable("linkInvoiceSessions", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeInvoiceSessionLinkOutcome(r.value, invoiceId, sessionIds))
        }
    }
    fun activityStream():   Flow<FirestoreResult<List<ActivityLogEntry>>> = platformActivityStream()
    fun notificationsStream(): Flow<FirestoreResult<List<NotificationEntry>>> = platformNotificationsStream()

    /**
     * Resolves runtime feature flags via the shared `getFeatureFlags` callable
     * (Firestore-backed: global `business_settings/feature_flags` + per-user,
     * merged server-side; see MyTribe). Returns the sparse override map of
     * `key -> bool`; the app root overlays it onto [config.FeatureFlags.DEFAULT]
     * via `FeatureFlags.fromOverrides(...)`. Unknown keys are dropped there.
     *
     * Response shape: `{ "flags": { "<key>": <bool>, ... } }`.
     */
    suspend fun getFeatureFlags(): WriteResult<Map<String, Boolean>> {
        val r = platformInvokeCallable("getFeatureFlags", "{}")
        return when (r) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val flagsObj = ffJson.parseToJsonElement(r.value).jsonObject["flags"]?.jsonObject
                val map = flagsObj?.entries
                    ?.mapNotNull { (k, v) -> v.jsonPrimitive.booleanOrNull?.let { k to it } }
                    ?.toMap()
                    ?: emptyMap()
                WriteResult.Ok(map)
            }.getOrElse { WriteResult.Err(it.message ?: "feature-flag decode failed") }
        }
    }

    private val ffJson = Json { ignoreUnknownKeys = true; isLenient = true }

    /**
     * Admin-only write of central feature flags. Merges the given `key -> bool`
     * map into `business_settings/feature_flags.flags` via the `setFeatureFlags`
     * callable (admin-gated server-side). Only keys passed here are changed.
     */
    suspend fun setFeatureFlags(flags: Map<String, Boolean>): WriteResult<Unit> {
        val payload = JsonObject(
            mapOf("flags" to JsonObject(flags.mapValues { JsonPrimitive(it.value) })),
        )
        val payloadStr = ffJson.encodeToString(JsonObject.serializer(), payload)
        return when (val r = platformInvokeCallable("setFeatureFlags", payloadStr)) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * The operator's OWN notification receive-preferences (staff/{uid}.notificationPrefs),
     * read via the `getMyAdminNotificationPrefs` admin callable. These are the admin's
     * choices, within the channels the business gate enabled, of what they actually
     * receive. Fail-loud: a callable or decode error surfaces as [WriteResult.Err].
     */
    suspend fun getMyAdminNotificationPrefs(): WriteResult<AdminNotificationPrefs> =
        CloudAdminNotificationPrefsRepository().get()

    /**
     * Persists the operator's own notification receive-preferences via the
     * `saveMyAdminNotificationPrefs` admin callable. Fail-loud on error.
     */
    suspend fun saveMyAdminNotificationPrefs(prefs: AdminNotificationPrefs): WriteResult<Unit> =
        CloudAdminNotificationPrefsRepository().save(prefs)

    /**
     * Walks the `activity_log` SHA-256 hash chain server-side via the
     * `verifyActivityLogChain` admin callable and returns the integrity verdict.
     *
     * Response shape (see MyTribe functions/src/admin/verifyActivityLogChain.ts):
     *   `{ ok, scanned, firstSeq, lastSeq, unchainedCount, anomaly?: { code, ... } }`
     */
    suspend fun verifyActivityLogChain(): WriteResult<ChainVerifyResult> {
        return when (val r = platformInvokeCallable("verifyActivityLogChain", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val o = ffJson.parseToJsonElement(r.value).jsonObject
                val an = o["anomaly"]?.jsonObject
                WriteResult.Ok(
                    ChainVerifyResult(
                        ok = o["ok"]?.jsonPrimitive?.booleanOrNull ?: false,
                        scanned = o["scanned"]?.jsonPrimitive?.intOrNull ?: 0,
                        firstSeq = o["firstSeq"]?.jsonPrimitive?.intOrNull,
                        lastSeq = o["lastSeq"]?.jsonPrimitive?.intOrNull,
                        unchainedCount = o["unchainedCount"]?.jsonPrimitive?.intOrNull ?: 0,
                        anomalyCode = an?.get("code")?.jsonPrimitive?.contentOrNull,
                        anomalySeq = an?.get("seq")?.jsonPrimitive?.intOrNull,
                        expectedEntryHash = an?.get("expectedEntryHash")?.jsonPrimitive?.contentOrNull,
                        actualEntryHash = an?.get("actualEntryHash")?.jsonPrimitive?.contentOrNull,
                    )
                )
            }.getOrElse { WriteResult.Err(it.message ?: "chain verify decode failed") }
        }
    }

    /**
     * Run-4 #6: dog + cat breed name lists for the Kin breed dropdown, from the
     * `getBreeds` callable (reads seeded `dog_breeds` / `cat_breeds`). Fail-loud:
     * a callable or decode error surfaces via [WriteResult.Err] so the UI can fall
     * back to free-text rather than silently show an empty dropdown. On desktop JVM
     * the callable is stubbed -> Err -> free-text fallback (no fabricated list).
     */
    suspend fun breeds(): WriteResult<BreedLists> =
        when (val r = platformInvokeCallable("getBreeds", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> runCatchingCancellable { WriteResult.Ok(decodeBreedLists(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "breeds decode failed") }
        }

    /**
     * Run-4 #7b: the shared bank of common KinTale checklist items (defaults union the
     * admin-saved `checklist_bank`). Fail-loud via [WriteResult.Err]; the editor shows
     * the error rather than a silent-empty picker.
     */
    suspend fun listChecklistBank(): WriteResult<List<ChecklistBankItem>> =
        when (val r = platformInvokeCallable("listChecklistBank", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> runCatchingCancellable { WriteResult.Ok(decodeChecklistBank(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "checklist bank decode failed") }
        }

    /** Run-4 #7b: persist a custom checklist item to the shared bank ("Save to bank"). */
    suspend fun saveChecklistBankItem(text: String, scope: String): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("text", JsonPrimitive(text))
            put("scope", JsonPrimitive(scope))
        }
        return when (val r = platformInvokeCallable("saveChecklistBankItem", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
        }
    }

    /**
     * B6: block an unavailable window so kinfolk can't book it. Writes a private
     * BLOCKED slot to `booking_time_slots` via the admin-gated createBlockedTimeSlot
     * callable; the Schedule grid renders it as a "Busy" overlay (same shape as the
     * Google-busy importer). Replaces the old admin-direct New-Visit create here.
     */
    suspend fun createBlockedTimeSlot(
        date: String,
        startTime: String,
        endTime: String,
        notes: String,
    ): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("date", JsonPrimitive(date))
            put("startTime", JsonPrimitive(startTime))
            put("endTime", JsonPrimitive(endTime))
            put("notes", JsonPrimitive(notes))
        }
        return when (val r = platformInvokeCallable("createBlockedTimeSlot", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #2025: change one block's window and reason in place through
     * `updateBlockedTimeSlot`. Same window rules as [createBlockedTimeSlot]; the
     * server refuses a Google Calendar mirror with its own sentence.
     */
    suspend fun updateBlockedTimeSlot(
        slotId: String,
        date: String,
        startTime: String,
        endTime: String,
        notes: String,
    ): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("slotId", JsonPrimitive(slotId))
            put("date", JsonPrimitive(date))
            put("startTime", JsonPrimitive(startTime))
            put("endTime", JsonPrimitive(endTime))
            put("notes", JsonPrimitive(notes))
        }
        return when (val r = platformInvokeCallable("updateBlockedTimeSlot", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #2025: unblock a window through `deleteBlockedTimeSlot` (#574). The desktop
     * console had no Unblock at all; a Google Calendar mirror is refused by the
     * server, and the Schedule day panel does not offer Unblock on one.
     */
    suspend fun deleteBlockedTimeSlot(slotId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("slotId", JsonPrimitive(slotId)) }
        return when (val r = platformInvokeCallable("deleteBlockedTimeSlot", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
        }
    }

    /**
     * A8 W16/W17: local forecast for the Home weather widgets via the keyless-NWS-backed
     * getLocalWeather callable. Fail-loud: a blank business address / geocode / NWS error
     * surfaces as [WriteResult.Err] (e.g. "business_address_not_set") so the widget shows
     * a real reason, never fake weather. Risk levels are derived client-side in [WeatherRisk].
     */
    suspend fun getLocalWeather(): WriteResult<com.tribetails.auntieos.web.screens.home.LocalWeather> {
        return when (val r = platformInvokeCallable("getLocalWeather", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.home.decodeLocalWeather(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "weather decode failed") }
        }
    }

    /**
     * Stage 2 step 5 (Communicate external send): send a one-off email or SMS to
     * an arbitrary recipient via the admin-gated `sendExternalMessage` callable
     * (MyTribe functions/src/admin/sendExternalMessage.ts). The server validates,
     * honors opt-outs, sends via SendGrid/Twilio, records `external_messages`, and
     * writes an EXTERNAL_MESSAGE_SENT audit entry with the recipient REDACTED.
     *
     * Returns the redacted recipient + provider message id on success. Fail-loud:
     * the consent gate (`recipient_opted_out`) and provider errors surface verbatim
     * via [WriteResult.Err] so the caller can show a clear banner. `subject` is
     * required by the server for email and ignored for SMS.
     */
    suspend fun sendExternalMessage(
        channel: String,
        to: String,
        subject: String?,
        body: String,
        transactional: Boolean = false,
        /** #2725: the writing voices this message teaches. Null leaves it out (Auntie). */
        trainsVoices: List<String>? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.communicate.ExternalSendResult> {
        val payloadJson = com.tribetails.auntieos.web.screens.communicate
            .externalSendPayloadJson(channel, to, subject, body, transactional, trainsVoices)
        return when (val r = platformInvokeCallable("sendExternalMessage", payloadJson)) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> {
                // #2066: it went out, whatever the reply decodes to, so Recent reloads.
                RecentSendsSignal.announce()
                runCatchingCancellable {
                    WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeExternalSendResult(r.value))
                }.getOrElse { WriteResult.Err(it.message ?: "external send decode failed") }
            }
        }
    }

    /**
     * Communicate "Recent": recent external sends + engagement counts via the
     * admin-gated `listRecentSends` callable (external_messages has no client read
     * rule, so this is the read path). Fail-loud: callable / decode errors surface
     * via [WriteResult.Err]. Counts are bumped by the SendGrid/Twilio webhooks.
     */
    suspend fun listRecentSends(): WriteResult<List<com.tribetails.auntieos.web.screens.communicate.RecentSend>> {
        return when (val r = platformInvokeCallable("listRecentSends", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeRecentSends(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "recent sends decode failed") }
        }
    }

    /**
     * Stage 2 step 5: record an opt-out for an external recipient via the
     * `suppressExternalRecipient` callable. Future [sendExternalMessage] calls to
     * the same (normalized) recipient are blocked at the source by the server's
     * consent gate. Returns the redacted recipient. Fail-loud on validation error.
     */
    suspend fun suppressExternalRecipient(
        channel: String,
        to: String,
    ): WriteResult<com.tribetails.auntieos.web.screens.communicate.SuppressResult> {
        val payload = buildJsonObject {
            put("channel", JsonPrimitive(channel))
            put("to", JsonPrimitive(to))
        }
        return when (val r = platformInvokeCallable("suppressExternalRecipient", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeSuppressResult(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "suppression decode failed") }
        }
    }

    /** #1102: one page of the do-not-send list, through `listMessageSuppressions`. [reason] is all, hard_bounce or opt_out. */
    suspend fun listMessageSuppressions(reason: String, cursor: String? = null): WriteResult<SuppressionPage> {
        val payload = listMessageSuppressionsPayload(reason, cursor)
        return when (val r = platformInvokeCallable("listMessageSuppressions", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeSuppressionPage(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** #1102: clears a hard bounce through `clearMessageSuppression`. Never removes an opt-out; the server audits who did it. */
    suspend fun clearMessageSuppression(recipient: String): WriteResult<ClearSuppressionResult> {
        val payload = clearMessageSuppressionPayload(recipient)
        return when (val r = platformInvokeCallable("clearMessageSuppression", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeClearSuppressionResult(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * On-demand profile synthesis ("Refresh intelligence"): triggers a reconcile
     * synthesis pass for one kinfolk via the admin-gated synthesize_kinfolk_profile
     * callable (web/functions-python/main.py). Returns Unit on success; the
     * server's processed count is informational and not surfaced (parity with the
     * Android UX). Fail-loud: a callable error or a malformed server ack surfaces
     * via [WriteResult.Err]. Routes through platformInvokeCallable so it works on
     * wasmJs + jvm (desktop). Mirrors Android AuntieRepository.synthesizeProfile.
     */
    suspend fun synthesizeProfile(kinfolkId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("synthesize_kinfolk_profile", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                // Validate the server ack is well-formed JSON: a garbage body is a
                // real failure, not a silent success.
                callableJson.parseToJsonElement(r.value).jsonObject
                WriteResult.Ok(Unit)
            }.getOrElse { WriteResult.Err(it.message ?: "synthesize decode failed") }
        }
    }

    /**
     * Phase 1 Communicate recipient intel: AI-generated recap of recent
     * communications for one kinfolk, via the admin-gated `recap_recent_comms`
     * callable (web/functions-python/main.py). Returns [CommsRecap] with a short
     * AI summary, the ISO timestamp of the most recent message, and the source
     * count used for the recap. Fail-loud: callable / decode errors surface via
     * [WriteResult.Err] so the UI can show a disclosed fallback.
     *
     * Response shape (firebase-bridge.js delivers callable res.data as
     * JSON.stringify, so r.value is the stringified JSON):
     *   `{ "recap": "<string>", "lastAt": "<ISO>", "sourceCount": <int> }`
     */
    suspend fun recapRecentComms(kinfolkId: String): WriteResult<CommsRecap> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("recap_recent_comms", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val o = callableJson.parseToJsonElement(r.value).jsonObject
                WriteResult.Ok(
                    CommsRecap(
                        recap       = o["recap"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        lastAt      = o["lastAt"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        sourceCount = o["sourceCount"]?.jsonPrimitive?.intOrNull ?: 0,
                    )
                )
            }.getOrElse { WriteResult.Err(it.message ?: "recap decode failed") }
        }
    }

    /**
     * Admin-gated: clears the kinfolk's dossier householdNotes (after the admin has
     * migrated the content into structured HouseholdData). Fail-loud via WriteResult.Err.
     */
    suspend fun clearDossierHouseholdNotes(kinfolkId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("clear_dossier_household_notes", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                callableJson.parseToJsonElement(r.value).jsonObject
                WriteResult.Ok(Unit)
            }.getOrElse { WriteResult.Err(it.message ?: "clear notes decode failed") }
        }
    }

    /**
     * Stage 2 step 6 (Communicate broadcast): saved audience segments + a
     * multichannel broadcast. All four route through admin-gated callables
     * (MyTribe functions/src/admin/{audienceSegments,broadcastMessage}.ts) so a
     * segment is validated + audited on save, and the broadcast resolves the
     * segment server-side and fans out across in-app / email / sms / push,
     * honoring opt-outs. Fail-loud: the no_recipients / broadcast_all_failed
     * sentinels and provider errors surface verbatim via [WriteResult.Err].
     */
    /**
     * #829: Emergency Contacts go through the home_access-gated callables
     * (mytribe/functions/src/portal/emergencyContacts.ts), never a direct write.
     * A missing `contacts` array is an error, never "none on file".
     */
    suspend fun listEmergencyContacts(kinfolkId: String): WriteResult<EmergencyContactsResult> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("listEmergencyContacts", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val o = callableJson.parseToJsonElement(r.value).jsonObject
                val rows = o["contacts"] as? JsonArray ?: error("listEmergencyContacts: no contacts array in the answer")
                WriteResult.Ok(
                    EmergencyContactsResult(
                        contacts = rows.mapNotNull { (it as? JsonObject)?.let(::contactFromJson) },
                        canEdit = (o["canEdit"] as? JsonPrimitive)?.booleanOrNull == true,
                        legacy = (o["legacy"] as? JsonPrimitive)?.booleanOrNull == true,
                    ),
                )
            }.getOrElse { WriteResult.Err(it.message ?: "listEmergencyContacts decode failed") }
        }
    }

    suspend fun saveEmergencyContacts(kinfolkId: String, drafts: List<EmergencyContactDraft>): WriteResult<List<EmergencyContact>> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId))
            put("contacts", buildJsonArray {
                drafts.forEach { d ->
                    add(buildJsonObject {
                        put("name", JsonPrimitive(d.name.trim()))
                        put("phone", JsonPrimitive(d.phone.trim()))
                        put("relationship", d.relationship.trim().ifBlank { null }?.let { JsonPrimitive(it) } ?: JsonNull)
                    })
                }
            })
        }
        return when (val r = platformInvokeCallable("saveEmergencyContacts", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val rows = callableJson.parseToJsonElement(r.value).jsonObject["contacts"] as? JsonArray
                    ?: error("saveEmergencyContacts: no contacts array in the answer")
                WriteResult.Ok(rows.mapNotNull { (it as? JsonObject)?.let(::contactFromJson) })
            }.getOrElse { WriteResult.Err(it.message ?: "saveEmergencyContacts decode failed") }
        }
    }

    // ── secondary kinfolk person records (2026-09-27 Q3) ─────────────────────
    suspend fun listSecondaryKinfolk(kinfolkId: String): WriteResult<List<SecondaryPerson>> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("listSecondaryKinfolk", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(secondaryPeopleFromJson(callableJson.parseToJsonElement(r.value).jsonObject))
            }.getOrElse { WriteResult.Err(it.message ?: "listSecondaryKinfolk decode failed") }
        }
    }
    /**
     * Adds (no personId) or edits a secondary kinfolk. No invite, no portal
     * access. Sends exactly the three fields the dialog shows, blanks included
     * (the server stores a cleared field as null); never `access` or `memberUid`.
     */
    suspend fun saveSecondaryKinfolk(kinfolkId: String, draft: SecondaryPersonDraft): WriteResult<SecondaryPerson> {
        val name = draft.name.trim()
        if (name.isBlank()) return WriteResult.Err(SECONDARY_KINFOLK_NAME_REQUIRED)
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId))
            draft.personId?.takeIf { it.isNotBlank() }?.let { put("personId", JsonPrimitive(it)) }
            put("name", JsonPrimitive(name))
            put("phone", JsonPrimitive(draft.phone.trim()))
            put("email", JsonPrimitive(draft.email.trim()))
        }
        return when (val r = platformInvokeCallable("saveSecondaryKinfolk", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val person = callableJson.parseToJsonElement(r.value).jsonObject["person"] as? JsonObject
                    ?: error("saveSecondaryKinfolk: no person in the answer")
                WriteResult.Ok(secondaryPersonFromJson(person) ?: error("saveSecondaryKinfolk: no personId in the answer"))
            }.getOrElse { WriteResult.Err(it.message ?: "saveSecondaryKinfolk decode failed") }
        }
    }
    suspend fun removeSecondaryKinfolk(kinfolkId: String, personId: String): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId))
            put("personId", JsonPrimitive(personId))
        }
        return when (val r = platformInvokeCallable("removeSecondaryKinfolk", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }
    suspend fun listAudienceSegments(): WriteResult<List<com.tribetails.auntieos.web.screens.communicate.AudienceSegment>> {
        return when (val r = platformInvokeCallable("listAudienceSegments", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeSegments(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "segments decode failed") }
        }
    }

    suspend fun saveAudienceSegment(
        id: String?,
        name: String,
        criteria: com.tribetails.auntieos.web.screens.communicate.BroadcastCriteria,
    ): WriteResult<String> {
        val payload = buildJsonObject {
            if (!id.isNullOrBlank()) put("id", JsonPrimitive(id))
            put("name", JsonPrimitive(name))
            put("criteria", com.tribetails.auntieos.web.screens.communicate.criteriaToJson(criteria))
        }
        return when (val r = platformInvokeCallable("saveAudienceSegment", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.parseToJsonElement(r.value).jsonObject["id"]?.jsonPrimitive?.contentOrNull.orEmpty())
            }.getOrElse { WriteResult.Err(it.message ?: "segment save decode failed") }
        }
    }

    suspend fun deleteAudienceSegment(id: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("id", JsonPrimitive(id)) }
        return when (val r = platformInvokeCallable("deleteAudienceSegment", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /** #1610: how many households a broadcast audience reaches, before the send. Writes nothing. */
    suspend fun previewBroadcastAudience(
        segmentId: String?,
        criteria: com.tribetails.auntieos.web.screens.communicate.BroadcastCriteria?,
    ): WriteResult<com.tribetails.auntieos.web.screens.communicate.BroadcastAudiencePreview> {
        val payload = buildJsonObject {
            if (!segmentId.isNullOrBlank()) put("segmentId", JsonPrimitive(segmentId))
            if (criteria != null) put("criteria", com.tribetails.auntieos.web.screens.communicate.criteriaToJson(criteria))
        }
        return when (val r = platformInvokeCallable("previewBroadcastAudience", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeBroadcastAudiencePreview(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "audience count decode failed") }
        }
    }

    suspend fun broadcastMessage(
        segmentId: String?,
        criteria: com.tribetails.auntieos.web.screens.communicate.BroadcastCriteria?,
        channels: List<com.tribetails.auntieos.web.screens.communicate.BroadcastChannel>,
        subject: String?,
        body: String,
        idempotencyKey: String? = null,
        /** #2725: the writing voices this broadcast teaches. Null or empty leaves it out (Auntie). */
        trainsVoices: List<String>? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.communicate.BroadcastResult> {
        val payload = buildJsonObject {
            if (!segmentId.isNullOrBlank()) put("segmentId", JsonPrimitive(segmentId))
            if (criteria != null) put("criteria", com.tribetails.auntieos.web.screens.communicate.criteriaToJson(criteria))
            put("channels", buildJsonArray { channels.distinct().forEach { add(JsonPrimitive(it.wire)) } })
            if (!subject.isNullOrBlank()) put("subject", JsonPrimitive(subject))
            put("body", JsonPrimitive(body))
            // #814: becomes the `broadcasts/{id}` document id the server claims
            // before it sends, so an operator pressing Send again lands on the
            // broadcast the first press may already have sent. No automatic
            // retry here: this console cannot tell a dropped request from a
            // refusal (see SendIdempotency.kt).
            if (!idempotencyKey.isNullOrBlank()) put("idempotencyKey", JsonPrimitive(idempotencyKey))
            if (!trainsVoices.isNullOrEmpty()) {
                put("trainsVoices", buildJsonArray { trainsVoices.distinct().forEach { add(JsonPrimitive(it)) } })
            }
        }
        return when (val r = platformInvokeCallable("broadcastMessage", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                // #2066: Recent reloads without a press on Reload.
                RecentSendsSignal.announce()
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeBroadcastResult(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "broadcast decode failed") }
        }
    }

    /**
     * #867 re-review: broadcasts the signed-in admin started that the server is still
     * sending, newest first, within [com.tribetails.auntieos.web.screens.communicate.RUNNING_BROADCAST_WINDOW_MS].
     * The Broadcast form uses the newest to put its draft and key back.
     */
    @OptIn(kotlin.time.ExperimentalTime::class)
    suspend fun runningBroadcasts(
        nowMs: Long = kotlin.time.Clock.System.now().toEpochMilliseconds(),
    ): WriteResult<List<com.tribetails.auntieos.web.screens.communicate.RunningBroadcast>> =
        when (val r = platformBroadcastRowsForCurrentAdmin()) {
            is WriteResult.Err -> r
            is WriteResult.Ok -> WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeRunningBroadcasts(r.value, nowMs))
        }

    /**
     * #14 (2026-06-08): invite an existing kinfolk to the kinfolk portal. Admin
     * callable (MyTribe functions/src/admin/inviteKinfolkToPortal). Resolves the
     * kinfolk's email, ensures the family envelope, and emails a PRIMARY claim
     * invite. Returns a status: sent / already_active / no_email. Fail-loud on err.
     */
    suspend fun inviteKinfolkToPortal(kinfolkId: String): WriteResult<InvitePortalResult> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("inviteKinfolkToPortal", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.decodeFromString(InvitePortalResult.serializer(), r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "invite decode failed") }
        }
    }

    /**
     * Stage 2 step 7 (Inbox conversations / Message Auntie 16.4): two-way
     * kinfolk<->auntie threads, all via admin-gated callables (MyTribe
     * functions/src/admin/conversations.ts). listConversations -> thread list;
     * getConversationThread -> one thread's messages (clears admin unread);
     * replyToConversation -> auntie reply; markConversationRead -> clear unread.
     * Fail-loud: errors surface verbatim via WriteResult.Err.
     */
    suspend fun listConversations(): WriteResult<List<com.tribetails.auntieos.web.screens.inbox.ConversationSummary>> {
        return when (val r = platformInvokeCallable("listConversations", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.inbox.decodeConversations(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "conversations decode failed") }
        }
    }

    suspend fun getConversationThread(kinfolkId: String): WriteResult<List<com.tribetails.auntieos.web.screens.inbox.ThreadMessage>> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("getConversationThread", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.inbox.decodeThread(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "thread decode failed") }
        }
    }

    /** #1888: whether this household's primary is already on the portal, from `listMembers`. */
    suspend fun householdHasActivePrimary(kinfolkId: String): WriteResult<Boolean> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("listMembers", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.directory.decodeHasActivePrimary(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "members decode failed") }
        }
    }

    /**
     * #1878: the newest message of the household's thread, or null for no thread.
     * Read-only: [getConversationThread] marks the thread read, and choosing a
     * recipient on Communicate is not opening it.
     */
    suspend fun latestThreadMessage(kinfolkId: String): WriteResult<com.tribetails.auntieos.web.screens.communicate.LatestThreadMessage?> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("getLatestConversationMessage", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.communicate.decodeLatestThreadMessage(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "latest message decode failed") }
        }
    }

    /** [trainsVoices] (#2932): the writing voices this reply teaches; null leaves it to the server (Auntie). */
    suspend fun replyToConversation(kinfolkId: String, body: String, trainsVoices: List<String>? = null): WriteResult<String> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId))
            put("body", JsonPrimitive(body))
            if (trainsVoices != null) put("trainsVoices", JsonArray(trainsVoices.map { JsonPrimitive(it) }))
        }
        return when (val r = platformInvokeCallable("replyToConversation", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.parseToJsonElement(r.value).jsonObject["messageId"]?.jsonPrimitive?.contentOrNull.orEmpty())
            }.getOrElse { WriteResult.Err(it.message ?: "reply decode failed") }
        }
    }

    suspend fun markConversationRead(kinfolkId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("markConversationRead", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /** #1611: puts one thread back in the unread pile (admin flag only; read receipts stay). */
    suspend fun markConversationUnread(kinfolkId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("markConversationUnread", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #1573: the audio behind a voicemail or call recording. Twilio's stored link
     * needs the account's credentials, so the admin-gated `getRecordingAudio`
     * callable fetches it server-side and returns the bytes (or a plain https
     * link when the stored one is not a Twilio recording). Fail-loud: the
     * server's reason surfaces verbatim via [WriteResult.Err].
     */
    suspend fun getRecordingAudio(kind: String, id: String): WriteResult<com.tribetails.auntieos.web.screens.inbox.RecordingAudio> {
        val payload = buildJsonObject {
            put("kind", JsonPrimitive(kind))
            put("id", JsonPrimitive(id))
        }
        return when (val r = platformInvokeCallable("getRecordingAudio", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.inbox.decodeRecordingAudio(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "recording decode failed") }
        }
    }
    /**
     * Stage 3 / 16.2: generates a downloadable PDF of an invoice via the
     * admin-gated generateInvoicePdf callable (MyTribe renders with pdf-lib,
     * stores to Cloud Storage, returns a download-token URL). Returns the URL
     * the caller opens (launchUri on web/desktop). Fail-loud on error.
     */
    suspend fun generateInvoicePdf(invoiceId: String): WriteResult<String> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("generateInvoicePdf", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val url = callableJson.parseToJsonElement(r.value).jsonObject["pdfUrl"]?.jsonPrimitive?.contentOrNull.orEmpty()
                if (url.isBlank()) WriteResult.Err("invoice PDF: server returned no URL")
                else WriteResult.Ok(url)
            }.getOrElse { WriteResult.Err(it.message ?: "invoice PDF decode failed") }
        }
    }

    // ---- Profile reads (single-doc per kinfolk / kin) ----
    fun dossierStream(kinfolkId: String): Flow<FirestoreResult<Dossier?>>  = platformDossierStream(kinfolkId)
    fun kin411Stream(kinId: String):       Flow<FirestoreResult<Kin411?>>   = platformKin411Stream(kinId)

    // ---- Profile writes (kinfolk + kin CRUD) ----
    /**
     * #890: through the `createKinfolk` callable, not a direct add, so the server can
     * hand back the household this operator created in the last 10 minutes with the
     * same phone or email ([KinfolkCreated.duplicateOf]) instead of making a second
     * one. The body is [kinfolkWriteJson], so it still carries no Emergency Contact key.
     */
    suspend fun createKinfolk(
        k: Kinfolk,
        ignoreDuplicateOf: String? = null,
        emergencyContactPhones: List<String> = emptyList(),
    ): WriteResult<KinfolkCreated> {
        val payload = buildJsonObject {
            put("kinfolk", callableJson.parseToJsonElement(kinfolkWriteJson(k)))
            // #907 review item 1(a): the household this operator just Discarded.
            ignoreDuplicateOf?.trim()?.takeIf { it.isNotEmpty() }?.let { put("ignoreDuplicateOf", it) }
            // #2237: the Emergency Contact phones the Add form saves next, checked by the
            // server with the contact save's own rule before anything is created.
            emergencyContactPhones.map { it.trim() }.filter { it.isNotEmpty() }.takeIf { it.isNotEmpty() }?.let { phones ->
                put("emergencyContactPhones", JsonArray(phones.map { JsonPrimitive(it) }))
            }
        }
        return when (val r = platformInvokeCallable("createKinfolk", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val o = callableJson.parseToJsonElement(r.value).jsonObject
                val id = (o["kinfolkId"] as? JsonPrimitive)?.takeIf { it.isString }?.content?.takeIf { it.isNotBlank() }
                    ?: error("createKinfolk returned no household id")
                val duplicateOf = (o["duplicateOf"] as? JsonPrimitive)?.takeIf { it.isString }?.content
                WriteResult.Ok(KinfolkCreated(id, duplicateOf))
            }.getOrElse { WriteResult.Err(it.message ?: "createKinfolk decode failed") }
        }
    }
    /**
     * #829 review: sends ONLY the fields [edited] changed relative to [loaded]
     * (the record the caller read), as a merge write; `formValues` per key, plus
     * the #2155 `updatedAt` stamp ([withKinfolkUpdatedAt]). Ok(true) when a write
     * was sent, Ok(false) when nothing changed and nothing (no stamp) was written.
     */
    suspend fun updateKinfolk(loaded: Kinfolk, edited: Kinfolk): WriteResult<Boolean> {
        if (edited._id.isBlank()) return WriteResult.Err("updateKinfolk requires a kinfolk id")
        val changes = kinfolkChanges(loaded, edited)
        if (changes.isEmpty()) return WriteResult.Ok(false)
        return when (val r = platformUpdateKinfolkFields(edited._id, withKinfolkUpdatedAt(changes, kinfolkUpdatedAtNow()))) {
            is WriteResult.Ok  -> WriteResult.Ok(true)
            is WriteResult.Err -> WriteResult.Err(r.message)
        }
    }
    /**
     * #2161: Archive (`archived = true`) or restore a Kinfolk household through
     * the owner-only `setKinfolkArchived` callable, the one path admin web and
     * Android use too. The server writes `status` and the archive fields and the
     * ARCHIVE_KINFOLK / RESTORE_KINFOLK Activity Log line, so this client writes
     * no line of its own. The rules refuse a direct change to those fields. A
     * refusal comes back as [KINFOLK_ARCHIVE_OWNER_ONLY].
     *
     * #1958: Ok carries the status the household now holds, which on a restore
     * is the one it held before the archive ([restoredKinfolkStatusFrom]).
     */
    suspend fun setKinfolkArchived(id: String, archived: Boolean, reason: String = ""): WriteResult<String> {
        if (id.isBlank()) return WriteResult.Err("setKinfolkArchived requires a kinfolk id")
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(id.trim()))
            put("archived", JsonPrimitive(archived))
            if (archived) put("reason", JsonPrimitive(reason.trim()))
        }
        return when (val r = platformInvokeCallable("setKinfolkArchived", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(kinfolkArchiveRefusalText(r.message))
            is WriteResult.Ok  -> WriteResult.Ok(if (archived) "archived" else restoredKinfolkStatusFrom(r.value))
        }
    }
    /** #2234: [reason] is the optional reason typed in the archive confirm. */
    suspend fun archiveKinfolk(id: String, reason: String = ""):  WriteResult<Unit> = when (val r = setKinfolkArchived(id, archived = true, reason = reason)) {
        is WriteResult.Ok  -> WriteResult.Ok(Unit)
        is WriteResult.Err -> r
    }
    /** #1958: Ok carries the status the household came back as. */
    suspend fun restoreKinfolk(id: String):  WriteResult<String> = setKinfolkArchived(id, archived = false)
    suspend fun createKin(k: Kin):           WriteResult<String> =
        platformCreateKin(k.copy(kinfolkId = enforceWriteKinfolkId(testMode, k.kinfolkId)))
    /**
     * #895: sends ONLY the fields [edited] changed relative to [loaded] (the record
     * the caller read), as a merge write; `formValues` per key. The same shape as
     * [updateKinfolk]: Ok(true) when a write was sent, Ok(false) when nothing
     * changed and nothing was written. Every desktop kin update (edit form, tags,
     * photo) goes through here, so none of them can rewrite a field it did not touch.
     */
    suspend fun updateKin(loaded: Kin, edited: Kin): WriteResult<Boolean> {
        if (edited._id.isBlank()) return WriteResult.Err("updateKin requires a kin id")
        val changes = kinChanges(loaded, edited)
        if (changes.isEmpty()) return WriteResult.Ok(false)
        return when (val r = platformUpdateKinFields(edited._id, changes)) {
            is WriteResult.Ok  -> WriteResult.Ok(true)
            is WriteResult.Err -> WriteResult.Err(r.message)
        }
    }
    /**
     * #1501: Archive (`archived = true`) or restore a Kin through the owner-only
     * `setKinArchived` callable, which writes the flat `kin/{id}` doc and the
     * household's family copy in one transaction (admin web and Android call
     * the same one). The old direct write of `status` on the flat doc alone left
     * the Kin on the household's roster and wrote no audit entry. An Auntie gets
     * the server's refusal as the Err message.
     */
    suspend fun setKinArchived(id: String, archived: Boolean): WriteResult<Unit> {
        if (id.isBlank()) return WriteResult.Err("setKinArchived requires a kin id")
        val payload = buildJsonObject {
            put("kinId", JsonPrimitive(id.trim()))
            put("archived", JsonPrimitive(archived))
        }
        return when (val r = platformInvokeCallable("setKinArchived", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #994: the one write behind every diffed update in this client that has no
     * collection-specific guard. [changes] come from [modelChanges] against the
     * record the caller loaded. Empty means Ok(false) and no request at all.
     */
    private suspend fun updateChangedFields(collection: String, id: String, changes: List<FieldChange>): WriteResult<Boolean> {
        if (id.isBlank()) return WriteResult.Err("update of $collection requires a document id")
        if (changes.isEmpty()) return WriteResult.Ok(false)
        return when (val r = platformUpdateFields(collection, id, changes)) {
            is WriteResult.Ok  -> WriteResult.Ok(true)
            is WriteResult.Err -> WriteResult.Err(r.message)
        }
    }

    // ---- Tag assignment writes (kin + kinfolk) ----
    // Ports updateKinTags / updateKinfolkTags from the React admin
    // (api/directoryWrite.ts:237-255). Semantics kept identical: a whole-list
    // replace of tag NAMES, so clearing the last tag genuinely empties the field.
    //
    // TRANSPORT: React patches only `{ tags, updatedAt }`. The kin path merges
    // only `tags` and the household path `tags` plus its `updatedAt` stamp
    // (#829 review, #895, #2155), so a concurrent change to any other
    // field survives a tag save. Fail-loud: a rejected write propagates to the
    // caller as WriteResult.Err.
    //
    // #1271: the list is ALWAYS sent, never diffed. These used to go through
    // updateKin/updateKinfolk, which compare against the record the screen
    // loaded. The tags panel saves on every add and remove while that record
    // can still be the one first read, so "add X, then remove X" diffed []
    // against [] and wrote nothing: the removal was dropped, X stayed on the
    // pet, and the panel showed it gone.

    /** Replaces a pet's tag NAME list. Writes `tags` whatever [kin] held when it was read. */
    suspend fun updateKinTags(kin: Kin, tags: List<String>): WriteResult<Unit> {
        require(kin._id.isNotBlank()) { "updateKinTags requires a kin id" }
        return platformUpdateKinFields(kin._id, listOf(tagsChange(tags)))
    }

    /** Replaces a household's tag NAME list. Writes `tags` whatever [kinfolk] held when it was read, plus the `updatedAt` stamp (#2155). */
    suspend fun updateKinfolkTags(kinfolk: Kinfolk, tags: List<String>): WriteResult<Unit> {
        require(kinfolk._id.isNotBlank()) { "updateKinfolkTags requires a kinfolk id" }
        return platformUpdateKinfolkFields(kinfolk._id, withKinfolkUpdatedAt(listOf(tagsChange(tags)), kinfolkUpdatedAtNow()))
    }

    private fun tagsChange(tags: List<String>): FieldChange =
        FieldChange(listOf("tags"), JsonArray(tags.map { JsonPrimitive(it) }))

    /**
     * Patches a single Kin Care session document with the given string-valued
     * fields. Used by the Auntie Time row buttons to flip status + drop the
     * matching lifecycle timestamp in one round-trip.
     *
     * Pass empty-string to *clear* a field (e.g. on Undo Arrived).
     */
    suspend fun patchKinCare(id: String, patch: Map<String, String>): WriteResult<Unit> =
        platformPatchKinCare(id, patch)

    /** Marks a voicemail as replied and stamps reply metadata for Inbox follow-up actions. */
    suspend fun markVoicemailReplied(
        voicemailId: String,
        repliedAtIso: String,
        replyLogId: String,
    ): WriteResult<Unit> = platformMarkVoicemailReplied(voicemailId, repliedAtIso, replyLogId)

    /**
     * Transitions a voicemail from `unread` to `read`.
     *
     * NOT a no-op if called on an already replied/dismissed voicemail - this
     * is a bare PATCH, it does not read current state first. The UI only ever
     * calls it from `statusHint == "unread"` (auto-mark-on-open in
     * `InboxScreen`), and the Firestore rule on `voicemails/{id}` refuses the
     * write outright if the doc is already `replied` (issue #581), but this
     * function itself asserts neither.
     */
    suspend fun markVoicemailRead(voicemailId: String): WriteResult<Unit> =
        platformMarkVoicemailRead(voicemailId)

    /**
     * Marks a voicemail DISMISSED: it never needed an answer from anyone.
     *
     * `dismissed` has been a documented value of `VoicemailLog.replyStatus`
     * since launch and no client could write it, so the only way to clear a
     * robocall off the operator's waiting count was to call it `read`. Parity
     * with the React admin's `markVoicemail({ status: 'dismissed' })` and the
     * Android admin's `AuntieRepository.markVoicemailDismissed`; all three
     * write the same three keys with the same blank `repliedAt`, because
     * dismissing is not replying.
     *
     * Like `markVoicemailRead` above, this is a bare PATCH with no
     * precondition read: `InboxScreen` only offers the Dismiss button while
     * `canDismissVoicemail(entry.statusHint)` is true, and the Firestore rule
     * on `voicemails/{id}` refuses the write outright if the doc is already
     * `replied` (issue #581) regardless of what this function is asked to do.
     */
    suspend fun markVoicemailDismissed(voicemailId: String): WriteResult<Unit> =
        platformMarkVoicemailDismissed(voicemailId)

    // ---- KinTale templates + reports ----
    fun templatesStream(): Flow<FirestoreResult<List<KinTaleTemplate>>> = platformTemplatesStream()

    /**
     * Best-fit active template for the given service type. Falls back to the
     * `isDefault` template, then to the built-in [DefaultKinTaleTemplate].
     * Streamed so the composer reacts to template edits made from another tab.
     */
    fun activeTemplateForService(serviceType: String): Flow<KinTaleTemplate> =
        kotlinx.coroutines.flow.flow {
            emit(DefaultKinTaleTemplate.template)
            templatesStream().collect { res ->
                if (res !is FirestoreResult.Data) return@collect
                emit(pickActiveTemplate(res.value, serviceType))
            }
        }

    /**
     * A new KinTale records who made it: the signed-in uid as `authorId`, as
     * admin web and Android stamp theirs. The rules take only the caller's own
     * uid (or none) there, and Ask Auntie's voice reads it (#2867).
     */
    suspend fun createKinTaleReport(report: KinCareReport): WriteResult<String> {
        val uid = platformAuthStateStream().firstOrNull()?.uid.orEmpty()
        return platformCreateKinTaleReport(
            stampKinTaleAuthor(report, uid).copy(kinfolkId = enforceWriteKinfolkId(testMode, report.kinfolkId)),
        )
    }

    /**
     * #994: sends ONLY the fields [edited] changed relative to [loaded] (the report
     * the caller read or last wrote), as a masked merge. `formValues` and
     * `fieldResponses` are diffed per key. Ok(true) when a write was sent,
     * Ok(false) when nothing changed and nothing was written.
     */
    suspend fun updateKinTaleReport(loaded: KinCareReport, edited: KinCareReport): WriteResult<Boolean> =
        updateChangedFields("kin_care_reports", edited._id, modelChanges(KinCareReport.serializer(), loaded, edited, perKeyMaps = KIN_CARE_REPORT_PER_KEY_MAPS))

    /**
     * The send, through the `sendKinTaleReport` callable (#2058). Operator ruling
     * 2026-11-12, "stamp at send": the server marks the report SENT, takes the
     * tale's own copy of its care tasks from the template, and records the send
     * on the visit (`reportIds` arrayUnion, `sentReportCount` increment,
     * `autoCompleteEligible`, `kinTaleDue: false`) in ONE transaction. This used
     * to be a `:commit` from the console (NOTE-52 / W15); a copy taken by a later
     * write could miss a template deleted in between. The server reads the visit
     * off the report and stamps the send time itself; [sessionId] is only checked.
     */
    suspend fun markKinTaleReportSent(
        reportId: String,
        sessionId: String,
        sentVia: String,
        deliveryReceiptId: String,
        /** #2932: the writing voices this KinTale teaches; null leaves it to the server (Auntie). */
        trainsVoices: List<String>? = null,
    ): WriteResult<Unit> {
        if (reportId.isBlank()) return WriteResult.Err("Couldn't send: this KinTale has not been saved.")
        if (sessionId.isBlank()) return WriteResult.Err("Couldn't send: this KinTale is not linked to a visit.")
        val payload = buildJsonObject {
            put("reportId", reportId)
            put("sentVia", sentVia)
            put("deliveryReceiptId", deliveryReceiptId)
            if (trainsVoices != null) put("trainsVoices", JsonArray(trainsVoices.map { JsonPrimitive(it) }))
        }
        return when (
            val r = platformInvokeCallable("sendKinTaleReport", callableJson.encodeToString(JsonObject.serializer(), payload))
        ) {
            is WriteResult.Ok -> WriteResult.Ok(Unit)
            is WriteResult.Err -> r
        }
    }
    /**
     * Triage action: link an orphan KinCareReport to a specific kinfolk. Stamps
     * `kinfolkId` + `kinfolkName` on the report doc, flips `triageStatus` to
     * "assigned", and writes an `activity_log` entry for audit. The whole thing
     * happens in one Firestore batch so it can't half-commit.
     */
    suspend fun assignKinfolkToOrphanReport(
        reportId: String,
        kinfolkId: String,
        kinfolkName: String,
    ): WriteResult<Unit> = platformAssignKinfolkToOrphan(reportId, kinfolkId, kinfolkName)

    /**
     * Triage action: mark an orphan KinCareReport as a duplicate of an existing
     * non-orphan report. Sets `triageStatus="duplicate"` + records the master
     * report id in `duplicateOfReportId`. Audit entry written via `activity_log`.
     */
    suspend fun markOrphanReportAsDuplicate(
        reportId: String,
        duplicateOfReportId: String,
    ): WriteResult<Unit> = platformMarkOrphanReportAsDuplicate(reportId, duplicateOfReportId)

    /**
     * Triage action: archive an orphan KinCareReport as bad migration data.
     * Sets `triageStatus="archived_bad_data"` + stores the operator-supplied
     * reason in `archiveReason`. Audit entry written via `activity_log`.
     */
    suspend fun archiveOrphanReportAsBadData(
        reportId: String,
        reason: String,
    ): WriteResult<Unit> = platformArchiveOrphanReportAsBadData(reportId, reason)

    /**
     * #1631: delete one unsent KinTale report draft through the
     * `deleteKinTaleReportDraft` callable, which refuses a SENT row, a row with
     * a `sentAt` and an untriaged orphan (the `purgeOldDrafts` conditions) and
     * audits the delete. Owner only.
     */
    suspend fun deleteKinTaleReportDraft(reportId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("reportId", JsonPrimitive(reportId.trim())) }
        return when (val r = platformInvokeCallable("deleteKinTaleReportDraft", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    fun reportForSessionStream(sessionId: String): Flow<FirestoreResult<KinCareReport?>> =
        kotlinx.coroutines.flow.flow {
            reportsForSessionStream(sessionId).collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(res.value.firstOrNull()))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }
    /** #1804: all of a visit's reports, sent tales newest first, then drafts ([orderVisitReports]). */
    fun reportsForSessionStream(sessionId: String): Flow<FirestoreResult<List<KinCareReport>>> =
        kotlinx.coroutines.flow.flow {
            reportsStream().collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(orderVisitReports(res.value, sessionId)))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }
    /**
     * Live single session for [sessionId], derived off [sessionsStream] (same
     * pattern as [reportForSessionStream]). Carries the persisted [GpsSummary] so
     * the SENT KinTale report + composer can render the real route/stats. Emits
     * null when no such session exists yet.
     */
    fun sessionForIdStream(sessionId: String): Flow<FirestoreResult<KinCareSession?>> =
        kotlinx.coroutines.flow.flow {
            sessionsStream().collect { res ->
                when (res) {
                    is FirestoreResult.Data -> emit(FirestoreResult.Data(res.value.firstOrNull { it._id == sessionId }))
                    is FirestoreResult.Error -> emit(FirestoreResult.Error(res.message))
                    FirestoreResult.Loading -> emit(FirestoreResult.Loading)
                }
            }
        }

    /**
     * Create when [edited] has no id yet, else write only what changed relative
     * to [loaded] (#994). Answers the report id either way.
     */
    suspend fun saveReport(loaded: KinCareReport, edited: KinCareReport): WriteResult<String> =
        if (edited._id.isBlank()) createKinTaleReport(edited)
        else updateKinTaleReport(loaded, edited).let { r ->
            when (r) {
                is WriteResult.Ok  -> WriteResult.Ok(edited._id)
                is WriteResult.Err -> WriteResult.Err(r.message)
            }
        }

    /**
     * Send a SENT KinTale: dispatch the `report_sent` lifecycle notification via
     * the catalog-driven `dispatchVisitNotification` callable, then stamp the
     * report SENT with the first returned dispatchId as the delivery receipt
     * (sentVia="catalog"), mirroring the Android path (KinTaleReportViewModel +
     * VisitNotifier). This replaces the old [platformSendReport] which wrote an
     * empty receipt on web and was a hard stub on desktop.
     *
     * Fail-loud: a dispatch error (e.g. blank kinfolkId / sourceBookingId, or a
     * kinfolk with no linked login; the server routes the notice on
     * kinfolk/{id}.uid, #1802) returns [WriteResult.Err] and the report is NOT flipped to SENT,
     * so the auntie can retry. A successful dispatch with zero channels
     * (suppressed) still sends, with a blank receipt the Delivery panel honestly
     * omits, never a faked id.
     */
    suspend fun sendReport(
        report: KinCareReport,
        session: KinCareSession,
        trainsVoices: List<String>? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNotice?> {
        require(report._id.isNotBlank()) { "sendReport requires a saved report (non-blank id)" }
        val familyId = session.kinfolkId
        if (familyId.isBlank()) {
            return WriteResult.Err("Cannot send: session has no kinfolk to route the KinTale to.")
        }

        // NOTE-53: prefer the server's envelope IDs (batchId + visitId) when both are
        // present and non-blank. The server callable (dispatchVisitNotification) accepts
        // EITHER the preferred form OR the legacy bookingId. Mirrors the Android
        // VisitNotifier batchId/visitId vs sourceBookingId selection logic exactly.
        val batchId = session.kinCareBatchId?.takeIf { it.isNotBlank() }
        val visitId = session.kinCareVisitId?.takeIf { it.isNotBlank() }
        val legacyBookingId = session.sourceBookingId.takeIf { it.isNotBlank() }
        val useEnvelopeIds = batchId != null && visitId != null

        if (!useEnvelopeIds && legacyBookingId == null) {
            return WriteResult.Err("Cannot send: session is not booking-originated, so the KinTale can't be routed.")
        }

        val payload = buildJsonObject {
            put("familyId", familyId)
            if (useEnvelopeIds) {
                put("batchId", batchId!!)
                put("visitId", visitId!!)
            } else {
                put("bookingId", legacyBookingId!!)
            }
            put("event", "report_sent")
            // #832: the server names the notification by the report, so a second
            // KinTale for one visit reaches the household and a retry does not.
            put("reportId", report._id)
        }
        var notice: com.tribetails.auntieos.web.screens.HouseholdNotice? = null
        val dispatchId = when (
            val r = platformInvokeCallable(
                "dispatchVisitNotification",
                callableJson.encodeToString(JsonObject.serializer(), payload),
            )
        ) {
            is WriteResult.Ok -> {
                // #1816: what the household was told, from the dispatch itself.
                notice = noticeIn(r.value, "notice")
                firstDispatchId(r.value)
            }
            is WriteResult.Err -> return WriteResult.Err("Couldn't send: ${r.message}")
        }

        return when (
            val marked = markKinTaleReportSent(
                reportId = report._id,
                sessionId = session._id,
                sentVia = "catalog",
                deliveryReceiptId = dispatchId,
                trainsVoices = trainsVoices,
            )
        ) {
            is WriteResult.Ok -> WriteResult.Ok(notice)
            is WriteResult.Err -> marked
        }
    }

    /** #1816: the `notice` object in a callable body, or null when it carries none (an older server). */
    private fun noticeIn(dataJson: String, field: String): com.tribetails.auntieos.web.screens.HouseholdNotice? =
        runCatchingCancellable {
            (callableJson.parseToJsonElement(dataJson) as? JsonObject)?.get(field)
                ?.let { com.tribetails.auntieos.web.screens.householdNoticeOf(it) }
        }.getOrNull()

    /**
     * #1816, #1838, #2027, #1841: who an admin action's household notice will
     * reach, and how, from the dispatcher's own dry run
     * (`previewVisitNotification` with a key). [sessionId] (a cancel or a
     * move) runs that visit's checks too. Err when the call fails or a server
     * from before the key answers without channels: the confirm then says
     * nothing about the household.
     */
    suspend fun previewHouseholdNotice(
        familyId: String,
        key: String,
        sessionId: String? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNoticePreview.Ready> {
        if (familyId.isBlank()) return WriteResult.Err("No household to ask about.")
        val payload = buildJsonObject {
            put("familyId", JsonPrimitive(familyId))
            put("key", JsonPrimitive(key))
            sessionId?.takeIf { it.isNotBlank() }?.let { put("sessionId", JsonPrimitive(it)) }
        }
        return when (val r = platformInvokeCallable("previewVisitNotification", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> runCatchingCancellable {
                val obj = callableJson.parseToJsonElement(r.value) as? JsonObject
                obj?.let { com.tribetails.auntieos.web.screens.householdPreviewOf(it) }
            }.getOrNull()?.let { WriteResult.Ok(it) } ?: WriteResult.Err("No answer for this notice.")
        }
    }

    /**
     * #2316: whether [familyId] has a MyTribe account, for a Text confirm and
     * preview. Asks `previewVisitNotification` with no key, whose
     * `household_has_no_portal_account` is exactly the null
     * `resolveKinfolkUid` that makes `sendGeneratedDraft` text the whole
     * message; it is checked before the notices switch, so any other answer
     * means they have one. Err when the call fails or carries no answer.
     */
    suspend fun previewHouseholdTextAccount(
        familyId: String,
    ): WriteResult<com.tribetails.auntieos.web.screens.communicate.HouseholdTextAccount> {
        if (familyId.isBlank()) return WriteResult.Err("No household to ask about.")
        val payload = buildJsonObject { put("familyId", JsonPrimitive(familyId)) }
        return when (val r = platformInvokeCallable("previewVisitNotification", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> runCatchingCancellable {
                val obj = callableJson.parseToJsonElement(r.value) as? JsonObject
                obj?.takeIf { (it["willNotify"] as? JsonPrimitive)?.booleanOrNull != null }?.let {
                    com.tribetails.auntieos.web.screens.communicate.householdTextAccountOfReason(
                        (it["reason"] as? JsonPrimitive)?.contentOrNull,
                    )
                }
            }.getOrNull()?.let { WriteResult.Ok(it) } ?: WriteResult.Err("No answer about this household.")
        }
    }
    /**
     * #1816: what the household was told about a KinTale the compose screen
     * sent by a direct write (`sentVia: "pending"`). The server's trigger is
     * the only thing that knows; it records the outcome at
     * `visit_step_notices/kintale__{reportId}`. Polls for up to [waitMs]; null
     * when no record lands in time, which the toast says as "still checking".
     */
    suspend fun kinTaleSendNotice(
        reportId: String,
        waitMs: Long = 12_000L,
        pollMs: Long = 1_500L,
        read: suspend (String) -> JsonObject? = { platformVisitStepNoticeDoc(it) },
    ): com.tribetails.auntieos.web.screens.HouseholdNotice? {
        var waited = 0L
        while (true) {
            val doc = runCatchingCancellable { read("kintale__$reportId") }.getOrNull()
            if (doc != null) {
                return com.tribetails.auntieos.web.screens.householdNoticeOf(doc["notice"])
                    ?: com.tribetails.auntieos.web.screens.HouseholdNotice(
                        told = (doc["notified"] as? JsonPrimitive)?.booleanOrNull == true,
                        reason = (doc["reason"] as? JsonPrimitive)?.contentOrNull,
                        name = null,
                        channels = emptyList(),
                    )
            }
            if (waited >= waitMs) return null
            kotlinx.coroutines.delay(pollMs)
            waited += pollMs
        }
    }

    /**
     * #2037: what the household was told about one clock step (`on_my_way`,
     * `arrived`, `departed`), as the SERVER recorded it, in the shape the
     * dispatch used to answer (`dispatchIds`, `suppressed`, `reason`), so
     * [com.tribetails.auntieos.web.screens.sessions.visitNotifyOutcomeOf]
     * reads it unchanged.
     *
     * THIS CLIENT NO LONGER TELLS THE HOUSEHOLD. It used to call
     * `dispatchVisitNotification` after its patch (#1840), and a console
     * closed in between lost the notice. The server now sends it from the
     * committed write (`functions/src/triggers/onKinCareSessionLifecycle.ts`)
     * and records the outcome at `visit_step_notices/{id}`. This polls that
     * record for up to [waitMs]; with none by then it answers `notice_pending`,
     * which the toast says as "still checking", never as "not told".
     *
     * [eventAtMs] is the stamp the patch just wrote: with the session id and
     * the notice it names the record, as [visitStepNoticeId] builds it.
     */
    suspend fun visitClockNoticeRecord(
        session: KinCareSession,
        event: String,
        eventAtMs: Long?,
        waitMs: Long = VISIT_NOTICE_WAIT_MS,
        pollMs: Long = 1_500L,
        read: suspend (String) -> JsonObject? = { platformVisitStepNoticeDoc(it) },
    ): WriteResult<String> {
        fun answer(notified: Boolean, reason: String?): WriteResult<String> = WriteResult.Ok(
            callableJson.encodeToString(
                JsonObject.serializer(),
                buildJsonObject {
                    put("dispatchIds", JsonArray(emptyList()))
                    put("suppressed", !notified)
                    if (reason != null) put("reason", reason)
                },
            ),
        )
        if (eventAtMs == null) return answer(false, "notice_pending")
        val id = visitStepNoticeId(session._id, event, eventAtMs)
        var waited = 0L
        while (true) {
            val doc = runCatchingCancellable { read(id) }.getOrNull()
            if (doc != null) {
                val notified = (doc["notified"] as? JsonPrimitive)?.booleanOrNull == true
                val reason = (doc["reason"] as? JsonPrimitive)?.contentOrNull?.takeIf { it.isNotBlank() }
                return answer(notified, if (notified) null else reason ?: "not_sent")
            }
            if (waited >= waitMs) return answer(false, "notice_pending")
            kotlinx.coroutines.delay(pollMs)
            waited += pollMs
        }
    }

    /**
     * Parse the first dispatchId out of a `dispatchVisitNotification` callable
     * response (`{ ok, dispatchIds, suppressed }`). Returns "" when suppressed
     * (no channels) or on a malformed body, which the receipt row then omits
     * rather than faking.
     */
    private fun firstDispatchId(dataJson: String): String = runCatchingCancellable {
        callableJson.parseToJsonElement(dataJson)
            .let { it as? JsonObject ?: return@runCatchingCancellable "" }["dispatchIds"]
            ?.let { it as? JsonArray }
            ?.firstOrNull()
            ?.let { (it as? JsonPrimitive)?.contentOrNull }
            .orEmpty()
    }.getOrDefault("")

    // ---- Media (Cloudinary upload + Firestore metadata) ----

    /**
     * Open the platform file picker, upload selected files to Cloudinary under
     * the visit upload preset, write a [MediaFile] doc per file to Firestore,
     * and return the saved records (with Firestore-assigned `_id`s).
     *
     * Cancelled picker → [WriteResult.Ok] with an empty list.
     */
    suspend fun pickAndUploadKinTaleMedia(
        sessionId: String,
        remainingSlots: Int,
    ): WriteResult<List<MediaFile>> =
        platformPickAndUploadKinTaleMedia(sessionId, remainingSlots)

    /** Stream of media files attached to a given Kin Care session. */
    fun mediaForSessionStream(sessionId: String): Flow<FirestoreResult<List<MediaFile>>> =
        platformMediaForSessionStream(sessionId)

    /**
     * Removes one KinTale attachment. Same server-bound route as [deleteMedia];
     * see its header for why this cannot be a client write.
     */
    suspend fun deleteKinTaleMedia(mediaFileId: String, entityId: String = ""): WriteResult<Unit> =
        deleteMedia(mediaFileId, entityId)

    fun mediaStream(entityId: String, entityType: String): Flow<FirestoreResult<List<MediaFile>>> =
        platformMediaStream(entityId, entityType)

    suspend fun uploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String): WriteResult<MediaFile> =
        platformUploadMedia(entityId, entityType, bytes, mimeType)

    /**
     * Run-4 #4b: pick and upload UP TO [max] files for general / business / gallery
     * media (the single [uploadMedia] above kept a max of 1, so selecting several
     * images saved one). Returns every saved record. Mirrors the multi-file KinTale
     * path; desktop JVM is the same mobile-only stub as the single path.
     */
    suspend fun pickAndUploadMedia(
        entityId: String,
        entityType: String,
        max: Int = 10,
        // #1588: the household of a "kin" upload, stamped as `kinfolkId` so Tag kin
        // scopes to it. Blank for every other target.
        kinfolkId: String = "",
    ): WriteResult<List<MediaFile>> =
        platformPickAndUploadMedia(entityId, entityType, max, kinfolkId)

    /**
     * ISSUE #577: server-bound delete, through the `deleteMediaFile` callable,
     * the destructive twin of [setMediaProfilePhoto].
     *
     * WHAT THIS USED TO DO, and why it was wrong twice over. The desktop actual
     * was `patchFields("media_files", id, {"deleted": true})`, a client UPDATE
     * that set a soft-delete flag NOTHING in this repo reads. So a delete on the
     * desktop admin reported success, left the row in `media_files`, and left
     * the tile on screen; the operator's only recourse was to press it again.
     * Had it been the raw document delete the other clients once did, it would
     * have been worse rather than better: `setMediaProfilePhoto` stamps
     * `kinfolk`/`kin.profilePictureUrl` (or `users.photoUrl`) with THIS doc's
     * own `storageUrl`, so dropping the row alone leaves a profile rendering a
     * photo the gallery has forgotten, with no screen left in the app able to
     * clear that field again.
     *
     * The callable owns both writes in one atomic batch, clears the entity's
     * photo field ONLY when it still points at this file, promotes no
     * replacement, and writes the `MEDIA_FILE_DELETED` audit entry a client
     * delete never could, which matters most here, because the deleted row is
     * otherwise the only record that the file existed. React
     * (`api/mediaWrite.ts`) and Android (`AuntieRepository.deleteMediaFile`)
     * have taken this route since #397 S2; this was the last client that did
     * not, and `firestore.rules` now denies `delete` on `media_files` outright.
     *
     * [entityId] is the OPTIONAL scope cross-check, and must come off the media
     * ROW, never a route segment: `#/media/household/{id}`'s type segment is
     * `household` while the stored `entityType` is `KINFOLK`. Sent only when
     * non-blank (the server's own `min(1)` would refuse a padded blank), so an
     * unscoped caller simply omits it and the doc's own entity is the truth.
     *
     * The Cloudinary asset itself deliberately survives; see the callable's
     * header for why.
     */
    suspend fun deleteMedia(mediaId: String, entityId: String = ""): WriteResult<Unit> {
        val id = mediaId.trim()
        if (id.isBlank()) return WriteResult.Err("deleteMedia requires a non-blank media id")
        val scope = entityId.trim()
        val payload = buildJsonObject {
            put("mediaFileId", JsonPrimitive(id))
            if (scope.isNotBlank()) put("entityId", JsonPrimitive(scope))
        }
        return when (val r = platformInvokeCallable("deleteMediaFile", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #13 Gallery: stream of ALL business media (every entity), newest-relevant.
     * Test-admin sandbox: scoped to the test kinfolk's media (a where-query the rules
     * allow), mirroring [allKinStream]; the operator gets the full collection.
     */
    fun allMediaStream(): Flow<FirestoreResult<List<MediaFile>>> {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformMediaForKinfolkStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformAllMediaStream()
    }

    /** #13 Gallery: set the kin tagged in a media file (rules gate to isAuntie/testOwns). */
    suspend fun updateMediaTags(mediaId: String, taggedKinIds: List<String>): WriteResult<Unit> =
        platformUpdateMediaTags(mediaId, taggedKinIds)

    // ---- Payments ----
    fun paymentsStream(): Flow<FirestoreResult<List<Payment>>> {
        val scope = kinfolkScopeFilter(testMode)
        return if (scope != null) platformPaymentsForKinfolkStream(scope).scopeKinfolk(testMode) { it.kinfolkId }
        else platformPaymentsStream()
    }
    /**
     * #881: NO LONGER CALLED BY THE INVOICE RECORD PAYMENT DIALOG, which goes
     * through [recordInvoicePayment] and the `recordPayment` callable instead.
     * Kept, not deleted: payment code is never removed (operator ruling). The
     * `AuntieDataSource.recordPayment` adapters still point here, but no screen
     * in this console calls them, so as of #881 nothing reaches this direct
     * write. Orphaned, and named as orphaned in the #881 PR.
     *
     * #825. Note what this is NOT: it does not go through the `recordPayment`
     * admin callable. This console writes the `payments` row directly over REST
     * (`allow create/update: if isAuntie()` covers it), and always has -- so it
     * has never done the callable's balance increment, invoice apply, audit
     * entry or confirmation email either. That gap predates this change and is
     * out of its scope; what is in scope is that the direct write used an auto
     * id, which made every re-press a second payment row.
     *
     * [idempotencyKey] closes that: the key becomes the document id, which is
     * #644's rule ("the row the write was going to make IS the idempotency
     * record") applied to a write that has no server half to hold it. It is the
     * same `pay_<millis>_<suffix>` shape the callable's guard accepts, so a row
     * written from here is indistinguishable from one the callable wrote.
     *
     * Honest about the mechanism: the keyed write is an UPSERT, not a
     * create-once claim. A re-press with an unchanged payment rewrites the same
     * row with the same values, which is what the operator needs; it does not
     * refuse the second attempt the way the server's transaction does. Two
     * presses still cannot become two payments, which is the money question.
     *
     * Null key keeps the pre-#825 auto-id write untouched, for any caller that
     * has not adopted one.
     */
    suspend fun recordPayment(payment: Payment, idempotencyKey: String? = null): WriteResult<String> =
        platformRecordPayment(
            payment.copy(kinfolkId = enforceWriteKinfolkId(testMode, payment.kinfolkId)),
            idempotencyKey,
        )

    /**
     * #881: records a payment against an invoice through the `recordPayment`
     * admin callable, with an `apply` for that invoice. The server applies the
     * money, moves any leftover into the account balance when auto-apply is on,
     * writes the audit entry and sends the confirmation when it is ticked, all
     * for this one call. See [InvoicePaymentEntry] for why it is one call.
     *
     * A refusal (draft, quote, cancelled or settled invoice, an apply larger
     * than the payment, a tip larger than the payment) comes back as
     * [WriteResult.Err] with the server's message verbatim.
     */
    suspend fun recordInvoicePayment(
        entry: InvoicePaymentEntry,
        idempotencyKey: String? = null,
    ): WriteResult<RecordPaymentOutcome> {
        val scopedKinfolkId = enforceWriteKinfolkId(testMode, entry.payment.kinfolkId)
        val payload = recordPaymentPayload(entry, scopedKinfolkId, idempotencyKey)
        return when (val r = platformInvokeCallable("recordPayment", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            // #2315: an answer that cannot be read is not "the payment was not
            // recorded". The call went through, and the decoder's own text is
            // shown nowhere.
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeRecordPaymentOutcome(r.value)) }
                .getOrElse { WriteResult.Err(PAYMENT_ANSWER_UNREADABLE_MESSAGE) }
        }
    }

    /**
     * Q6: gives a household account credit through the `giveAccountCredit`
     * callable. The server writes the credit, the new balance and the audit entry
     * in one go; [idempotencyKey] makes a retry of the same submission safe.
     */
    suspend fun giveAccountCredit(
        entry: GiveCreditEntry,
        idempotencyKey: String,
    ): WriteResult<GiveCreditOutcome> {
        val scopedKinfolkId = enforceWriteKinfolkId(testMode, entry.kinfolkId)
        val payload = giveAccountCreditPayload(entry, scopedKinfolkId, idempotencyKey)
        return when (val r = platformInvokeCallable("giveAccountCredit", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeGiveCreditOutcome(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * #1872: applies an amount of the household's account credit to one open
     * invoice through the `applyAccountCredit` callable, the only path that
     * spends credit (operator ruling 2026-11-11: never automatically). The
     * server writes the payment, both balances, the credit history entry and
     * the Activity Log line in one transaction; [idempotencyKey] makes a retry
     * of the same submission land on the first. A refusal comes back as
     * [WriteResult.Err] with the server's message verbatim.
     *
     * The request names the invoice only. A sandbox test admin is held to their
     * own test tribe by the server, which reads the household off the invoice.
     */
    suspend fun applyAccountCredit(
        entry: ApplyCreditEntry,
        idempotencyKey: String,
    ): WriteResult<ApplyCreditOutcome> {
        val payload = applyAccountCreditPayload(entry, idempotencyKey)
        return when (val r = platformInvokeCallable("applyAccountCredit", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeApplyCreditOutcome(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** Q6: the household's credit history, through `getAccountCreditHistory`. */
    suspend fun getAccountCreditHistory(kinfolkId: String): WriteResult<AccountCreditHistory> {
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(kinfolkId)) }
        return when (val r = platformInvokeCallable("getAccountCreditHistory", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeAccountCreditHistory(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * #2333: the invoice's payments, through `getInvoiceLedger`, in cents the
     * server resolved. See [InvoiceLedgerPayments] for why the console stopped
     * reading the root `payments` collection for this.
     */
    suspend fun getInvoiceLedgerPayments(invoiceId: String): WriteResult<InvoiceLedgerPayments> {
        val payload = invoiceLedgerPayload(invoiceId)
        return when (val r = platformInvokeCallable("getInvoiceLedger", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeInvoiceLedgerPayments(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** #1003: the household's card payments waiting on a decision, through `listUnappliedPayments`. */
    suspend fun listUnappliedPayments(kinfolkId: String): WriteResult<UnappliedPaymentsList> {
        val payload = listUnappliedPaymentsPayload(kinfolkId)
        return when (val r = platformInvokeCallable("listUnappliedPayments", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeUnappliedPaymentsList(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * #1003: records what one flagged payment becomes, through
     * `resolveUnappliedPayment`. [idempotencyKey] makes a retry of the same
     * decision land on the first attempt.
     */
    suspend fun resolveUnappliedPayment(
        decision: UnappliedDecision,
        idempotencyKey: String,
    ): WriteResult<UnappliedDecisionOutcome> {
        val payload = resolveUnappliedPaymentPayload(decision, idempotencyKey)
        return when (val r = platformInvokeCallable("resolveUnappliedPayment", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeUnappliedDecisionOutcome(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    // ---- Booking time slots (availability + Google-busy blocks) ----
    /**
     * Live stream of `booking_time_slots`. The Schedule grid filters this to the
     * BLOCKED slots (`isAvailable == false`) and draws them as read-only "Busy"
     * overlays. Populated server-side by `syncGoogleCalendarBusyEvents`.
     */
    fun bookingTimeSlotsStream(): Flow<FirestoreResult<List<BookingTimeSlot>>> = platformBookingTimeSlotsStream()

    // ---- Invoices ----
    /**
     * Slice 2: server-mints a new invoice via the createInvoice callable (audit
     * BILLING_INVOICE_CREATED + invoice.new notify). Returns the new server id.
     * Routes through platformInvokeCallable so it works on both wasmJs and jvm.
     */
    suspend fun createInvoice(
        invoice: Invoice,
        /**
         * #825: becomes the `invoices/{id}` document id the server writes inside
         * its transaction, so a second press lands on the invoice the first press
         * may already have created. It also stops a replay spending a second
         * value from `counters/invoiceNumber`: the number is drawn inside that
         * same transaction, and a consumed sequence value cannot be given back.
         *
         * Optional, and absent rather than null when the caller has none -- the
         * callable's zod guard refuses an explicit null, and an unkeyed create is
         * meant to behave exactly as it did before #825.
         */
        idempotencyKey: String? = null,
        /**
         * #1178: the structured terms code, the itemized lines and the
         * whole-invoice discount, as web and Android send them. All three are
         * omitted from the payload when null; see [createInvoicePayload].
         */
        termsCode: String? = null,
        lineItems: List<InvoiceLineItem>? = null,
        invoiceDiscountCents: Long? = null,
    ): WriteResult<CreatedInvoice> {
        // Test admin: force the scoped kinfolkId so the create passes the rule.
        val scopedKinfolkId = enforceWriteKinfolkId(testMode, invoice.kinfolkId)
        val payload = createInvoicePayload(
            invoice,
            familyId = scopedKinfolkId,
            termsCode = termsCode,
            lineItems = lineItems,
            invoiceDiscountCents = invoiceDiscountCents,
            idempotencyKey = idempotencyKey,
        )
        return when (val r = platformInvokeCallable("createInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            // #1511: the id and whether the household's notice reached them in the app only.
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeCreatedInvoice(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * #1174: edits an invoice's number, dates, terms, line items and discount
     * through the `updateInvoice` callable, the one the web editor calls.
     *
     * [patch] is the request's `patch` object as built by
     * `screens.invoices.invoiceEditPatchOf`: only the fields the form controls
     * and the operator changed. The server recomputes every money figure, so no
     * total goes on the wire. Fail-loud: the server's refusal (money locked by a
     * recorded payment, an accepted quote, a discount larger than its line) is
     * returned verbatim.
     */
    suspend fun updateInvoice(invoiceId: String, patch: JsonObject): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("invoiceId", JsonPrimitive(invoiceId))
            put("patch", patch)
        }
        return when (val r = platformInvokeCallable("updateInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #2088: the quote becomes a DRAFT INVOICE that keeps its number, lines and
     * visits; the household hears about the bill when it is sent. Fail-loud:
     * the server's refusal (accepted, archived, not a quote, a line's visit
     * billed elsewhere, named by its day) is the message.
     */
    suspend fun convertQuoteToInvoice(invoiceId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("convertQuoteToInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #2088: the quote is withdrawn (cancelled), the household no longer sees
     * it, and its visits go back on the not-yet-invoiced list. Answers how many
     * visits went back.
     */
    suspend fun withdrawQuote(invoiceId: String): WriteResult<Int> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("withdrawQuote", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeReleasedCount(r.value))
        }
    }

    /**
     * #2090: writes off what is left on an open invoice (owner only; the server
     * refuses an Auntie). [amountCents] is the balance the confirm showed; a
     * balance that moved since is refused in a sentence naming the new figure.
     * Answers the cents written off. A refusal is returned verbatim.
     */
    suspend fun writeOffInvoice(invoiceId: String, amountCents: Long): WriteResult<Long> {
        val payload = writeOffInvoicePayload(invoiceId, amountCents)
        return when (val r = platformInvokeCallable("writeOffInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeWrittenOffCents(r.value))
        }
    }

    /**
     * #2380: Try again on the payment-links line (`retryInvoiceCheckoutClose`,
     * the callable admin web and Android call). Moves no money: it asks Stripe
     * again to expire the links it refused before. Answers how many are still
     * open. A refusal is returned verbatim.
     */
    suspend fun retryInvoiceCheckoutClose(invoiceId: String): WriteResult<Int> {
        if (invoiceId.isBlank()) return WriteResult.Err("retryInvoiceCheckoutClose requires an invoice id")
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId.trim())) }
        return when (val r = platformInvokeCallable("retryInvoiceCheckoutClose", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeRetryCheckoutFailedCount(r.value))
        }
    }
    /**
     * #2168: restores an archived invoice (`unarchiveInvoice`), the one way back
     * from read-only. Answers the server's `notice`, its sentence about visits a
     * restored draft could not take back ('' when every visit came back, or from
     * a server too old to send one). A refusal is returned verbatim.
     */
    suspend fun unarchiveInvoice(invoiceId: String): WriteResult<String> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("unarchiveInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeUnarchiveNotice(r.value))
        }
    }

    /**
     * Slice 2: marks an invoice receipted (generateReceipt callable + invoice.receipt notify).
     *
     * #1511: answers whether the receipt notice reached the household in the app
     * only (see [SendAck]). A body that does not parse is still an Ok with the
     * plain reading: the receipt was issued, and only the flag is unknown.
     */
    suspend fun generateReceipt(invoiceId: String): WriteResult<SendAck> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("generateReceipt", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(runCatchingCancellable { decodeSendAck(r.value) }.getOrElse { SendAck() })
        }
    }

    /**
     * Stage 2 tail: on-demand resend of an invoice reminder for ONE invoice via
     * the sendInvoiceReminder admin callable (reuses the cron's per-invoice
     * dispatch path; stamps reminderNotifiedAtMs for idempotency). Fail-loud:
     * the server message (already-paid, not-found, etc.) is surfaced verbatim.
     *
     * #832: returns what the server DECIDED. A reminder inside the server's
     * window comes back `sent = false` with the time of the one that already
     * went out; that is an Ok, not an Err, because the household has been
     * reminded. See [decodeReminderOutcome] for the pre-#832 response rule.
     */
    /**
     * #1609: who a reminder ("reminder") or a draft send ("reviewSend") will
     * reach, and by which channel, read before the operator confirms it.
     */
    suspend fun previewInvoiceNotice(invoiceId: String, action: String): WriteResult<InvoiceNoticePreview> {
        val payload = buildJsonObject {
            put("invoiceId", JsonPrimitive(invoiceId))
            put("action", JsonPrimitive(action))
        }
        return when (val r = platformInvokeCallable("previewInvoiceNotice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeInvoiceNoticePreview(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    suspend fun sendInvoiceReminder(
        invoiceId: String,
        nowMs: Long = reminderNowMs(),
    ): WriteResult<ReminderOutcome> {
        val payload = buildJsonObject { put("invoiceId", JsonPrimitive(invoiceId)) }
        return when (val r = platformInvokeCallable("sendInvoiceReminder", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeReminderOutcome(r.value, nowMs)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 tail: transition a DRAFT invoice to sent via postInvoiceEvent.
     *
     * #906: postInvoiceEvent no longer merges an arbitrary payload. It accepts
     * exactly `{ status: "sent" }` — the payload this method has always sent —
     * and DELEGATES it to the server's dedicated `reviewAndSendDraftInvoice`
     * handler, so the wire call is unchanged while the server now applies a
     * draft precondition, a sendability check (total, household, invoice
     * number), the state stamp, the BILLING_DRAFT_INVOICE_SENT audit entry and
     * `invoice.new` in place of `invoice.updated`. Money and lifecycle keys
     * (`total`, `amountDue`, any other `status`, the `paymentAppliedNotice*`
     * stamps) are refused with a message naming markInvoicePaid /
     * recordPayment / updateInvoice, and every refusal surfaces verbatim.
     */
    /**
     * #1567: one invoice's send marks, read from the server, for [checkedSend].
     * Null when the read fails or the invoice is gone; the caller says it cannot
     * tell rather than guessing either way.
     */
    suspend fun invoiceSendMarks(invoiceId: String): SendMarks? =
        runCatchingCancellable { platformInvoiceDocPlain(invoiceId)?.let { sendMarksOf(it) } }.getOrNull()
    /**
     * #1871: one invoice read from the server right after an edit, so the sheet
     * holds the saved figures before it says "Invoice updated.". The invoices
     * stream polls, so without this the old quantity and total stayed up for up
     * to a poll. Null when the read fails or the invoice is gone.
     */
    suspend fun invoiceFromServer(invoiceId: String): Invoice? =
        runCatchingCancellable { platformInvoiceDoc(invoiceId) }.getOrNull()
    suspend fun reviewAndSendDraftInvoice(invoiceId: String, familyId: String): WriteResult<SendAck> {
        val scopedFamilyId = enforceWriteKinfolkId(testMode, familyId)
        val payload = buildJsonObject {
            put("familyId", JsonPrimitive(scopedFamilyId))
            put("invoiceId", JsonPrimitive(invoiceId))
            put("payload", buildJsonObject {
                put("status", JsonPrimitive("sent"))
            })
        }
        return when (val r = platformInvokeCallable("postInvoiceEvent", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            // #1511: the delegate's `appOnly`, carried through postInvoiceEvent; see [generateReceipt].
            is WriteResult.Ok -> WriteResult.Ok(runCatchingCancellable { decodeSendAck(r.value) }.getOrElse { SendAck() })
        }
    }

    /**
     * Stage 2 tail: apply ONE booking transition (APPROVE/REJECT/CANCEL) to many
     * individual visit ids at once via the batchUpdateBookings admin callable.
     * Returns the updated count + per-id failures. Fail-loud: per-id failures are
     * surfaced in [BatchBookingResult.failed] so callers can show updated/failed.
     */
    suspend fun batchUpdateBookings(ids: List<String>, action: String): WriteResult<BatchBookingResult> {
        val payload = buildJsonObject {
            put("ids", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } })
            put("action", JsonPrimitive(action))
        }
        return when (val r = platformInvokeCallable("batchUpdateBookings", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeBatchBookingResult(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 tail: mark MANY notifications read at once via the
     * bulkMarkNotificationsRead callable. Returns the number actually marked
     * (ids not owned/missing are skipped server-side).
     */
    suspend fun bulkMarkNotificationsRead(ids: List<String>): WriteResult<Int> {
        val payload = buildJsonObject {
            put("ids", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } })
        }
        return when (val r = platformInvokeCallable("bulkMarkNotificationsRead", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(
                    callableJson.parseToJsonElement(r.value).jsonObject["marked"]?.jsonPrimitive?.intOrNull ?: 0
                )
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 Step 4: mark ONE notification read via the markNotificationRead
     * callable (stamps readAt server-side, recipient/admin guarded). Server arg
     * key is `notificationId`. Fail-loud: server message surfaced verbatim.
     */
    suspend fun markNotificationRead(notificationId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("notificationId", JsonPrimitive(notificationId)) }
        return when (val r = platformInvokeCallable("markNotificationRead", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * Stage 2 Step 4: clear ONE notification's read markers via the
     * markNotificationUnread callable (inverse of markNotificationRead).
     */
    suspend fun markNotificationUnread(notificationId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("notificationId", JsonPrimitive(notificationId)) }
        return when (val r = platformInvokeCallable("markNotificationUnread", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * Stage 2 Step 4: archive ONE notification out of the active inbox via the
     * archiveNotification callable (stamps archivedAt server-side). Returns the
     * number archived (0 when skipped: not owned / missing). Server arg key is
     * `id`.
     */
    suspend fun archiveNotification(notificationId: String): WriteResult<Int> {
        val payload = buildJsonObject { put("id", JsonPrimitive(notificationId)) }
        return when (val r = platformInvokeCallable("archiveNotification", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeArchivedCount(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 Step 4: archive MANY notifications at once via the
     * bulkArchiveNotifications callable. Returns the number actually archived
     * (ids not owned/missing are skipped server-side).
     */
    suspend fun bulkArchiveNotifications(ids: List<String>): WriteResult<Int> {
        val payload = buildJsonObject {
            put("ids", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } })
        }
        return when (val r = platformInvokeCallable("bulkArchiveNotifications", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeArchivedCount(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 Step 4: mint a QUOTE via the createQuote admin callable. A quote is
     * an invoice forced into QUOTE status server-side (the caller-supplied status
     * is ignored). [sendToKinfolk] dispatches an issued-quote notification when
     * true. Mirrors createInvoice's payload exactly. Returns the new invoice id.
     */
    suspend fun createQuote(
        invoice: Invoice,
        sendToKinfolk: Boolean,
        /**
         * #825: as [createInvoice]'s, and drawn from the same invoice-number
         * sequence. One extra thing to know about a quote: [sendToKinfolk] is
         * part of the submission, not a modifier on it. A replay answers with
         * what the FIRST attempt did, and the first attempt is what decided
         * whether the household was notified -- so a caller that flips the
         * toggle must mint a new key, or the send it just asked for is skipped.
         */
        idempotencyKey: String? = null,
        /** #1178: as [createInvoice]'s. */
        termsCode: String? = null,
        lineItems: List<InvoiceLineItem>? = null,
        invoiceDiscountCents: Long? = null,
    ): WriteResult<CreatedInvoice> {
        val scopedKinfolkId = enforceWriteKinfolkId(testMode, invoice.kinfolkId)
        val payload = createQuotePayload(
            invoice,
            familyId = scopedKinfolkId,
            sendToKinfolk = sendToKinfolk,
            termsCode = termsCode,
            lineItems = lineItems,
            invoiceDiscountCents = invoiceDiscountCents,
            idempotencyKey = idempotencyKey,
        )
        return when (val r = platformInvokeCallable("createQuote", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            // #2087: code and details kept, so a quote saved but not sent is told apart.
            is WriteResult.Err -> r
            // #1511: the id and whether the household's copy reached them in the app only.
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeCreatedInvoice(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }
    /**
     * #1178: a household's completed visits that no invoice bills for yet, via
     * `listUninvoicedSessions`. Pass [from] and [to] only to narrow a result the
     * server said it truncated. Scoped for test mode as [createInvoice] is, so a
     * sandbox session cannot read a real household's work. A failure is an Err,
     * never an empty list: an empty list reads as "nothing outstanding".
     */
    suspend fun listUninvoicedSessions(
        kinfolkId: String,
        from: String? = null,
        to: String? = null,
    ): WriteResult<UninvoicedSessionsResult> {
        val payload = runCatchingCancellable {
            listUninvoicedSessionsPayload(enforceWriteKinfolkId(testMode, kinfolkId), from, to)
        }.getOrElse { return WriteResult.Err(it.message ?: "bad request") }
        return when (val r = platformInvokeCallable("listUninvoicedSessions", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeUninvoicedSessionsResult(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }
    /**
     * #1178: marks visits do not invoice, or puts them back, via
     * `setSessionDoNotInvoice`. A state on the visit, not a deletion. The server
     * refuses a visit an invoice already bills for, and refuses the whole batch.
     */
    suspend fun setSessionDoNotInvoice(
        sessionIds: List<String>,
        doNotInvoice: Boolean,
        reason: String = "",
    ): WriteResult<DoNotInvoiceResult> {
        val payload = runCatchingCancellable {
            setSessionDoNotInvoicePayload(sessionIds, doNotInvoice, reason)
        }.getOrElse { return WriteResult.Err(it.message ?: "bad request") }
        return when (val r = platformInvokeCallable("setSessionDoNotInvoice", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeDoNotInvoiceResult(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Stage 2 tail: the distinct set of template catalog keys currently in use,
     * via the read-only listCatalogKeys callable. Optional case-insensitive
     * substring filter.
     */
    suspend fun listCatalogKeys(filter: String? = null): WriteResult<List<String>> {
        val payload = buildJsonObject {
            if (!filter.isNullOrBlank()) put("filter", JsonPrimitive(filter))
        }
        return when (val r = platformInvokeCallable("listCatalogKeys", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeCatalogKeys(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    // ---- Business settings ----
    fun businessSettingsStream(): Flow<FirestoreResult<BusinessSettings>> = platformBusinessSettingsStream()

    /**
     * #1608: is "Verify arrival and departure" on, read the way the server reads
     * it? Off the raw document: only an explicit `true` counts, while
     * [BusinessSettings] defaults the field to `true` for the Settings editor.
     */
    suspend fun arrivalRuleRequired(): WriteResult<Boolean> = platformArrivalRuleRequired()
    suspend fun saveBusinessSettings(settings: BusinessSettings): WriteResult<Unit> = platformSaveBusinessSettings(settings)

    // ---- Tag vocabulary writes (#2204, #2205) ----
    // Tags change one named tag at a time, never as a list. A whole list sent
    // through `saveBusinessSettings` replaced the stored one, so a screen left
    // open lost a tag added elsewhere and brought a deleted one back. The server
    // now refuses a changed list there; these two callables are the way in.

    /**
     * Adds and recolours tags (`changeBusinessTags`): each change is applied to
     * the list AS STORED inside one transaction, all or none. A refusal is the
     * server's plain sentence ("A "VIP" tag already exists.", or "The tag list
     * changed since this screen opened ... Reload and try again."). Answers with
     * both lists as stored after the write.
     */
    suspend fun changeBusinessTags(changes: List<TagChange>): WriteResult<TagListsAfterChange> {
        if (changes.isEmpty()) return WriteResult.Err("Nothing to save.")
        val payload = changeBusinessTagsPayloadOf(changes)
        return when (val r = platformInvokeCallable(CHANGE_BUSINESS_TAGS_CALLABLE, payload)) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> decodeTagListsAfterChange(r.value)
                ?.let { WriteResult.Ok(it) }
                // The write may have landed: say so in plain words, never the function name.
                ?: WriteResult.Err(TAG_LISTS_NOT_RETURNED)
        }
    }

    /** Adds ONE name typed on a profile, default-coloured and with no emoji. */
    suspend fun addTagToVocabulary(scope: String, name: String): WriteResult<TagListsAfterChange> =
        changeBusinessTags(
            listOf(TagChange(TagChange.ADD, scope, normalizeTagName(name), DEFAULT_TAG_COLOR, "")),
        )

    /**
     * #713 on this console: deletes ONE tag everywhere (`removeBusinessTag`),
     * off the list and off every household (scope "household") or Kin ("pet")
     * carrying it. Answers with how many records it came off.
     */
    suspend fun removeBusinessTag(scope: String, name: String): WriteResult<Int> {
        val payload = buildJsonObject {
            put("scope", JsonPrimitive(scope))
            put("name", JsonPrimitive(name))
        }
        return when (val r = platformInvokeCallable(REMOVE_BUSINESS_TAG_CALLABLE, callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeRecordsTouched(r.value))
        }
    }

    /**
     * #1990: renames ONE tag on its list (colour and emoji kept) and on every
     * household or Kin carrying it (`renameBusinessTag`). [scope] is the wire
     * value ("household" or "pet"). A refusal (a name another tag has, an old
     * name no longer on the list) is the server's sentence; a failure partway is
     * finished by calling again.
     */
    suspend fun renameBusinessTag(scope: String, from: String, to: String): WriteResult<RenamedTag> {
        val payload = buildJsonObject {
            put("scope", JsonPrimitive(scope))
            put("from", JsonPrimitive(from))
            put("to", JsonPrimitive(to))
        }
        return when (val r = platformInvokeCallable(RENAME_BUSINESS_TAG_CALLABLE, callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(decodeRenamedTag(r.value, from, to))
        }
    }

    // ---- Booking writes ----
    fun bookingRequestsStream(): Flow<FirestoreResult<List<KinCareSession>>> {
        val scope = kinfolkScopeFilter(testMode)
        // Booking requests are flat kin_care_sessions where status == DRAFT. For a test
        // admin an unscoped status-only query is DENIED (rules require the kinfolkId
        // scope), which surfaced as a false "Couldn't load bookings" on Home and
        // "Couldn't load booking requests" on Bookings. Read this tribe's own sessions
        // (a permitted scoped query) and keep the DRAFTs client-side. Normal admin path
        // unchanged (server-side status filter over the whole collection).
        return if (scope != null)
            platformSessionsForKinfolkStream(scope).map { res ->
                when (res) {
                    is FirestoreResult.Data -> FirestoreResult.Data(res.value.filter { it.status == "DRAFT" })
                    else -> res
                }
            }
        else platformBookingRequestsStream()
    }
    // #1129: single-row Approve / Reject / Cancel go through the server, never a status PATCH. A row booked
    // from a kinCares visit uses batchUpdateBookings (busy and closed-day checks, the household's answer,
    // the Overnight start-time refusal). batchUpdateBookings does not resolve kin_care_sessions ids, so a
    // direct session (no visit id) uses transitionBookingStatus, the audited, transition-guarded callable.
    suspend fun approveBooking(bookingId: String, visitId: String? = null, override: ScheduleOverride? = null): WriteResult<Unit> =
        bookingTransition(bookingId, visitId, "APPROVE", override)
    suspend fun rejectBooking(bookingId: String, visitId: String? = null): WriteResult<Unit> =
        bookingTransition(bookingId, visitId, "REJECT")
    suspend fun cancelBooking(bookingId: String, visitId: String? = null): WriteResult<Unit> =
        when (val r = cancelBookingNotice(bookingId, visitId)) {
            is WriteResult.Ok -> WriteResult.Ok(Unit)
            is WriteResult.Err -> r
        }

    /**
     * #1838: [cancelBooking], answering with what the household was told, read
     * from the cancel's own result (`transitionBookingStatus.notice`, or the
     * visit's entry in `batchUpdateBookings.notices`). Null from a server older
     * than the field.
     */
    suspend fun cancelBookingNotice(
        bookingId: String,
        visitId: String? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNotice?> {
        if (visitId.isNullOrBlank()) {
            val payload = buildJsonObject {
                put("sessionId", JsonPrimitive(bookingId))
                put("action", JsonPrimitive("CANCEL"))
            }
            return when (val r = platformInvokeCallable("transitionBookingStatus", callableJson.encodeToString(JsonObject.serializer(), payload))) {
                is WriteResult.Err -> WriteResult.Err(r.message, r.code)
                is WriteResult.Ok -> WriteResult.Ok(noticeIn(r.value, "notice"))
            }
        }
        return when (val r = batchUpdateBookings(listOf(visitId), "CANCEL")) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> when (val one = singleBookingOutcome(r.value)) {
                is WriteResult.Err -> one
                is WriteResult.Ok -> WriteResult.Ok(r.value.notices[visitId])
            }
        }
    }

    /**
     * #1617: Mark Completed on one `kin_care_sessions` row, through
     * transitionBookingStatus. The rules refuse a client write of COMPLETED or
     * `completedAt`, so this callable is the only way a visit is completed, and
     * its refusal (the operator's arrival rule, an illegal transition) comes
     * back as the Err message.
     */
    suspend fun completeKinCare(sessionId: String, completedAt: String): WriteResult<Unit> =
        bookingTransition(sessionId, null, "COMPLETE", completedAt = completedAt)

    /**
     * #2250, operator ruling 2026-11-14: take back a wrong Departed tap, for a
     * few minutes after it, through `setVisitLifecycle`. The server puts the
     * visit back to Arrived (status, completion stamps and the household's
     * copy together) and tells the household nothing. The rules refuse this
     * move to every client, and the time limit is the server's; its refusal
     * comes back as the Err message, in plain words.
     */
    suspend fun undoDeparted(sessionId: String): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("sessionId", JsonPrimitive(sessionId))
            put("action", JsonPrimitive("UNDO_DEPARTED"))
        }
        return when (val r = platformInvokeCallable("setVisitLifecycle", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    private suspend fun bookingTransition(
        bookingId: String,
        visitId: String?,
        action: String,
        override: ScheduleOverride? = null,
        completedAt: String? = null,
    ): WriteResult<Unit> {
        if (visitId.isNullOrBlank()) {
            val payload = buildJsonObject {
                put("sessionId", JsonPrimitive(bookingId))
                put("action", JsonPrimitive(action))
                if (!completedAt.isNullOrBlank()) put("completedAt", JsonPrimitive(completedAt))
                // #1145: APPROVE checks the visit's window. The flag goes only when the operator chose it.
                when (override) {
                    ScheduleOverride.BUSY -> put("overrideBusyConflict", JsonPrimitive(true))
                    ScheduleOverride.VISIT -> put("overrideVisitConflict", JsonPrimitive(true))
                    null -> Unit
                }
            }
            return when (val r = platformInvokeCallable("transitionBookingStatus", callableJson.encodeToString(JsonObject.serializer(), payload))) {
                is WriteResult.Err -> WriteResult.Err(r.message, r.code)
                is WriteResult.Ok -> WriteResult.Ok(Unit)
            }
        }
        return when (val r = batchUpdateBookings(listOf(visitId), action)) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> singleBookingOutcome(r.value)
        }
    }
    suspend fun createBookingRequest(booking: KinCareSession): WriteResult<String> =
        platformCreateBookingRequest(booking.copy(kinfolkId = enforceWriteKinfolkId(testMode, booking.kinfolkId)))

    // ---- Care-ops session callables (1E §A.9) + series approve/cancel (1G) ----
    private val callableJson = Json { ignoreUnknownKeys = true; isLenient = true }

    /**
     * 1E §A.9: create a SCHEDULED kin_care_sessions doc (scheduleNewVisit). Returns the new id.
     *
     * #1574: [recordAsCompleted] writes down a visit whose window has already
     * ended, as COMPLETED; the server refuses it for a window that has not, and
     * refuses a past window without it. Sent only when true.
     */
    suspend fun createKinCareSession(
        kinfolkId: String,
        kinIds: List<String>,
        serviceType: String,
        startTime: String,
        endTime: String,
        serviceDurationMinutes: Int = 0,
        notes: String = "",
        recordAsCompleted: Boolean = false,
        /** #1841: send the household "KinCare booking confirmed". Sent only when true, never with [recordAsCompleted]. */
        notifyHousehold: Boolean = false,
    ): WriteResult<CreatedVisit> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(enforceWriteKinfolkId(testMode, kinfolkId)))
            put("kinIds", buildJsonArray { kinIds.forEach { add(JsonPrimitive(it)) } })
            put("serviceType", JsonPrimitive(serviceType))
            put("startTime", JsonPrimitive(startTime))
            put("endTime", JsonPrimitive(endTime))
            put("serviceDurationMinutes", JsonPrimitive(serviceDurationMinutes))
            put("notes", JsonPrimitive(notes))
            if (recordAsCompleted) put("recordAsCompleted", JsonPrimitive(true))
            if (notifyHousehold && !recordAsCompleted) put("notifyHousehold", JsonPrimitive(true))
        }
        return when (val r = platformInvokeCallable("createKinCareSession", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(
                    CreatedVisit(
                        sessionId = callableJson.parseToJsonElement(r.value).jsonObject["sessionId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        notice = noticeIn(r.value, "notice"),
                    ),
                )
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * #1822 / #1862: the Kin a visit for this household covers, as the server
     * will store them, and whether specific ones may be chosen
     * (`getHouseholdKinRoster`). Read-only. Err when the call fails or an older
     * server answers with no Kin list: the form then says the Kin could not be
     * loaded, and the visit still covers the whole home.
     */
    suspend fun getHouseholdKinRoster(kinfolkId: String): WriteResult<HouseholdKinRoster> {
        if (kinfolkId.isBlank()) return WriteResult.Err("No household to ask about.")
        val payload = buildJsonObject { put("kinfolkId", JsonPrimitive(enforceWriteKinfolkId(testMode, kinfolkId))) }
        return when (val r = platformInvokeCallable("getHouseholdKinRoster", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> householdKinRosterOf(r.value)?.let { WriteResult.Ok(it) }
                ?: WriteResult.Err("The Kin of this household could not be loaded.")
        }
    }

    /**
     * #2351: changes which Kin one visit covers, through `updateKinCareSession`
     * with `kinIds` alone. The server names them in the same write, keeps a
     * Kin already on the visit while it is still named, and does nothing with
     * the "Choose Kin for a visit" flag off. An empty [kinIds] means the whole
     * household.
     */
    suspend fun updateVisitKin(sessionId: String, kinIds: List<String>): WriteResult<Unit> {
        if (sessionId.isBlank()) return WriteResult.Err("No visit to change.")
        val payload = buildJsonObject {
            put("sessionId", JsonPrimitive(sessionId))
            put("kinIds", JsonArray(kinIds.map { JsonPrimitive(it) }))
        }
        return when (val r = platformInvokeCallable("updateKinCareSession", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #1822: how many of the household's upcoming visits do not carry this Kin
     * ([apply] false), or put the Kin on them ([apply] true), through
     * `addKinToUpcomingVisits`. Owner only; the server refuses an Auntie and
     * leaves every started or past visit as it is.
     */
    suspend fun addKinToUpcomingVisits(kinfolkId: String, kinId: String, apply: Boolean): WriteResult<AddKinToVisitsAnswer> {
        if (kinfolkId.isBlank() || kinId.isBlank()) return WriteResult.Err("No Kin to ask about.")
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(enforceWriteKinfolkId(testMode, kinfolkId)))
            put("kinId", JsonPrimitive(kinId.trim()))
            put("apply", JsonPrimitive(apply))
        }
        return when (val r = platformInvokeCallable("addKinToUpcomingVisits", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> addKinToVisitsAnswerOf(r.value)?.let { WriteResult.Ok(it) }
                ?: WriteResult.Err("The upcoming visits could not be checked.")
        }
    }

    /**
     * AO-25: admin multi-date / recurring booking REQUEST via the
     * createMultiDateBookingRequest callable. Writes the envelope model
     * (families/{kinfolkId}/bookings) as 'requested', the Incoming-requests queue,
     * so it flows through the same approve path as a kinfolk-submitted request.
     * [visits] carry per-visit epoch-ms start times (non-consecutive dates need no
     * special handling); a weekly recurrence is expanded to concrete visits by the
     * caller and flagged via [pattern] = "weekly" + [weeklyDays].
     */
    suspend fun createMultiDateBookingRequest(
        kinfolkId: String,
        visits: List<NewBookingVisitInput>,
        notes: String? = null,
        pattern: String = "individual",
        weeklyDays: List<Int>? = null,
        kinIds: List<String>? = null,
        /**
         * #1626: the office's private note (the form's "Admin internal notes").
         * Sent as `staffNotes`, which the server writes to each visit's
         * staff-only `internalNotes` thread. [notes] is the household-facing
         * note, stored on the envelope the portal shows them.
         */
        staffNotes: String? = null,
        /**
         * #644: the id this submission will be stored under, minted once by the
         * caller and reused by every attempt at it. Optional so an older caller
         * still compiles; the server then mints its own id and dedupes nothing,
         * which is the pre-#644 behaviour.
         *
         * This console does NOT retry automatically: its transport
         * (`JvmFirestoreRest.callable`) reports a failure as a message string
         * with no code, so it cannot tell a dropped request from a refusal, and
         * a retry it cannot classify would be a guess. The key still matters
         * here -- it is what makes the OPERATOR pressing Create again safe.
         */
        idempotencyKey: String? = null,
    ): WriteResult<MultiDateBookingResult> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(enforceWriteKinfolkId(testMode, kinfolkId)))
            idempotencyKey?.let { put("idempotencyKey", JsonPrimitive(it)) }
            put("pattern", JsonPrimitive(pattern))
            if (!notes.isNullOrBlank()) put("notes", JsonPrimitive(notes))
            if (!staffNotes.isNullOrBlank()) put("staffNotes", JsonPrimitive(staffNotes))
            weeklyDays?.let { days -> put("weeklyDays", buildJsonArray { days.forEach { add(JsonPrimitive(it)) } }) }
            kinIds?.let { ids -> put("kinIds", buildJsonArray { ids.forEach { add(JsonPrimitive(it)) } }) }
            put("visits", buildJsonArray {
                visits.forEach { v ->
                    add(buildJsonObject {
                        put("startTimeMs", JsonPrimitive(v.startTimeMs))
                        v.endTimeMs?.let { put("endTimeMs", JsonPrimitive(it)) }
                        if (!v.serviceId.isNullOrBlank()) put("serviceId", JsonPrimitive(v.serviceId))
                        put("serviceName", JsonPrimitive(v.serviceName))
                    })
                }
            })
        }
        return when (val r = platformInvokeCallable("createMultiDateBookingRequest", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val obj = callableJson.parseToJsonElement(r.value).jsonObject
                WriteResult.Ok(
                    MultiDateBookingResult(
                        batchId = obj["batchId"]?.jsonPrimitive?.contentOrNull.orEmpty(),
                        visitCount = obj["visitCount"]?.jsonPrimitive?.intOrNull ?: visits.size,
                        visitIds = (obj["visitIds"] as? JsonArray)?.mapNotNull { it.jsonPrimitive.contentOrNull }.orEmpty(),
                    ),
                )
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** 1E §A.9: reschedule an existing session (Schedule drag / Bookings reschedule). */
    suspend fun rescheduleBooking(
        sessionId: String,
        startTime: String,
        endTime: String,
        override: ScheduleOverride? = null,
    ): WriteResult<com.tribetails.auntieos.web.screens.HouseholdNotice?> {
        val payload = buildJsonObject {
            put("sessionId", JsonPrimitive(sessionId))
            put("startTime", JsonPrimitive(startTime))
            put("endTime", JsonPrimitive(endTime))
            // #1154: the flag goes only when the operator chose "Move anyway" after seeing the refusal.
            when (override) {
                ScheduleOverride.BUSY -> put("overrideBusyConflict", JsonPrimitive(true))
                ScheduleOverride.VISIT -> put("overrideVisitConflict", JsonPrimitive(true))
                null -> Unit
            }
        }
        return when (val r = platformInvokeCallable("rescheduleBooking", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            // #2027: what the household was told about the move. Null from an older server.
            is WriteResult.Ok -> WriteResult.Ok(noticeIn(r.value, "notice"))
        }
    }

    /**
     * Server-bound "Set as profile photo": flips MediaFile.isProfilePhoto on the
     * chosen doc, clears it on siblings of the same entity, and stamps the
     * owning entity's photo URL field, all in one atomic admin batch. Works on
     * wasmJs and jvm (platformInvokeCallable is actual on both).
     */
    suspend fun setMediaProfilePhoto(mediaFileId: String, entityType: String, entityId: String): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("mediaFileId", JsonPrimitive(mediaFileId))
            put("entityType", JsonPrimitive(entityType))
            put("entityId", JsonPrimitive(entityId))
        }
        return when (val r = platformInvokeCallable("setMediaProfilePhoto", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /** 1G: approve/cancel a whole booking series at once (parent envelope + all
     *  child visits). Returns the full [ManageSeriesResult] so the caller can fail
     *  loud on a partial failure (failedVisits > 0). A response missing the
     *  affectedVisits field is treated as an error, not a silent 0. */
    suspend fun manageBookingSeries(
        action: String,
        kinfolkId: String,
        batchId: String,
        note: String? = null,
        approval: SeriesApproval? = null,
    ): WriteResult<ManageSeriesResult> {
        val payload = manageBookingSeriesPayload(action, kinfolkId, batchId, note, approval)
        return when (val r = platformInvokeCallable("manageBookingSeries", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code, r.details)
            is WriteResult.Ok -> runCatchingCancellable {
                val obj = callableJson.parseToJsonElement(r.value).jsonObject
                val affected = obj["affectedVisits"]?.jsonPrimitive?.intOrNull
                    ?: return@runCatchingCancellable WriteResult.Err("manageBookingSeries: server response missing affectedVisits")
                WriteResult.Ok(
                    ManageSeriesResult(
                        affectedVisits = affected,
                        failedVisits = obj["failedVisits"]?.jsonPrimitive?.intOrNull ?: 0,
                        sessionsCreated = obj["sessionsCreated"]?.jsonPrimitive?.intOrNull ?: 0,
                        notice = com.tribetails.auntieos.web.screens.householdNoticeOf(obj["notice"]),
                        householdNotified = obj["householdNotified"]?.jsonPrimitive?.booleanOrNull,
                        newlyConfirmed = obj["newlyConfirmed"]?.jsonPrimitive?.intOrNull,
                    )
                )
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Slice 8: server-side Google Calendar busy import. Calls the
     * `syncGoogleCalendarBusyEvents` admin callable, which reads the shared
     * calendar via Application Default Credentials (no key ships in any client
     * bundle) and upserts each Busy interval into `booking_time_slots` as a
     * private BLOCKED slot. Returns the imported count on success. On the
     * not-shared / not-configured paths the raw server message (which NAMES the
     * sync service account) is surfaced verbatim via WriteResult.Err so the
     * operator sees exactly which account to share with.
     */
    suspend fun syncGoogleCalendarBusyEvents(lookAheadDays: Int = 30): WriteResult<Int> {
        val payload = buildJsonObject { put("lookAheadDays", JsonPrimitive(lookAheadDays)) }
        return when (val r = platformInvokeCallable("syncGoogleCalendarBusyEvents", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeImportedCount(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /**
     * Issue #397: the OAuth half of Google Calendar, which this Compose client had
     * no surface for at all. `syncGoogleCalendarBusyEvents` above is a
     * DIFFERENT feature — it READS availability as a service account and needs
     * no sign-in. These five WRITE our visits onto the operator's own calendar,
     * and writing needs the operator's consent, which is what the connect flow
     * collects.
     *
     * NO REFRESH TOKEN EVER REACHES THIS CLIENT. The connection document is
     * denied to every client by `firestore.rules`, and the callables answer
     * with a projection that has the token stripped. Nothing here should ever
     * grow a field for one.
     *
     * FAIL LOUD, no mapping: the server's own messages name the two secrets an
     * operator still owes, the exact `firebase functions:secrets:set` command,
     * and the redirect URI to register. A friendly "could not connect" here
     * would delete the only text that says what to do next.
     */
    suspend fun getGoogleCalendarConnection(): WriteResult<GoogleCalendarConnectionView> =
        callAndDecode("getGoogleCalendarConnection", "{}") { decodeGoogleCalendarConnection(it) }

    /**
     * Mints a one-time state nonce server-side and hands back the consent URL.
     * The URL is OPENED, never fetched: it is a page a human signs in on.
     */
    suspend fun startGoogleCalendarConnect(): WriteResult<String> =
        callAndDecode("startGoogleCalendarConnect", "{}") {
            callableJson.parseToJsonElement(it).jsonObject["authUrl"]?.jsonPrimitive?.contentOrNull.orEmpty()
        }

    suspend fun disconnectGoogleCalendar(): WriteResult<GoogleCalendarConnectionView> =
        callAndDecode("disconnectGoogleCalendar", "{}") { decodeGoogleCalendarConnection(it) }

    /**
     * Sends the next [lookAheadDays] of visits. NO CALENDAR ID IN THE REQUEST:
     * the target is the one the operator saved, so no client can aim a
     * household's visits somewhere else.
     */
    suspend fun pushVisitsToGoogleCalendar(lookAheadDays: Int = 30): WriteResult<Int> {
        val payload = buildJsonObject { put("lookAheadDays", JsonPrimitive(lookAheadDays)) }
        return callAndDecode(
            "pushVisitsToGoogleCalendar",
            callableJson.encodeToString(JsonObject.serializer(), payload),
        ) { callableJson.parseToJsonElement(it).jsonObject["pushed"]?.jsonPrimitive?.intOrNull ?: 0 }
    }

    /**
     * Brings ONE visit into line with the calendar: the retry for a visit the
     * automatic lifecycle sync could not write. No action in the request — the
     * server decides create/update/delete from the stored visit, which is also
     * what makes a second press safe.
     */
    suspend fun syncVisitToGoogleCalendar(sessionId: String): WriteResult<GoogleCalendarVisitSync> {
        val payload = buildJsonObject { put("sessionId", JsonPrimitive(sessionId)) }
        return callAndDecode(
            "syncVisitToGoogleCalendar",
            callableJson.encodeToString(JsonObject.serializer(), payload),
        ) { decodeGoogleCalendarVisitSync(it) }
    }

    /** Invoke + decode, with a decode failure reported as an error rather than as an empty success. */
    private suspend fun <T> callAndDecode(
        name: String,
        payloadJson: String,
        decode: (String) -> T,
    ): WriteResult<T> = when (val r = platformInvokeCallable(name, payloadJson)) {
        is WriteResult.Err -> WriteResult.Err(r.message)
        is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decode(r.value)) }
            .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
    }

    // ---- Booking-envelope ingestion + write-back (gated by mytribe.booking.envelope) ----
    /** Incoming per-visit KinCare requests (collectionGroup kinCares, status == 'requested'). */
    fun incomingKinCaresStream(): Flow<FirestoreResult<List<KinCareVisit>>> = platformIncomingKinCaresStream()

    /**
     * Patches the originating kinCare doc with staff status + identity. Additive to
     * the existing kin_care_sessions write; mirrors AuntieRepository.patchKinCareDoc.
     */
    suspend fun patchKinCareDoc(
        familyId: String,
        batchId: String,
        visitId: String,
        patch: Map<String, String>,
    ): WriteResult<Unit> = platformPatchKinCareDoc(familyId, batchId, visitId, patch)

    /**
     * Assigns (auntieUid set) or unassigns (auntieUid = null) an Auntie on one
     * KinCare visit via the admin assignAuntie callable. The backend resolves
     * the display name from staff/{uid} and the onBookingsWrite trigger owns
     * the assignment notifications, so this only sends ids.
     */
    suspend fun assignAuntie(
        kinfolkId: String,
        batchId: String,
        visitId: String,
        auntieUid: String?,
    ): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("kinfolkId", JsonPrimitive(kinfolkId))
            put("batchId", JsonPrimitive(batchId))
            put("visitId", JsonPrimitive(visitId))
            put("auntieUid", auntieUid?.let { JsonPrimitive(it) } ?: JsonNull)
        }
        return when (val r = platformInvokeCallable("assignAuntie", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /**
     * #2555 (operator ruling 2026-12-01): an older visit with no booking record
     * gets one on the owner's first Staffing or notes use, with the owner as
     * its Auntie, via the admin ensureVisitStaffingRecord callable. Answers the
     * record's ids; a visit that already has one writes nothing. A cancelled
     * visit or one not yet approved is refused in words.
     */
    suspend fun ensureVisitStaffingRecord(sessionId: String): WriteResult<StaffingRecordIds> {
        val payload = buildJsonObject { put("sessionId", JsonPrimitive(sessionId)) }
        return when (
            val r = platformInvokeCallable(
                "ensureVisitStaffingRecord",
                callableJson.encodeToString(JsonObject.serializer(), payload),
            )
        ) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> decodeStaffingRecordIds(r.value)?.let { WriteResult.Ok(it) }
                ?: WriteResult.Err("The visit's staffing record could not be read back.")
        }
    }

    /**
     * One-shot read of the assignment fields on
     * families/{kinfolkId}/bookings/{batchId}/kinCares/{visitId}. The flattened
     * kin_care_sessions copy does not carry assignment, so this is the only
     * client-side source of truth. Ok(null) when the visit doc is missing.
     */
    suspend fun kinCareAssignment(
        kinfolkId: String,
        batchId: String,
        visitId: String,
    ): WriteResult<KinCareAssignment?> = platformGetKinCareAssignment(kinfolkId, batchId, visitId)

    /**
     * The staff roster for the Assigned Auntie picker, via the admin-gated
     * listStaff callable (MyTribe functions/src/admin/listStaff.ts). The server
     * reads staff/{uid} docs and sorts by displayName, so the list renders in
     * a stable order as-is. Fail-loud: callable / decode errors surface via
     * [WriteResult.Err] so the picker shows a real reason, never a silent-empty
     * list.
     */
    suspend fun listStaff(): WriteResult<List<StaffMember>> =
        when (val r = platformInvokeCallable("listStaff", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok  -> runCatchingCancellable { WriteResult.Ok(decodeStaffList(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "staff decode failed") }
        }

    // ---- Training documents (Tribal Intel) ----
    fun trainingDocsStream(): Flow<FirestoreResult<List<TrainingDocument>>> = platformTrainingDocsStream()

    private fun attachmentsJson(attachments: List<TrainingDocAttachment>) = buildJsonArray {
        attachments.forEach { a ->
            add(buildJsonObject {
                put("storageUrl", JsonPrimitive(a.storageUrl))
                put("cloudinaryPublicId", JsonPrimitive(a.cloudinaryPublicId))
                put("fileType", JsonPrimitive(a.fileType))
                put("mimeType", JsonPrimitive(a.mimeType))
                put("fileName", JsonPrimitive(a.fileName))
            })
        }
    }

    private fun trainingDocPayload(
        title: String, content: String, notes: String, communicationType: String,
        targetType: String, targetKinfolkId: String, targetKinId: String?,
        attachments: List<TrainingDocAttachment>,
    ) = buildJsonObject {
        put("title", JsonPrimitive(title))
        put("content", JsonPrimitive(content))
        put("notes", JsonPrimitive(notes))
        put("communicationType", JsonPrimitive(communicationType))
        put("targetType", JsonPrimitive(targetType))
        put("targetKinfolkId", JsonPrimitive(targetKinfolkId))
        if (!targetKinId.isNullOrBlank()) put("targetKinId", JsonPrimitive(targetKinId))
        put("attachments", attachmentsJson(attachments))
    }

    /** Spec 23: create a Tribal Intel note via admin callable. Returns the new doc id. */
    suspend fun createTrainingDocument(
        title: String, content: String, notes: String = "", communicationType: String = "note",
        targetType: String, targetKinfolkId: String, targetKinId: String? = null,
        attachments: List<TrainingDocAttachment> = emptyList(),
    ): WriteResult<String> {
        val payload = trainingDocPayload(title, content, notes, communicationType, targetType, targetKinfolkId, targetKinId, attachments)
        return when (val r = platformInvokeCallable("createTrainingDocument", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.parseToJsonElement(r.value).jsonObject["docId"]?.jsonPrimitive?.contentOrNull.orEmpty())
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** Spec 23: edit a Tribal Intel note. Re-queues it for the next reconcile pass. */
    suspend fun updateTrainingDocument(
        docId: String, title: String, content: String, notes: String = "", communicationType: String = "note",
        targetType: String, targetKinfolkId: String, targetKinId: String? = null,
        attachments: List<TrainingDocAttachment> = emptyList(),
    ): WriteResult<Unit> {
        val payload = buildJsonObject {
            put("docId", JsonPrimitive(docId))
            trainingDocPayload(title, content, notes, communicationType, targetType, targetKinfolkId, targetKinId, attachments)
                .forEach { (k, v) -> put(k, v) }
        }
        return when (val r = platformInvokeCallable("updateTrainingDocument", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    /** Spec 23: delete a Tribal Intel note. Does NOT unmerge already-folded dossier/411 text. */
    suspend fun deleteTrainingDocument(docId: String): WriteResult<Unit> {
        val payload = buildJsonObject { put("docId", JsonPrimitive(docId)) }
        return when (val r = platformInvokeCallable("deleteTrainingDocument", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> WriteResult.Ok(Unit)
        }
    }

    // ---- Admin / Auntie user profile (single doc per Firebase Auth uid) ----
    fun userProfileStream(uid: String): Flow<FirestoreResult<UserProfile?>> =
        platformUserProfileStream(uid)
    /**
     * #897: write only what changed between [loaded] (the profile this screen
     * read, or null when the document does not exist) and [edited], with an
     * updateMask naming exactly those fields. Nothing changed writes nothing.
     * Callers must not reach this while the profile read is still loading or has
     * failed; see ProfileLoad.
     */
    suspend fun updateUserProfile(uid: String, loaded: UserProfile?, edited: UserProfile): WriteResult<Unit> =
        platformUpdateUserProfile(uid, loaded, edited)

    // ---- Vet clinics (shared catalog used by Kinfolk vet section) ----
    fun vetClinicsStream(): Flow<FirestoreResult<List<VetClinic>>> = platformVetClinicsStream()
    /**
     * #998: creates a new catalog clinic through the `submitVetClinic` callable,
     * the same one admin web and Android use, with the same payload web sends
     * (`api/vetClinicsWrite.ts#submitVetClinic`). `firestore.rules` refuses every
     * client write to `vet_clinics`, so the old direct `addDoc` was refused
     * outright, including `KinfolkEditScreen`'s inline create-on-save, which
     * shares this method. A staff caller lands `verified: true` server-side, so
     * a clinic added here is live immediately rather than queued for approval.
     *
     * `acknowledgedMatchIds` is always empty: like web's own "Add a clinic"
     * card, this offers no near-match picker. A name/phone match comes back
     * `status: 'needs_choice'` with nothing written, reported here as an error
     * rather than claimed as a create that did not happen.
     */
    suspend fun createVetClinic(clinic: VetClinic): WriteResult<String> {
        if (clinic.name.isBlank()) return WriteResult.Err("A clinic name is required.")
        val payload = submitVetClinicPayload(clinic)
        return when (val r = platformInvokeCallable("submitVetClinic", payload.toString())) {
            is WriteResult.Ok -> {
                val obj = runCatchingCancellable { Json.parseToJsonElement(r.value).jsonObject }.getOrNull()
                val status = obj?.get("status")?.jsonPrimitive?.contentOrNull
                if (status == "needs_choice") {
                    WriteResult.Err(
                        "A similar clinic already exists. Pick it from a household's vet field on admin web instead, or create this one anyway from there.",
                    )
                } else {
                    WriteResult.Ok(obj?.get("clinicId")?.jsonPrimitive?.contentOrNull.orEmpty())
                }
            }
            is WriteResult.Err -> r
        }
    }
    /**
     * #994: saves an edit of one catalog clinic through the `updateVetClinic`
     * callable, the path admin web and Android use. `firestore.rules` refuses every
     * client write to `vet_clinics`, so the old direct whole-document PATCH was
     * refused outright. The callable is a whole-record save by design (an omitted
     * optional field means "cleared") and merges only its seven editable fields,
     * so a field it does not name survives. [loaded] is the clinic the form was
     * seeded from: an unchanged save makes no call and answers Ok(false).
     * `verified` goes only when this save changes it (approving a submission);
     * `submittedBy` is not a callable field and is never sent.
     */
    suspend fun updateVetClinic(loaded: VetClinic, edited: VetClinic): WriteResult<Boolean> {
        if (edited._id.isBlank()) return WriteResult.Err("update of vet_clinics requires a document id")
        val changes = modelChanges(VetClinic.serializer(), loaded, edited, excluded = VET_CLINIC_NOT_CALLABLE_FIELDS)
        if (changes.isEmpty()) return WriteResult.Ok(false)
        return when (val r = platformInvokeCallable("updateVetClinic", updateVetClinicPayload(loaded, edited).toString())) {
            is WriteResult.Ok  -> WriteResult.Ok(true)
            is WriteResult.Err -> WriteResult.Err(r.message)
        }
    }
    /**
     * #998: retires (`archived = true`) or restores (`false`) a clinic through
     * the `archiveVetClinic` callable, the path admin web and Android use.
     * There is no delete callable and none is planned: a household points at a
     * clinic by id with no referential integrity, so a hard delete would strand
     * every linked household outside `updateVetClinic`'s fan-out for good. This
     * also covers rejecting a pending kinfolk submission (`archived = true` on
     * an unverified row): the row stays, still carrying `submittedBy`, and is
     * invisible everywhere a rejected submission should be.
     */
    suspend fun archiveVetClinic(id: String, archived: Boolean): WriteResult<Unit> {
        if (id.isBlank()) return WriteResult.Err("archive of vet_clinics requires a document id")
        return when (val r = platformInvokeCallable("archiveVetClinic", archiveVetClinicPayload(id, archived).toString())) {
            is WriteResult.Ok  -> WriteResult.Ok(Unit)
            is WriteResult.Err -> r
        }
    }

    // ---- Activity log writes ----
    suspend fun logActivity(entry: ActivityLogEntry): WriteResult<String> = platformLogActivity(entry)

    // ---- Household data (kinfolk-keyed dossier extension; mirrors Android port) ----
    suspend fun getHouseholdData(kinfolkId: String): WriteResult<HouseholdData?> =
        platformGetHouseholdData(kinfolkId)
    /**
     * #994: [loaded] is what [getHouseholdData] answered: the document, or null
     * when the read succeeded and there is none. A failed read never reaches here
     * (the screen blocks Save). Only changed fields are written, as a masked merge,
     * which also creates the document when it does not exist yet. For a new
     * document the diff runs against a blank record, so only filled-in fields and
     * `kinfolkId` are written, and a blank form writes nothing.
     */
    suspend fun saveHouseholdData(loaded: HouseholdData?, edited: HouseholdData): WriteResult<Boolean> {
        val docId = loaded?._id?.ifBlank { null } ?: edited._id.ifBlank { edited.kinfolkId }
        if (loaded == null) {
            val changes = modelChanges(HouseholdData.serializer(), HouseholdData(kinfolkId = edited.kinfolkId), edited)
            if (changes.isEmpty()) return WriteResult.Ok(false)
            return updateChangedFields("household_data", docId, changes + FieldChange(listOf("kinfolkId"), kotlinx.serialization.json.JsonPrimitive(edited.kinfolkId)))
        }
        return updateChangedFields("household_data", docId, modelChanges(HouseholdData.serializer(), loaded, edited))
    }

    // ---- Dynamic fields (admin-defined custom fields) ----
    fun dynamicFieldsStream(): Flow<FirestoreResult<List<DynamicField>>> = platformDynamicFieldsStream()
    suspend fun createDynamicField(field: DynamicField): WriteResult<String> = platformCreateDynamicField(field)
    /** #994: only the fields [edited] changed relative to [loaded]; Ok(false) when nothing changed. */
    suspend fun updateDynamicField(loaded: DynamicField, edited: DynamicField): WriteResult<Boolean> =
        updateChangedFields("dynamic_fields", edited._id, modelChanges(DynamicField.serializer(), loaded, edited))
    suspend fun archiveDynamicField(id: String): WriteResult<Unit>           = platformArchiveDynamicField(id)

    // ---- GPS breadcrumbs (subcollection per Kin Care session) ----
    /** Live stream of every breadcrumb on a session, sorted oldest→newest. */
    fun breadcrumbsStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>> =
        platformBreadcrumbsStream(sessionId)
    /**
     * #2386: the session's newest breadcrumb with a numeric clock (what both
     * trackers write), as a list of zero or one, polled. The Arrived card's GPS
     * line needs only this, so the console reads one document per poll, never
     * the whole route.
     */
    fun lastBreadcrumbStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>> =
        platformLastBreadcrumbStream(sessionId)
    suspend fun addBreadcrumb(sessionId: String, crumb: Breadcrumb): WriteResult<String> =
        platformAddBreadcrumb(sessionId, crumb)

    /**
     * One-shot read of a session's full breadcrumb subcollection. Used at
     * DEPARTED time to bake the session-level [GpsSummary] without keeping
     * the live snapshot listener around.
     */
    suspend fun getBreadcrumbs(sessionId: String): WriteResult<List<Breadcrumb>> =
        platformGetBreadcrumbs(sessionId)

    /**
     * Persists a finalised GPS summary onto the session doc. Single source of
     * truth for "where Auntie walked" - read by MyTribe Bookings/Schedule
     * screens for replay and by the future Departed-email flow.
     */
    suspend fun saveSessionGpsSummary(sessionId: String, summary: GpsSummary): WriteResult<Unit> =
        platformSaveSessionGpsSummary(sessionId, summary)

    // ---- Template editor writes ----
    suspend fun createKinTaleTemplate(template: KinTaleTemplate): WriteResult<String> =
        platformCreateKinTaleTemplate(template)

    /** #994: only the fields [edited] changed relative to [loaded]; Ok(false) when nothing changed. */
    suspend fun updateKinTaleTemplate(loaded: KinTaleTemplate, edited: KinTaleTemplate): WriteResult<Boolean> =
        updateChangedFields("kintale_templates", edited._id, modelChanges(KinTaleTemplate.serializer(), loaded, edited))

    suspend fun deleteKinTaleTemplate(templateId: String): WriteResult<Unit> =
        platformDeleteKinTaleTemplate(templateId)

    /**
     * #1591: the one entry point that archives, restores or deletes a KinTale
     * template (operator ruling 2026-11-05: "both"). ARCHIVE and RESTORE go
     * through the #994 field diff, so only `archived`, `archivedAt`,
     * `updatedAt` (and on a restore that must give up the default, `isDefault`)
     * are written. DELETE removes the doc, which `firestore.rules` allows only
     * for an archived template.
     */
    suspend fun removeKinTaleTemplate(
        template: KinTaleTemplate,
        mode: KinTaleTemplateRemoval,
        clearDefault: Boolean = false,
        at: String = com.tribetails.auntieos.web.util.nowIso(),
    ): WriteResult<Unit> {
        val edited = when (mode) {
            KinTaleTemplateRemoval.DELETE -> return deleteKinTaleTemplate(template._id)
            KinTaleTemplateRemoval.ARCHIVE -> template.copy(archived = true, archivedAt = at, updatedAt = at)
            KinTaleTemplateRemoval.RESTORE -> template.copy(
                archived = false,
                archivedAt = "",
                updatedAt = at,
                isDefault = template.isDefault && !clearDefault,
            )
        }
        return when (val r = updateKinTaleTemplate(template, edited)) {
            is WriteResult.Ok -> WriteResult.Ok(Unit)
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
        }
    }
    /** #1591: what uses this template, for a confirm that names what breaks. Owner-only on the server. */
    suspend fun getKinTaleTemplateUsage(templateId: String): WriteResult<KinTaleTemplateUsage> {
        val payload = buildJsonObject { put("templateId", JsonPrimitive(templateId)) }
        return when (val r = platformInvokeCallable("getKinTaleTemplateUsage", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message, r.code)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(decodeKinTaleTemplateUsage(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "usage decode failed") }
        }
    }

    // ---- Booking notes subcollections ----
    /**
     * Live stream of notes under a booking. internal=false reads `notes/` (kinfolk-facing);
     * internal=true reads `internalNotes/` (admin-only). Path lives on MyTribe-canonical
     * `families/{kinfolkId}/bookings/{bookingId}/{notes|internalNotes}/{noteId}`.
     */
    fun bookingNotesStream(kinfolkId: String, bookingId: String, internal: Boolean, visitId: String = ""): Flow<FirestoreResult<List<BookingNote>>> =
        platformBookingNotesStream(kinfolkId, bookingId, internal, visitId)

    /**
     * Writes via Functions callable: addBookingNote (internal=false; server enforces
     * 3hr cutoff + admin/kinfolk role branching) or addInternalBookingNote (internal=true;
     * no cutoff, admin-only).
     */
    suspend fun addBookingNote(kinfolkId: String, bookingId: String, body: String, internal: Boolean): WriteResult<String> =
        platformAddBookingNote(kinfolkId, bookingId, body, internal)

    /**
     * #1580: the visit's ONE list of internal notes, by session, as the signed-in
     * staff member may see it (`listVisitInternalNotes`). The same list web
     * Bookings, web Auntie Time and Android show. Operator ruling 2026-11-05:
     * two kinds, shared and admin-only; the server filters on the caller's
     * claim, so an Auntie's list never carries an admin-only note.
     */
    suspend fun listVisitInternalNotes(sessionId: String): WriteResult<VisitInternalNotes> {
        val payload = buildJsonObject { put("sessionId", JsonPrimitive(sessionId)) }
        return when (val r = platformInvokeCallable("listVisitInternalNotes", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeVisitInternalNotes(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }
    /**
     * #1580: add an internal note to the visit, by session
     * (`addInternalBookingNote`). [adminOnly] keeps it from Aunties; the server
     * refuses that mark from an Auntie. Returns the stored visibility.
     */
    suspend fun addVisitInternalNote(sessionId: String, body: String, adminOnly: Boolean): WriteResult<String> {
        val payload = buildJsonObject {
            put("sessionId", JsonPrimitive(sessionId))
            put("body", JsonPrimitive(body.trim()))
            put("visibility", JsonPrimitive(if (adminOnly) "adminOnly" else "shared"))
        }
        return when (val r = platformInvokeCallable("addInternalBookingNote", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val obj = callableJson.parseToJsonElement(r.value).jsonObject
                WriteResult.Ok(obj["visibility"]?.jsonPrimitive?.contentOrNull ?: "shared")
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    /** #2031: the requests the office declined, newest first, for Bookings > History. */
    suspend fun listDeclinedBookingRequests(): WriteResult<List<com.tribetails.auntieos.web.screens.booking.DeclinedRequestRow>> =
        when (val r = platformInvokeCallable("listDeclinedBookingRequests", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(com.tribetails.auntieos.web.screens.booking.parseDeclinedRequests(r.value))
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    // ---- KinTale comment thread ----
    /**
     * Live stream of comments under a SENT KinTale report, ordered chronologically.
     * web/android direct-read kin_care_reports/{taleId}/comments (admin allowed per rules,
     * kinfolkId ignored); desktop jvm polls the getKinTaleComments callable (which requires
     * kinfolkId), so the signature carries kinfolkId on every platform for parity.
     */
    fun kinTaleCommentsStream(taleId: String, kinfolkId: String): Flow<FirestoreResult<List<KinTaleComment>>> =
        platformKinTaleCommentsStream(taleId, kinfolkId)

    /**
     * Posts an admin KinTale comment via the addKinTaleComment callable. Server forces
     * authorRole='admin', requires kinfolkId, validates body (non-blank, <=2000), and
     * checks parentCommentId existence when set (1-level reply).
     */
    suspend fun addKinTaleComment(
        taleId: String,
        kinfolkId: String,
        body: String,
        parentCommentId: String?,
        trainsVoices: List<String>? = null,
    ): WriteResult<String> = platformAddKinTaleComment(taleId, kinfolkId, body, parentCommentId, trainsVoices)

    /**
     * Mints a read-only public share link for a SENT KinTale via the deployed
     * `createShareLink` onCall (functions/src/share/createShareLink.ts). The server
     * scrubs the report to a guest-safe payload (author, body, optional photo URLs),
     * writes a `sharedKinTales/{shareId}` doc with a TTL + revoke flag, and returns
     * `{ shareId, shareUrl }`. That shareUrl is later served read-only by the
     * `getShareLink` HTTP endpoint, which is the kinfolk-facing view of the tale.
     *
     * [familyId] is the report's `kinfolkId` (the server verifies the tale belongs to
     * that family); [kinTaleId] is the report's `_id`. Routes through
     * platformInvokeCallable so it works on wasmJs + jvm. Fail-loud: a blank/missing
     * shareUrl decodes to an Err, never a fabricated link.
     */
    suspend fun createShareLink(
        familyId: String,
        kinTaleId: String,
        includePhotos: Boolean = true,
    ): WriteResult<String> {
        val payload = buildJsonObject {
            put("familyId", JsonPrimitive(familyId))
            put("kinTaleId", JsonPrimitive(kinTaleId))
            put("includePhotos", JsonPrimitive(includePhotos))
        }
        return when (val r = platformInvokeCallable("createShareLink", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val url = callableJson.parseToJsonElement(r.value).jsonObject["shareUrl"]
                    ?.jsonPrimitive?.contentOrNull.orEmpty()
                if (url.isBlank()) WriteResult.Err("createShareLink returned no shareUrl")
                else WriteResult.Ok(url)
            }.getOrElse { WriteResult.Err(it.message ?: "decode failed") }
        }
    }

    // ── Home dashboard widgets fan-out (AO-35 / AO-39 / AO-40 / AO-41) ──────────

    /**
     * AO-35 Route Optimizer: server-optimized visit order for [date] (YYYY-MM-DD)
     * via the admin-gated `optimizeRoute` callable (Mapbox on the server). Returns
     * the ordered stops, trip totals, and the fail-loud `unroutable` list of
     * households with no service address. Fail-loud: a missing Mapbox key or a bad
     * body surfaces via [WriteResult.Err] so the widget never fakes a route.
     */
    suspend fun optimizeRoute(date: String): WriteResult<RouteResult> {
        val payload = buildJsonObject { put("date", JsonPrimitive(date)) }
        return when (val r = platformInvokeCallable("optimizeRoute", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeRouteResult(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "route decode failed") }
        }
    }

    /**
     * AO-40 Expense Quick-Log: recent expenses + week/month totals via the
     * admin-gated `listExpenses` callable (defaults to the last 30 days server-side
     * when [sinceIso] is null). Totals are server-computed (cents). Fail-loud on
     * callable / decode error.
     */
    suspend fun listExpenses(sinceIso: String? = null): WriteResult<ExpenseSummary> {
        val payload = buildJsonObject { if (!sinceIso.isNullOrBlank()) put("sinceIso", JsonPrimitive(sinceIso)) }
        return when (val r = platformInvokeCallable("listExpenses", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeExpenseSummary(r.value)) }
                .getOrElse { WriteResult.Err(it.message ?: "expenses decode failed") }
        }
    }

    /**
     * AO-40: record one expense via the admin-gated `logExpense` callable. Amount
     * is whole cents; [occurredAt] defaults to now server-side when null. Returns
     * the new expense id. Fail-loud on validation / callable error.
     */
    suspend fun logExpense(
        kind: String,
        amountCents: Int,
        note: String? = null,
        occurredAt: String? = null,
    ): WriteResult<String> {
        val payload = buildJsonObject {
            put("kind", JsonPrimitive(kind))
            put("amountCents", JsonPrimitive(amountCents))
            if (!note.isNullOrBlank()) put("note", JsonPrimitive(note))
            if (!occurredAt.isNullOrBlank()) put("occurredAt", JsonPrimitive(occurredAt))
        }
        return when (val r = platformInvokeCallable("logExpense", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.parseToJsonElement(r.value).jsonObject["id"]?.jsonPrimitive?.contentOrNull.orEmpty())
            }.getOrElse { WriteResult.Err(it.message ?: "log expense decode failed") }
        }
    }

    /**
     * AO-41 Supplies Tracker: the supplies list + a server-computed [SupplySummary.
     * lowCount] (onHand <= par) via the admin-gated `listSupplies` callable.
     * Fail-loud on callable / decode error.
     */
    suspend fun listSupplies(): WriteResult<SupplySummary> {
        return when (val r = platformInvokeCallable("listSupplies", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeSupplySummary(r.value)) }
                .getOrElse { WriteResult.Err(HOME_CARD_UNREADABLE) }
        }
    }

    /**
     * AO-41: nudge one supply's on-hand count by [delta] via the admin-gated
     * `adjustSupply` callable (server clamps at 0, fails loud if the supply is
     * missing). Returns the new on-hand count.
     */
    suspend fun adjustSupply(supplyId: String, delta: Int): WriteResult<Int> {
        val payload = buildJsonObject {
            put("supplyId", JsonPrimitive(supplyId))
            put("delta", JsonPrimitive(delta))
        }
        return when (val r = platformInvokeCallable("adjustSupply", callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                WriteResult.Ok(callableJson.parseToJsonElement(r.value).jsonObject["onHand"]?.jsonPrimitive?.intOrNull ?: 0)
            }.getOrElse { WriteResult.Err(HOME_CARD_UNREADABLE) }
        }
    }

    /**
     * #2285: add (null [supplyId]) or edit a supply via `upsertSupply`; returns its
     * id. The owner or an Auntie (ruling 2026-11-14). A supply carries no money field.
     */
    suspend fun upsertSupply(supplyId: String?, name: String, unit: String, onHand: Int, par: Int): WriteResult<String> {
        val payload = buildJsonObject {
            if (!supplyId.isNullOrBlank()) put("supplyId", JsonPrimitive(supplyId))
            put("name", JsonPrimitive(name))
            put("unit", JsonPrimitive(unit))
            put("onHand", JsonPrimitive(onHand))
            put("par", JsonPrimitive(par))
        }
        return upsertReturningId("upsertSupply", payload)
    }

    /**
     * #2285: add (null [expirationId]) or edit an expiration via `upsertExpiration`;
     * returns its id. [kinfolkId] is always sent, "" for no household: the server
     * stores what it is given, so an edit that left it out would clear a household.
     */
    suspend fun upsertExpiration(
        expirationId: String?,
        label: String,
        dateIso: String,
        kind: String,
        kinfolkId: String,
    ): WriteResult<String> {
        val payload = buildJsonObject {
            if (!expirationId.isNullOrBlank()) put("expirationId", JsonPrimitive(expirationId))
            put("label", JsonPrimitive(label))
            put("dateIso", JsonPrimitive(dateIso))
            put("kind", JsonPrimitive(kind))
            put("kinfolkId", JsonPrimitive(kinfolkId))
        }
        return upsertReturningId("upsertExpiration", payload)
    }

    private suspend fun upsertReturningId(name: String, payload: JsonObject): WriteResult<String> =
        when (val r = platformInvokeCallable(name, callableJson.encodeToString(JsonObject.serializer(), payload))) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable {
                val id = callableJson.parseToJsonElement(r.value).jsonObject["id"]?.jsonPrimitive?.contentOrNull
                if (id.isNullOrBlank()) WriteResult.Err(HOME_CARD_UNREADABLE) else WriteResult.Ok(id)
            }.getOrElse { WriteResult.Err(HOME_CARD_UNREADABLE) }
        }

    /**
     * AO-39 Expiration Countdown: the expiration reminders (gate codes, vet
     * records, cards, licenses) via the admin-gated `listExpirations` callable
     * (server sorts by dateIso asc). Fail-loud on callable / decode error.
     */
    suspend fun listExpirations(): WriteResult<List<ExpirationItem>> {
        return when (val r = platformInvokeCallable("listExpirations", "{}")) {
            is WriteResult.Err -> WriteResult.Err(r.message)
            is WriteResult.Ok -> runCatchingCancellable { WriteResult.Ok(decodeExpirations(r.value)) }
                .getOrElse { WriteResult.Err(HOME_CARD_UNREADABLE) }
        }
    }
}

/** Result of a single Firestore write - Ok carries the new doc id (for creates) or Unit. */
sealed class WriteResult<out T> {
    data class Ok<T>(val value: T)        : WriteResult<T>()
    /**
     * [code] is the callable's machine `details.code` when the server sent one (#1145), so a caller can tell a
     * refusal the operator may go past from one they may not. Null for every other failure.
     * [details] is the refusal's whole `details` object as JSON text (#1935), for a callable that says
     * which field it refused (`fieldErrors`). Null when the server sent none.
     */
    data class Err(val message: String, val code: String? = null, val details: String? = null) : WriteResult<Nothing>()
}
/** A schedule refusal an operator may knowingly approve over (#1145). A closed day is not one. */
enum class ScheduleOverride { VISIT, BUSY }
const val VISIT_OVERLAP_CONFLICT_CODE = "visit_overlap_conflict"
const val BOOKING_BUSY_CONFLICT_CODE = "booking_busy_conflict"
/** Which override, if any, a callable refusal's `details.code` offers. The closure code returns null on purpose. */
fun overridableScheduleRefusal(code: String?): ScheduleOverride? = when (code) {
    VISIT_OVERLAP_CONFLICT_CODE -> ScheduleOverride.VISIT
    BOOKING_BUSY_CONFLICT_CODE -> ScheduleOverride.BUSY
    else -> null
}

/**
 * Firestore result envelope so the UI can distinguish loading (null), error,
 * and data states without losing information.
 */
sealed class FirestoreResult<out T> {
    object Loading : FirestoreResult<Nothing>()
    data class Data<T>(val value: T) : FirestoreResult<T>()
    data class Error(val message: String) : FirestoreResult<Nothing>()
}

/** #14: result of inviteKinfolkToPortal. status = sent | already_active | no_email. */
@Serializable
data class InvitePortalResult(
    val kinfolkId: String = "",
    val status: String = "",
    val inviteId: String? = null,
)

/**
 * Stage 0I belt-and-suspenders: after a kinfolk-scoped read, drop any doc that
 * somehow doesn't match the test scope (e.g. a server-side query that fell back to
 * a fixture). Out of test mode the list passes through untouched. Pairs with the
 * server-side `where(kinfolkId ==)` so a stray cross-tribe doc can never render.
 */
private inline fun <T> Flow<FirestoreResult<List<T>>>.scopeKinfolk(
    testMode: TestMode,
    crossinline kinfolkIdOf: (T) -> String,
): Flow<FirestoreResult<List<T>>> = map { res ->
    when (res) {
        is FirestoreResult.Data -> FirestoreResult.Data(applyKinfolkScope(testMode, res.value, kinfolkIdOf))
        else -> res
    }
}

internal expect fun platformKinfolkStream(): Flow<FirestoreResult<List<Kinfolk>>>
/** Stage 0I: single-doc read of the kinfolk whose id == [kinfolkId] (test-admin scope). */
internal expect fun platformKinfolkByIdStream(kinfolkId: String): Flow<FirestoreResult<List<Kinfolk>>>
/** Stage 0I: invoices where kinfolkId == [kinfolkId] (test-admin scope). */
internal expect fun platformInvoicesForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<Invoice>>>
/** Stage 0I: payments where kinfolkId == [kinfolkId] (test-admin scope). */
internal expect fun platformPaymentsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<Payment>>>
/** Stage 0I: kin_care_reports where kinfolkId == [kinfolkId] (test-admin scope). */
internal expect fun platformReportsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareReport>>>
internal expect fun platformKinStream(kinfolkId: String): Flow<FirestoreResult<List<Kin>>>
/** #2538: a household's cards (`families/{kinfolkId}/kin`). Throws on a failed read. */
internal expect suspend fun platformHouseholdCards(kinfolkId: String): List<HouseholdCard>
/** #2538: a household's whole admin record set (`kin` where `kinfolkId`), archived included. Throws on a failed read. */
internal expect suspend fun platformHouseholdRecords(kinfolkId: String): List<HouseholdRecord>
internal expect fun platformAllKinStream(): Flow<FirestoreResult<List<Kin>>>
internal expect fun platformSessionsStream():   Flow<FirestoreResult<List<KinCareSession>>>
internal expect fun platformSessionsBySourceBookingIdStream(sourceBookingId: String): Flow<FirestoreResult<List<KinCareSession>>>
internal expect fun platformSessionsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<KinCareSession>>>
internal expect fun platformGeneratedDraftsStream(): Flow<FirestoreResult<List<GeneratedDraft>>>
/** Stage 0I: generated_drafts where the snake_case `kinfolk_id` field == [kinfolkId] (test-admin scope). */
internal expect fun platformGeneratedDraftsForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<GeneratedDraft>>>
internal expect suspend fun platformApproveGeneratedDraft(draftId: String, editedCopy: String): WriteResult<Unit>
internal expect fun platformReportsStream():    Flow<FirestoreResult<List<KinCareReport>>>
internal expect fun platformVoicemailsStream(): Flow<FirestoreResult<List<VoicemailLog>>>
internal expect fun platformCallsStream():      Flow<FirestoreResult<List<CallLog>>>
internal expect fun platformSmsStream():        Flow<FirestoreResult<List<SmsMessage>>>
internal expect fun platformEmailsStream():     Flow<FirestoreResult<List<EmailMessage>>>
internal expect fun platformInvoicesStream():   Flow<FirestoreResult<List<Invoice>>>
/** #1567: one invoice document from the server as plain JSON, or null when it does not exist. */
internal expect suspend fun platformInvoiceDocPlain(invoiceId: String): kotlinx.serialization.json.JsonObject?
/** #1871: one invoice document from the server, decoded, or null when it does not exist. */
internal expect suspend fun platformInvoiceDoc(invoiceId: String): Invoice?
/**
 * #2037: how long the console waits for the server's record of a clock step
 * before it says it is still checking. Web waits the same (`VISIT_NOTICE_WAIT_MS`).
 */
internal const val VISIT_NOTICE_WAIT_MS: Long = 30_000L

/**
 * #2037: the id of one clock step's record at `visit_step_notices/{id}`: the
 * session, the notice and the stamped time. The server builds the same string
 * (`functions/src/lib/visitStepNotice.ts#visitStepNoticeId`), and so do web
 * and Android.
 */
internal fun visitStepNoticeId(sessionId: String, event: String, atMs: Long): String = "${sessionId}__${event}__$atMs"
/** #2037: the server's record of what a household was told about one clock step, or null while there is none. */
internal expect suspend fun platformVisitStepNoticeDoc(noticeId: String): kotlinx.serialization.json.JsonObject?
internal expect fun platformActivityStream():   Flow<FirestoreResult<List<ActivityLogEntry>>>
internal expect fun platformNotificationsStream(): Flow<FirestoreResult<List<NotificationEntry>>>
internal expect fun platformDossierStream(kinfolkId: String): Flow<FirestoreResult<Dossier?>>
internal expect fun platformKin411Stream(kinId: String):      Flow<FirestoreResult<Kin411?>>

/**
 * #890: what `createKinfolk` answered. [duplicateOf] is set when the server handed
 * back a household this operator created minutes ago; [kinfolkId] is then that one.
 */
data class KinfolkCreated(val kinfolkId: String, val duplicateOf: String?)
/** #829 review: merge-writes exactly [changes] (sets and deletes, by field path); an empty list writes nothing. */
internal expect suspend fun platformUpdateKinfolkFields(kinfolkId: String, changes: List<KinfolkFieldChange>): WriteResult<Unit>
internal expect suspend fun platformCreateKin(k: Kin):          WriteResult<String>
/** #895: merge-writes exactly [changes] on kin/[kinId] (sets and deletes, by field path); an empty list writes nothing. */
internal expect suspend fun platformUpdateKinFields(kinId: String, changes: List<FieldChange>): WriteResult<Unit>
/** #994: a masked merge of exactly [changes] at collection/id. Never a whole-document write. */
internal expect suspend fun platformUpdateFields(collection: String, id: String, changes: List<FieldChange>): WriteResult<Unit>
internal expect suspend fun platformPatchKinCare(id: String, patch: Map<String, String>): WriteResult<Unit>
internal expect suspend fun platformMarkVoicemailReplied(
    voicemailId: String,
    repliedAtIso: String,
    replyLogId: String,
): WriteResult<Unit>
internal expect suspend fun platformMarkVoicemailRead(voicemailId: String): WriteResult<Unit>
internal expect suspend fun platformMarkVoicemailDismissed(voicemailId: String): WriteResult<Unit>

internal expect fun platformTemplatesStream(): Flow<FirestoreResult<List<KinTaleTemplate>>>
internal expect suspend fun platformCreateKinTaleReport(report: KinCareReport): WriteResult<String>
internal expect suspend fun platformMarkKinTaleReportSent(
    reportId: String,
    sessionId: String,
    sentVia: String,
    deliveryReceiptId: String,
    sentAtIso: String,
): WriteResult<Unit>

internal expect suspend fun platformAssignKinfolkToOrphan(
    reportId: String,
    kinfolkId: String,
    kinfolkName: String,
): WriteResult<Unit>

internal expect suspend fun platformMarkOrphanReportAsDuplicate(
    reportId: String,
    duplicateOfReportId: String,
): WriteResult<Unit>

internal expect suspend fun platformArchiveOrphanReportAsBadData(
    reportId: String,
    reason: String,
): WriteResult<Unit>

internal expect suspend fun platformPickAndUploadKinTaleMedia(
    sessionId: String,
    remainingSlots: Int,
): WriteResult<List<MediaFile>>

internal expect fun platformMediaForSessionStream(sessionId: String): Flow<FirestoreResult<List<MediaFile>>>

// #577: there is no platformDeleteKinTaleMedia / platformDeleteMedia any more.
// Deleting a media row is a two-collection invariant the client cannot hold, so
// both went through the `deleteMediaFile` callable and collapsed into
// FirestoreClient.deleteMedia: one platform-independent body over
// platformInvokeCallable, no per-target write to keep in step.

internal expect fun platformMediaStream(entityId: String, entityType: String): Flow<FirestoreResult<List<MediaFile>>>
internal expect suspend fun platformUploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String): WriteResult<MediaFile>

// Run-4 #4b: multi-file variant for general/business/gallery media. wasm picks up to
// [max] files and writes one media_files doc each; jvm is the mobile-only stub.
internal expect suspend fun platformPickAndUploadMedia(entityId: String, entityType: String, max: Int, kinfolkId: String): WriteResult<List<MediaFile>>
internal expect fun platformAllMediaStream(): Flow<FirestoreResult<List<MediaFile>>>
internal expect fun platformMediaForKinfolkStream(kinfolkId: String): Flow<FirestoreResult<List<MediaFile>>>
internal expect suspend fun platformUpdateMediaTags(mediaId: String, taggedKinIds: List<String>): WriteResult<Unit>

internal expect suspend fun platformCreateKinTaleTemplate(template: KinTaleTemplate): WriteResult<String>
internal expect suspend fun platformDeleteKinTaleTemplate(templateId: String): WriteResult<Unit>

internal expect fun platformPaymentsStream(): Flow<FirestoreResult<List<Payment>>>
internal expect fun platformBookingTimeSlotsStream(): Flow<FirestoreResult<List<BookingTimeSlot>>>
/**
 * #825: [idempotencyKey], when present, is the id the payment row is stored
 * under, so a second attempt at one submission overwrites the first attempt's
 * row instead of adding a second one. Null keeps the pre-#825 behaviour exactly
 * -- an auto-id row, no dedupe. No default value here: a default on an `expect`
 * declaration cannot be repeated on the `actual`, and `FirestoreClient` is the
 * only caller, so the argument is always passed explicitly.
 */
internal expect suspend fun platformRecordPayment(payment: Payment, idempotencyKey: String?): WriteResult<String>

internal expect fun platformBusinessSettingsStream(): Flow<FirestoreResult<BusinessSettings>>
internal expect suspend fun platformArrivalRuleRequired(): WriteResult<Boolean>
internal expect suspend fun platformSaveBusinessSettings(settings: BusinessSettings): WriteResult<Unit>

internal expect fun platformBookingRequestsStream(): Flow<FirestoreResult<List<KinCareSession>>>
internal expect suspend fun platformCreateBookingRequest(booking: KinCareSession): WriteResult<String>

// ── Booking-envelope ingestion + write-back (gated by mytribe.booking.envelope) ──
// Incoming per-visit KinCare requests, surfaced via a collectionGroup('kinCares')
// listener where status == 'requested'. Each doc carries `_path` so callers can
// derive families/{fid}/bookings/{batchId}/kinCares/{visitId} for the write-back.
internal expect fun platformIncomingKinCaresStream(): Flow<FirestoreResult<List<KinCareVisit>>>

// Patches the originating kinCare doc at
// families/{familyId}/bookings/{batchId}/kinCares/{visitId} with staff status +
// identity (the MyTribe live-state resolution path). Additive to the existing
// kin_care_sessions write - never replaces it.
internal expect suspend fun platformPatchKinCareDoc(
    familyId: String,
    batchId: String,
    visitId: String,
    patch: Map<String, String>,
): WriteResult<Unit>

// One-shot read of assignedAuntieUid + auntieDisplayName off the kinCare visit
// doc at families/{familyId}/bookings/{batchId}/kinCares/{visitId} (assignment
// is never mirrored onto the flattened kin_care_sessions doc). Ok(null) when
// the visit doc does not exist.
internal expect suspend fun platformGetKinCareAssignment(
    familyId: String,
    batchId: String,
    visitId: String,
): WriteResult<KinCareAssignment?>

internal expect fun platformTrainingDocsStream(): Flow<FirestoreResult<List<TrainingDocument>>>

internal expect fun platformUserProfileStream(uid: String): Flow<FirestoreResult<UserProfile?>>
internal expect suspend fun platformUpdateUserProfile(uid: String, loaded: UserProfile?, edited: UserProfile): WriteResult<Unit>

// #998: create and archive/restore route through platformInvokeCallable
// (submitVetClinic / archiveVetClinic) directly from FirestoreClient, same as
// updateVetClinic; there is no platform-specific create or delete actual.
internal expect fun platformVetClinicsStream(): Flow<FirestoreResult<List<VetClinic>>>

internal expect suspend fun platformLogActivity(entry: ActivityLogEntry): WriteResult<String>

internal expect suspend fun platformGetHouseholdData(kinfolkId: String): WriteResult<HouseholdData?>

internal expect fun platformDynamicFieldsStream(): Flow<FirestoreResult<List<DynamicField>>>
internal expect suspend fun platformCreateDynamicField(field: DynamicField): WriteResult<String>
internal expect suspend fun platformArchiveDynamicField(id: String): WriteResult<Unit>

internal expect fun platformBreadcrumbsStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>>
internal expect fun platformLastBreadcrumbStream(sessionId: String): Flow<FirestoreResult<List<Breadcrumb>>>
internal expect suspend fun platformAddBreadcrumb(sessionId: String, crumb: Breadcrumb): WriteResult<String>
internal expect suspend fun platformGetBreadcrumbs(sessionId: String): WriteResult<List<Breadcrumb>>
internal expect suspend fun platformSaveSessionGpsSummary(sessionId: String, summary: GpsSummary): WriteResult<Unit>

// `visitId` defaults to "" for back-compat: blank → legacy flat path
// families/{kinfolkId}/bookings/{bookingId}/{notes|internalNotes}; non-blank →
// nested envelope path families/{kinfolkId}/bookings/{bookingId}/kinCares/{visitId}/...
// (bookingId is treated as the batchId). The callable name is unchanged; the
// payload carries batchId + visitId when present (server resolves legacy bookingId).
internal expect fun platformBookingNotesStream(kinfolkId: String, bookingId: String, internal: Boolean, visitId: String = ""): Flow<FirestoreResult<List<BookingNote>>>
internal expect suspend fun platformAddBookingNote(kinfolkId: String, bookingId: String, body: String, internal: Boolean, visitId: String = ""): WriteResult<String>

// KinTale comment thread. kinfolkId is required by the jvm getKinTaleComments callable read;
// web/android direct-read ignore it (admin snapshot listener on the comments subcollection).
internal expect fun platformKinTaleCommentsStream(taleId: String, kinfolkId: String): Flow<FirestoreResult<List<KinTaleComment>>>
internal expect suspend fun platformAddKinTaleComment(taleId: String, kinfolkId: String, body: String, parentCommentId: String?, trainsVoices: List<String>?): WriteResult<String>

/**
 * Generic v2 onCall Firebase Function invoker. `payloadJson` is the request body
 * as a JSON object string. On success, [WriteResult.Ok.value] carries the raw
 * JSON string of the response `data` field - caller decodes.
 *
 * jvm routes through [JvmFirestoreRest.callable], which is a real REST call, not
 * a stub. This comment used to say otherwise, and used to name a wasmJs actual
 * that #481 deleted.
 */
internal expect suspend fun platformInvokeCallable(name: String, payloadJson: String): WriteResult<String>

/**
 * #867 re-review: the signed-in admin's `broadcasts` rows (`actorUid` equal to their
 * uid), as flat JSON with `_id`. `Ok(empty)` when nobody is signed in. Rules allow an
 * admin to read the collection; the server is its only writer.
 */
internal expect suspend fun platformBroadcastRowsForCurrentAdmin(): WriteResult<List<kotlinx.serialization.json.JsonObject>>

private val importedCountJson = Json { ignoreUnknownKeys = true; isLenient = true }

/**
 * Decode the `{"imported":N}` body of the syncGoogleCalendarBusyEvents callable.
 * Throws on malformed JSON so the caller maps it to WriteResult.Err; a valid
 * body that omits `imported` decodes to 0 (no fabricated count).
 */
internal fun decodeImportedCount(dataJson: String): Int =
    importedCountJson.parseToJsonElement(dataJson).jsonObject["imported"]?.jsonPrimitive?.intOrNull ?: 0

/**
 * The Google Calendar OAuth connection as a client is allowed to see it
 * (issue #397). Mirrors `PublicGoogleCalendarConnection` on the server and the
 * two other clients' copies; the shape is frozen in
 * `mytribe/functions/test/callableContract.test.ts`.
 *
 * NO `refreshToken` FIELD, BY CONSTRUCTION. A refresh token is a standing
 * credential: whoever holds one can edit the operator's real calendar until the
 * grant is revoked. The server's projection never carries one, and adding a
 * field for it here would be the one change that could surface it.
 */
data class GoogleCalendarConnectionView(
    val connected: Boolean = false,
    val googleAccountEmail: String = "",
    val writeCalendarId: String = "",
    val connectLastStatus: String = "",
    val connectLastError: String = "",
    val calendarPushLastRunAt: String = "",
    val calendarPushLastStatus: String = "",
    val calendarPushLastPushed: Int = 0,
    val calendarPushLastError: String = "",
    /** The AUTOMATIC per-visit sync's receipt. The only report a trigger can make. */
    val calendarAutoSyncLastRunAt: String = "",
    val calendarAutoSyncLastStatus: String = "",
    val calendarAutoSyncLastAction: String = "",
    val calendarAutoSyncLastSessionId: String = "",
    val calendarAutoSyncLastError: String = "",
)

/** What syncing ONE visit did. `reason` is non-empty only on a skip. */
data class GoogleCalendarVisitSync(
    val sessionId: String = "",
    val action: String = "",
    val reason: String = "",
)

private fun JsonObject.str(key: String): String = this[key]?.jsonPrimitive?.contentOrNull.orEmpty()

/**
 * Decodes the `{ connection: {...}, ... }` body of the connection callables.
 * `disconnectGoogleCalendar` and `getGoogleCalendarConnection` both wrap the
 * projection under `connection`, so both come through here.
 */
internal fun decodeGoogleCalendarConnection(dataJson: String): GoogleCalendarConnectionView {
    val root = importedCountJson.parseToJsonElement(dataJson).jsonObject
    val c = root["connection"]?.jsonObject ?: root
    return GoogleCalendarConnectionView(
        connected = c["connected"]?.jsonPrimitive?.booleanOrNull ?: false,
        googleAccountEmail = c.str("googleAccountEmail"),
        writeCalendarId = c.str("writeCalendarId"),
        connectLastStatus = c.str("connectLastStatus"),
        connectLastError = c.str("connectLastError"),
        calendarPushLastRunAt = c.str("calendarPushLastRunAt"),
        calendarPushLastStatus = c.str("calendarPushLastStatus"),
        calendarPushLastPushed = c["calendarPushLastPushed"]?.jsonPrimitive?.intOrNull ?: 0,
        calendarPushLastError = c.str("calendarPushLastError"),
        calendarAutoSyncLastRunAt = c.str("calendarAutoSyncLastRunAt"),
        calendarAutoSyncLastStatus = c.str("calendarAutoSyncLastStatus"),
        calendarAutoSyncLastAction = c.str("calendarAutoSyncLastAction"),
        calendarAutoSyncLastSessionId = c.str("calendarAutoSyncLastSessionId"),
        calendarAutoSyncLastError = c.str("calendarAutoSyncLastError"),
    )
}

internal fun decodeGoogleCalendarVisitSync(dataJson: String): GoogleCalendarVisitSync {
    val o = importedCountJson.parseToJsonElement(dataJson).jsonObject
    return GoogleCalendarVisitSync(
        sessionId = o.str("sessionId"),
        action = o.str("action"),
        reason = o.str("reason"),
    )
}

/**
 * Outcome of the `batchUpdateBookings` admin callable: how many visits moved to
 * the target status and the per-id failures (each with the server's error).
 */
data class BatchBookingResult(
    val action: String,
    val updated: Int,
    val failed: List<BatchBookingFailure>,
    /** #1838: on CANCEL, what each visit's household was told, by visit id. */
    val notices: Map<String, com.tribetails.auntieos.web.screens.HouseholdNotice> = emptyMap(),
) {
    val failedCount: Int get() = failed.size
}

data class BatchBookingFailure(val id: String, val error: String)
/**
 * #1129: the outcome of a one-id batchUpdateBookings call. The server answers
 * 200 with a per-id `failed` list, so a refusal (busy conflict, closed day,
 * "Set the start time before approving this Overnight.") arrives as data, not
 * as an error; it becomes an Err carrying the server's own words.
 */
internal fun singleBookingOutcome(result: BatchBookingResult): WriteResult<Unit> {
    result.failed.firstOrNull()?.let { return WriteResult.Err(bulkFailureReason(it.error)) }
    return if (result.updated > 0) WriteResult.Ok(Unit) else WriteResult.Err(bulkFailureReason(""))
}

/**
 * Pure decode of the batchUpdateBookings body
 * `{ok, action, updated, failed:[{id,error}]}`. Missing fields decode to safe
 * empties (no fabricated counts). Throws on malformed JSON so the caller maps to
 * WriteResult.Err.
 */
internal fun decodeBatchBookingResult(dataJson: String): BatchBookingResult {
    val obj = importedCountJson.parseToJsonElement(dataJson).jsonObject
    val action = obj["action"]?.jsonPrimitive?.contentOrNull ?: ""
    val updated = obj["updated"]?.jsonPrimitive?.intOrNull ?: 0
    val failed = (obj["failed"] as? JsonArray).orEmpty().mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        BatchBookingFailure(
            id = o["id"]?.jsonPrimitive?.contentOrNull ?: "",
            error = o["error"]?.jsonPrimitive?.contentOrNull ?: "",
        )
    }
    val notices = (obj["notices"] as? JsonArray).orEmpty().mapNotNull { el ->
        val o = el as? JsonObject ?: return@mapNotNull null
        val id = o["id"]?.jsonPrimitive?.contentOrNull ?: return@mapNotNull null
        com.tribetails.auntieos.web.screens.householdNoticeOf(o["notice"])?.let { id to it }
    }.toMap()
    return BatchBookingResult(action = action, updated = updated, failed = failed, notices = notices)
}

/** #1841: a visit New visit wrote, and what its household was told. */
data class CreatedVisit(val sessionId: String, val notice: com.tribetails.auntieos.web.screens.HouseholdNotice?)

/**
 * Pure decode of the listCatalogKeys body `{keys:[...]}`. Throws on malformed
 * JSON; an omitted/empty `keys` decodes to an empty list.
 */
internal fun decodeCatalogKeys(dataJson: String): List<String> =
    (importedCountJson.parseToJsonElement(dataJson).jsonObject["keys"] as? JsonArray)
        .orEmpty().mapNotNull { it.jsonPrimitive.contentOrNull }

/** Run-4 #6: dog + cat breed name lists from the `getBreeds` callable. */
data class BreedLists(
    val dogBreeds: List<String> = emptyList(),
    val catBreeds: List<String> = emptyList(),
)

/**
 * Pure decode of the getBreeds body `{dogBreeds:[...], catBreeds:[...]}`. Throws on
 * malformed JSON so the caller maps to WriteResult.Err; an omitted/empty array
 * decodes to an empty list (no fabricated breeds).
 */
internal fun decodeBreedLists(dataJson: String): BreedLists {
    val obj = importedCountJson.parseToJsonElement(dataJson).jsonObject
    fun arr(key: String): List<String> =
        (obj[key] as? JsonArray).orEmpty().mapNotNull { it.jsonPrimitive.contentOrNull }
    return BreedLists(dogBreeds = arr("dogBreeds"), catBreeds = arr("catBreeds"))
}

/**
 * One staff member from the listStaff callable, for the Assigned Auntie picker.
 * displayName / email are nullable server-side (a staff doc may carry neither).
 */
data class StaffMember(
    val uid: String,
    val displayName: String? = null,
    val email: String? = null,
    /**
     * #1820: "owner" or "auntie", from the sign-in account's claims. Null when
     * the server could not tell, or is an older deploy that does not say.
     */
    val role: String? = null,
) {
    /**
     * #1857: the person's name, and nothing else. `listStaff` fills a nameless
     * record with the sign-in email, which is not a name; neither is the uid.
     */
    val name: String? get() = displayName?.trim()?.takeIf { it.isNotEmpty() && '@' !in it && it != uid }
    /**
     * What the Assigned Auntie picker and row call this person: the name, else
     * the word for their role ("Office", "Auntie"). Never a sign-in email or a
     * uid (#1857), and never blank.
     */
    val pickerLabel: String get() = name ?: staffByline(copy(displayName = null))
}

/**
 * #1857: the Assigned Auntie row. The name stored with the assignment when it
 * is one, else the roster's label for that uid, else "Assigned" only while the
 * roster has not answered. Pure; the web twin is `assignedAuntieLabel`.
 */
fun assignedAuntieLabel(assignedUid: String?, storedName: String?, roster: List<StaffMember>?): String {
    if (assignedUid == null) return "Unassigned"
    val stored = storedName?.trim().orEmpty()
    if (stored.isNotEmpty() && '@' !in stored) return stored
    val member = roster?.firstOrNull { it.uid == assignedUid }
    if (member != null) return member.pickerLabel
    return if (roster == null) "Assigned" else staffByline(StaffMember(uid = assignedUid))
}

/**
 * #1564: uid -> the name the Gallery's uploader line shows (name, else email).
 * A uid with neither is left out, so the caller keeps whatever it showed before.
 */
fun uploaderNamesFrom(staff: List<StaffMember>): Map<String, String> =
    staff.associate { m -> m.uid to staffByline(m) }

/**
 * #1882: a staff member's name, else the word for their role ("Office" for the
 * owner, "Auntie"), the words the visit notes sign with. Never an email, and
 * an email stored as a display name is not a name.
 */
fun staffByline(member: StaffMember): String {
    val name = member.displayName?.trim().orEmpty()
    if (name.isNotEmpty() && !name.contains('@')) return name
    return when (member.role) {
        "owner" -> "Office"
        "auntie" -> "Auntie"
        else -> "Staff"
    }
}

/**
 * #1820: uid -> "owner" or "auntie", for the Activity Log's actor role. Only
 * staff the server could place are in it; a uid that is absent is not relabelled.
 */
fun staffRolesFrom(staff: List<StaffMember>): Map<String, String> =
    staff.mapNotNull { m -> m.role?.let { m.uid to it } }.toMap()

/**
 * Pure decode of the listStaff body `{staff:[{uid, displayName, email}]}`.
 * Lenient: entries without a uid are dropped (a row we can't assign is
 * useless), missing/null name + email decode as null, and an omitted `staff`
 * array decodes to an empty list. Throws on malformed JSON so the caller maps
 * to WriteResult.Err.
 */
/** #2555: the booking record ids `ensureVisitStaffingRecord` answers. */
data class StaffingRecordIds(val kinfolkId: String, val batchId: String, val visitId: String)

/** #2555: the callable's answer, or null when any id is missing or it is not JSON. Pure; unit-tested. */
internal fun decodeStaffingRecordIds(dataJson: String): StaffingRecordIds? {
    val o = runCatching { importedCountJson.parseToJsonElement(dataJson).jsonObject }.getOrNull() ?: return null
    fun id(key: String): String = (o[key] as? JsonPrimitive)?.contentOrNull?.trim().orEmpty()
    val kinfolkId = id("kinfolkId")
    val batchId = id("batchId")
    val visitId = id("visitId")
    if (kinfolkId.isEmpty() || batchId.isEmpty() || visitId.isEmpty()) return null
    return StaffingRecordIds(kinfolkId, batchId, visitId)
}

internal fun decodeStaffList(dataJson: String): List<StaffMember> =
    (importedCountJson.parseToJsonElement(dataJson).jsonObject["staff"] as? JsonArray)
        .orEmpty().mapNotNull { el ->
            val o = el as? JsonObject ?: return@mapNotNull null
            val uid = o["uid"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() }
                ?: return@mapNotNull null
            StaffMember(
                uid = uid,
                // A blank name or email is no name or email: the picker falls
                // through to the next label rather than showing an empty row.
                displayName = o["displayName"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() },
                email = o["email"]?.jsonPrimitive?.contentOrNull?.trim()?.takeIf { it.isNotEmpty() },
                role = (o["role"] as? JsonPrimitive)?.contentOrNull?.takeIf { it == "owner" || it == "auntie" },
            )
        }

/**
 * Pure decode of the `{"archived":N}` body returned by archiveNotification /
 * bulkArchiveNotifications. Throws on malformed JSON so the caller maps to
 * WriteResult.Err; a valid body that omits `archived` decodes to 0.
 */
internal fun decodeArchivedCount(dataJson: String): Int =
    importedCountJson.parseToJsonElement(dataJson).jsonObject["archived"]?.jsonPrimitive?.intOrNull ?: 0

// ── Home dashboard widgets fan-out models + decoders (AO-35/39/40/41) ──────────
//
// Plain models decoded from the new admin callables, imported by the pure-logic
// layer (screens/home/DashboardInsights.kt) so every rule is JVM-unit-testable and
// the callable is the single source of truth. JSON numbers may arrive as ints or
// doubles (firebase-bridge stringifies res.data), so numeric reads fall back
// through doubleOrNull. All throw on malformed JSON so the caller maps to
// WriteResult.Err (fail loud, never fake).

private fun JsonObject.intField(key: String): Int =
    this[key]?.jsonPrimitive?.let { it.intOrNull ?: it.doubleOrNull?.toInt() } ?: 0

private fun JsonObject.doubleField(key: String): Double =
    this[key]?.jsonPrimitive?.doubleOrNull ?: 0.0

private fun JsonObject.strField(key: String): String =
    this[key]?.jsonPrimitive?.contentOrNull ?: ""

/** AO-35 Route Optimizer: one optimized stop on the day's route. */
data class RouteStop(
    val order: Int,
    val sessionId: String,
    val kinfolkId: String,
    val household: String,
    val address: String,
    val arrivalEta: String,   // HH:MM
)

/** AO-35: a visit that could not be routed (fail-loud, e.g. no service address). */
data class RouteUnroutable(
    val sessionId: String,
    val household: String,
    val reason: String,
)

/** AO-35: the whole optimizeRoute result. */
data class RouteResult(
    val stops: List<RouteStop>,
    val totalMiles: Double,
    val totalMinutes: Int,
    val unroutable: List<RouteUnroutable>,
)

/**
 * Pure decode of the optimizeRoute body
 * `{stops:[{order,sessionId,kinfolkId,household,address,arrivalEta}], totalMiles,
 * totalMinutes, unroutable:[{sessionId,household,reason}]}`. Throws on malformed
 * JSON. Missing arrays decode to empty (no fabricated stops).
 */
internal fun decodeRouteResult(dataJson: String): RouteResult {
    val o = importedCountJson.parseToJsonElement(dataJson).jsonObject
    val stops = (o["stops"] as? JsonArray).orEmpty().mapNotNull { el ->
        val s = el as? JsonObject ?: return@mapNotNull null
        RouteStop(
            order = s.intField("order"),
            sessionId = s.strField("sessionId"),
            kinfolkId = s.strField("kinfolkId"),
            household = s.strField("household"),
            address = s.strField("address"),
            arrivalEta = s.strField("arrivalEta"),
        )
    }
    val unroutable = (o["unroutable"] as? JsonArray).orEmpty().mapNotNull { el ->
        val u = el as? JsonObject ?: return@mapNotNull null
        RouteUnroutable(
            sessionId = u.strField("sessionId"),
            household = u.strField("household"),
            reason = u.strField("reason"),
        )
    }
    return RouteResult(
        stops = stops,
        totalMiles = o.doubleField("totalMiles"),
        totalMinutes = o.intField("totalMinutes"),
        unroutable = unroutable,
    )
}

/** AO-40 Expense Quick-Log: one recorded expense. */
data class ExpenseItem(
    val _id: String,
    val kind: String,        // gas | parking | supplies | other
    val amountCents: Int,
    val note: String,
    val occurredAt: String,  // ISO
)

/** AO-40: the listExpenses result (rows + server-computed rolling totals). */
data class ExpenseSummary(
    val expenses: List<ExpenseItem>,
    val weekTotalCents: Int,
    val monthTotalCents: Int,
)

/**
 * Pure decode of the listExpenses body
 * `{expenses:[{_id,kind,amountCents,note,occurredAt}], weekTotalCents,
 * monthTotalCents}`. Throws on malformed JSON; missing rows decode to empty.
 */
internal fun decodeExpenseSummary(dataJson: String): ExpenseSummary {
    val o = importedCountJson.parseToJsonElement(dataJson).jsonObject
    val rows = (o["expenses"] as? JsonArray).orEmpty().mapNotNull { el ->
        val e = el as? JsonObject ?: return@mapNotNull null
        val id = e["_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        ExpenseItem(
            _id = id,
            kind = e.strField("kind"),
            amountCents = e.intField("amountCents"),
            note = e.strField("note"),
            occurredAt = e.strField("occurredAt"),
        )
    }
    return ExpenseSummary(
        expenses = rows,
        weekTotalCents = o.intField("weekTotalCents"),
        monthTotalCents = o.intField("monthTotalCents"),
    )
}

/** AO-41 Supplies Tracker: one tracked supply line. */
data class SupplyItem(
    val _id: String,
    val name: String,
    val onHand: Int,
    val par: Int,          // reorder threshold
    val unit: String,
)

/** AO-41: the listSupplies result (rows + server-computed low count). */
data class SupplySummary(
    val supplies: List<SupplyItem>,
    val lowCount: Int,
)

/**
 * Pure decode of the listSupplies body
 * `{supplies:[{_id,name,onHand,par,unit}], lowCount}`. Throws on malformed JSON;
 * missing rows decode to empty.
 */
internal fun decodeSupplySummary(dataJson: String): SupplySummary {
    val o = importedCountJson.parseToJsonElement(dataJson).jsonObject
    val rows = (o["supplies"] as? JsonArray).orEmpty().mapNotNull { el ->
        val s = el as? JsonObject ?: return@mapNotNull null
        val id = s["_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
        SupplyItem(
            _id = id,
            name = s.strField("name"),
            onHand = s.intField("onHand"),
            par = s.intField("par"),
            unit = s.strField("unit"),
        )
    }
    return SupplySummary(supplies = rows, lowCount = o.intField("lowCount"))
}

/** AO-39 Expiration Countdown: one expiration reminder. */
data class ExpirationItem(
    val _id: String,
    val label: String,
    val dateIso: String,     // YYYY-MM-DD
    val kinfolkId: String,
    val kind: String,        // gateCode | vetRecord | card | license | other
)

/**
 * Pure decode of the listExpirations body
 * `{expirations:[{_id,label,dateIso,kinfolkId,kind}]}`. Throws on malformed JSON;
 * a missing array decodes to empty. Server sorts by dateIso asc.
 */
internal fun decodeExpirations(dataJson: String): List<ExpirationItem> =
    (importedCountJson.parseToJsonElement(dataJson).jsonObject["expirations"] as? JsonArray)
        .orEmpty().mapNotNull { el ->
            val e = el as? JsonObject ?: return@mapNotNull null
            val id = e["_id"]?.jsonPrimitive?.contentOrNull?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            ExpirationItem(
                _id = id,
                label = e.strField("label"),
                dateIso = e.strField("dateIso"),
                kinfolkId = e.strField("kinfolkId"),
                kind = e.strField("kind"),
            )
        }

/**
 * Pure compute: given the full set of catalog keys and the set already bound to
 * templates, return the unbound keys (present in catalog, not yet bound), sorted
 * and de-duplicated. Case-sensitive (catalog keys are canonical ids).
 */
fun computeUnboundCatalogKeys(allCatalogKeys: List<String>, boundKeys: Set<String>): List<String> =
    allCatalogKeys.toSet().filter { it !in boundKeys }.sorted()

/** Pure compute: one-line summary of a batch result for fail-loud display. */
fun summarizeBatchResult(result: BatchBookingResult): String =
    if (result.failedCount == 0) "${result.updated} updated"
    else "${result.updated} updated, ${result.failedCount} failed"

/**
 * #1099: the reasons a batch could not apply, in plain words, or null when
 * nothing failed. An approval now books the visit for real, so a refusal (a
 * busy Google Calendar block, a closed day) arrives as a sentence per id; the
 * callable's two raw codes are put into words here. Distinct reasons only.
 */
fun batchFailureText(result: BatchBookingResult): String? {
    if (result.failed.isEmpty()) return null
    return result.failed.map { f ->
        when (val e = f.error.trim()) {
            "", "write-failed" -> "The change could not be saved."
            "not-found" -> "That booking was not found."
            else -> e
        }
    }.distinct().joinToString(" ")
}

/**
 * Verdict from the `verifyActivityLogChain` admin callable. [ok] true means the
 * SHA-256 chain validated end to end; [anomalyCode] (e.g. "seq_gap",
 * "prev_hash_mismatch", "entry_hash_mismatch", "head_mismatch") names the first
 * break when [ok] is false. [unchainedCount] is legacy/admin-SDK entries that
 * predate the chain and carry no `seq`.
 */
data class ChainVerifyResult(
    val ok: Boolean,
    val scanned: Int,
    val firstSeq: Int?,
    val lastSeq: Int?,
    val unchainedCount: Int,
    val anomalyCode: String?,
    val anomalySeq: Int? = null,
    val expectedEntryHash: String? = null,
    val actualEntryHash: String? = null,
)

/**
 * Result from the `recap_recent_comms` admin callable (Phase 1 Communicate
 * recipient intel). [recap] is the AI-generated one-to-two sentence summary
 * of recent communications; [lastAt] is the ISO-8601 timestamp of the most
 * recent source message; [sourceCount] is how many messages were sampled.
 */
data class CommsRecap(
    val recap: String,
    val lastAt: String,
    val sourceCount: Int,
)

// ---------- Tags (wire decode) ----------
// [TagDef] / [TagColor] themselves live in TagModels.kt alongside the pure tag
// helpers. What lives here is the DEFENSIVE decode of the two places tags touch
// Firestore: the flat `tags` name list on a kinfolk / kin doc, and the two
// vocabularies on the business_settings doc.

/** Reads a JSON value as a String, or null when it is absent, null, or not a string. */
private fun JsonElement?.tagStringOrNull(): String? =
    (this as? JsonPrimitive)?.takeIf { it.isString }?.content

/**
 * Decodes a Firestore `string[]` field defensively: keeps only String entries and
 * yields an empty list for a missing field, an explicit null, or a non-array value.
 * Mirrors the React admin's `arr()` guard (api/kinView.ts:67-72,
 * api/kinfolkProfile.ts:65-66), which drops malformed rows rather than failing.
 *
 * This has to be a serializer rather than just a Kotlin default. Only the wasm read
 * path sets `coerceInputValues`; the desktop codec (JvmFirestoreRest.codec) does not,
 * so an explicit null on a plain `List<String>` throws there and the defensive
 * collection decode drops the WHOLE document. A single Boolean inside the array does
 * the same on every platform. Both are the deserialization crash cluster fixed on
 * android on 2026-07-19; do not reintroduce it here.
 */
object TolerantStringListSerializer : KSerializer<List<String>> {
    private val delegate = ListSerializer(String.serializer())
    override val descriptor: SerialDescriptor = delegate.descriptor

    override fun deserialize(decoder: Decoder): List<String> {
        val jsonDecoder = decoder as? JsonDecoder
            ?: return runCatchingCancellable { delegate.deserialize(decoder) }.getOrDefault(emptyList())
        val array = jsonDecoder.decodeJsonElement() as? JsonArray ?: return emptyList()
        return array.mapNotNull { it.tagStringOrNull() }
    }

    override fun serialize(encoder: Encoder, value: List<String>) {
        delegate.serialize(encoder, value)
    }
}

/**
 * #1370, #1908: decodes a text field that may hold an explicit null (the portal
 * clears a Kin's care text with null, and the mirror carried that null onto the
 * flat doc before it learned to write ""), or nothing at all, as "". The desktop
 * codec does not coerce, so a null on a plain `String` throws and the defensive
 * collection decode drops the WHOLE Kin from the list. A non-string value reads
 * as its text. Encodes as a plain string.
 */
object TolerantStringSerializer : KSerializer<String> {
    override val descriptor: SerialDescriptor = String.serializer().descriptor
    override fun deserialize(decoder: Decoder): String {
        val jsonDecoder = decoder as? JsonDecoder
            ?: return runCatchingCancellable { decoder.decodeString() }.getOrDefault("")
        val el = jsonDecoder.decodeJsonElement()
        val prim = el as? JsonPrimitive ?: return ""
        if (el is JsonNull) return ""
        return prim.content
    }
    override fun serialize(encoder: Encoder, value: String) {
        encoder.encodeString(value)
    }
}

/**
 * Decodes a `householdTags` / `petTags` vocabulary, keeping only well-formed
 * `{ name, color: { token, css }, icon }` rows. Reproduces `decodeTagDefs`
 * (React api/settings.ts:241-255) drop for drop: skip a row that is not an object,
 * whose `name` is not a string or trims to "", whose `icon` is not a string, whose
 * `color` is not an object, or whose `color.token` / `color.css` is not a string.
 * A kept row's `name` is stored UNTRIMMED, exactly as written (:252): the trim is
 * only used to decide whether the row is blank.
 *
 * Never throws. A hand-edited or half-written vocabulary must not take down the
 * whole business_settings read.
 */
object TolerantTagDefListSerializer : KSerializer<List<TagDef>> {
    private val delegate = ListSerializer(TagDef.serializer())
    override val descriptor: SerialDescriptor = delegate.descriptor

    override fun deserialize(decoder: Decoder): List<TagDef> {
        val jsonDecoder = decoder as? JsonDecoder
            ?: return runCatchingCancellable { delegate.deserialize(decoder) }.getOrDefault(emptyList())
        val array = jsonDecoder.decodeJsonElement() as? JsonArray ?: return emptyList()
        return array.mapNotNull { row ->
            val obj = row as? JsonObject ?: return@mapNotNull null
            val name = obj["name"].tagStringOrNull() ?: return@mapNotNull null
            if (name.trim().isEmpty()) return@mapNotNull null
            val icon = obj["icon"].tagStringOrNull() ?: return@mapNotNull null
            val color = obj["color"] as? JsonObject ?: return@mapNotNull null
            val token = color["token"].tagStringOrNull() ?: return@mapNotNull null
            val css = color["css"].tagStringOrNull() ?: return@mapNotNull null
            TagDef(name = name, color = TagColor(token = token, css = css), icon = icon)
        }
    }

    override fun serialize(encoder: Encoder, value: List<TagDef>) {
        delegate.serialize(encoder, value)
    }
}

// ---------- Models ----------
// Field names mirror what the AuntieOS Android app writes to Firestore
// (see android/.../data/model/Models.kt). _id is the Firestore document id.

@Serializable
data class Kinfolk(
    val _id: String = "",
    val firstName: String = "",
    val lastName:  String = "",
    val phoneNumber: String = "",
    val email: String = "",
    val profilePictureUrl: String = "",
    val status: String = "active",
    /**
     * #1957: written only by the owner-only `setKinfolkArchived` callable (#2161),
     * read so the profile can say when and why. Never written by this client
     * ([KINFOLK_ARCHIVE_KEYS]).
     */
    val archivedAt: String = "",
    val archivedReason: String = "",
    val outstandingBalance: String = "0.00",
    /**
     * Household tag NAMES, resolved against `business_settings.householdTags` at
     * render time. Flat `string[]`, no color and no icon: the vocabulary owns those.
     * Decoded through [TolerantStringListSerializer] because updateKinfolk re-writes
     * the whole document, so a legacy or malformed value must degrade to "no tags"
     * rather than drop the kinfolk out of the directory.
     */
    @Serializable(with = TolerantStringListSerializer::class)
    val tags: List<String> = emptyList(),

    /**
     * The household's last change. Live on 8 of 12 kinfolk, stored as a String
     * (unlike `kin.updatedAt`, which is a Timestamp) so the serializer accepts
     * either spelling. Read by "Recently Updated" (#2155); every desktop
     * kinfolk update stamps it through [withKinfolkUpdatedAt].
     */
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val updatedAt: String = "",

    /**
     * #1953, #2171. When the household came into existence: server time from the
     * `createKinfolk` callable, or a migrated household's original creation date
     * (`createdAtSource` "original"). Read by the Directory's date sorts only
     * (Recently Updated falls back to it); [KINFOLK_SERVER_STAMPED_KEYS] keeps it
     * out of every desktop write. Timestamp or ISO string, read as ISO.
     */
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val createdAt: String = "",
    /** Where [createdAt] came from: blank or `live`, `original`, or `import` (an import date, not a creation date). */
    val createdAtSource: String = "",

    // Contact & Identity
    val secondaryPhone: String = "",
    val secondaryEmail: String = "",
    val preferredContactMethod: String = "Text",
    val bestTimeToContact: String = "",

    // Home & Access
    val serviceAddress: String = "",
    val gateCode: String = "",
    val parkingInstructions: String = "",
    val entryNotes: String = "",
    val wifiName: String = "",
    val wifiPassword: String = "",

    // Emergency Contacts
    val emergencyContactName: String = "",
    val emergencyContactPhone: String = "",
    val emergencyContactRelation: String = "",
    /**
     * #829. Read-only here: written ONLY by the saveEmergencyContacts callable.
     * Raw JSON because REST decodes its Timestamps to strings; `kinfolkWriteJson`
     * removes it (and the flat triple above) from every kinfolk write so a desktop
     * save cannot rewrite or delete it. Read through `emergencyContactsOf`.
     */
    val emergencyContacts: JsonElement? = null,

    // Household-level Vet Clinic (lives on Kinfolk, not Kin)
    val vetClinicName: String = "",
    val vetClinicPhone: String = "",
    val vetClinicAddress: String = "",

    // Admin & Relationship
    val internalNotes: String = "",
    val referralSource: String = "",
    val joinDate: String = "",

    /**
     * Time-bounded override on [preferredContactMethod] set by the comms reconcile
     * pipeline. When non-null and the current time is within
     * [ContactOverride.effectiveFrom..effectiveUntil], notification + compose UI
     * MUST prefer [ContactOverride.channel] over [preferredContactMethod].
     */
    val contactOverride: ContactOverride? = null,

    // Phase 14: answers to admin-authored form_schemas placed on KINFOLK
    // (appliesTo == "KINFOLK"), keyed by field id. Mirrors Kin.formValues.
    val formValues: Map<String, String> = emptyMap(),
) {
    val displayName: String
        get() = "$firstName $lastName".trim().ifBlank { "Unnamed Kinfolk" }
}

@Serializable
data class ContactOverride(
    val channel: String = "",            // text, email, phone, none
    val effectiveFrom: String = "",      // ISO-8601
    val effectiveUntil: String = "",     // ISO-8601, blank = open-ended
    val note: String = "",               // free-text reason
    val sourceLogType: String = "",      // sms | email | voicemail | call
    val sourceLogId: String = "",
    val setAt: String = "",
)

/**
 * Kin care session - the unit of work for a visit. Sessions move through a status
 * lifecycle (SCHEDULED → ON_MY_WAY → ARRIVED → DEPARTED → COMPLETED) and the GPS
 * route + KinTales (visit reports) attach to the session for the kinfolk's eyes.
 *
 * Field shape mirrors `data/model/Models.kt#KinCareSession` on the Android side
 * so the same `kin_care_sessions` documents deserialize cleanly here.
 */
@Serializable
/** AO-25: one visit in a multi-date/recurring request. [startTimeMs] is epoch ms
 *  from the operator's LOCAL wall-clock pick. [serviceId] optional (server resolves). */
data class NewBookingVisitInput(
    val startTimeMs: Long,
    val serviceName: String,
    val endTimeMs: Long? = null,
    val serviceId: String? = null,
)

/** AO-25: createMultiDateBookingRequest result (created envelope + its visits). */
data class MultiDateBookingResult(
    val batchId: String,
    val visitCount: Int,
    val visitIds: List<String>,
)

data class KinCareSession(
    val _id: String = "",
    val kinId: String = "",
    val kinfolkId: String = "",
    val kinIds: List<String> = emptyList(),
    // #2032: the names of [kinIds], stamped on the visit by every server writer.
    val kinNames: List<String> = emptyList(),
    val kinfolkName: String = "",
    val sourceBookingId: String = "",
    val invoiceId: String = "",            // FK -> invoices/{id} when session is attributed to an invoice
    val startTime: String = "",
    val endTime: String = "",
    val serviceType: String = "",
    val serviceDurationMinutes: Int = 0,
    val notes: String = "",
    val kinfolkNotes: String = "",
    val status: String = "SCHEDULED",
    val onMyWayAt: String = "",
    val arrivedAt: String = "",
    val departedAt: String = "",
    val completedAt: String = "",
    val visitRouteId: String = "",
    // Finalised GPS route + stats baked onto the session when DEPARTED fires
    // (buildGpsSummary in Auntie Time). Mirrors android KinCareSession.gpsSummary
    // so the SENT KinTale report + composer can render real Distance/Duration
    // without re-reading the breadcrumb subcollection. Null when GPS never ran.
    val gpsSummary: GpsSummary? = null,
    val etaMinutesAway: Int = 0,
    val reportIds: List<String> = emptyList(),
    val sentReportCount: Int = 0,
    // Still written by every send batch (installed Android builds read it), and
    // read by nothing on this console since #2123: a KinTale no longer completes
    // a visit.
    val autoCompleteEligible: Boolean = false,
    // #2123: stamped true by the server when it completes this visit with
    // "KinTale required" on and no KinTale sent; the send batch writes it false.
    // Absent is false. See data/KinTaleOwed.kt.
    val kinTaleDue: Boolean = false,
    // #2250: when "Undo departed" closes for this visit, an ISO instant the
    // server stamps as the departure lands. Never written from here. See
    // screens/sessions/UndoDeparted.kt.
    val undoDepartedUntil: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",

    // Phase 14: answers to admin-authored form_schemas. A booking-create field
    // (appliesTo == "BOOKING") and a visit-day field (appliesTo == "SESSION") both
    // persist into this one map on the kin_care_sessions doc, keyed by field id;
    // each render context filters its own schemas by appliesTo. Mirrors Kin.formValues.
    val formValues: Map<String, String> = emptyMap(),

    // NOTE-53: MyTribe booking-envelope IDs. When a session originates from an
    // incoming MyTribe kinCare request these locate the originating doc at
    //   families/{kinfolkId}/bookings/{kinCareBatchId}/kinCares/{kinCareVisitId}
    // so that dispatchVisitNotification can route via the server-preferred
    // batchId+visitId pair instead of the legacy sourceBookingId. Mirrors
    // android data/model/Models.kt#KinCareSession.kinCareBatchId / kinCareVisitId.
    val kinCareBatchId: String? = null,   // -> families/{kinfolkId}/bookings/{batchId}
    val kinCareVisitId: String? = null,   // -> .../kinCares/{visitId}
)

/**
 * #2268: a stored `kin_care_sessions.status` as the upper-case code every
 * screen compares against. A called-off visit is stored three ways
 * (`CANCELLED`, `cancelled`, and the one-L `CANCELED` older and imported rows
 * carry), and the server reads all three as cancelled
 * (`normalizeBookingStatus`). Every other code is only trimmed and
 * upper-cased, so an unknown one keeps its own text. Android's twin is
 * `data/model/Models.kt#visitStatusCode`.
 */
fun visitStatusCode(raw: String?): String {
    val code = raw?.trim()?.uppercase().orEmpty()
    return if (code == "CANCELED") "CANCELLED" else code
}

@Serializable
data class GeneratedDraft(
    val _id: String = "",
    val status: String = "pending",
    val generatedCopy: String = "",
    val communicationType: String = "",
    val kinfolkId: String = "",
    val kinfolkName: String = "",
    val createdOn: String = "",
    val approvedAt: String = "",
    // #1563: the SECOND writer's spellings. `web/functions/generate.js` writes this
    // same collection in snake_case, so a draft it wrote decoded here with no
    // household and no copy. Read through the accessors below, which take the
    // first non-blank of the two.
    val kinfolk_id: String = "",
    val kinfolk_name: String = "",
    val generated_copy: String = "",
    val communication_type: String = "",
    val generated_at: String = "",
    val generatedTitle: String = "",
    val generated_title: String = "",
    /** #1563: the kin_care_reports id this draft was sent as; set by `publishGeneratedDraft`. */
    val publishedReportId: String = "",
    /**
     * #2293: what the last `sendHouseholdPush` attempt answered for a Push
     * draft (sent, listed or held) and why. Stamped by the server, never null.
     */
    val pushOutcome: String = "",
    val pushReason: String = "",
    /**
     * #2428: when `sendGeneratedDraft` handed an Email or Text draft to the
     * provider. Set means the household has it. Stamped by the server only.
     */
    val sentAt: String = "",
    /**
     * #2452: the server's claim on an Email or Text draft while it sends, and
     * its mark when the send got no answer. A claim with no [sentAt] beside it
     * is a send nobody can vouch for. Stamped by the server only.
     */
    val sendClaimedAt: String = "",
    val sendUnconfirmedAt: String = "",
    /** #2912: the notes it was written from, in either writer's spelling. Read through [notes]. */
    val raw_notes: String = "",
    val rawNotes: String = "",
) {
    fun notes(): String = raw_notes.trim().ifBlank { rawNotes.trim() }

    /**
     * #2428: a Push the household was sent: on their notifications list, and
     * on their phone when the answer is `sent`. It opens as sent, with no
     * Approve and no Delete. A held Push and an unanswered one reached nobody
     * and are not this.
     */
    val isSentPush: Boolean get() =
        type().lowercase() == "push" && status.trim().lowercase() == "approved" && pushOutcome.trim() in setOf("sent", "listed")
    /**
     * #2428: the channel an Email or Text draft went out on (`email` or `sms`),
     * or null when the draft is not one or has not gone. Gone means stamped
     * [sentAt], or approved: approving one is what sends it, on every version
     * of every client, so an approved one with no stamp went out the old way.
     * The type counts when either spelling carries it.
     */
    val sentMessageChannel: String? get() {
        val types = setOf(communicationType.trim().lowercase(), communication_type.trim().lowercase())
        val channel = when {
            "email" in types -> "email"
            "sms" in types -> "sms"
            else -> return null
        }
        return if (sentAt.isNotBlank() || status.trim().lowercase() == "approved") channel else null
    }
    /** #2428: already went to its household as a KinTale, a Push, an Email or a Text. */
    val wentOut: Boolean get() = isPublished || isSentPush || sentMessageChannel != null

    /**
     * #2452: where an Email or Text draft stands, read off the stamps the
     * server writes, or null for any other type and for one nobody approved.
     * The server reads them the same way (`draftSendStanding`), and so do the
     * web admin and the phone. Asked before anything says "sent":
     * [sentMessageChannel] is also set for a send that got no answer.
     */
    @OptIn(kotlin.time.ExperimentalTime::class)
    fun messageStanding(nowMs: Long): MessageDraftStanding? {
        if (sentMessageChannel == null) return null
        if (sentAt.isNotBlank()) return MessageDraftStanding.Sent
        if (sendClaimedAt.isBlank()) return MessageDraftStanding.Approved
        if (sendUnconfirmedAt.isNotBlank()) return MessageDraftStanding.Unconfirmed
        val claimedMs = runCatching { kotlin.time.Instant.parse(sendClaimedAt.trim()).toEpochMilliseconds() }.getOrNull()
            ?: return MessageDraftStanding.Unconfirmed
        return if (nowMs - claimedMs < DRAFT_SEND_LEASE_MS) MessageDraftStanding.Sending else MessageDraftStanding.Unconfirmed
    }

    /**
     * #2440: where the KinTales list files a Communicate draft that is past
     * approving, or null for every other draft (the Drafts bucket has its own
     * rule, and a sent KinTale is listed as its report).
     */
    fun listPlace(nowMs: Long): DraftListPlace? {
        if (isPublished) return null
        if (isSentPush) return DraftListPlace.Sent
        // #2457: approving a Social post, Blog post or General draft saves it
        // and sends nothing. It is not Sent, and not a draft any more.
        if (type().trim().lowercase() in SAVED_ONLY_DRAFT_TYPES && status.trim().lowercase() == "approved") {
            return DraftListPlace.Approved
        }
        return when (messageStanding(nowMs)) {
            MessageDraftStanding.Sent, MessageDraftStanding.Approved -> DraftListPlace.Sent
            MessageDraftStanding.Unconfirmed -> DraftListPlace.Unconfirmed
            MessageDraftStanding.Sending -> DraftListPlace.Sending
            null -> null
        }
    }

    /**
     * #2293: an approved Push draft the server held back. Nothing reached the
     * household, so KinTales lists it under Drafts again and Communicate opens
     * it with its Try again. Not part of [isUnsent]: Home's count is unchanged.
     */
    val isHeldPush: Boolean get() =
        type().lowercase() == "push" && status.trim().lowercase() == "approved" && pushOutcome.trim() == "held"
    /**
     * #2381: an approved Push draft with no answer on it. Its send was cut off
     * (a dropped connection, a timeout) before the server could say what
     * happened, so it is listed under Drafts and opens with Try again, like a
     * held one. Not part of [isUnsent] either.
     */
    val isUnansweredPush: Boolean get() =
        type().lowercase() == "push" && status.trim().lowercase() == "approved" && pushOutcome.isBlank()

    fun householdId(): String = kinfolkId.trim().ifBlank { kinfolk_id.trim() }
    fun household(): String = kinfolkName.trim().ifBlank { kinfolk_name.trim() }
    fun body(): String = generatedCopy.ifBlank { generated_copy }
    fun type(): String = communicationType.trim().ifBlank { communication_type.trim() }
    /**
     * #1999 (ruling 2026-12-01, option a): a KinTale draft: `visit_report`,
     * blank or any type the composer does not offer. An Email, Text, Push,
     * Social, Blog or General draft is Communicate's, listed under Saved drafts
     * there and never under KinTales > Drafts or Home's "KinTales pending".
     * The same set web and Android read.
     */
    val isKinTaleDraft: Boolean get() = type().lowercase() !in COMMUNICATE_DRAFT_TYPES
    /**
     * #1999: a Communicate draft the KinTales list used to file under Drafts:
     * unsent, a held or unanswered Push, or an Email or Text still being sent.
     * One that went out, or whose send got no answer, keeps its place under
     * Sent or Needs another look on KinTales (#2440, #2452).
     */
    fun isSavedCommunicateDraft(nowMs: Long): Boolean =
        !isKinTaleDraft && !isPublished &&
            (isUnsent || isHeldPush || isUnansweredPush || listPlace(nowMs) == DraftListPlace.Sending)
    fun title(): String = generatedTitle.trim().ifBlank { generated_title.trim() }
    fun created(): String = createdOn.trim().ifBlank { generated_at.trim() }
    /** Already sent to the household as a KinTale. */
    val isPublished: Boolean get() = publishedReportId.isNotBlank()
    /**
     * Not sent, and in a status that means nobody has signed it off: `pending`
     * (n8n era), `generated` (generate.js) or blank. The positive match the web
     * list makes; `approved` and anything unknown are not "waiting".
     */
    val isUnsent: Boolean get() = !isPublished && status.trim().lowercase() in setOf("pending", "generated", "")
}

/**
 * #1563: the drafts waiting on a decision, newest first: Home's "KinTales
 * pending" rows and its "KinTales to review" count, and the KinTales list's
 * Drafts bucket. Pure; tested.
 */
fun draftsAwaitingReview(drafts: List<GeneratedDraft>): List<GeneratedDraft> =
    // #1850: with copy to review, the rule web and Android count by.
    // #1999: KinTale drafts only; Email, Text and Push drafts are Communicate's.
    drafts.filter { it.isKinTaleDraft && it.isUnsent && it.body().isNotBlank() }.sortedByDescending { it.created() }

/**
 * #2915: how many visit KinTales are still in DRAFT. They are KinTale drafts waiting to be sent,
 * listed under the KinTales Drafts bucket, so Home's "KinTales to review" counts them with the
 * generated drafts and the two numbers agree. The console lists whole collections, so this is a
 * count over every row, not a page. Pure; tested.
 */
fun kinTaleDraftReportCount(reports: List<KinCareReport>): Int =
    reports.count { it.status.trim().equals("DRAFT", ignoreCase = true) }
/** #1999: the Communicate composer's copy formats; every other draft type is a KinTale. */
val COMMUNICATE_DRAFT_TYPES: Set<String> = setOf("email", "sms", "push", "social_post", "blog_post", "general")

/** #1999: Communicate > Saved drafts, newest first. Pure; tested. */
fun savedCommunicateDrafts(drafts: List<GeneratedDraft>, nowMs: Long): List<GeneratedDraft> =
    drafts.filter { it.isSavedCommunicateDraft(nowMs) }.sortedByDescending { it.created() }

/**
 * #2293: the drafts KinTales files under Drafts: every one awaiting review, plus
 * an approved Push draft the server held, so it can be opened and sent again.
 * #2381: and one whose send never answered, which used to drop off this list.
 * Home keeps [draftsAwaitingReview]. Pure; tested.
 */
fun kinTaleListDrafts(drafts: List<GeneratedDraft>): List<GeneratedDraft> =
    // #1999: KinTale drafts only. A Communicate draft waiting to be sent, held
    // Pushes included, is listed in Communicate > Saved drafts.
    drafts.filter { it.isKinTaleDraft && (it.isUnsent || it.isHeldPush || it.isUnansweredPush) }
        .sortedByDescending { it.created() }

/** How long the server's claim reads as "being sent right now" (`DRAFT_SEND_LEASE_MS` on the server). */
const val DRAFT_SEND_LEASE_MS = 120_000L

/**
 * #2452: an Email or Text draft that is past approving.
 *
 *  - [Sent]: stamped `sentAt`, the provider took it.
 *  - [Sending]: claimed under two minutes ago, the send is running.
 *  - [Unconfirmed]: the send got no answer, or its claim was left by a call
 *    that died. It may have reached the household. It is not sent again from
 *    this draft.
 *  - [Approved]: approved with no stamp and no claim. An older version of the
 *    app approved it and sent it.
 */
enum class MessageDraftStanding { Sent, Sending, Unconfirmed, Approved }

/**
 * #2440: the places the KinTales list files a Communicate draft that is past
 * approving. #2457: [Approved] is an approved Social post, Blog post or
 * General draft, saved and sent to nobody.
 */
enum class DraftListPlace { Sent, Unconfirmed, Sending, Approved }

/** #2457: the Communicate types the app never sends; approving one saves it. */
val SAVED_ONLY_DRAFT_TYPES: Set<String> = setOf("social_post", "blog_post", "general")

/**
 * #2440: the Communicate drafts the KinTales list files outside Drafts, newest
 * first: the ones that went out (under Sent), and an Email or Text whose send
 * got no answer or is still running. The list dropped all of them, so a sent
 * Email, Text or Push could not be found from it. Pure; tested.
 */
fun kinTaleGoneDrafts(drafts: List<GeneratedDraft>, nowMs: Long): List<GeneratedDraft> =
    drafts.filter { it.listPlace(nowMs) != null }.sortedByDescending { it.created() }

/**
 * #2440: the generated drafts one bucket lists. [unsent] is the Drafts bucket
 * as it was; [gone] are filed by [GeneratedDraft.listPlace]: Sent for one that
 * went out, Needs another look for an Email or Text whose send got no answer
 * (#2452), and Drafts for one still being sent. [bucket] is the bucket's name.
 * Pure; tested.
 */
fun kinTaleDraftsInBucket(
    bucket: String,
    unsent: List<GeneratedDraft>,
    gone: List<GeneratedDraft>,
    nowMs: Long,
): List<GeneratedDraft> {
    fun placed(place: DraftListPlace) = gone.filter { it.listPlace(nowMs) == place }
    return when (bucket) {
        "Failed" -> placed(DraftListPlace.Unconfirmed)
        // #1999: a Communicate draft still being sent is in Communicate >
        // Saved drafts; only a KinTale one could be filed here.
        "Drafts" -> unsent + placed(DraftListPlace.Sending).filter { it.isKinTaleDraft }
        "Sent" -> placed(DraftListPlace.Sent)
        "Approved" -> placed(DraftListPlace.Approved)
        else -> emptyList()
    }
}

/** #2440: the words on a draft row's pill, by where the list files it. Pure; tested. */
fun kinTaleDraftPillLabel(place: DraftListPlace?): String = when (place) {
    DraftListPlace.Sent -> "Sent"
    DraftListPlace.Unconfirmed -> "Not confirmed"
    DraftListPlace.Sending -> "Sending"
    DraftListPlace.Approved -> "Approved"
    // #1598: "Draft" everywhere, never the stored `pending` / `generated`.
    null -> "Draft"
}

/**
 * KinCareReport - the "KinTale" visit recap that goes home to a kinfolk after a
 * session. One session can have many reports (multi-day visits, midway updates).
 *
 * The Android model carries a `fieldResponses: Map<String, FieldResponse>` for
 * dynamic-template answers; we omit it here because the list view doesn't need
 * it and `ignoreUnknownKeys` will drop it cleanly. Add it back when the detail
 * view lands.
 */
@Serializable
data class KinCareReport(
    val _id: String = "",
    val sessionId: String = "",
    val kinfolkId: String = "",
    val kinfolkName: String = "",
    val authorId: String = "",
    val authorDisplayName: String = "",
    val kinIds: List<String> = emptyList(),
    val serviceType: String = "",
    val visitDate: String = "",
    val arrivedAt: String = "",
    val departedAt: String = "",
    val visitRouteId: String = "",
    val templateId: String = "",
    val title: String = "",
    val bodyCopy: String = "",
    // #2052: the Auntie's own typed notes, kept from the moment she took a
    // draft Ask Auntie wrote, so "Back to my notes" still works after the
    // composer is closed and reopened. Blank means nothing to put back. Staff
    // only: this collection has no Kinfolk read, the portal's feed copies named
    // fields, and the send removes both. Always text, never null.
    val keptNotes: String = "",
    // #2052: the draft as it went into the note when she took it. With it,
    // asking Auntie again after a reopen still works from her notes while the
    // note is the untouched draft.
    val keptNotesDraft: String = "",
    val fieldResponses: Map<String, FieldResponse> = emptyMap(),
    val petMoodSelections: Map<String, String> = emptyMap(),
    val mediaFileIds: List<String> = emptyList(),
    val status: String = "DRAFT",
    val sentAt: String = "",
    val sentVia: String = "",
    val deliveryReceiptId: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",

    // ---- Orphan-triage fields (May-17 migration backfill UI) ----
    // Empty `triageStatus` means "not yet triaged". After admin action, set to
    // one of: "assigned" | "duplicate" | "archived_bad_data". The companion fields
    // (triagedAt/triagedBy/duplicateOfReportId/archiveReason) carry the audit
    // info. Shape mirrors the Android sibling so a single Firestore doc
    // round-trips on both platforms.
    val triageStatus: String = "",
    val triagedAt: String = "",
    val triagedBy: String = "",
    val duplicateOfReportId: String = "",
    val archiveReason: String = "",

    // Phase 14: answers to admin-authored form_schemas placed on KINTALE
    // (appliesTo == "KINTALE"), keyed by field id. DISTINCT from [fieldResponses]
    // (which are KinTale-template answers): formValues are admin-defined custom
    // schema fields, fieldResponses are the report template's structured fields.
    val formValues: Map<String, String> = emptyMap(),
    // #2058: a SENT tale's own copy of its care tasks, stamped by the server in
    // the write that sent it. Read only: this console never edits it, so the
    // field diff of an update never carries it.
    val careTasks: CareTaskCopy? = null,
)

/**
 * True when this report is a migration-orphan that still needs admin attention:
 * no kinfolk linked, no triage decision yet, and `sentVia` matches one of the
 * pass-1 ("legacy_orphan") or pass-2 ("legacy_visit_logs") backfill markers
 * the May-17 migration scripts wrote.
 */
/**
 * The template a NEW KinTale is written against: an active template whose
 * service keys name [serviceType], else the active default, else the built-in.
 * #1591: an archived template is never picked. Pure; tested.
 */
fun pickActiveTemplate(templates: List<KinTaleTemplate>, serviceType: String): KinTaleTemplate {
    val active = templates.filter { it.isActive && !it.archived }
    val needle = serviceType.lowercase().trim()
    val match = active.firstOrNull { tpl -> tpl.serviceTypeKeys.any { it.lowercase().trim() == needle } }
    return match ?: active.firstOrNull { it.isDefault } ?: DefaultKinTaleTemplate.template
}
fun KinCareReport.isUntriagedOrphan(): Boolean =
    kinfolkId.isBlank() && triageStatus.isBlank() &&
    sentVia in setOf("legacy_orphan", "legacy_visit_logs")

/**
 * #1631: whether this report may offer Delete. A saved (has an id), unsent
 * draft: status DRAFT, no `sentAt`, not an untriaged orphan. The server's three
 * refusals, so the control never appears where it can only be refused. Pure;
 * tested.
 */
fun KinCareReport.canDeleteAsDraft(): Boolean =
    _id.isNotBlank() &&
        status.trim().uppercase() == "DRAFT" &&
        sentAt.isBlank() &&
        !isUntriagedOrphan()

// --- Comms log models - one per channel, all written to Firestore by the
// inbound pipeline and consumed by the four log screens. Field shape mirrors
// `data/model/Models.kt` on the Android side.

@Serializable
data class VoicemailLog(
    val _id: String = "",
    val kinfolkId: String? = null,
    val kinfolkName: String = "",
    val callerNumber: String = "",
    val transcript: String = "",
    val audioUrl: String = "",
    val durationSec: Int = 0,
    val direction: String = "inbound",
    val timestamp: String = "",
    val twilioCallSid: String = "",

    val replyStatus: String = "unread",       // unread | read | replied | dismissed
    val repliedAt: String = "",
    val replyLogId: String = "",

    val reconcileStatus: String = "pending",  // pending | applied | skipped | failed
    val reconciledAt: String = "",
    val reconcileNotes: String = "",
)

@Serializable
data class CallLog(
    val _id: String = "",
    val kinfolkId: String? = null,
    val kinfolkName: String = "",
    val counterpartNumber: String = "",
    val direction: String = "inbound",        // inbound | outbound
    val status: String = "",                  // answered | missed | declined | voicemail
    val transcript: String = "",
    val recordingUrl: String = "",
    val durationSec: Int = 0,
    val timestamp: String = "",
    val twilioCallSid: String = "",
    val voicemailLogId: String = "",

    val reconcileStatus: String = "pending",
    val reconciledAt: String = "",
    val reconcileNotes: String = "",
)

@Serializable
data class SmsMessage(
    val _id: String = "",
    val kinfolkId: String? = null,
    val kinfolkName: String = "",
    val counterpartNumber: String = "",
    val direction: String = "inbound",
    val subType: String = "sms",              // sms | mms | rcs
    val body: String = "",
    val mediaUrls: List<String> = emptyList(),
    val threadId: String = "",
    val timestamp: String = "",
    val twilioMessageSid: String = "",
    val status: String = "",

    val reconcileStatus: String = "pending",
    val reconciledAt: String = "",
    val reconcileNotes: String = "",
)

@Serializable
data class EmailMessage(
    val _id: String = "",
    val kinfolkId: String? = null,
    val kinfolkName: String = "",
    val fromAddress: String = "",
    val toAddresses: List<String> = emptyList(),
    val ccAddresses: List<String> = emptyList(),
    val subject: String = "",
    val body: String = "",
    val bodyHtml: String = "",
    val attachmentUrls: List<String> = emptyList(),
    val threadId: String = "",
    val direction: String = "inbound",
    val timestamp: String = "",
    val providerMessageId: String = "",
    val status: String = "",

    val reconcileStatus: String = "pending",
    val reconciledAt: String = "",
    val reconcileNotes: String = "",
)

@Serializable
data class Kin(
    val _id: String = "",
    val kinfolkId: String = "",
    val name: String = "",
    val species: String = "Dog",
    @Serializable(with = TolerantStringSerializer::class) val breed: String = "",
    @Serializable(with = TolerantStringSerializer::class) val age: String = "",
    @Serializable(with = TolerantStringSerializer::class) val sex: String = "",
    @Serializable(with = TolerantStringSerializer::class) val weight: String = "",
    val status: String = "active",
    val profilePictureUrl: String = "",   // Kin photo; parity with android Kin.profilePictureUrl

    /**
     * Pet tag NAMES, resolved against `business_settings.petTags` at render time.
     * MANDATORY on this model, not optional: before #895 [FirestoreClient.updateKin]
     * re-wrote the whole document, so before this field existed every Kotlin save of a
     * pet silently wiped a tag list the React admin had written. Saves now merge only
     * changed fields, but the field stays so tags can be read and edited.
     * See [TolerantStringListSerializer].
     */
    @Serializable(with = TolerantStringListSerializer::class)
    val tags: List<String> = emptyList(),

    /**
     * Round-trip-only fields. Before #895 [FirestoreClient.updateKin] re-wrote the
     * whole document, so any field absent from this model was DESTROYED on every
     * Kotlin save. Kin saves now send only the fields the operator changed, so a
     * field this model lacks survives; these two stay on the model all the same.
     *
     * Both are live: `familyKinPath` is set on 24 of 24 kin and `updatedAt` on 23
     * (as a Firestore Timestamp, hence the serializer). Neither is read by this
     * tree; they exist so a desktop save preserves what the React admin and the
     * backfill scripts wrote.
     *
     * ABSENT ON PURPOSE: `photos`. It is a Baserow-era field and Baserow is
     * retired. Across the live database every Baserow-shaped media field is
     * empty or absent (kin.photos empty on 1 of 24, the_411.gallery empty on 8
     * of 23, kinfolk.media absent entirely) - there is not one non-empty
     * instance. Real media lives in the `media_files` collection. Do NOT port
     * `BaserowFile` here to "fix" the round-trip: it would add a dead type to
     * carry a field nothing writes.
     */
    val familyKinPath: String = "",
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val updatedAt: String = "",

    // Extended care fields (mirror Android model). #1908: each text field reads a
    // null or missing value as "" (TolerantStringSerializer), never dropping the Kin.
    @Serializable(with = TolerantStringSerializer::class) val colorMarkings: String = "",
    val spayedNeutered: Boolean = false,
    @Serializable(with = TolerantStringSerializer::class) val staysAs: String = "",
    @Serializable(with = TolerantStringSerializer::class) val routine: String = "",
    @Serializable(with = TolerantStringSerializer::class) val trainingCommands: String = "",
    @Serializable(with = TolerantStringSerializer::class) val feedingBrand: String = "",
    @Serializable(with = TolerantStringSerializer::class) val vaccinations: String = "",
    /** #1908 kin-meds: ONE field with the household's Medications (the mirror carries it both ways). */
    @Serializable(with = TolerantStringSerializer::class) val medicationHealthNotes: String = "",
    /** Legacy free-text vet note. No longer an input (#1908 kin-vet); shown only when no clinic resolves. */
    @Serializable(with = TolerantStringSerializer::class) val vetInfo: String = "",
    /**
     * #1908 (owner ruling 2026-11-11): the care block the household keeps,
     * which the admin now edits too. Shared both ways by the Kin mirror.
     */
    @Serializable(with = TolerantStringSerializer::class) val feedingInstructions: String = "",
    @Serializable(with = TolerantStringSerializer::class) val walkingInstructions: String = "",
    @Serializable(with = TolerantStringSerializer::class) val allergies: String = "",
    @Serializable(with = TolerantStringSerializer::class) val emergencyNotes: String = "",
    /** The household's notes for the Auntie ("Notes for the Auntie"). Not [officeNotes]. */
    @Serializable(with = TolerantStringSerializer::class) val sitterNotes: String = "",
    /**
     * #1908 kin-vet: a `vet_clinics` id for this Kin alone; "" means the Kin
     * goes to the household's vet (`household_data.primaryVetClinicId`).
     */
    @Serializable(with = TolerantStringSerializer::class) val ownVetClinicId: String = "",
    val checklist: String = "",
    val reactive: Boolean = false,
    val ownerEmail: String = "",
    val ownerPhone: String = "",
    val officeNotes: String = "",
    // Structured per-kin values for dynamic KIN form_schemas (appliesTo=KIN), e.g.
    // the precare checklist (spec 06 item 5 / 1C). Keyed by FormFieldSpec.key.
    // Supersedes the free-text [checklist] blob, which is kept read-only (no data loss).
    val formValues: Map<String, String> = emptyMap(),
)

/**
 * Firestore collection: invoices. Mirrors the Android `Invoice` model.
 * Money fields are doubles in the source of truth; surface as currency in UI.
 */
@Serializable
data class Invoice(
    val _id: String = "",
    val kinfolkId: String = "",
    val kinfolkName: String = "",
    val invoiceNumber: String = "",
    val client: String = "",
    val address: String = "",
    val date: String = "",
    val terms: String = "",
    /** #1609: the structured terms code when the terms came from the picker, else "". */
    val termsCode: String = "",
    val dueDate: String = "",
    val discount: String = "",
    val total: Double = 0.0,
    val paymentsHistory: String = "",
    val amountDue: Double = 0.0,
    val status: String = "",         // free-text on Android; UI groups by paid vs outstanding via amountDue
    // LEGACY (#1180): the old system's Viewed flag on migrated invoices, text or
    // boolean. Nothing here writes it and no screen reads it. Nullable so an
    // explicit null cannot make the list decode drop the whole invoice.
    val viewed: String? = null,
    // Attribution fields written by backfill_structural_links.py
    val sessionIds: List<String> = emptyList(),
    @SerialName("_attribution") val attribution: String = "",
    @SerialName("_attributionAt") val attributionAt: String = "",
    /**
     * When the household was last reminded about this invoice (ms epoch),
     * written by `sendInvoiceReminder` and the daily reminder cron. Nullable:
     * absent on invoices never reminded, and an explicit null when a failed
     * send released its claim (#832). Read through [lastReminderLabel].
     */
    val reminderNotifiedAtMs: Long? = null,
    /**
     * #1507: written beside the stamp above by the same send. True when that
     * reminder reached the household in the app only (every delivery channel
     * off, nothing emailed or texted). Null on a stamp from before the flag
     * existed or one copied from the dedupe ledger; [lastReminderLabel] adds
     * "app only" for an explicit true alone.
     */
    val reminderNotifiedAppOnly: Boolean? = null,
    /**
     * #2515: when the send-time check held the reminder on record back because
     * notices to households were turned off (ms epoch). The sent stamp above
     * is kept so the reminder is not raised again; [lastReminderLabel] reads a
     * sent stamp no later than this one as "held, not sent".
     */
    val reminderHeldAtMs: Long? = null,
    /**
     * #1174: the itemization, held RAW and read through
     * `screens.invoices.invoiceEditLinesOf`. Raw for the reason Android's model
     * gives: staff can write this collection directly, so the field can hold
     * something that is not a list of lines, and a typed list here would make
     * the decode throw and drop the whole invoice from the list. ABSENT IS NOT
     * EMPTY: null means never itemized, which `updateInvoice` treats differently
     * from an empty list.
     */
    val lineItems: JsonElement? = null,
    /** Whole-invoice discount in integer cents, raw for the same reason. Read through `invoiceDiscountCentsOf`. */
    val invoiceDiscountCents: JsonElement? = null,
    /**
     * The server's stored edit-scope stamp (ADR-0002): `all`, `metadataOnly`
     * or `none`. Decides whether the editor is OFFERED; the server enforces.
     * Absent reads as `none`.
     */
    val editScope: String? = null,
    /**
     * #1200: the payment settings live when this invoice was issued, copied on
     * by `createInvoice`, `createQuote` and `reviewAndSendDraftInvoice` (#409).
     * The portal offers the household what this says before live settings, so
     * the "How to pay" panel reads it first too (`howToPayRowsForInvoice`).
     * Raw, like [lineItems]: a hand-edited value must not drop the invoice
     * from the list. Absent on every invoice issued before #409. Never written
     * by this console.
     */
    val payMethodSettingsSnapshot: JsonElement? = null,
    /**
     * #1240: what has been collected against this invoice, in integer cents,
     * kept by the payment callables (`recordPayment`, `markInvoicePaid`,
     * `payInvoice`) in the same write that moves `amountDue`. Read through
     * `screens.invoices.invoicePartPaidOf`. RAW, like [lineItems]: staff can
     * write this collection directly, and a typed `Long?` would make a
     * hand-written string throw and drop the whole invoice from the list.
     * Absent on every invoice no payment has touched.
     */
    val paidCents: JsonElement? = null,
    /**
     * #2470: what was paid before this invoice was brought over from the old
     * system, in integer cents. Stamped once by the data reload, never a
     * payment row and never inside [paidCents]. Read through
     * `screens.invoices.invoiceAppliedCentsOf`. Raw for the same reason as
     * [paidCents]. Absent on every other invoice.
     */
    val broughtOverPaidCents: JsonElement? = null,
    /**
     * #1239: the exact integer total the invoice callables write beside the
     * dollar [total]. Read through `screens.invoices.invoiceTotalDisagreementOf`,
     * which prefers it over [total]. Raw for the same reason as [paidCents].
     * Absent on every legacy invoice.
     */
    val totalCents: JsonElement? = null,
    // #1872: read only, to keep Apply credit off an archived invoice. Kept as
    // stored (a timestamp in whatever shape the bridge delivers); present and
    // not null means archived, the server's own rule. Nothing here writes it.
    val archivedAt: JsonElement? = null,
    /**
     * #2090: the cents the owner wrote off, written by `writeOffInvoice` with
     * `status: "written_off"` and a zero balance. Raw for the same reason as
     * [paidCents]. Read through `screens.invoices.invoiceWrittenOffCentsOf`.
     */
    val writtenOffCents: JsonElement? = null,
    /**
     * #2087: true on a quote saved with "Send to kinfolk now" off: a draft only
     * the office sees, which goes out as a quote when it is sent. Written by
     * the server only. Read through `screens.invoices.isQuoteDraft`.
     */
    val quoteDraft: Boolean? = null,
    /**
     * #2195: the household's answer to a quote ('accepted' or 'denied'), read
     * only so the Archived and Restore words do not promise a declined quote an
     * answer. Raw, so an odd stored value cannot fail the whole decode. Read
     * through `screens.invoices.quoteDeclined`.
     */
    val quoteDecision: JsonElement? = null,
    /**
     * #2380: the server's record of closing the Stripe payment links still open
     * when the invoice was paid, written off or cancelled (`expiredIds`,
     * `failed[{sessionId, reason}]`). Raw; read through
     * `screens.invoices.invoiceCheckoutClosureOrNull`.
     */
    val checkoutSweep: JsonElement? = null,
    /** #2380: every session the server has closed, which `checkoutSweep.failed` is read against. Raw. */
    val closedCheckoutSessionIds: JsonElement? = null,
)

/**
 * Firestore collection: dossiers - one document per kinfolk, indexed by
 * `kinfolkId`. Holds the narrative + structured profile facts that the
 * comms reconcile pipeline writes to. See [project_auntieos_architecture.md]
 * for the annotation conventions used inside [rawSummary].
 */
@Serializable
data class Dossier(
    val _id: String = "",
    val kinfolkId: String = "",
    val communicationStyle: String = "",
    val householdNotes: String = "",
    val relationshipWithAuntie: String = "",
    val importantLifeContext: String = "",
    val preferredContactMethod: String = "",
    val rawSummary: String = "",
    val tldr: String = "",
    val lastReconciledAt: String = "",
    val lastReconcileSourceLogIds: List<String> = emptyList(),
    val needsMoreSamples: Boolean = false,
)

/**
 * Firestore collection: household_data - one document per Kinfolk household.
 * Mirrors Android `HouseholdData` shape exactly so a single Firestore doc
 * renders on either platform. Per-pet data lives on [Kin411]; this is
 * household-shared info (vet contacts, item locations, routines, emergency
 * plans, service providers).
 */
@Serializable
data class HouseholdData(
    val _id: String = "",
    val kinfolkId: String = "",

    // Veterinary Information
    /**
     * #1908 kin-vet: the household's vet as a `vet_clinics` id, the one store
     * the admin web, Android and the portal read (`setHouseholdVet`). A Kin
     * with no vet of its own goes to this one. The free-text fields below are
     * the legacy fallback for a household that predates the clinic list.
     */
    val primaryVetClinicId: String = "",
    val emergencyVetClinicId: String = "",
    val primaryVetName: String = "",
    val primaryVetPhone: String = "",
    val primaryVetAddress: String = "",
    val primaryVetHours: String = "",
    val emergencyVetName: String = "",
    val emergencyVetPhone: String = "",
    val emergencyVetAddress: String = "",

    // Household Items & Locations
    val foodLocation: String = "",
    val treatLocation: String = "",
    val medicationLocation: String = "",
    val toysLocation: String = "",
    val beddingLocation: String = "",
    val leashesPoopBagsLocation: String = "",
    val cleaningSuppliesLocation: String = "",

    // Routines & Preferences
    val householdRules: String = "",
    val preferredWalkRoutes: String = "",
    val neighborhoodHazards: String = "",
    val securitySystemInfo: String = "",
    val thermostatInstructions: String = "",
    val lightingPreferences: String = "",

    // Emergency & Safety
    val poisonControlNumber: String = "",
    val emergencyContactsPriority: String = "",
    val evacuationPlan: String = "",
    val importantDocumentsLocation: String = "",

    // Service Providers
    val groomerName: String = "",
    val groomerPhone: String = "",
    val trainerName: String = "",
    val trainerPhone: String = "",
    val petSitterBackup: String = "",
    val dogWalkerBackup: String = "",

    val createdAt: String = "",
    val updatedAt: String = "",
)

/**
 * Firestore collection: the_411 - one document per kin, indexed by `kinId`. Same
 * narrative + structured care info pattern as [Dossier], scoped to the kin.
 */
@Serializable
data class Kin411(
    val _id: String = "",
    val kinId: String = "",
    val breed: String = "",
    val personality: String = "",
    val quirksAndPreferences: String = "",
    val medicalNotes: String = "",
    val dietaryDetails: String = "",
    val rawSummary: String = "",
    val tldr: String = "",
    val vetName: String = "",
    val vetPhone: String = "",
    val feedingAmount: String = "",
    val feedingFrequency: String = "",
    val pottyRoutine: String = "",
    val reactive: Boolean = false,
    val lastReconciledAt: String = "",
    val lastReconcileSourceLogIds: List<String> = emptyList(),
    val needsMoreSamples: Boolean = false,
)

/**
 * Firestore collection: activity_log. Mirrors the Android `ActivityLogEntry` so both
 * platforms read the same collection as a single source of truth; audit hooks
 * elsewhere write events to it.
 */
@Serializable
data class ActivityLogEntry(
    val _id: String = "",
    val timestamp: String = "",      // ISO-8601
    val actionType: String = "",     // LOGIN | CREATE_BOOKING | UPDATE_SETTINGS | …
    val description: String = "",
    val status: String = "",         // SUCCESS | FAILURE | PENDING
    val actorId: String = "",        // user/auth uid that triggered the event
    val targetId: String = "",       // optional doc id the action applied to
    val targetCollection: String = "",
    // #1747: the household the entry is about. `logActivity` seals it onto the
    // entry, so an id that used to ride in the description has a field of its own.
    val familyId: String = "",
    // Hash-chain seal (written by writeAuditEntry). Legacy/admin-SDK entries that
    // predate the chain have no seq and carry blank hashes.
    val seq: Int? = null,
    val prevHash: String = "",
    val entryHash: String = "",
    // #1820: the role the server filed the actor under (SYSTEM | PRIMARY |
    // SECONDARY | AUNTIE). Read only: `logActivityBody` never sends it.
    val actorRole: String = "",
    // #1820: the facts behind the line. On a stored entry the server has also
    // stamped `admin` and `staffRole` here, which is how the screen tells the
    // owner from an Auntie. Any JSON, so an odd stored value cannot fail the list.
    val payload: JsonElement? = null,
)

/**
 * The body of one `logActivity` call. Pure, so it is tested directly.
 *
 * #1820: NO ROLE IS SENT. [ActivityLogEntry] is also the model the Activity Log
 * reads, so it carries `actorRole` and the chain fields, and the whole entry
 * used to be serialized into the request. Only the fields the callable takes
 * are written here. The server works out who the caller is from the sign-in.
 * `payload` carries the facts behind the sentence, with this client named.
 */
internal fun logActivityBody(entry: ActivityLogEntry): String = buildJsonObject {
    put("actionType", entry.actionType)
    if (entry.description.isNotBlank()) put("description", entry.description)
    if (entry.status.isNotBlank()) put("status", entry.status)
    if (entry.actorId.isNotBlank()) put("actorId", entry.actorId)
    if (entry.targetId.isNotBlank()) put("targetId", entry.targetId)
    if (entry.targetCollection.isNotBlank()) put("targetCollection", entry.targetCollection)
    if (entry.familyId.isNotBlank()) put("familyId", entry.familyId)
    put("payload", buildJsonObject {
        (entry.payload as? JsonObject)?.forEach { (key, value) ->
            // The server stamps these two itself and refuses them from a client.
            if (value !is JsonNull && key != "admin" && key != "staffRole") put(key, value)
        }
        put("source", "desktop")
    })
}.toString()

/**
 * Firestore collection: `notifications`. Catalog-dispatched notifications
 * written by MyTribe functions notification subsystem. Each doc has a recipient
 * uid + per-channel sub-docs. Web admin reads to display the operator's own
 * inbox of business-side notifications (booking confirmations, lockouts, etc.).
 */
@Serializable
data class NotificationEntry(
    val _id: String = "",
    val key: String = "",            // catalog key, e.g. 'kincare.booking.confirm'
    // AO-28: the catalog label the dispatcher writes; blank on older rows (#1592).
    val title: String = "",
    val category: String = "",
    val recipientUid: String = "",
    val actorUid: String? = null,
    // AO-28: who caused it, resolved by the dispatcher. Absent on rows with no
    // actor. #2277: the row's meta line names her, as web and Android do.
    val actorName: String? = null,
    val status: String = "",         // pending | dispatched
    val mode: String = "",           // trigger | debounced | batched | scheduled
    val channels: List<String> = emptyList(),
    // ISO-8601. Written as a server Timestamp; the serializer normalizes the
    // bridge's {seconds,nanoseconds} object to ISO on decode (AUNTIEOS-ADMIN-13).
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val createdAt: String = "",
    // Stamped by markNotificationRead / bulkMarkNotificationsRead. Blank == unread.
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val readAt: String = "",
    // Stage 2 Step 4: linkage to the item this notification is about, written by
    // the dispatcher. targetType is one of '' | 'booking' | 'invoice' | 'kintale'
    // | 'kinfolk'; targetId is the doc id of that item. Drives the "open linked
    // item" quick-action + the booking-only approve/deny actions.
    val targetType: String = "",
    val targetId: String = "",
    // Stamped by archiveNotification / bulkArchiveNotifications (server timestamp).
    // Blank == in the active inbox; non-blank == archived (filtered out by default).
    @Serializable(with = FirestoreInstantStringSerializer::class)
    val archivedAt: String = "",
    // The dispatch data the notice was sent with (e.g. `invoice.payment.unapplied`
    // carries kinfolkId, invoiceId and stripeEventId). Null when absent or not a
    // map, so an odd `data` never drops the whole notification from the list.
    @Serializable(with = LenientJsonObjectSerializer::class)
    val data: JsonObject? = null,
    // #1647: how a `kincare.requested` request ended, stamped onto its rows by
    // the server (onBookingEnvelopeResolve) once the request is booked or
    // declined: 'booked' | 'declined' | 'cancelled'. Blank while it is still
    // waiting, and on every other key. Read through requestOutcomeLabel.
    val requestResolution: String = "",
) {
    /** True once the recipient (or an admin) has marked this notification read. */
    val isRead: Boolean get() = readAt.isNotBlank()

    /** True once this notification has been archived out of the active inbox. */
    val isArchived: Boolean get() = archivedAt.isNotBlank()
}

/** Decodes a JSON map as itself and anything else (string, array, null) as null. */
internal object LenientJsonObjectSerializer : KSerializer<JsonObject?> {
    override val descriptor: SerialDescriptor = JsonElement.serializer().descriptor
    override fun deserialize(decoder: Decoder): JsonObject? =
        (decoder as? JsonDecoder)?.decodeJsonElement() as? JsonObject
    override fun serialize(encoder: Encoder, value: JsonObject?) {
        encoder.encodeSerializableValue(JsonElement.serializer(), value ?: JsonNull)
    }
}

/**
 * Firestore collection: payments. Mirrors the Android `Payment` model exactly.
 * Money fields (amount, tip) are doubles. Firestore document id lives in `_id`.
 */
@Serializable
data class Payment(
    val _id: String = "",
    val kinfolkId: String = "",
    val kinfolkName: String = "",
    val client: String = "",
    val address: String = "",
    val date: String = "",
    val paymentMethod: String = "",
    val referenceNumber: String = "",
    val email: String = "",
    val tip: Double = 0.0,
    val amount: Double = 0.0,
    val notes: String = "",
    // Confident payment->invoice link (kinfolkId + payment-date match); written by
    // match_payments_to_invoices.py. Blank when no confident single-invoice match exists.
    val invoiceId: String = "",
    val invoiceNumber: String = "",
)

/**
 * Firestore collection: `booking_time_slots`. A single availability/block window
 * on a given day. The deployed `syncGoogleCalendarBusyEvents` Cloud Function writes
 * BLOCKED slots here from the auntie's Google Calendar busy ranges
 * (`isAvailable=false`, `slotType="BLOCKED"`, `source="GOOGLE_BUSY_IMPORT"`,
 * `hideDetailsFromKinfolk=true`). The Schedule grid draws the BLOCKED ones as
 * read-only "Busy" overlays. Field names below are the Firestore wire names,
 * byte-for-byte, mirroring the Android [BookingTimeSlot] model. The enum-typed
 * Android fields (slotType/source/syncState) are kept as plain strings here so an
 * unexpected server value can never throw during deserialization; we only ever
 * filter on [isAvailable], which is the canonical BLOCKED signal.
 */
@Serializable
data class BookingTimeSlot(
    val _id: String = "",
    val date: String = "",       // YYYY-MM-DD
    val startTime: String = "",  // HH:mm
    val endTime: String = "",    // HH:mm
    val isAvailable: Boolean = true,
    val slotType: String = "AVAILABLE",
    val notes: String = "",
    val createdAt: String = "",
    val source: String = "INTERNAL_MANUAL",
    val externalEventId: String? = null,
    val externalCalendarId: String? = null,
    val hideDetailsFromKinfolk: Boolean = true,
    val isEditableByAdmin: Boolean = true,
    val isRemovableByAdmin: Boolean = true,
    val syncState: String = "LOCAL_ONLY",
)

/**
 * Canonical Firestore document id for the unified settings doc. Both reads and
 * writes target `business_settings/{BUSINESS_SETTINGS_DOC_ID}` on every platform
 * (2026-06-05 unification). Never "singleton" or firstOrNull() of the collection.
 */
const val BUSINESS_SETTINGS_DOC_ID: String = "business_settings"

/**
 * Operator ruling 2026-08-11: the business runs on America/Chicago. The zone a
 * missing or unreadable `business_settings.timeZone` means, matching
 * `FALLBACK_BUSINESS_TIME_ZONE` on the server and the admin web and Android
 * clients (#1109). Change all of them together or none.
 */
const val DEFAULT_BUSINESS_TIME_ZONE = "America/Chicago"
/**
 * Firestore collection: business_settings - single document
 * (`business_settings/business_settings`) holding Auntie's full settings.
 *
 * This is the CANONICAL unified schema (2026-06-05 settings unification): the
 * union of the legacy `business_settings` doc (GPS/tracking, eta/draft,
 * notifications, holiday lists, calendarSyncId, business profile) and the legacy
 * `admin_settings` doc (booking config, timeBlocks, timeZone). Both web and
 * android share this one model; reads/writes target the single doc id
 * `business_settings`, writes MERGE so no platform clobbers fields it does not
 * edit. Field names below are the Firestore wire names (byte-for-byte).
 */
@Serializable
data class BusinessSettings(
    val _id: String = "",

    // ---- Business profile ----
    val businessName: String = "",
    val businessEmail: String = "",
    val businessPhone: String = "",
    val businessAddress: String = "",
    // #1410: the operator's privacy policy link, blank until one is set. Blank
    // or a plain https URL within PRIVACY_POLICY_URL_MAX_LENGTH
    // (screens/settings/PrivacyPolicyUrl.kt); firestore.rules refuses anything else.
    val privacyPolicyUrl: String = "",
    // Blank means "never set" (#1109). Readers resolve it through
    // `resolveBusinessTimeZone`, the same America/Chicago the server uses.
    val timeZone: String = "",
    val serviceRates: Map<String, String> = emptyMap(),
    // KinCare name -> visit length in minutes, as the string the operator typed.
    // SPARSE: a type with no typed length has no key, and every reader then falls
    // back to the length its name states ("45Minute"). Written as a whole map.
    val serviceDurations: Map<String, String> = emptyMap(),
    // KinCare name -> true for the types the operator sets the start time of
    // (#1092, overnights). Only true entries are stored; the server honours
    // nothing else. Written as a whole map so a cleared flag removes its key.
    val serviceStartTimeBooking: Map<String, Boolean> = emptyMap(),
    // Business hours: day → "HH:MM-HH:MM" or "" (closed)
    val businessHours: Map<String, String> = emptyMap(),

    // ---- Payment options (handles printed on invoices; switches since #409, here #1177) ----
    // Whether a method is OFFERED is its switch in [paymentOptions], not whether
    // its handle is blank.
    val venmoHandle: String = "",
    val paypalHandle: String = "",
    val cashappHandle: String = "",
    // Method id -> `{ enabled, instructions }`, SPARSE: an absent entry resolves to
    // the method's default (PaymentMethods.kt). Held RAW so a malformed entry the
    // web or the phone wrote can never fail this whole settings read, and so a save
    // carries forward every key this console does not model.
    //
    // NEVER ENCODED WHILE NULL. The no-baseline fallback in
    // `platformSaveBusinessSettings` merges every encoded key under an update
    // mask, and `jsonOut` encodes defaults: a `null` here would go out as an
    // explicit null and delete the web's switches. Omitted, it is not in the mask
    // and the stored map is left alone.
    @OptIn(kotlinx.serialization.ExperimentalSerializationApi::class)
    @kotlinx.serialization.EncodeDefault(kotlinx.serialization.EncodeDefault.Mode.NEVER)
    val paymentOptions: JsonElement? = null,

    // ---- Weather (W16/W17) ----
    // Service-AREA place name (city / metro / ZIP) the Home weather widgets forecast for.
    // Deliberately NOT the street address — the operator picks their coverage area (e.g.
    // "Austin, TX"). Blank → widgets show a fail-loud "set your weather area" prompt.
    val weatherLocation: String = "",

    // ---- Notifications ----
    // ISSUE #519: `notificationEmail` / `notificationSms` / `notificationPush`
    // USED TO BE DECLARED HERE and are deliberately gone. They were three
    // booleans this model declared, defaulted and round-tripped, that no screen
    // rendered and that no dispatcher read: a repo-wide sweep found zero
    // occurrences in `mytribe/functions`, zero in `mytribe/web`, and none on the
    // Android model at all. Every channel decision is made by
    // `mytribe/functions/src/notifications/prefs.ts#resolveChannels` off the
    // per-notification gate matrix stored on a DIFFERENT document,
    // `businessSettings/notifications` (camel-case), which is why these three
    // read as live for so long.
    //
    // Removed from the MODEL, not from any document: nothing deletes the keys,
    // so a doc that carries them keeps them, inert, and `merge`-based writes
    // leave them alone. Giving an operator an Email/SMS/Push switch that changes
    // nothing, while the real gate sits one tab away, is the same defect #519 is
    // about pointed the other way.
    //
    // WHAT DOES LIVE HERE, and is read by real code on both sides:
    //
    // `householdNotificationsLive` is the pre-launch send gate (PR #943).
    // Nothing reaches a household while it is false, and the server opens it
    // only on the literal boolean true. It shipped with no control on any
    // client; `NotificationSchedulePanel` is its first switch here.
    //
    // The two hours are when the daily jobs run, on the business's own clock.
    // THE FIRST NULLABLE FIELDS ON THIS MODEL, and null is the answer rather
    // than a value gone missing: operator ruling 2026-09-22 is that no job runs
    // until it is switched on from this UI and the cadence is decided then, so
    // there is no default hour to fall back to. A sentinel like -1 would be a
    // second spelling of the same answer and the two would drift.
    //
    // A cleared hour is written as an EXPLICIT NULL, which `firestore.rules`
    // allows on exactly these two fields. The diff write would otherwise have no
    // way to say "unschedule this", since omitting a key means unchanged under a
    // merge. See `mytribe/functions/src/lib/notificationSchedule.ts`.
    val householdNotificationsLive: Boolean = false,
    val householdNotificationHour: Int? = null,
    val scheduleDigestHour: Int? = null,

    // ---- Time off / holidays ----
    // List of US holiday IDs observed (e.g. "new_years", "thanksgiving")
    val observedUsHolidays: List<String> = emptyList(),
    // Company holidays: list of "YYYY-MM-DD|Name" entries
    val companyHolidays: List<String> = emptyList(),
    // Special hours: list of "YYYY-MM-DD|hours" entries
    val specialHours: List<String> = emptyList(),
    // Android master toggle, distinct from the observedUsHolidays list above.
    val observeUsHolidays: Boolean = false,

    // ---- Booking / scheduling config (migrated from admin_settings) ----
    val defaultBookingMode: String = "SPECIFIC_TIME",
    val defaultCalendarView: String = "MONTH",
    val allowTimeBlockBooking: Boolean = true,
    val allowSpecificTimeBooking: Boolean = true,
    val enableConflictDetection: Boolean = true,
    // ISSUE #519 flipped this from `false`. `kincareReminderCron` has always
    // enqueued the 24-hour `kincare.upcoming.reminder` for every confirmed
    // booking, unconditionally, so `false` never described what the product did.
    // The cron reads the field now (`mytribe/functions/src/lib/autoReminder.ts`)
    // and treats an absent key as ON, which is what this default now states.
    val enableAutoReminder24h: Boolean = true,
    val defaultTimeBlockDurationHours: Int = 4,
    val travelBufferMinutes: Int = 30,
    // Bookable time blocks (formerly admin_settings.timeBlocks). Drives the
    // §A.8 time-block resolver + "Evening block" descriptors on Auntie Time/Bookings.
    // #2222: no stored blocks reads as no blocks, as the server reads it
    // (`resolveBookingPolicy` serves Exact times). A Midday block shown here was
    // never stored, so picking Time Blocks was refused with a block on screen.
    val timeBlocks: List<TimeBlockDefinition> = emptyList(),

    // ---- GPS / tracking ----
    val enableGPSTrackingForAllVisits: Boolean = true,
    val enablePhotoLocationTagging: Boolean = true,
    // #1620: absent means OFF, the server's reading (`=== true` in
    // functions/src/lib/arrivalVerification.ts).
    val requireArrivalDepartureVerification: Boolean = false,
    // #2123: "KinTale required". ABSENT READS OFF (operator ruling
    // 2026-11-13, "Start it off"), as on the server (`lib/kinTaleRequirement.ts`)
    // and every client. On, the Auntie keeps a "Send the KinTale" task until
    // it is sent; it never holds the visit back from Completed.
    val kinTaleRequired: Boolean = false,
    // #1966: Settings > Invoices > Payment terms, the terms every new invoice
    // starts on, as the wire code. Absent reads as due on receipt; read it
    // through `paymentTermsSettingOf` (screens/invoices/InvoiceTerms.kt).
    val invoicePaymentTerms: String = "due_on_receipt",
    // ISSUE #582: how close to the household counts as arrived, in metres. The
    // threshold under the switch above, not a second switch — there is no "off"
    // value. 150 m matches ARRIVAL_RADIUS_DEFAULT_METERS on the server, which
    // is what a settings document with no key falls back to; the two have to
    // stay in step or a save from this console would change the rule.
    val arrivalRadiusMeters: Int = 150,
    val autoStartTrackingOnVisitStart: Boolean = true,
    // Wire String: LOW | MEDIUM | HIGH (android keeps its enum, maps to/from these).
    val trackingAccuracy: String = "HIGH",
    val saveRoutesForDays: Int = 90,
    val allowClientLocationSharing: Boolean = true,

    // ---- Visit ETA / drafts ----
    val defaultEtaMinutes: Int = 15,
    val etaMinuteOptions: List<Int> = listOf(5, 10, 15, 20, 30, 45, 60),
    val draftRetentionDays: Int = 30,
    val draftRetentionOptions: List<Int> = listOf(30, 60, 90),

    // ---- Calendar ----
    // Google Calendar id the syncGoogleCalendarBusyEvents callable reads (admin
    // types it in Settings). When non-empty this wins over the GOOGLE_CALENDAR_ID
    // secret. Auth stays a service account the admin shares the calendar with; no
    // OAuth, no token stored here.
    val calendarSyncId: String = "",

    // ---- Booking behavior (#9, 2026-06-08) ----
    // Real persisted toggles (admin-writable; no callable). autoConfirmRepeatKinfolk
    // is consumed server-side by requestBooking (a repeat kinfolk's request is
    // confirmed immediately, skipping the Incoming-requests queue). snapRescheduleTo15Min
    // is a client behavior: the Schedule drag snaps the dropped time to quarter-hours.
    val autoConfirmRepeatKinfolk: Boolean = false,
    val snapRescheduleTo15Min: Boolean = false,

    // ---- Branding (17.2) ----
    // All blank by default; a blank field means "use the shipped value" so the
    // app reads byte-identical to pre-17.2 until the operator customizes it.
    // Persisted on the same business_settings doc via the existing merge write
    // (rule: write if isAuntie() - the sole operator - so no backend is needed).
    // Resolved for display by the pure helpers in branding/Branding.kt.
    val logoUrl: String = "",          // nav-rail brand mark image (Cloudinary URL); blank -> PawPrint glyph
    val brandWordmark: String = "",    // nav-rail wordmark; blank -> "AuntieOS"
    val brandTagline: String = "",     // nav-rail tagline; blank -> "Tribe Tails Care"
    val homeGreeting: String = "",     // Home heading salutation; blank -> time-aware greetingForHour()
    val homeAccentTail: String = "",   // Home heading accent word; blank -> "Auntie."

    // ---- Tag vocabularies (2026-07-19) ----
    // The two lists the operator manages in the Tags settings panel: [householdTags]
    // label `kinfolk` docs (e.g. "VIP"), [petTags] label `kin` docs (e.g. "Reactive").
    // A profile stores only tag NAMES, so these are the single source of truth for a
    // tag's color and icon. Both default to empty; a legacy doc carrying neither field,
    // or carrying malformed rows, decodes to a clean list rather than throwing
    // (see [TolerantTagDefListSerializer]).
    @Serializable(with = TolerantTagDefListSerializer::class)
    val householdTags: List<TagDef> = emptyList(),
    @Serializable(with = TolerantTagDefListSerializer::class)
    val petTags: List<TagDef> = emptyList(),

    // ---- MyTribe client-portal config (shared wire contract) ----
    // Drives the MyTribe kinfolk portal (chrome, home layout, banner, chat).
    // Default-constructed so a doc without `mytribePortal` deserializes unchanged
    // (back-compat). Persisted via the existing merge write (saveBusinessSettings).
    val mytribePortal: MyTribePortalConfig = MyTribePortalConfig(),

    // ---- Meta ----
    val updatedAt: String = "",
    val updatedBy: String = "",
)

/**
 * MyTribe client-portal configuration. Shared wire contract across AuntieOS
 * (this model), the getMyHome Function, and the MyTribe portal client — field
 * names/types/defaults MUST match byte-for-byte on all three sides.
 */
@Serializable
data class MyTribePortalConfig(
    val logoUrl: String = "",
    val themeId: String = "default",
    val banner: PortalBanner = PortalBanner(),
    val home: PortalHome = PortalHome(),
    val chat: PortalChat = PortalChat(),
)

@Serializable
data class PortalBanner(
    val enabled: Boolean = false,
    val message: String = "",
    val tone: String = "info",
    val dismissMode: String = "none",
    val id: String = "",
)

@Serializable
data class PortalHome(
    val sections: List<HomeSectionCfg> = emptyList(),
)

/** A single home section's config. `limit` 0 means unlimited. */
@Serializable
data class HomeSectionCfg(
    val id: String = "",
    val enabled: Boolean = true,
    val limit: Int = 0,
)

@Serializable
data class PortalChat(
    val enabled: Boolean = true,
    val awayMessage: String = "",
    val hoursEnabled: Boolean = false,
    val hours: Map<String, String> = emptyMap(),
    val maxMessageLength: Int = 2000,
    val rateLimitPerHour: Int = 0,
)

/**
 * A bookable time window. Mirrors android `TimeBlockDefinition` (ServiceModels.kt).
 * The wire key for [isActive] is `active` to match prod + android.
 */
@Serializable
data class TimeBlockDefinition(
    val id: String = "",
    val label: String = "",
    val startTime: String = "",   // "HH:mm"
    val endTime: String = "",     // "HH:mm"
    @SerialName("active") val isActive: Boolean = true,
)

@Serializable
data class TrainingDocument(
    val _id: String = "",
    val title: String = "",
    val content: String = "",
    val communicationType: String = "",
    val kinfolkRef: String = "",
    val uploadedAt: String = "",
    val notes: String = "",
    // Phase 12 / spec 23 Tribal Intel write fields. targetType is KINFOLK or KIN.
    val targetType: String = "",
    val targetKinfolkId: String = "",
    val targetKinId: String = "",
    val attachments: List<TrainingDocAttachment> = emptyList(),
    // Reconcile provenance surfaced back on the card so skipped/errored intel is visible.
    val reconcileStatus: String = "",
    val reconcileNotes: String = "",
)

/** One Cloudinary attachment on a Tribal Intel entry. */
@Serializable
data class TrainingDocAttachment(
    val storageUrl: String = "",
    val cloudinaryPublicId: String = "",
    val fileType: String = "",
    val mimeType: String = "",
    val fileName: String = "",
)

/**
 * Firestore subcollection: kin_care_sessions/{sessionId}/breadcrumbs. One
 * doc per GPS ping while a session is in flight (status ARRIVED..DEPARTED).
 * Used for both Uber-style live tracking (subscribe latest) and AllTrails-
 * style replay (orderBy timestamp, render polyline).
 */
@Serializable
data class Breadcrumb(
    val _id: String = "",
    /**
     * The ping's clock, and the natural sort key.
     *
     * TWO WRITERS, TWO SHAPES. Android writes epoch millis as a NUMBER; the wasm
     * web client retired in #513 wrote an ISO-8601 STRING. This field is typed
     * `String`, so nothing that decodes a live Android breadcrumb straight into
     * this model will succeed — see #615. Read it with
     * [com.tribetails.auntieos.web.screens.sessions.parseBreadcrumbMillis], which
     * takes either, and give any future `platformGetBreadcrumbs` actual a decoder
     * that accepts both before wiring it up.
     */
    val timestamp: String = "",
    val lat: Double = 0.0,
    val lng: Double = 0.0,
    val accuracyMeters: Double = 0.0,
    val headingDegrees: Double = 0.0,    // 0..360, -1 if unknown
    val speedMetersPerSec: Double = 0.0, // -1 if unknown
)

/**
 * Finalised GPS summary for a completed session. Persisted on the parent
 * `kin_care_sessions/{sid}` doc when DEPARTED fires so MyTribe + the future
 * Departed-email flow can render route + stats without re-reading the
 * breadcrumb subcollection.
 */
@Serializable
data class GpsSummary(
    val distanceMeters: Double = 0.0,
    val durationSeconds: Long = 0L,
    val startLat: Double = 0.0,
    val startLng: Double = 0.0,
    val endLat: Double = 0.0,
    val endLng: Double = 0.0,
    /** Down-sampled polyline. Capped at 1_000 points (see buildGpsSummary) to stay under Firestore's 1MB doc limit. */
    val route: List<GpsPoint> = emptyList(),
    val computedAt: String = "",
)

@Serializable
data class GpsPoint(
    val lat: Double = 0.0,
    val lng: Double = 0.0,
    /** Epoch millis of this ping (0 if unknown). */
    val t: Long = 0L,
)

/**
 * Adapt a persisted [GpsSummary] into the [Breadcrumb] list the shared `RouteMap`
 * renders. RouteMap derives Distance from lat/lng and Duration from the breadcrumb
 * timestamps, so each [GpsPoint.t] (epoch millis) is rendered into the slim
 * ISO-8601 form RouteMap's parser understands. A point with `t == 0` (older
 * summaries that never captured a ping clock) maps to a blank timestamp, which
 * RouteMap treats as "duration unknown" (shows "-") rather than a fabricated value.
 * An empty route yields an empty list so the caller hides the map (fail-loud by
 * omission, never a faked 1.4 mi / 32 min).
 */
fun GpsSummary.toBreadcrumbs(): List<Breadcrumb> =
    route.map { p ->
        Breadcrumb(
            lat = p.lat,
            lng = p.lng,
            timestamp = if (p.t > 0L) epochMillisToIso(p.t) else "",
        )
    }

/**
 * Epoch-millis -> slim "YYYY-MM-DDTHH:MM:SSZ" UTC string. The inverse of the
 * parser in RouteMap.kt (`parseIsoMillis`), kept here so the GPS-summary adapter
 * can round-trip timestamps without pulling in a platform Date API. Uses Howard
 * Hinnant's civil-from-days algorithm.
 */
internal fun epochMillisToIso(ms: Long): String {
    val totalSeconds = ms / 1_000L
    val days = if (totalSeconds >= 0) totalSeconds / 86_400L else (totalSeconds - 86_399L) / 86_400L
    val secOfDay = (totalSeconds - days * 86_400L)
    val hh = (secOfDay / 3_600L).toInt()
    val mm = ((secOfDay % 3_600L) / 60L).toInt()
    val ss = (secOfDay % 60L).toInt()
    // civil-from-days (Howard Hinnant)
    val z = days + 719_468L
    val era = (if (z >= 0) z else z - 146_096L) / 146_097L
    val doe = z - era * 146_097L
    val yoe = (doe - doe / 1_460L + doe / 36_524L - doe / 146_096L) / 365L
    val y = yoe + era * 400L
    val doy = doe - (365L * yoe + yoe / 4L - yoe / 100L)
    val mp = (5L * doy + 2L) / 153L
    val d = (doy - (153L * mp + 2L) / 5L + 1L).toInt()
    val m = (if (mp < 10L) mp + 3L else mp - 9L).toInt()
    val year = (if (m <= 2) y + 1L else y)
    fun p2(n: Int) = if (n < 10) "0$n" else "$n"
    return "$year-${p2(m)}-${p2(d)}T${p2(hh)}:${p2(mm)}:${p2(ss)}Z"
}

/**
 * Firestore collection: dynamic_fields. Admin-defined custom fields that
 * other screens can render against the supported [appliesTo] entities. The
 * UI manager (`screens/admin/DynamicFieldsManagerScreen.kt`) does the CRUD;
 * downstream consumer screens read this stream and render the matching
 * fields. New types added here MUST also be handled by the manager UI's
 * type picker so admins can pick them.
 */
@Serializable
data class DynamicField(
    val _id: String = "",
    val name: String = "",            // unique key (snake_case) used in storage
    val label: String = "",           // human-facing label shown in the form
    val fieldType: String = "text",   // text|number|date|select|multiselect|email|phone|boolean|long_text
    val appliesTo: String = "kinfolk", // kinfolk|kin|session|booking
    val options: List<String> = emptyList(),
    val required: Boolean = false,
    val helpText: String = "",
    val displayOrder: Int = 0,
    val archived: Boolean = false,
    val createdAt: String = "",
    val updatedAt: String = "",
) {
    companion object {
        val SUPPORTED_TYPES = listOf(
            "text", "long_text", "number", "boolean",
            "date", "email", "phone", "select", "multiselect",
        )
        val SUPPORTED_APPLIES_TO = listOf("kinfolk", "kin", "session", "booking")

        fun typeRequiresOptions(type: String): Boolean =
            type == "select" || type == "multiselect"
    }
}

/**
 * One note doc from `families/{fid}/bookings/{id}/notes/{noteId}` (kinfolk-facing,
 * read allowed for kinfolk + admin) OR `families/{fid}/bookings/{id}/internalNotes/{noteId}`
 * (admin-only, kinfolk DENIED at path level).
 *
 * authorRole tells UI whether to show "admin"/"kinfolk" badge; kinfolk-side UI
 * never receives admin-internal notes (rules deny read).
 */
@Serializable
data class BookingNote(
    val _id: String = "",
    val authorUid: String = "",
    val authorRole: String = "",
    val body: String = "",
    val createdAtMs: Long? = null,
)

/** #1580: one note in a visit's internal list (`listVisitInternalNotes`). */
data class VisitInternalNote(
    val id: String,
    val body: String,
    /** 'admin', 'auntie' or 'unknown'. */
    val authorRole: String,
    val authorName: String?,
    val createdAtMs: Long?,
    /** 'shared' or 'adminOnly'. */
    val visibility: String,
    /** 'thread', or 'visitRecord' for the session's older notes text. */
    val source: String,
)
/** #1580: a visit's internal list, and whether the caller may mark a note admin only. */
data class VisitInternalNotes(
    val notes: List<VisitInternalNote>,
    val canMarkAdminOnly: Boolean,
    val hasBookingRecord: Boolean,
)
/** Pure decode of the `listVisitInternalNotes` reply; never throws on a missing field. */
internal fun decodeVisitInternalNotes(json: String): VisitInternalNotes {
    val obj = Json.parseToJsonElement(json).jsonObject
    val notes = (obj["notes"] as? JsonArray).orEmpty().mapNotNull { el ->
        val n = el as? JsonObject ?: return@mapNotNull null
        fun str(k: String) = n[k]?.jsonPrimitive?.contentOrNull
        VisitInternalNote(
            id = str("id").orEmpty(),
            body = str("body").orEmpty(),
            authorRole = str("authorRole").orEmpty(),
            authorName = str("authorName"),
            createdAtMs = n["createdAtMs"]?.jsonPrimitive?.doubleOrNull?.toLong(),
            visibility = str("visibility") ?: "shared",
            source = str("source") ?: "thread",
        )
    }
    return VisitInternalNotes(
        notes = notes,
        canMarkAdminOnly = obj["canMarkAdminOnly"]?.jsonPrimitive?.booleanOrNull ?: false,
        hasBookingRecord = obj["hasBookingRecord"]?.jsonPrimitive?.booleanOrNull ?: false,
    )
}

/**
 * One KinTale comment read from kin_care_reports/{taleId}/comments. authorRole is
 * 'kinfolk' | 'admin' | 'guest'. guestName is only set for shared-link guest authors
 * (a MyTribe-only write path); the AuntieOS admin app always posts authorRole='admin'.
 * parentCommentId is null for a top-level comment, or the id of the comment it replies to
 * (1-level threading per spec).
 */
@Serializable
data class KinTaleComment(
    val _id: String = "",
    /**
     * Who wrote it, worked out by the getKinTaleComments callable on every read
     * (mytribe/functions/src/lib/kinTaleCommentAuthor.ts, #1923): a household
     * member's first name, else the household's name, else "A member of the
     * household"; a guest's typed name. Never an email. Null when unnamed.
     */
    val authorDisplayName: String? = null,
    val authorRole: String = "",
    val authorUid: String? = null,
    val guestName: String? = null,
    val body: String = "",
    val parentCommentId: String? = null,
    val createdAtMs: Long? = null,
)

/**
 * Assignment fields of one kinCare visit doc
 * (families/{familyId}/bookings/{batchId}/kinCares/{visitId}). Both null on an
 * unassigned visit.
 */
data class KinCareAssignment(
    val assignedAuntieUid: String? = null,
    val auntieDisplayName: String? = null,
)

/**
 * One incoming per-visit KinCare from the MyTribe booking envelope, read via the
 * collectionGroup('kinCares') listener (status == 'requested'). [path] is the full
 * Firestore document path families/{familyId}/bookings/{batchId}/kinCares/{visitId}
 * - surfaced from the JS bridge as `_path` so the staff write-back can target the
 * originating doc without an extra read. [familyId]/[batchId]/[visitId] are derived
 * from [path] by [pathParts] for convenience.
 *
 * Field set is intentionally minimal (the scheduling queue only needs identity +
 * status + window); unknown keys are ignored by the lenient decoder.
 */
@Serializable
data class KinCareVisit(
    val _id: String = "",
    @SerialName("_path") val path: String = "",
    val familyId: String = "",
    val targetType: String = "",
    val targetId: String = "",
    val kinName: String = "",
    val kinfolkName: String = "",
    val serviceType: String = "",
    val title: String = "",
    val window: String = "",
    /** Blank on a night that waits for its start time: the server stores null there (#2946). */
    @Serializable(with = BlankWhenNull::class) val startTime: String = "",
    val status: String = "",
    /** The server stores null until the visit is under way. */
    @Serializable(with = BlankWhenNull::class) val visitProgress: String = "",
    val notes: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",
    /**
     * #1870: who the visit is assigned to (the default assignee, at request
     * time). Nullable on purpose: requestBooking stores an explicit null when
     * nobody is assigned, and the strict decoder drops a doc whose null lands
     * on a non-null field.
     */
    val assignedAuntieUid: String? = null,
    /** #1870: the name stored with that assignment. Null when none was stored. */
    val auntieDisplayName: String? = null,
    /**
     * #2422: the Kin the visit covers. A Kin with no name on file adds an id
     * and no name, so the request detail counts it from [kinIds].
     */
    val kinIds: List<String> = emptyList(),
    val kinNames: List<String> = emptyList(),
    /**
     * #1098: the night an Overnight asks for, `YYYY-MM-DD` on the business
     * clock, while it waits for its start time. Nullable for the same reason as
     * [assignedAuntieUid].
     */
    val requestedDate: String? = null,
    /** #2946: an Overnight asked for as a night. The office sets its start time when it books the request. */
    val startTimePending: Boolean = false,
) {
    /** Splits [path] into [familyId-of-path, batchId, visitId] (empty if malformed). */
    val pathParts: Triple<String, String, String>
        get() {
            // families/{fid}/bookings/{batchId}/kinCares/{visitId}
            val seg = path.split('/')
            return if (seg.size >= 6 && seg[0] == "families" && seg[2] == "bookings" && seg[4] == "kinCares") {
                Triple(seg[1], seg[3], seg[5])
            } else {
                Triple("", "", "")
            }
        }
}

/**
 * Outcome of a manageBookingSeries callable. [affectedVisits] = visits that
 * processed successfully; [failedVisits] > 0 means a PARTIAL failure (the backend
 * still returns ok:true and leaves the envelope 'requested'), so callers MUST
 * surface it fail-loud rather than report a clean success. [sessionsCreated] is
 * the count of linked kin_care_sessions the backend created on APPROVE.
 */
data class ManageSeriesResult(
    val affectedVisits: Int,
    val failedVisits: Int = 0,
    val sessionsCreated: Int = 0,
    /** #2919: who was told and how, or why nobody was. Null from a server that predates it. */
    val notice: com.tribetails.auntieos.web.screens.HouseholdNotice? = null,
    /** #536: whether the household's copy went out. Null when the server did not say. */
    val householdNotified: Boolean? = null,
    /** #536: visits this call booked; 0 on a request that was already booked. Null when the server did not say. */
    val newlyConfirmed: Int? = null,
)

/**
 * Reads a stored null as "", for a text field the server writes as null. The
 * reader drops a whole document over one null on a field that cannot hold it.
 */
internal object BlankWhenNull : kotlinx.serialization.json.JsonTransformingSerializer<String>(
    kotlinx.serialization.serializer<String>(),
) {
    override fun transformDeserialize(element: kotlinx.serialization.json.JsonElement) =
        if (element is kotlinx.serialization.json.JsonNull) JsonPrimitive("") else element
}

/**
 * #2946: what an approval with nights in it sends: each night's start (epoch ms
 * by visit id), and the clashes the operator chose to approve over.
 */
data class SeriesApproval(
    val startTimes: Map<String, Long>,
    val overrides: Set<ScheduleOverride> = emptySet(),
)

/** The two manageBookingSeries actions. Centralized so the UI dispatch, the
 *  callable arg, and tests cannot drift on a typo (the backend rejects unknown
 *  actions, but a typo would surface only as a generic runtime failure). */
object BookingSeriesAction {
    const val APPROVE = "APPROVE"
    const val CANCEL = "CANCEL"
}

/** KinCare lifecycle status values shared across the booking-envelope ingestion
 *  path (collectionGroup filter, fixtures, tests) so the literal lives once. */
object KinCareStatus {
    const val REQUESTED = "requested"
}

/**
 * Firestore collection: vet_clinics. Shared catalog of veterinary clinics used
 * by every Kinfolk household. Admins/Kinfolk can either pick an existing entry
 * (chip selector on the edit screen) or type a new clinic name - on save we
 * create a new doc here so it shows up next time.
 */
@Serializable
data class VetClinic(
    val _id: String = "",
    val name: String = "",
    val phone: String = "",
    val address: String = "",
    val notes: String = "",
    /** Clinic homepage. Optional. */
    val website: String = "",
    /** Deep-link to the Google Maps listing (directions/hours). Optional. */
    val googleMapsUrl: String = "",
    /** 24hr / emergency / urgent-care clinic. Drives the kinfolk emergency filter. */
    val isEmergency: Boolean = false,
    /**
     * Opening hours. Lives on the clinic (the `updateVetClinic` callable carries
     * it); read and sent back here so a desktop save never clears it (#994).
     */
    val hours: String = "",
    /**
     * Approval gate for the kinfolk-facing vet bank. Admin-authored clinics are
     * verified=true; a kinfolk add-new (submitVetClinic) lands verified=false and
     * is hidden from other households until the operator approves it here. A
     * MISSING flag (legacy docs) is treated as approved, so default = true.
     */
    val verified: Boolean = true,
    /** Firebase Auth uid of the kinfolk who submitted a pending entry (else ""). */
    val submittedBy: String = "",
    /**
     * #998: retired from the bank by `archiveVetClinic`. False means active: the
     * field is newer than the catalog, and a row curated before it existed reads
     * as active by this default. An archived clinic is hidden from the pickers
     * and from `getVetClinics`, but NEVER from a household already linked to it,
     * which keeps its own copy of the name, phone and address regardless.
     */
    val archived: Boolean = false,
    val createdAt: String = "",
    val updatedAt: String = "",
)

/**
 * Admin / Auntie user profile, stored at `users/{uid}`. Mirrors the Firebase
 * Auth uid into [_id] so the document can be loaded directly by uid.
 */
@Serializable
data class UserProfile(
    val _id: String = "",
    val uid: String = "",
    val email: String = "",
    val displayName: String = "",
    val firstName: String = "",
    val lastName: String = "",
    val phone: String = "",
    val title: String = "",
    val photoUrl: String = "",
    val bio: String = "",
    /**
     * Widget keys this admin wants visible on their Home dashboard. Empty list
     * means "show all" (the default for new users); any non-empty list is
     * treated as the explicit allow-list. See [HomeWidget] for valid keys.
     */
    val dashboardWidgets: List<String> = emptyList(),
    /**
     * 17.4 Nav editor: per-operator nav customization, ordered tokens "key" or
     * "key|Custom Label" (key = Destination.name). A known key absent = hidden; empty
     * list = the shipped grouped default. Resolved by [resolvedNav] in NavConfig.kt.
     */
    val navConfig: List<String> = emptyList(),
    /**
     * Per-operator UI theme preference: "LIGHT" / "DARK" / "SYSTEM". Blank on legacy
     * docs, which falls back to the app default (see [parseThemeMode]). Written via
     * [withTheme] + updateUserProfile so the chosen theme survives a refresh (0A).
     */
    val themeMode: String = "",
    /**
     * 17.1 personalization keys (blank on legacy docs -> app default; see
     * AccentChoice/DensityChoice/FontScaleChoice.parse). accentColor: "TEAL".."CORAL";
     * density: "COMPACT"/"NORMAL"/"ROOMY"; fontScale: "SMALL"/"MEDIUM"/"LARGE".
     * Written via withAccent/withDensity/withFontScale + updateUserProfile.
     */
    val accentColor: String = "",
    val density: String = "",
    val fontScale: String = "",
    /**
     * Named staff-UI theme preset key ("default", "midnight", ...; see
     * AuntieThemePreset.parse). Blank on legacy docs -> the "default" preset, so
     * the app reads byte-identical to pre-preset behavior. Written via
     * withThemePreset + updateUserProfile.
     */
    val themePreset: String = "",
    val createdAt: String = "",
    val updatedAt: String = "",
) {
    val displayLabel: String
        get() = when {
            displayName.isNotBlank() -> displayName
            firstName.isNotBlank() && lastName.isNotBlank() -> "$firstName $lastName"
            firstName.isNotBlank() -> firstName
            lastName.isNotBlank()  -> lastName
            email.isNotBlank() -> email
            else -> "Unnamed User"
        }

    val initials: String
        get() {
            if (firstName.isNotBlank() && lastName.isNotBlank()) {
                return "${firstName.first().uppercaseChar()}${lastName.first().uppercaseChar()}"
            }
            if (displayName.isNotBlank()) {
                val words = displayName.trim().split(Regex("\\s+"))
                return when {
                    words.size >= 2 -> "${words[0].first().uppercaseChar()}${words[1].first().uppercaseChar()}"
                    words[0].isNotBlank() -> words[0].first().uppercaseChar().toString()
                    else -> ""
                }
            }
            if (email.isNotBlank()) {
                return email.first().uppercaseChar().toString()
            }
            return ""
        }
}

/** #1563: the `publishGeneratedDraft` request body. A blank title is left out (the draft's own is used). Pure; tested. */
internal fun publishGeneratedDraftPayloadOf(
    draftId: String,
    bodyCopy: String,
    title: String,
    trainsVoices: List<String> = emptyList(),
): JsonObject =
    buildJsonObject {
        put("draftId", JsonPrimitive(draftId.trim()))
        put("bodyCopy", JsonPrimitive(bodyCopy))
        if (title.isNotBlank()) put("title", JsonPrimitive(title.trim()))
        putDraftVoices(trainsVoices)
    }

/**
 * #2913: the voices the owner's edits to an AI draft teach, on the three draft
 * sends. Never an empty list: the server refuses one, and a household send
 * always teaches a voice.
 */
internal fun kotlinx.serialization.json.JsonObjectBuilder.putDraftVoices(trainsVoices: List<String>) {
    if (trainsVoices.isNotEmpty()) {
        put("trainsVoices", kotlinx.serialization.json.JsonArray(trainsVoices.distinct().map(::JsonPrimitive)))
    }
}
/**
 * #2205: what the screen says when `changeBusinessTags` answered without its
 * lists. The change may well have saved, so the sentence sends the owner to
 * look again rather than to try again (a retried add would read as a duplicate).
 */
internal const val TAG_LISTS_NOT_RETURNED: String =
    "The tags may have saved, but the updated list did not come back. Reopen this screen to check."

/** #2205: the two tag callables this console calls by name. */
internal const val CHANGE_BUSINESS_TAGS_CALLABLE = "changeBusinessTags"
internal const val REMOVE_BUSINESS_TAG_CALLABLE = "removeBusinessTag"
internal const val RENAME_BUSINESS_TAG_CALLABLE = "renameBusinessTag"
/** #1990: the names and count off a `renameBusinessTag` answer, falling back to what was sent. */
internal fun decodeRenamedTag(raw: String, from: String, to: String): RenamedTag =
    runCatching {
        val obj = Json.parseToJsonElement(raw).jsonObject
        RenamedTag(
            from = obj["from"]?.jsonPrimitive?.contentOrNull ?: from,
            to = obj["to"]?.jsonPrimitive?.contentOrNull ?: to,
            recordsTouched = obj["recordsTouched"]?.jsonPrimitive?.intOrNull ?: 0,
        )
    }.getOrNull() ?: RenamedTag(from, to, 0)

private val tagChangeJson = Json { encodeDefaults = true }

/** The `changeBusinessTags` request body: `{ changes: [...] }`, every field named. */
internal fun changeBusinessTagsPayloadOf(changes: List<TagChange>): String =
    tagChangeJson.encodeToString(
        JsonObject.serializer(),
        buildJsonObject {
            put("changes", tagChangeJson.encodeToJsonElement(ListSerializer(TagChange.serializer()), changes))
        },
    )

/** Both lists off a `changeBusinessTags` answer, through the tolerant read decode. Null when there are none. */
internal fun decodeTagListsAfterChange(raw: String): TagListsAfterChange? = runCatching {
    val obj = Json.parseToJsonElement(raw).jsonObject
    if (!obj.containsKey("householdTags") && !obj.containsKey("petTags")) return@runCatching null
    val decode = { key: String ->
        obj[key]?.let { Json.decodeFromJsonElement(TolerantTagDefListSerializer, it) } ?: emptyList()
    }
    TagListsAfterChange(household = decode("householdTags"), pet = decode("petTags"))
}.getOrNull()

/** `recordsTouched` off a `removeBusinessTag` answer; 0 when absent. */
internal fun decodeRecordsTouched(raw: String): Int =
    runCatching { Json.parseToJsonElement(raw).jsonObject["recordsTouched"]?.jsonPrimitive?.intOrNull }
        .getOrNull() ?: 0

/** #1563: the report id out of a `publishGeneratedDraft` reply, or null. Pure; tested. */
internal fun decodePublishedReportId(raw: String): String? =
    runCatching {
        Json.parseToJsonElement(raw).jsonObject["reportId"]?.jsonPrimitive?.contentOrNull
    }.getOrNull()?.takeIf { it.isNotBlank() }

/**
 * #1804: the reports of one visit in the order the report screen opens them.
 * SENT tales come first, newest sent first (ties fall to createdAt, then id so
 * the order is stable), then everything else (drafts) newest first. A stray
 * draft therefore never outranks a sent tale.
 */
/**
 * The `authorId` a new KinTale is written with: the one the caller already
 * set, else the signed-in [uid]. Blank only when nobody is signed in, which the
 * write itself then fails on.
 */
internal fun stampKinTaleAuthor(report: KinCareReport, uid: String): KinCareReport =
    if (report.authorId.isNotBlank() || uid.isBlank()) report else report.copy(authorId = uid)
fun orderVisitReports(reports: List<KinCareReport>, sessionId: String): List<KinCareReport> {
    val forVisit = reports.filter { it.sessionId == sessionId }
    val newestFirst = compareByDescending<KinCareReport> { it.sentAt }
        .thenByDescending { it.createdAt }
        .thenByDescending { it._id }
    val sent = forVisit.filter { it.status == "SENT" }.sortedWith(newestFirst)
    val rest = forVisit.filter { it.status != "SENT" }
        .sortedWith(compareByDescending<KinCareReport> { it.updatedAt }.thenByDescending { it.createdAt }.thenByDescending { it._id })
    return sent + rest
}

/** #2088: how many visits a `withdrawQuote` answer put back on the list; 0 when the body does not parse. */
internal fun decodeReleasedCount(body: String): Int = runCatching {
    (Json.parseToJsonElement(body).jsonObject["releasedSessionIds"] as? kotlinx.serialization.json.JsonArray)?.size ?: 0
}.getOrDefault(0)
/**
 * #2168: the `notice` of an `unarchiveInvoice` answer. '' when it is absent,
 * not a string, or the body does not parse: the restore itself happened, and
 * only the sentence about visits is unknown.
 */
internal fun decodeUnarchiveNotice(body: String): String = runCatching {
    Json.parseToJsonElement(body).jsonObject["notice"]?.jsonPrimitive?.contentOrNull.orEmpty()
}.getOrDefault("")
/**
 * The `manageBookingSeries` payload. #2030: [note] is the operator's note for
 * the household, trimmed and withheld when blank, as the web and Android send it.
 * The server stamps it where the household's booking page reads it. #2946:
 * [approval] carries the nights' start times, and only the overrides chosen.
 */
internal fun manageBookingSeriesPayload(
    action: String,
    kinfolkId: String,
    batchId: String,
    note: String?,
    approval: SeriesApproval? = null,
): JsonObject =
    buildJsonObject {
        put("action", JsonPrimitive(action))
        put("kinfolkId", JsonPrimitive(kinfolkId))
        put("batchId", JsonPrimitive(batchId))
        note?.trim()?.takeIf { it.isNotEmpty() }?.let { put("note", JsonPrimitive(it)) }
        if (approval != null) {
            put("startTimes", buildJsonObject { approval.startTimes.forEach { (id, ms) -> put(id, JsonPrimitive(ms)) } })
            if (ScheduleOverride.BUSY in approval.overrides) put("overrideBusyConflict", JsonPrimitive(true))
            if (ScheduleOverride.VISIT in approval.overrides) put("overrideVisitConflict", JsonPrimitive(true))
        }
    }

/** #2090: the `writeOffInvoice` request: the invoice and the balance the confirm showed. */
internal fun writeOffInvoicePayload(invoiceId: String, amountCents: Long): JsonObject = buildJsonObject {
    put("invoiceId", JsonPrimitive(invoiceId))
    put("amountCents", JsonPrimitive(amountCents))
}

/** #2380: the `failedCount` of a `retryInvoiceCheckoutClose` answer, 0 when it cannot be read. */
internal fun decodeRetryCheckoutFailedCount(raw: String): Int =
    runCatching {
        Json.parseToJsonElement(raw).jsonObject["failedCount"]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull()?.toInt() ?: 0
    }.getOrDefault(0)
/** #2090: the `writtenOffCents` of a `writeOffInvoice` answer, 0 when it cannot be read. */
internal fun decodeWrittenOffCents(raw: String): Long = runCatching {
    Json.parseToJsonElement(raw).jsonObject["writtenOffCents"]?.jsonPrimitive?.contentOrNull?.toDoubleOrNull()?.toLong() ?: 0L
}.getOrDefault(0L)
/**
 * #2288: what the Supplies and Expiration cards say when the server's answer
 * cannot be read. Shown on screen, so plain words, not a decoder's message.
 */
internal const val HOME_CARD_UNREADABLE = "The server's answer could not be read. Try again in a moment."
