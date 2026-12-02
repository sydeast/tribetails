package com.tribetails.auntieos.data.repository

import com.google.firebase.functions.FirebaseFunctions
import com.tribetails.auntieos.util.AuntieLog
import com.tribetails.auntieos.util.runCatchingCancellable

/**
 * Admin-side wrapper for email-template + binding callables.
 *
 * Templates live at `emailTemplates/{id}` (subject/body/html/tags/category/title).
 * Bindings live at `notificationTemplateBindings/{catalogKey}` and override the
 * dispatcher's default catalog-key → template lookup.
 *
 * All four callables are admin-claim-gated server-side (wrapAdminCallable).
 */
class TemplateRepository(
    private val functions: FirebaseFunctions = FirebaseFunctions.getInstance("us-central1"),
) {

    data class EmailTemplate(
        val templateId: String,
        val subject: String,
        val body: String,
        val html: String?,
        val title: String,
        val description: String?,
        val tags: List<String>,
        val category: String?,
        /** #953 PR 1: null until listTemplates sends it (a later PR). Any
         * non-null format (such as "visual") is read-only on this device. */
        val format: String? = null,
        /** #953: the visual format's header-bar text. Null on an old-format template. */
        val headline: String? = null,
        /** #953: the visual format's sanitized body fragment. Null on an old-format template. */
        val content: String? = null,
        /**
         * #2535: the admin-only note on when to use the template. Null when the
         * server did not send it; a null is left out of a save, so the stored
         * value survives.
         */
        val usageInstructions: String? = null,
        /** #2535: the template's sections for other admins. Null as [usageInstructions] is. */
        val sectionDefinitions: List<TemplateSection>? = null,
        /**
         * #2098: the notification's email was deleted; its text message and
         * push wording are kept, and this entry opens on those two.
         */
        val emailDeleted: Boolean = false,
    )

    /** #2535: one section of a template, a title and what it covers. */
    data class TemplateSection(val title: String, val description: String)

    /** #953: what previewEmailTemplate rendered, exactly as a real send would render it. */
    data class EmailPreview(
        val subject: String,
        val html: String,
        val text: String,
        val issues: List<String>,
        /** #2081: fields no sender fills in, as one warning sentence. Saving is still allowed. */
        val fieldWarnings: List<String> = emptyList(),
    )
    /**
     * #2081: what `saveTemplate` answered. [warnings] are what the save let
     * through but the operator should know (a field no sender fills in); never
     * a refusal, and empty from a server older than #2081.
     */
    data class SavedTemplate(val templateId: String, val warnings: List<String> = emptyList())

    data class TemplateBinding(
        val catalogKey: String,
        val templateId: String,
        val audience: String?,
        val triggerKey: String?,
        val active: Boolean,
    )

    /** One channel's outcome inside an import report row. */
    data class ImportChannel(
        val channel: String,
        val outcome: String,
        val notes: List<String>,
        /**
         * #1936: the stored and the repo wording, readable, on a skipped or
         * overwrite channel. Empty from a server older than #1936.
         */
        val differences: List<ImportDifference> = emptyList(),
    )

    /** One differing wording (`importPlanner.ts` ChannelDifference). */
    data class ImportDifference(
        val field: String,
        /** "Subject", "Headline", "Message", "Text message", "Title". */
        val label: String,
        val stored: String,
        val repo: String,
        /** Set when the wording matches and something else about the copy differs. */
        val note: String? = null,
    )
    /** One template's line of the import report. */
    data class ImportRow(
        val templateId: String,
        /** Set when this id is a retired key kept alive for older bindings. */
        val aliasOf: String?,
        val channels: List<ImportChannel>,
        val differsFromRepo: Boolean,
        val blocked: Boolean,
        /** Why the template was refused, one sentence each. Empty unless [blocked] (#892 review 2). */
        val issues: List<String> = emptyList(),
    )
    /**
     * What an import did, or would do.
     *
     * [written] is documents, not templates, and is always zero on a dry run.
     * [needsOverwriteChoice] names the templates whose stored copy differs from
     * the repo copy and which were therefore left alone; importing one of those
     * takes a second call naming it in `overwriteIds`.
     */
    data class ImportReport(
        val dryRun: Boolean,
        val written: Int,
        val counts: Map<String, Int>,
        val rows: List<ImportRow>,
        val needsOverwriteChoice: List<String>,
        val refused: List<Pair<String, String>>,
    )

    /**
     * One row of the routing table, from listCatalogKeys.
     *
     * [defaultTemplateId] is what dispatch falls back to with no binding, which for
     * every catalog row is the key itself: `lib/sendFromTemplate.ts` looks for
     * `notificationTemplateBindings/{key}` and, finding nothing, reads
     * `emailTemplates/{key}`. [resolvedTemplateId] is what it sends today. When the
     * two differ, a binding is overriding the default.
     */
    data class CatalogKey(
        val key: String,
        val label: String,
        val category: String?,
        val audience: String?,
        /** 'catalog', 'direct-send', or 'legacy'. */
        val source: String,
        val defaultTemplateId: String,
        val hasDefaultTemplate: Boolean,
        val bound: Boolean,
        val resolvedTemplateId: String,
        /**
         * #1586: what a send does when the resolved template document is missing:
         * "fails", "repoCopy", "generic" or "unused". A server from before #1586
         * omits it, and the decode reads that as "fails", which is what this
         * screen used to say about every missing template.
         */
        val whenTemplateMissing: String = "fails",
        /** Whether the repo carries a copy Template Import can load. */
        val inRepoCorpus: Boolean = false,
    )

    suspend fun listTemplates(): Result<List<EmailTemplate>> = runCatchingCancellable {
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listTemplates").call(emptyMap<String, Any>()).awaitCallable().data as? Map<String, Any?>
            ?: error("listTemplates: non-map payload")
        val list = (raw["templates"] as? List<*>).orEmpty()
        list.mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            EmailTemplate(
                templateId = m["templateId"] as? String ?: return@mapNotNull null,
                subject = m["subject"] as? String ?: "",
                body = m["body"] as? String ?: "",
                html = m["html"] as? String,
                title = m["title"] as? String ?: (m["templateId"] as? String ?: ""),
                description = m["description"] as? String,
                tags = ((m["tags"] as? List<*>).orEmpty()).mapNotNull { it as? String },
                category = m["category"] as? String,
                format = m["format"] as? String,
                headline = m["headline"] as? String,
                content = m["content"] as? String,
                emailDeleted = m["emailDeleted"] == true,
                usageInstructions = m["usageInstructions"] as? String,
                sectionDefinitions = (m["sectionDefinitions"] as? List<*>)?.mapNotNull { row ->
                    val r = row as? Map<*, *> ?: return@mapNotNull null
                    TemplateSection(r["title"] as? String ?: "", r["description"] as? String ?: "")
                },
            )
        }
    }.onFailure { AuntieLog.e("TemplateRepository.listTemplates failed", it) }

    /**
     * Server-deduped category list (hybrid: managed `template_categories` ∪ distinct
     * categories already on templates). Mirrors web `TemplateService.listCategories`.
     */
    suspend fun listCategories(): Result<List<String>> = runCatchingCancellable {
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listCategories").call(emptyMap<String, Any>()).awaitCallable().data as? Map<String, Any?>
            ?: error("listCategories: non-map payload")
        (raw["categories"] as? List<*>).orEmpty().mapNotNull { it as? String }
    }.onFailure { AuntieLog.e("TemplateRepository.listCategories failed", it) }

    suspend fun listBindings(): Result<List<TemplateBinding>> = runCatchingCancellable {
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listTemplateBindings").call(emptyMap<String, Any>()).awaitCallable().data as? Map<String, Any?>
            ?: error("listTemplateBindings: non-map payload")
        val list = (raw["bindings"] as? List<*>).orEmpty()
        list.mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            TemplateBinding(
                catalogKey = m["catalogKey"] as? String ?: return@mapNotNull null,
                templateId = m["templateId"] as? String ?: "",
                audience = m["audience"] as? String,
                triggerKey = m["triggerKey"] as? String,
                active = isBindingActive(m["active"] as? Boolean),
            )
        }
    }.onFailure { AuntieLog.e("TemplateRepository.listBindings failed", it) }

    /**
     * Upserts a template, or creates one.
     *
     * [expectNew] rides along only from the New Template path. With it set the
     * server refuses a key that is already taken instead of replacing whatever
     * is stored under it. The editor's own collision check is a fast path over
     * the page of templates it happens to hold; this is the one that is true.
     */
    suspend fun saveTemplate(
        template: EmailTemplate,
        expectNew: Boolean = false,
    ): Result<SavedTemplate> = runCatchingCancellable {
        val payload = saveTemplatePayload(template, expectNew)
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("saveTemplate").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("saveTemplate: non-map payload")
        SavedTemplate(
            templateId = raw["templateId"] as? String ?: error("saveTemplate: missing templateId"),
            warnings = (raw["warnings"] as? List<*>).orEmpty().mapNotNull { it as? String },
        )
    }.onFailure { AuntieLog.e("TemplateRepository.saveTemplate failed", it) }

    /**
     * #953: the email as it would be sent: the shared frame, the generated text
     * part, sample values for [catalogKey]'s merge fields. `issues` are the
     * sanitizer's notes on [content], returned rather than thrown so the editor
     * can show them. Cancellation is rethrown so a superseded preview stops.
     */
    suspend fun previewEmailTemplate(
        subject: String,
        headline: String,
        content: String,
        catalogKey: String?,
        templateId: String? = null,
    ): Result<EmailPreview> = runCatchingCancellable {
        val payload = buildMap<String, Any> {
            put("subject", subject)
            put("headline", headline)
            put("content", content)
            catalogKey?.takeIf { it.isNotBlank() }?.let { put("catalogKey", it) }
            // #2081: so the server can name a field no sender fills in.
            templateId?.trim()?.takeIf { it.isNotEmpty() }?.let { put("templateId", it) }
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("previewEmailTemplate").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("previewEmailTemplate: non-map payload")
        EmailPreview(
            subject = raw["subject"] as? String ?: "",
            html = raw["html"] as? String ?: error("previewEmailTemplate: missing html"),
            text = raw["text"] as? String ?: "",
            issues = (raw["issues"] as? List<*>).orEmpty().mapNotNull { it as? String },
            fieldWarnings = (raw["fieldWarnings"] as? List<*>).orEmpty().mapNotNull { it as? String },
        )
    }.onFailure {
        if (it is kotlinx.coroutines.CancellationException) throw it
        AuntieLog.e("TemplateRepository.previewEmailTemplate failed", it)
    }

    suspend fun assignTemplate(
        catalogKey: String,
        templateId: String,
        audience: String? = null,
        triggerKey: String? = null,
        active: Boolean = true,
    ): Result<Unit> = runCatchingCancellable {
        val payload = buildMap<String, Any> {
            put("catalogKey", catalogKey)
            put("templateId", templateId)
            audience?.let { put("audience", it) }
            triggerKey?.let { put("triggerKey", it) }
            put("active", active)
        }
        functions.getHttpsCallable("assignTemplate").call(payload).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("TemplateRepository.assignTemplate failed", it) }

    /**
     * AO-56: remove the binding for [catalogKey] (deletes
     * notificationTemplateBindings/{catalogKey}). The inverse of [assignTemplate]
     * and the half that used to be missing: without it a bound template could
     * never be deleted, since deleteTemplate refuses while a binding points at
     * it. Idempotent server-side (removed:false when the key was already gone);
     * returns that flag so the UI can distinguish "unassigned" from "was already
     * unassigned".
     */
    suspend fun unassignTemplate(catalogKey: String): Result<Boolean> = runCatchingCancellable {
        val payload = mapOf("catalogKey" to catalogKey)
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("unassignTemplate").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("unassignTemplate: non-map payload")
        raw["removed"] as? Boolean ?: false
    }.onFailure { AuntieLog.e("TemplateRepository.unassignTemplate failed", it) }

    /**
     * The routing table: every catalog key, and what it sends right now.
     *
     * `resolvedTemplateId` is the server's own answer, computed the same way
     * `resolveTemplateId` computes it at send time, including the rule that an
     * INACTIVE binding falls back to the name-matched default rather than sending
     * nothing. Comparing it with [CatalogKey.defaultTemplateId] is how a client
     * tells an override from a default without re-implementing the rule.
     *
     * Optional case-insensitive substring filter on key or label.
     */
    suspend fun listCatalogKeys(filter: String? = null): Result<List<CatalogKey>> = runCatchingCancellable {
        val payload = buildMap<String, Any> {
            filter?.takeIf { it.isNotBlank() }?.let { put("filter", it) }
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listCatalogKeys").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("listCatalogKeys: non-map payload")
        (raw["rows"] as? List<*>).orEmpty().mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            val key = m["key"] as? String ?: return@mapNotNull null
            // A row missing defaultTemplateId would make every key look overridden,
            // so it falls back to the key, which is what the naming convention says.
            val default = m["defaultTemplateId"] as? String ?: key
            CatalogKey(
                key = key,
                label = m["label"] as? String ?: key,
                category = m["category"] as? String,
                audience = m["audience"] as? String,
                source = m["source"] as? String ?: "catalog",
                defaultTemplateId = default,
                hasDefaultTemplate = m["hasDefaultTemplate"] as? Boolean ?: false,
                bound = m["bound"] as? Boolean ?: false,
                resolvedTemplateId = m["resolvedTemplateId"] as? String ?: default,
                whenTemplateMissing = (m["whenTemplateMissing"] as? String)
                    ?.takeIf { it in MISSING_TEMPLATE_EFFECTS } ?: "fails",
                inRepoCorpus = m["inRepoCorpus"] as? Boolean ?: false,
            )
        }
    }.onFailure { AuntieLog.e("TemplateRepository.listCatalogKeys failed", it) }
    /**
     * Loads the notification templates committed to the repo into Firestore.
     *
     * Issue #468. The operator ruled out the seed script, and a notification
     * whose template document is missing does not fall back to anything: the
     * channel sender throws and no email goes out. This is the route that
     * replaces the script, and it is the same callable the web admin uses.
     *
     * [dryRun] defaults to true, so a caller that forgets the argument plans
     * rather than writes. A template whose stored copy differs from the repo
     * copy is skipped unless its id is in [overwriteIds], which is how an
     * import can never quietly replace wording someone edited in the Bank.
     */
    suspend fun importSeedTemplates(
        dryRun: Boolean = true,
        overwriteIds: List<String> = emptyList(),
        onlyIds: List<String> = emptyList(),
    ): Result<ImportReport> = runCatchingCancellable {
        val payload = buildMap<String, Any> {
            put("dryRun", dryRun)
            if (overwriteIds.isNotEmpty()) put("overwriteIds", overwriteIds)
            if (onlyIds.isNotEmpty()) put("onlyIds", onlyIds)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("importSeedTemplates").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("importSeedTemplates: non-map payload")
        decodeImportReport(raw)
    }.onFailure { AuntieLog.e("TemplateRepository.importSeedTemplates failed", it) }
    /**
     * #1935: what a template says by text message and by push, and whether its
     * notification sends either at all. The server decides which stored
     * wording belongs to [templateId]; this app never reads it directly.
     */
    suspend fun getTemplateChannels(templateId: String): Result<TemplateChannels> = runCatchingCancellable {
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getTemplateChannels").call(mapOf("templateId" to templateId))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getTemplateChannels: non-map payload")
        decodeTemplateChannels(raw)
    }.onFailure { AuntieLog.e("TemplateRepository.getTemplateChannels failed", it) }
    /**
     * #1935: saves the text message, the push notification, or both. A null
     * argument leaves that channel out of the call, so a refusal on one never
     * blocks a save of the other. A refused save carries one sentence per
     * field; read them with [wordingFieldErrorsOf].
     */
    suspend fun saveTemplateChannels(
        templateId: String,
        smsText: String? = null,
        push: PushWording? = null,
        notificationKey: String? = null,
    ): Result<TemplateChannels> = runCatchingCancellable {
        val payload = saveTemplateChannelsPayload(templateId, smsText, push, notificationKey)
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("saveTemplateChannels").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("saveTemplateChannels: non-map payload")
        decodeTemplateChannels(raw)
    }.onFailure { AuntieLog.e("TemplateRepository.saveTemplateChannels failed", it) }
}
/** #1935: a push notification's two pieces of wording. */
data class PushWording(val title: String, val body: String)
/** #1935: the text message half of [TemplateChannels]. */
data class SmsChannel(
    /** True when the notification really sends a text message. */
    val supported: Boolean,
    /** True when wording is stored. False with [supported] means it can be added. */
    val set: Boolean,
    val text: String,
    val maxLength: Int,
)
/** #1935: the push half of [TemplateChannels]. */
data class PushChannel(
    val supported: Boolean,
    val set: Boolean,
    val title: String,
    val body: String,
    val titleMaxLength: Int,
    val bodyMaxLength: Int,
)
/** #1935: what `getTemplateChannels` and `saveTemplateChannels` answer with. */
data class TemplateChannels(
    /** The notification that sends this template, in words, or null when none does. */
    val notificationLabel: String?,
    /** The `{{field}}` names the notification fills in. */
    val fields: List<String>,
    val sms: SmsChannel,
    val push: PushChannel,
    /** #2151: set on a [notices] entry; a save names it to reach that notification's wording. */
    val notificationKey: String? = null,
    /**
     * #2151 (operator ruling 2026-12-01, option sections): one entry per
     * notification when Template Routing sends this template for two or more;
     * empty otherwise, and the fields above are the answer.
     */
    val notices: List<TemplateChannels> = emptyList(),
)
/** The fields a wording save can be refused on, as the server names them. */
const val WORDING_FIELD_SMS_TEXT = "smsText"
const val WORDING_FIELD_PUSH_TITLE = "pushTitle"
const val WORDING_FIELD_PUSH_BODY = "pushBody"
private const val WORDING_REFUSAL = "template-wording-refused"
/**
 * Pure: the callable's payload as a [TemplateChannels]. A channel the payload
 * leaves out reads as not sent, which shows "Not set" with no way to add it:
 * the safe reading of an answer this app cannot understand.
 */
internal fun decodeTemplateChannels(raw: Map<String, Any?>): TemplateChannels {
    val sms = raw["sms"] as? Map<*, *>
    val push = raw["push"] as? Map<*, *>
    fun Map<*, *>?.int(key: String): Int = (this?.get(key) as? Number)?.toInt() ?: 0
    fun Map<*, *>?.str(key: String): String = this?.get(key) as? String ?: ""
    fun Map<*, *>?.flag(key: String): Boolean = this?.get(key) as? Boolean ?: false
    return TemplateChannels(
        notificationLabel = (raw["notificationLabel"] as? String)?.takeIf { it.isNotBlank() },
        notificationKey = (raw["notificationKey"] as? String)?.takeIf { it.isNotBlank() },
        notices = (raw["notices"] as? List<*>).orEmpty().mapNotNull { n ->
            @Suppress("UNCHECKED_CAST")
            (n as? Map<String, Any?>)?.let { decodeTemplateChannels(it) }?.takeIf { it.notificationKey != null }
        },
        fields = (raw["fields"] as? List<*>).orEmpty().mapNotNull { it as? String },
        sms = SmsChannel(
            supported = sms.flag("supported"),
            set = sms.flag("set"),
            text = sms.str("text"),
            maxLength = sms.int("maxLength"),
        ),
        push = PushChannel(
            supported = push.flag("supported"),
            set = push.flag("set"),
            title = push.str("title"),
            body = push.str("body"),
            titleMaxLength = push.int("titleMaxLength"),
            bodyMaxLength = push.int("bodyMaxLength"),
        ),
    )
}
/** Pure: only the channel being saved goes on the wire. */
internal fun saveTemplateChannelsPayload(
    templateId: String,
    smsText: String?,
    push: PushWording?,
    notificationKey: String? = null,
): Map<String, Any> = buildMap {
    put("templateId", templateId)
    notificationKey?.let { put("notificationKey", it) }
    smsText?.let { put("sms", mapOf("text" to it)) }
    push?.let { put("push", mapOf("title" to it.title, "body" to it.body)) }
}
/**
 * Pure: the per-field sentences out of a refused save's `details`, keyed by
 * [WORDING_FIELD_SMS_TEXT] and friends. Empty for any other shape, so the
 * screen never has to read the error's prose to find the field.
 */
internal fun wordingFieldErrorsFromDetails(details: Any?): Map<String, String> {
    val map = details as? Map<*, *> ?: return emptyMap()
    if (map["reason"] != WORDING_REFUSAL) return emptyMap()
    val errors = map["fieldErrors"] as? Map<*, *> ?: return emptyMap()
    return buildMap {
        for ((k, v) in errors) {
            val key = k as? String ?: continue
            val message = (v as? String)?.takeIf { it.isNotBlank() } ?: continue
            put(key, message)
        }
    }
}
/** The per-field sentences a failed wording save carries, or empty. */
fun wordingFieldErrorsOf(t: Throwable?): Map<String, String> =
    wordingFieldErrorsFromDetails((t as? com.google.firebase.functions.FirebaseFunctionsException)?.details)
/**
 * Pure: turns the callable's payload into an [TemplateRepository.ImportReport].
 *
 * Split out of the repo so the JVM suite can exercise the decoding without a
 * mocked Firebase, and because a report the phone cannot read is a report an
 * operator acts on blind. A row missing its id is dropped rather than guessed
 * at, matching how `listCatalogKeys` handles the same problem.
 */
internal fun decodeImportReport(raw: Map<String, Any?>): TemplateRepository.ImportReport {
    val rows = (raw["rows"] as? List<*>).orEmpty().mapNotNull { item ->
        val m = item as? Map<*, *> ?: return@mapNotNull null
        val templateId = m["templateId"] as? String ?: return@mapNotNull null
        TemplateRepository.ImportRow(
            templateId = templateId,
            aliasOf = m["aliasOf"] as? String,
            channels = (m["channels"] as? List<*>).orEmpty().mapNotNull { c ->
                val cm = c as? Map<*, *> ?: return@mapNotNull null
                TemplateRepository.ImportChannel(
                    channel = cm["channel"] as? String ?: return@mapNotNull null,
                    outcome = cm["outcome"] as? String ?: "unknown",
                    notes = (cm["notes"] as? List<*>).orEmpty().mapNotNull { it as? String },
                    differences = (cm["differences"] as? List<*>).orEmpty().mapNotNull { d ->
                        val dm = d as? Map<*, *> ?: return@mapNotNull null
                        TemplateRepository.ImportDifference(
                            field = dm["field"] as? String ?: return@mapNotNull null,
                            label = dm["label"] as? String ?: return@mapNotNull null,
                            stored = dm["stored"] as? String ?: return@mapNotNull null,
                            repo = dm["repo"] as? String ?: return@mapNotNull null,
                            note = dm["note"] as? String,
                        )
                    },
                )
            },
            differsFromRepo = m["differsFromRepo"] as? Boolean ?: false,
            blocked = m["blocked"] as? Boolean ?: false,
            issues = (m["issues"] as? List<*>).orEmpty().mapNotNull { it as? String },
        )
    }
    val counts = (raw["counts"] as? Map<*, *>).orEmpty().entries.mapNotNull { (k, v) ->
        val name = k as? String ?: return@mapNotNull null
        name to ((v as? Number)?.toInt() ?: return@mapNotNull null)
    }.toMap()
    return TemplateRepository.ImportReport(
        // Absent means dry run, the same default the server applies. Reading a
        // silent absence as "it wrote" is the one mistake with consequences.
        dryRun = raw["dryRun"] as? Boolean ?: true,
        written = (raw["written"] as? Number)?.toInt() ?: 0,
        counts = counts,
        rows = rows,
        needsOverwriteChoice = (raw["needsOverwriteChoice"] as? List<*>).orEmpty().mapNotNull { it as? String },
        refused = (raw["refused"] as? List<*>).orEmpty().mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            val id = m["templateId"] as? String ?: return@mapNotNull null
            id to (m["reason"] as? String ?: "Refused.")
        },
    )
}

/**
 * Pure: the saveTemplate arguments for [template].
 *
 * #953: a visual template sends `format`, `headline` and `content` and never
 * `body` or `html` (the server refuses a visual save that carries either). An
 * old-format template sends exactly what it always did, in the same order.
 * The drag-to-categorize path goes through here too, so moving a visual
 * template to a category no longer sends an empty body.
 */
internal fun saveTemplatePayload(
    template: TemplateRepository.EmailTemplate,
    expectNew: Boolean,
): Map<String, Any> = buildMap<String, Any> {
    put("templateId", template.templateId)
    put("subject", template.subject)
    if (template.format == "visual") {
        put("format", "visual")
        put("headline", template.headline.orEmpty())
        put("content", template.content.orEmpty())
    } else {
        put("body", template.body)
        template.html?.let { put("html", it) }
    }
    put("title", template.title)
    template.description?.let { put("description", it) }
    put("tags", template.tags)
    template.category?.let { put("category", it) }
    // #2535: sent only when known, so a template loaded without them keeps
    // what the web stored. A section with no title is refused by the server;
    // the editors stop an untitled row with text before it gets here.
    template.usageInstructions?.let { put("usageInstructions", it.trim()) }
    template.sectionDefinitions?.let { rows ->
        put(
            "sectionDefinitions",
            rows.map { TemplateRepository.TemplateSection(it.title.trim(), it.description.trim()) }
                .filter { it.title.isNotEmpty() }
                .map { mapOf("title" to it.title, "description" to it.description) },
        )
    }
    if (expectNew) put("expectNew", true)
}

/**
 * #965: a `listTemplateBindings` row with no `active` field is live, matching
 * `resolveTemplateId` on the server (`active !== false`). The bug this fixes
 * was decoding a missing field as `false` here, so a binding the dispatcher
 * was actually sending through showed as paused. Every reader of the raw
 * `active` field goes through this, so the two cannot drift apart again.
 */
internal fun isBindingActive(active: Boolean?): Boolean = active != false

/**
 * Pure: whether a binding is actually steering [row] right now.
 *
 * Read off the server's resolution rather than recomputed: `resolveTemplateId`
 * falls back to the default when a binding is missing OR paused, and
 * `resolvedTemplateId` already reflects that. Mirrors the web helper of the same name.
 */
internal fun isOverridden(row: TemplateRepository.CatalogKey): Boolean =
    row.resolvedTemplateId != row.defaultTemplateId

/**
 * Pure: where the template this key sends came from, in words. Mirrors the web copy
 * exactly, so the two screens cannot drift into telling different stories.
 */
internal fun routingSource(row: TemplateRepository.CatalogKey): String = when {
    isOverridden(row) -> "override, assigned by an admin"
    row.bound -> "binding is paused, so the name-matched default applies"
    else -> "default, matched by name"
}

/** The values the server sends for [TemplateRepository.CatalogKey.whenTemplateMissing]. */
internal val MISSING_TEMPLATE_EFFECTS = setOf("fails", "repoCopy", "generic", "unused")

/**
 * #1586: whether this key's next send FAILS. A missing template only breaks a
 * send when the server says so: the email channel sends generic wording, a
 * direct send with a repo copy sends that, and a broadcast never reads one.
 */
internal fun failsOnSend(
    row: TemplateRepository.CatalogKey,
    bankTemplateIds: Set<String>,
    bankLoaded: Boolean,
): Boolean = row.whenTemplateMissing == "fails" && resolvedTemplateMissing(row, bankTemplateIds, bankLoaded)

/** #1586: missing from the bank, still delivered, and loadable from Template Import. */
internal fun awaitingImport(
    row: TemplateRepository.CatalogKey,
    bankTemplateIds: Set<String>,
    bankLoaded: Boolean,
): Boolean = row.inRepoCorpus &&
    (row.whenTemplateMissing == "generic" || row.whenTemplateMissing == "repoCopy") &&
    resolvedTemplateMissing(row, bankTemplateIds, bankLoaded)

/**
 * #1586: the quiet line under a row whose template is missing, or null. A send
 * that still goes out says what goes out; a failing send gets the loud line,
 * and this only says the repo has a copy Template Import can load.
 */
internal fun missingTemplateNote(row: TemplateRepository.CatalogKey, templateMissing: Boolean): String? {
    if (row.whenTemplateMissing == "unused") {
        return if (row.source == "legacy") null else "Written when it is sent, so no template is used."
    }
    if (!templateMissing) return null
    val load = if (row.inRepoCorpus) " Load it from Template Import." else ""
    return when (row.whenTemplateMissing) {
        "generic" -> "Not in the bank yet, so this sends generic wording that cannot say what happened.$load"
        "repoCopy" -> "Not in the bank yet, so this sends the built-in copy.$load"
        // A failing send gets the loud line; this only says where the fix is.
        else -> if (row.inRepoCorpus) "A built-in copy exists. Load it from Template Import." else null
    }
}
/**
 * Pure: whether the template this key resolves to is actually missing.
 *
 * For a name-matched default the server already checked ([CatalogKey.hasDefaultTemplate]).
 * For an override the check is against the loaded bank, and only when the bank loaded:
 * an unavailable listTemplates must not paint every override as broken.
 */
internal fun resolvedTemplateMissing(
    row: TemplateRepository.CatalogKey,
    bankTemplateIds: Set<String>,
    bankLoaded: Boolean,
): Boolean =
    if (isOverridden(row)) bankLoaded && row.resolvedTemplateId !in bankTemplateIds
    else !row.hasDefaultTemplate
