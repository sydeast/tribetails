// GENERATED FILE. DO NOT EDIT.
//
// The Contracts module (CONTEXT.md), generated from the server zod schemas
// under ADR-0001 decision 2. The schema is the authority for both directions;
// this file is a projection of it and any hand edit is lost on the next run.
//
// Source:      mytribe/functions/src/{admin,portal}/*.ts (zod Args + Result)
// Regenerate:  npm --prefix mytribe/functions run contracts:generate
// Verify:      npm --prefix mytribe/functions run contracts:check
//
// CI runs the verify command and fails on any difference, so a schema change
// and its generated fallout land in one reviewable commit.

@file:Suppress("UNCHECKED_CAST")

package com.tribetails.auntieos.data.contracts

/**
 * A nested payload object, or null when the wire value is not a map.
 *
 * The cast is unchecked because a JSON map arrives as `Map<*, *>` with no element
 * types; every value read out of it is re-checked one field at a time below.
 */
private fun contractRawMap(value: Any?): Map<String, Any?>? = value as? Map<String, Any?>

// ---------- Types shared by more than one callable ----------

/** `InvoiceLineItemDto`, shared across callables. */
data class InvoiceLineItemDto(
    val lineId: String,
    /** One of `stored`, `session`. `""` when the payload omits it. */
    val source: String,
    val sessionId: String,
    val label: String,
    val dateIso: String?,
    val amountCents: Long?,
    val qty: Double?,
    val unitCents: Long?,
    val discountCents: Long?,
)

/**
 * Fail-soft decode of `InvoiceLineItemDto` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeInvoiceLineItemDto(raw: Map<String, Any?>?): InvoiceLineItemDto =
    InvoiceLineItemDto(
        lineId = (raw?.get("lineId") as? String).orEmpty(),
        source = (raw?.get("source") as? String).orEmpty(),
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        label = (raw?.get("label") as? String).orEmpty(),
        dateIso = raw?.get("dateIso") as? String,
        amountCents = (raw?.get("amountCents") as? Number)?.toLong(),
        qty = (raw?.get("qty") as? Number)?.toDouble(),
        unitCents = (raw?.get("unitCents") as? Number)?.toLong(),
        discountCents = (raw?.get("discountCents") as? Number)?.toLong(),
    )

/** `InvoiceDtoPayMethod`, shared across callables. */
data class InvoiceDtoPayMethod(
    /** One of `stripe`, `venmo`, `paypal`, `cashapp`, `zelle`, `cash`, `check`, `banktransfer`, `klarna`, `affirm`, `other`. `""` when the payload omits it. */
    val id: String,
    val label: String,
    /** One of `checkout`, `link`, `instructions`. `""` when the payload omits it. */
    val kind: String,
    val url: String?,
    val instructions: String?,
)

/**
 * Fail-soft decode of `InvoiceDtoPayMethod` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeInvoiceDtoPayMethod(raw: Map<String, Any?>?): InvoiceDtoPayMethod =
    InvoiceDtoPayMethod(
        id = (raw?.get("id") as? String).orEmpty(),
        label = (raw?.get("label") as? String).orEmpty(),
        kind = (raw?.get("kind") as? String).orEmpty(),
        url = raw?.get("url") as? String,
        instructions = raw?.get("instructions") as? String,
    )

/** `InvoiceDtoPayment`, shared across callables. */
data class InvoiceDtoPayment(
    val paymentId: String,
    val methodLabel: String,
    val paidDay: String?,
    val amountCents: Long,
)

/**
 * Fail-soft decode of `InvoiceDtoPayment` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeInvoiceDtoPayment(raw: Map<String, Any?>?): InvoiceDtoPayment =
    InvoiceDtoPayment(
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        methodLabel = (raw?.get("methodLabel") as? String).orEmpty(),
        paidDay = raw?.get("paidDay") as? String,
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
    )

/** `InvoiceDto`, shared across callables. */
data class InvoiceDto(
    val id: String,
    val invoiceNumber: String?,
    val kinfolkId: String,
    val kinfolkName: String?,
    val client: String?,
    val total: Double,
    val amountDue: Double,
    val isPaid: Boolean,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
    /** One of `all`, `metadataOnly`, `none`, or null when the payload omits it. */
    val editScope: String?,
    val paidCents: Long,
    val partiallyPaid: Boolean,
    val date: String?,
    val dueDate: String?,
    val discount: String?,
    val terms: String?,
    val paymentsHistory: String?,
    val address: String?,
    val viewed: Boolean,
    /** One of `accepted`, `denied`, or null when the payload omits it. */
    val quoteDecision: String?,
    val quoteDecidedAtMs: Double?,
    val quoteDecidedByUid: String?,
    val quoteDecidedByName: String?,
    val creditAmountCents: Long?,
    /** Always `accountBalance` on the wire. */
    val creditTarget: String?,
    val creditRedeemedAtMs: Double?,
    val creditRemainingCents: Long?,
    val writtenOffCents: Long?,
    /** Null when the payload omits the key. */
    val lineItems: List<InvoiceLineItemDto>? = null,
    val subtotalCents: Long?,
    val invoiceDiscountCents: Long?,
    val payMethods: List<InvoiceDtoPayMethod>,
    val payBlockedReason: String?,
    val payments: List<InvoiceDtoPayment>,
)

/**
 * Fail-soft decode of `InvoiceDto` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeInvoiceDto(raw: Map<String, Any?>?): InvoiceDto =
    InvoiceDto(
        id = (raw?.get("id") as? String).orEmpty(),
        invoiceNumber = raw?.get("invoiceNumber") as? String,
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        kinfolkName = raw?.get("kinfolkName") as? String,
        client = raw?.get("client") as? String,
        total = (raw?.get("total") as? Number)?.toDouble() ?: 0.0,
        amountDue = (raw?.get("amountDue") as? Number)?.toDouble() ?: 0.0,
        isPaid = raw?.get("isPaid") as? Boolean ?: false,
        status = (raw?.get("status") as? String).orEmpty(),
        editScope = raw?.get("editScope") as? String,
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        partiallyPaid = raw?.get("partiallyPaid") as? Boolean ?: false,
        date = raw?.get("date") as? String,
        dueDate = raw?.get("dueDate") as? String,
        discount = raw?.get("discount") as? String,
        terms = raw?.get("terms") as? String,
        paymentsHistory = raw?.get("paymentsHistory") as? String,
        address = raw?.get("address") as? String,
        viewed = raw?.get("viewed") as? Boolean ?: false,
        quoteDecision = raw?.get("quoteDecision") as? String,
        quoteDecidedAtMs = (raw?.get("quoteDecidedAtMs") as? Number)?.toDouble(),
        quoteDecidedByUid = raw?.get("quoteDecidedByUid") as? String,
        quoteDecidedByName = raw?.get("quoteDecidedByName") as? String,
        creditAmountCents = (raw?.get("creditAmountCents") as? Number)?.toLong(),
        creditTarget = raw?.get("creditTarget") as? String,
        creditRedeemedAtMs = (raw?.get("creditRedeemedAtMs") as? Number)?.toDouble(),
        creditRemainingCents = (raw?.get("creditRemainingCents") as? Number)?.toLong(),
        writtenOffCents = (raw?.get("writtenOffCents") as? Number)?.toLong(),
        lineItems = (raw?.get("lineItems") as? List<*>)?.mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceLineItemDto(nested) } },
        subtotalCents = (raw?.get("subtotalCents") as? Number)?.toLong(),
        invoiceDiscountCents = (raw?.get("invoiceDiscountCents") as? Number)?.toLong(),
        payMethods = (raw?.get("payMethods") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceDtoPayMethod(nested) } },
        payBlockedReason = raw?.get("payBlockedReason") as? String,
        payments = (raw?.get("payments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceDtoPayment(nested) } },
    )

// ---------- acceptQuote ----------

/** Request payload for the `acceptQuote` callable. */
data class AcceptQuoteArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
    }
}

/** Response from the `acceptQuote` callable. */
data class AcceptQuoteResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
)

/**
 * Fail-soft decode of `AcceptQuoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeAcceptQuoteResult(raw: Map<String, Any?>?): AcceptQuoteResult =
    AcceptQuoteResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
    )

// ---------- archiveInvoice ----------

/** Request payload for the `archiveInvoice` callable. */
data class ArchiveInvoiceArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val force: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (force != null) put("force", force)
    }
}

/** Response from the `archiveInvoice` callable. */
data class ArchiveInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    val releasedSessionIds: List<String>,
)

/**
 * Fail-soft decode of `ArchiveInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeArchiveInvoiceResult(raw: Map<String, Any?>?): ArchiveInvoiceResult =
    ArchiveInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        releasedSessionIds = (raw?.get("releasedSessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
    )

// ---------- createInvoice ----------

/** Nested in the `createInvoice` contract. */
data class CreateInvoiceArgsLineItem(
    val description: String,
    val qty: Double,
    val unitCents: Long,
    /** Optional: omitted from the payload when null. */
    val discountCents: Long? = null,
    /** Optional: omitted from the payload when null. */
    val sessionId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("description", description)
        put("qty", qty)
        put("unitCents", unitCents)
        if (discountCents != null) put("discountCents", discountCents)
        if (sessionId != null) put("sessionId", sessionId)
    }
}

/** Request payload for the `createInvoice` callable. */
data class CreateInvoiceArgs(
    val familyId: String,
    /** The server defaults this to `""`. */
    val kinfolkName: String = "",
    /** Optional: omitted from the payload when null. */
    val invoiceNumber: String? = null,
    /** The server defaults this to `""`. */
    val client: String = "",
    /** The server defaults this to `""`. */
    val address: String = "",
    /** The server defaults this to `""`. */
    val date: String = "",
    /** The server defaults this to `""`. */
    val terms: String = "",
    /** The server defaults this to `""`. */
    val dueDate: String = "",
    /**
     * One of `due_on_receipt`, `due_on_first_visit`, `due_on_last_visit`, `net_1_after_last_visit`, `net_2_after_last_visit`, `net_3_after_last_visit`, `net_4_after_last_visit`, `net_5_after_last_visit`, `net_6_after_last_visit`, `net_7_after_last_visit`, `net_14_after_last_visit`, `net_30_after_last_visit`, `net_1_before_first_visit`, `net_2_before_first_visit`, `net_3_before_first_visit`, `net_4_before_first_visit`, `net_5_before_first_visit`, `net_6_before_first_visit`, `net_7_before_first_visit`, `net_14_before_first_visit`, `net_30_before_first_visit`, `net_7`, `net_14`, `net_30`, `custom`.
     * Optional: omitted from the payload when null.
     */
    val termsCode: String? = null,
    /** The server defaults this to `""`. */
    val discount: String = "",
    val total: Double,
    val amountDue: Double,
    /** The server defaults this to `""`. */
    val status: String = "",
    /** The server defaults this to `emptyList()`. */
    val sessionIds: List<String> = emptyList(),
    /** Optional: omitted from the payload when null. */
    val lineItems: List<CreateInvoiceArgsLineItem>? = null,
    /** Optional: omitted from the payload when null. */
    val invoiceDiscountCents: Long? = null,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("familyId", familyId)
        put("kinfolkName", kinfolkName)
        if (invoiceNumber != null) put("invoiceNumber", invoiceNumber)
        put("client", client)
        put("address", address)
        put("date", date)
        put("terms", terms)
        put("dueDate", dueDate)
        if (termsCode != null) put("termsCode", termsCode)
        put("discount", discount)
        put("total", total)
        put("amountDue", amountDue)
        put("status", status)
        put("sessionIds", sessionIds)
        if (lineItems != null) put("lineItems", lineItems.map { it.toPayload() })
        if (invoiceDiscountCents != null) put("invoiceDiscountCents", invoiceDiscountCents)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `createInvoice` callable. */
data class CreateInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `CreateInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeCreateInvoiceResult(raw: Map<String, Any?>?): CreateInvoiceResult =
    CreateInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- createQuote ----------

/** Nested in the `createQuote` contract. */
data class CreateQuoteArgsLineItem(
    val description: String,
    val qty: Double,
    val unitCents: Long,
    /** Optional: omitted from the payload when null. */
    val discountCents: Long? = null,
    /** Optional: omitted from the payload when null. */
    val sessionId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("description", description)
        put("qty", qty)
        put("unitCents", unitCents)
        if (discountCents != null) put("discountCents", discountCents)
        if (sessionId != null) put("sessionId", sessionId)
    }
}

/** Request payload for the `createQuote` callable. */
data class CreateQuoteArgs(
    val familyId: String,
    /** The server defaults this to `""`. */
    val kinfolkName: String = "",
    /** Optional: omitted from the payload when null. */
    val invoiceNumber: String? = null,
    /** The server defaults this to `""`. */
    val client: String = "",
    /** The server defaults this to `""`. */
    val address: String = "",
    /** The server defaults this to `""`. */
    val date: String = "",
    /** The server defaults this to `""`. */
    val terms: String = "",
    /** The server defaults this to `""`. */
    val dueDate: String = "",
    /**
     * One of `due_on_receipt`, `due_on_first_visit`, `due_on_last_visit`, `net_1_after_last_visit`, `net_2_after_last_visit`, `net_3_after_last_visit`, `net_4_after_last_visit`, `net_5_after_last_visit`, `net_6_after_last_visit`, `net_7_after_last_visit`, `net_14_after_last_visit`, `net_30_after_last_visit`, `net_1_before_first_visit`, `net_2_before_first_visit`, `net_3_before_first_visit`, `net_4_before_first_visit`, `net_5_before_first_visit`, `net_6_before_first_visit`, `net_7_before_first_visit`, `net_14_before_first_visit`, `net_30_before_first_visit`, `net_7`, `net_14`, `net_30`, `custom`.
     * Optional: omitted from the payload when null.
     */
    val termsCode: String? = null,
    /** The server defaults this to `""`. */
    val discount: String = "",
    val total: Double,
    val amountDue: Double,
    /** The server defaults this to `""`. */
    val status: String = "",
    /** The server defaults this to `emptyList()`. */
    val sessionIds: List<String> = emptyList(),
    /** Optional: omitted from the payload when null. */
    val lineItems: List<CreateQuoteArgsLineItem>? = null,
    /** Optional: omitted from the payload when null. */
    val invoiceDiscountCents: Long? = null,
    /** The server defaults this to `false`. */
    val sendToKinfolk: Boolean = false,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("familyId", familyId)
        put("kinfolkName", kinfolkName)
        if (invoiceNumber != null) put("invoiceNumber", invoiceNumber)
        put("client", client)
        put("address", address)
        put("date", date)
        put("terms", terms)
        put("dueDate", dueDate)
        if (termsCode != null) put("termsCode", termsCode)
        put("discount", discount)
        put("total", total)
        put("amountDue", amountDue)
        put("status", status)
        put("sessionIds", sessionIds)
        if (lineItems != null) put("lineItems", lineItems.map { it.toPayload() })
        if (invoiceDiscountCents != null) put("invoiceDiscountCents", invoiceDiscountCents)
        put("sendToKinfolk", sendToKinfolk)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `createQuote` callable. */
data class CreateQuoteResult(
    val ok: Boolean,
    val invoiceId: String,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `CreateQuoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeCreateQuoteResult(raw: Map<String, Any?>?): CreateQuoteResult =
    CreateQuoteResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- denyQuote ----------

/** Request payload for the `denyQuote` callable. */
data class DenyQuoteArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
    }
}

/** Response from the `denyQuote` callable. */
data class DenyQuoteResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
)

/**
 * Fail-soft decode of `DenyQuoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeDenyQuoteResult(raw: Map<String, Any?>?): DenyQuoteResult =
    DenyQuoteResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
    )

// ---------- generateInvoicePdf ----------

/** Request payload for the `generateInvoicePdf` callable. */
data class GenerateInvoicePdfArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `generateInvoicePdf` callable. */
data class GenerateInvoicePdfResult(
    val ok: Boolean,
    val invoiceId: String,
    val pdfUrl: String,
)

/**
 * Fail-soft decode of `GenerateInvoicePdfResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGenerateInvoicePdfResult(raw: Map<String, Any?>?): GenerateInvoicePdfResult =
    GenerateInvoicePdfResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        pdfUrl = (raw?.get("pdfUrl") as? String).orEmpty(),
    )

// ---------- generateReceipt ----------

/** Request payload for the `generateReceipt` callable. */
data class GenerateReceiptArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `generateReceipt` callable. */
data class GenerateReceiptResult(
    val ok: Boolean,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `GenerateReceiptResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGenerateReceiptResult(raw: Map<String, Any?>?): GenerateReceiptResult =
    GenerateReceiptResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- getInvoiceLedger ----------

/** Request payload for the `getInvoiceLedger` callable. */
data class GetInvoiceLedgerArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Nested in the `getInvoiceLedger` contract. */
data class GetInvoiceLedgerResultPayment(
    val paymentId: String,
    val amountCents: Long,
    val method: String?,
    val reference: String?,
    val paidAt: String?,
    val recordedBy: String?,
    val sourcePaymentId: String?,
    val methodLabel: String,
)

/**
 * Fail-soft decode of `GetInvoiceLedgerResultPayment` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceLedgerResultPayment(raw: Map<String, Any?>?): GetInvoiceLedgerResultPayment =
    GetInvoiceLedgerResultPayment(
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        method = raw?.get("method") as? String,
        reference = raw?.get("reference") as? String,
        paidAt = raw?.get("paidAt") as? String,
        recordedBy = raw?.get("recordedBy") as? String,
        sourcePaymentId = raw?.get("sourcePaymentId") as? String,
        methodLabel = (raw?.get("methodLabel") as? String).orEmpty(),
    )

/** Nested in the `getInvoiceLedger` contract. */
data class GetInvoiceLedgerResultWriteOff(
    val writeOffId: String,
    val amountCents: Long,
    val writtenOffAtMs: Double?,
    val writtenOffBy: String?,
)

/**
 * Fail-soft decode of `GetInvoiceLedgerResultWriteOff` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceLedgerResultWriteOff(raw: Map<String, Any?>?): GetInvoiceLedgerResultWriteOff =
    GetInvoiceLedgerResultWriteOff(
        writeOffId = (raw?.get("writeOffId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        writtenOffAtMs = (raw?.get("writtenOffAtMs") as? Number)?.toDouble(),
        writtenOffBy = raw?.get("writtenOffBy") as? String,
    )

/** Nested in the `getInvoiceLedger` contract. */
data class GetInvoiceLedgerResultLedgerPayment(
    val paymentId: String,
    val amountCents: Long,
    val amountResolved: Boolean,
    val tipCents: Long,
    val feeCents: Long,
    /** One of `gross`, `net`, `unknown`. `""` when the payload omits it. */
    val tipBasis: String,
    val reconciles: Boolean,
    val appliedCents: Long,
    val unappliedCents: Long,
    val proceedsCents: Long,
    val autoApply: Boolean,
    val appliedInvoiceId: String,
    val appliedInvoiceNumber: String,
    val method: String,
    val methodLabel: String,
    val reference: String,
    val date: String,
    val notes: String,
    val recordedBy: String?,
)

/**
 * Fail-soft decode of `GetInvoiceLedgerResultLedgerPayment` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceLedgerResultLedgerPayment(raw: Map<String, Any?>?): GetInvoiceLedgerResultLedgerPayment =
    GetInvoiceLedgerResultLedgerPayment(
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        amountResolved = raw?.get("amountResolved") as? Boolean ?: false,
        tipCents = (raw?.get("tipCents") as? Number)?.toLong() ?: 0L,
        feeCents = (raw?.get("feeCents") as? Number)?.toLong() ?: 0L,
        tipBasis = (raw?.get("tipBasis") as? String).orEmpty(),
        reconciles = raw?.get("reconciles") as? Boolean ?: false,
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        unappliedCents = (raw?.get("unappliedCents") as? Number)?.toLong() ?: 0L,
        proceedsCents = (raw?.get("proceedsCents") as? Number)?.toLong() ?: 0L,
        autoApply = raw?.get("autoApply") as? Boolean ?: false,
        appliedInvoiceId = (raw?.get("appliedInvoiceId") as? String).orEmpty(),
        appliedInvoiceNumber = (raw?.get("appliedInvoiceNumber") as? String).orEmpty(),
        method = (raw?.get("method") as? String).orEmpty(),
        methodLabel = (raw?.get("methodLabel") as? String).orEmpty(),
        reference = (raw?.get("reference") as? String).orEmpty(),
        date = (raw?.get("date") as? String).orEmpty(),
        notes = (raw?.get("notes") as? String).orEmpty(),
        recordedBy = raw?.get("recordedBy") as? String,
    )

/** Nested in the `getInvoiceLedger` contract. */
data class GetInvoiceLedgerResultSession(
    val sessionId: String,
    val serviceType: String,
    val status: String,
    val startTime: String,
    val completedAt: String?,
    val durationMinutes: Double?,
    val linkedBack: Boolean,
)

/**
 * Fail-soft decode of `GetInvoiceLedgerResultSession` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceLedgerResultSession(raw: Map<String, Any?>?): GetInvoiceLedgerResultSession =
    GetInvoiceLedgerResultSession(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        serviceType = (raw?.get("serviceType") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
        startTime = (raw?.get("startTime") as? String).orEmpty(),
        completedAt = raw?.get("completedAt") as? String,
        durationMinutes = (raw?.get("durationMinutes") as? Number)?.toDouble(),
        linkedBack = raw?.get("linkedBack") as? Boolean ?: false,
    )

/** Response from the `getInvoiceLedger` callable. */
data class GetInvoiceLedgerResult(
    val invoiceId: String,
    val payments: List<GetInvoiceLedgerResultPayment>,
    val paidCents: Long,
    val broughtOverPaidCents: Long,
    val totalCents: Long,
    val amountDueCents: Long,
    val writeOffs: List<GetInvoiceLedgerResultWriteOff>,
    val writtenOffCents: Long,
    val ledgerPayments: List<GetInvoiceLedgerResultLedgerPayment>,
    val unlinkedKinfolkPayments: List<GetInvoiceLedgerResultLedgerPayment>,
    val unresolvedAmountCount: Long,
    val sessions: List<GetInvoiceLedgerResultSession>,
    val missingSessionIds: List<String>,
    val orphanSessionIds: List<String>,
    val truncated: Boolean,
)

/**
 * Fail-soft decode of `GetInvoiceLedgerResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceLedgerResult(raw: Map<String, Any?>?): GetInvoiceLedgerResult =
    GetInvoiceLedgerResult(
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        payments = (raw?.get("payments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetInvoiceLedgerResultPayment(nested) } },
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        broughtOverPaidCents = (raw?.get("broughtOverPaidCents") as? Number)?.toLong() ?: 0L,
        totalCents = (raw?.get("totalCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
        writeOffs = (raw?.get("writeOffs") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetInvoiceLedgerResultWriteOff(nested) } },
        writtenOffCents = (raw?.get("writtenOffCents") as? Number)?.toLong() ?: 0L,
        ledgerPayments = (raw?.get("ledgerPayments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetInvoiceLedgerResultLedgerPayment(nested) } },
        unlinkedKinfolkPayments = (raw?.get("unlinkedKinfolkPayments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetInvoiceLedgerResultLedgerPayment(nested) } },
        unresolvedAmountCount = (raw?.get("unresolvedAmountCount") as? Number)?.toLong() ?: 0L,
        sessions = (raw?.get("sessions") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetInvoiceLedgerResultSession(nested) } },
        missingSessionIds = (raw?.get("missingSessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        orphanSessionIds = (raw?.get("orphanSessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        truncated = raw?.get("truncated") as? Boolean ?: false,
    )

// ---------- getInvoiceTotals ----------

/** Request payload for the `getInvoiceTotals` callable. */
data class GetInvoiceTotalsArgs(
    val startDay: String?,
    val today: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /**
     * One of `exclude`, `include`, `only`.
     * The server defaults this to `"exclude"`.
     */
    val archived: String = "exclude",
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("startDay", startDay)
        put("today", today)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("archived", archived)
    }
}

/** Nested in the `getInvoiceTotals` contract. */
data class GetInvoiceTotalsResultWorstOverdue(
    val household: String,
    val daysPastDue: Long?,
)

/**
 * Fail-soft decode of `GetInvoiceTotalsResultWorstOverdue` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceTotalsResultWorstOverdue(raw: Map<String, Any?>?): GetInvoiceTotalsResultWorstOverdue =
    GetInvoiceTotalsResultWorstOverdue(
        household = (raw?.get("household") as? String).orEmpty(),
        daysPastDue = (raw?.get("daysPastDue") as? Number)?.toLong(),
    )

/** Response from the `getInvoiceTotals` callable. */
data class GetInvoiceTotalsResult(
    val ok: Boolean,
    val invoiceCount: Long,
    val outstandingCents: Long,
    val outstandingCount: Long,
    val billedCents: Long,
    val unbilledCount: Long,
    val overdueCount: Long,
    val worstOverdue: GetInvoiceTotalsResultWorstOverdue?,
    val unreadableDueCount: Long,
    val undatedCount: Long,
    val archiveExcludedCount: Long,
)

/**
 * Fail-soft decode of `GetInvoiceTotalsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetInvoiceTotalsResult(raw: Map<String, Any?>?): GetInvoiceTotalsResult =
    GetInvoiceTotalsResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceCount = (raw?.get("invoiceCount") as? Number)?.toLong() ?: 0L,
        outstandingCents = (raw?.get("outstandingCents") as? Number)?.toLong() ?: 0L,
        outstandingCount = (raw?.get("outstandingCount") as? Number)?.toLong() ?: 0L,
        billedCents = (raw?.get("billedCents") as? Number)?.toLong() ?: 0L,
        unbilledCount = (raw?.get("unbilledCount") as? Number)?.toLong() ?: 0L,
        overdueCount = (raw?.get("overdueCount") as? Number)?.toLong() ?: 0L,
        worstOverdue = contractRawMap(raw?.get("worstOverdue"))?.let { nested -> decodeGetInvoiceTotalsResultWorstOverdue(nested) },
        unreadableDueCount = (raw?.get("unreadableDueCount") as? Number)?.toLong() ?: 0L,
        undatedCount = (raw?.get("undatedCount") as? Number)?.toLong() ?: 0L,
        archiveExcludedCount = (raw?.get("archiveExcludedCount") as? Number)?.toLong() ?: 0L,
    )

// ---------- getMyInvoicePdf ----------

/** Request payload for the `getMyInvoicePdf` callable. */
data class GetMyInvoicePdfArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
    }
}

/** Response from the `getMyInvoicePdf` callable. */
data class GetMyInvoicePdfResult(
    val ok: Boolean,
    val invoiceId: String,
    val pdfUrl: String,
)

/**
 * Fail-soft decode of `GetMyInvoicePdfResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetMyInvoicePdfResult(raw: Map<String, Any?>?): GetMyInvoicePdfResult =
    GetMyInvoicePdfResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        pdfUrl = (raw?.get("pdfUrl") as? String).orEmpty(),
    )

// ---------- getMyInvoices ----------

// No request class: `getMyInvoices` has no zod request schema on the server,
// so there is no authority to generate one from.

/** Response from the `getMyInvoices` callable. */
data class GetMyInvoicesResult(
    val open: List<InvoiceDto>,
    val paid: List<InvoiceDto>,
    val credits: List<InvoiceDto>,
    val accountBalanceCents: Double,
)

/**
 * Fail-soft decode of `GetMyInvoicesResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetMyInvoicesResult(raw: Map<String, Any?>?): GetMyInvoicesResult =
    GetMyInvoicesResult(
        open = (raw?.get("open") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceDto(nested) } },
        paid = (raw?.get("paid") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceDto(nested) } },
        credits = (raw?.get("credits") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeInvoiceDto(nested) } },
        accountBalanceCents = (raw?.get("accountBalanceCents") as? Number)?.toDouble() ?: 0.0,
    )

// ---------- linkInvoiceSessions ----------

/** Request payload for the `linkInvoiceSessions` callable. */
data class LinkInvoiceSessionsArgs(
    val invoiceId: String,
    val sessionIds: List<String>,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("sessionIds", sessionIds)
    }
}

/** Response from the `linkInvoiceSessions` callable. */
data class LinkInvoiceSessionsResult(
    val ok: Boolean,
    val invoiceId: String,
    val sessionIds: List<String>,
    val added: List<String>,
    val removed: List<String>,
    val linkedWithoutLine: List<String>,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
    /** One of `all`, `metadataOnly`, `none`. `""` when the payload omits it. */
    val editScope: String,
)

/**
 * Fail-soft decode of `LinkInvoiceSessionsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeLinkInvoiceSessionsResult(raw: Map<String, Any?>?): LinkInvoiceSessionsResult =
    LinkInvoiceSessionsResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        sessionIds = (raw?.get("sessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        added = (raw?.get("added") as? List<*>).orEmpty().mapNotNull { it as? String },
        removed = (raw?.get("removed") as? List<*>).orEmpty().mapNotNull { it as? String },
        linkedWithoutLine = (raw?.get("linkedWithoutLine") as? List<*>).orEmpty().mapNotNull { it as? String },
        status = (raw?.get("status") as? String).orEmpty(),
        editScope = (raw?.get("editScope") as? String).orEmpty(),
    )

// ---------- listPayments ----------

/** Request payload for the `listPayments` callable. */
data class ListPaymentsArgs(
    /** Optional: omitted from the payload when null. */
    val limit: Long? = null,
    /** Optional: omitted from the payload when null. */
    val startAfterId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (limit != null) put("limit", limit)
        if (startAfterId != null) put("startAfterId", startAfterId)
    }
}

/** Nested in the `listPayments` contract. */
data class ListPaymentsResultPayment(
    val paymentId: String,
    val kinfolkId: String,
    val kinfolkName: String,
    val amountCents: Long,
    val amountResolved: Boolean,
    val tipCents: Long,
    val feeCents: Long,
    /** One of `gross`, `net`, `unknown`. `""` when the payload omits it. */
    val tipBasis: String,
    val reconciles: Boolean,
    val appliedCents: Long,
    val unappliedCents: Long,
    val proceedsCents: Long,
    val autoApply: Boolean,
    val invoiceId: String,
    val invoiceNumber: String,
    val appliedInvoiceId: String,
    val appliedInvoiceNumber: String,
    val method: String,
    val methodLabel: String,
    val reference: String,
    val date: String,
    val notes: String,
    val recordedBy: String?,
)

/**
 * Fail-soft decode of `ListPaymentsResultPayment` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListPaymentsResultPayment(raw: Map<String, Any?>?): ListPaymentsResultPayment =
    ListPaymentsResultPayment(
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        kinfolkName = (raw?.get("kinfolkName") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        amountResolved = raw?.get("amountResolved") as? Boolean ?: false,
        tipCents = (raw?.get("tipCents") as? Number)?.toLong() ?: 0L,
        feeCents = (raw?.get("feeCents") as? Number)?.toLong() ?: 0L,
        tipBasis = (raw?.get("tipBasis") as? String).orEmpty(),
        reconciles = raw?.get("reconciles") as? Boolean ?: false,
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        unappliedCents = (raw?.get("unappliedCents") as? Number)?.toLong() ?: 0L,
        proceedsCents = (raw?.get("proceedsCents") as? Number)?.toLong() ?: 0L,
        autoApply = raw?.get("autoApply") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = (raw?.get("invoiceNumber") as? String).orEmpty(),
        appliedInvoiceId = (raw?.get("appliedInvoiceId") as? String).orEmpty(),
        appliedInvoiceNumber = (raw?.get("appliedInvoiceNumber") as? String).orEmpty(),
        method = (raw?.get("method") as? String).orEmpty(),
        methodLabel = (raw?.get("methodLabel") as? String).orEmpty(),
        reference = (raw?.get("reference") as? String).orEmpty(),
        date = (raw?.get("date") as? String).orEmpty(),
        notes = (raw?.get("notes") as? String).orEmpty(),
        recordedBy = raw?.get("recordedBy") as? String,
    )

/** Response from the `listPayments` callable. */
data class ListPaymentsResult(
    val payments: List<ListPaymentsResultPayment>,
    val truncated: Boolean,
    val nextCursor: String?,
    val unresolvedAmountCount: Long,
)

/**
 * Fail-soft decode of `ListPaymentsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListPaymentsResult(raw: Map<String, Any?>?): ListPaymentsResult =
    ListPaymentsResult(
        payments = (raw?.get("payments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListPaymentsResultPayment(nested) } },
        truncated = raw?.get("truncated") as? Boolean ?: false,
        nextCursor = raw?.get("nextCursor") as? String,
        unresolvedAmountCount = (raw?.get("unresolvedAmountCount") as? Number)?.toLong() ?: 0L,
    )

// ---------- listUninvoicedSessions ----------

/**
 * Request payload for the `listUninvoicedSessions` callable.
 * The server also enforces a cross-field rule this class cannot express (zod .refine);
 * a payload that satisfies these types can still be refused.
 */
data class ListUninvoicedSessionsArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /** Optional: omitted from the payload when null. */
    val from: String? = null,
    /** Optional: omitted from the payload when null. */
    val to: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        if (from != null) put("from", from)
        if (to != null) put("to", to)
    }
}

/** Nested in the `listUninvoicedSessions` contract. */
data class ListUninvoicedSessionsResultSession(
    val sessionId: String,
    val kinfolkId: String,
    val serviceType: String,
    val durationMinutes: Double,
    val startTime: String,
    val unitCents: Long?,
    val pricedAs: String?,
)

/**
 * Fail-soft decode of `ListUninvoicedSessionsResultSession` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUninvoicedSessionsResultSession(raw: Map<String, Any?>?): ListUninvoicedSessionsResultSession =
    ListUninvoicedSessionsResultSession(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        serviceType = (raw?.get("serviceType") as? String).orEmpty(),
        durationMinutes = (raw?.get("durationMinutes") as? Number)?.toDouble() ?: 0.0,
        startTime = (raw?.get("startTime") as? String).orEmpty(),
        unitCents = (raw?.get("unitCents") as? Number)?.toLong(),
        pricedAs = raw?.get("pricedAs") as? String,
    )

/** Nested in the `listUninvoicedSessions` contract. */
data class ListUninvoicedSessionsResultUnpriceable(
    val sessionId: String,
    val serviceType: String,
)

/**
 * Fail-soft decode of `ListUninvoicedSessionsResultUnpriceable` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUninvoicedSessionsResultUnpriceable(raw: Map<String, Any?>?): ListUninvoicedSessionsResultUnpriceable =
    ListUninvoicedSessionsResultUnpriceable(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        serviceType = (raw?.get("serviceType") as? String).orEmpty(),
    )

/** Nested in the `listUninvoicedSessions` contract. */
data class ListUninvoicedSessionsResultUnplaceable(
    val sessionId: String,
    val kinfolkId: String,
    val serviceType: String,
    val completedAt: String,
)

/**
 * Fail-soft decode of `ListUninvoicedSessionsResultUnplaceable` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUninvoicedSessionsResultUnplaceable(raw: Map<String, Any?>?): ListUninvoicedSessionsResultUnplaceable =
    ListUninvoicedSessionsResultUnplaceable(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        serviceType = (raw?.get("serviceType") as? String).orEmpty(),
        completedAt = (raw?.get("completedAt") as? String).orEmpty(),
    )

/** Nested in the `listUninvoicedSessions` contract. */
data class ListUninvoicedSessionsResultExcluded(
    val sessionId: String,
    val kinfolkId: String,
    val serviceType: String,
    val startTime: String,
    val reason: String,
)

/**
 * Fail-soft decode of `ListUninvoicedSessionsResultExcluded` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUninvoicedSessionsResultExcluded(raw: Map<String, Any?>?): ListUninvoicedSessionsResultExcluded =
    ListUninvoicedSessionsResultExcluded(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        serviceType = (raw?.get("serviceType") as? String).orEmpty(),
        startTime = (raw?.get("startTime") as? String).orEmpty(),
        reason = (raw?.get("reason") as? String).orEmpty(),
    )

/** Response from the `listUninvoicedSessions` callable. */
data class ListUninvoicedSessionsResult(
    val sessions: List<ListUninvoicedSessionsResultSession>,
    val unpriceable: List<ListUninvoicedSessionsResultUnpriceable>,
    val unplaceable: List<ListUninvoicedSessionsResultUnplaceable>,
    val excluded: List<ListUninvoicedSessionsResultExcluded>,
    val rateCardLoaded: Boolean,
    val scanned: Long,
    val truncated: Boolean,
)

/**
 * Fail-soft decode of `ListUninvoicedSessionsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUninvoicedSessionsResult(raw: Map<String, Any?>?): ListUninvoicedSessionsResult =
    ListUninvoicedSessionsResult(
        sessions = (raw?.get("sessions") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUninvoicedSessionsResultSession(nested) } },
        unpriceable = (raw?.get("unpriceable") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUninvoicedSessionsResultUnpriceable(nested) } },
        unplaceable = (raw?.get("unplaceable") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUninvoicedSessionsResultUnplaceable(nested) } },
        excluded = (raw?.get("excluded") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUninvoicedSessionsResultExcluded(nested) } },
        rateCardLoaded = raw?.get("rateCardLoaded") as? Boolean ?: false,
        scanned = (raw?.get("scanned") as? Number)?.toLong() ?: 0L,
        truncated = raw?.get("truncated") as? Boolean ?: false,
    )

// ---------- setSessionDoNotInvoice ----------

/** Request payload for the `setSessionDoNotInvoice` callable. */
data class SetSessionDoNotInvoiceArgs(
    val sessionIds: List<String>,
    val doNotInvoice: Boolean,
    /** The server defaults this to `""`. */
    val reason: String = "",
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("sessionIds", sessionIds)
        put("doNotInvoice", doNotInvoice)
        put("reason", reason)
    }
}

/** Response from the `setSessionDoNotInvoice` callable. */
data class SetSessionDoNotInvoiceResult(
    val ok: Boolean,
    val doNotInvoice: Boolean,
    val changed: List<String>,
    val unchanged: List<String>,
)

/**
 * Fail-soft decode of `SetSessionDoNotInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeSetSessionDoNotInvoiceResult(raw: Map<String, Any?>?): SetSessionDoNotInvoiceResult =
    SetSessionDoNotInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        doNotInvoice = raw?.get("doNotInvoice") as? Boolean ?: false,
        changed = (raw?.get("changed") as? List<*>).orEmpty().mapNotNull { it as? String },
        unchanged = (raw?.get("unchanged") as? List<*>).orEmpty().mapNotNull { it as? String },
    )

// ---------- markInvoicePaid ----------

/** Request payload for the `markInvoicePaid` callable. */
data class MarkInvoicePaidArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val amount: Double? = null,
    /** Optional: omitted from the payload when null. */
    val method: String? = null,
    /** Optional: omitted from the payload when null. */
    val reference: String? = null,
    /** Optional: omitted from the payload when null. */
    val paidAt: String? = null,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (amount != null) put("amount", amount)
        if (method != null) put("method", method)
        if (reference != null) put("reference", reference)
        if (paidAt != null) put("paidAt", paidAt)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `markInvoicePaid` callable. */
data class MarkInvoicePaidResult(
    val ok: Boolean,
    val invoiceId: String,
    val paymentId: String,
    /** One of `unpaid`, `partial`, `settled`, `overpaid`. `""` when the payload omits it. */
    val state: String,
    val totalCents: Long,
    val paidCents: Long,
    val amountDueCents: Long,
    val overpaidCents: Long,
)

/**
 * Fail-soft decode of `MarkInvoicePaidResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeMarkInvoicePaidResult(raw: Map<String, Any?>?): MarkInvoicePaidResult =
    MarkInvoicePaidResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        state = (raw?.get("state") as? String).orEmpty(),
        totalCents = (raw?.get("totalCents") as? Number)?.toLong() ?: 0L,
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
        overpaidCents = (raw?.get("overpaidCents") as? Number)?.toLong() ?: 0L,
    )

// ---------- payInvoice ----------

/** Request payload for the `payInvoice` callable. */
data class PayInvoiceArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    val successUrl: String,
    val cancelUrl: String,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("successUrl", successUrl)
        put("cancelUrl", cancelUrl)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `payInvoice` callable. */
data class PayInvoiceResult(
    val checkoutUrl: String,
    val sessionId: String,
    val amountCents: Long,
    val currency: String,
)

/**
 * Fail-soft decode of `PayInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePayInvoiceResult(raw: Map<String, Any?>?): PayInvoiceResult =
    PayInvoiceResult(
        checkoutUrl = (raw?.get("checkoutUrl") as? String).orEmpty(),
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        currency = (raw?.get("currency") as? String).orEmpty(),
    )

// ---------- postInvoiceEvent ----------

/** Nested in the `postInvoiceEvent` contract. */
data class PostInvoiceEventArgsPayload(
    /** Always `sent` on the wire. */
    val status: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("status", status)
    }
}

/** Request payload for the `postInvoiceEvent` callable. */
data class PostInvoiceEventArgs(
    val familyId: String,
    val invoiceId: String,
    val payload: PostInvoiceEventArgsPayload,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("familyId", familyId)
        put("invoiceId", invoiceId)
        put("payload", payload.toPayload())
    }
}

/** Response from the `postInvoiceEvent` callable. */
data class PostInvoiceEventResult(
    val ok: Boolean,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `PostInvoiceEventResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePostInvoiceEventResult(raw: Map<String, Any?>?): PostInvoiceEventResult =
    PostInvoiceEventResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- recordPayment ----------

/** Nested in the `recordPayment` contract. */
data class RecordPaymentArgsApply(
    val invoiceId: String,
    /** The server defaults this to `""`. */
    val invoiceNumber: String = "",
    val amount: Double,
    /** Optional: omitted from the payload when null. */
    val settleBalance: Boolean? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("invoiceNumber", invoiceNumber)
        put("amount", amount)
        if (settleBalance != null) put("settleBalance", settleBalance)
    }
}

/** Request payload for the `recordPayment` callable. */
data class RecordPaymentArgs(
    /** The server defaults this to `""`. */
    val kinfolkId: String = "",
    /** The server defaults this to `""`. */
    val kinfolkName: String = "",
    /** The server defaults this to `""`. */
    val client: String = "",
    /** The server defaults this to `""`. */
    val address: String = "",
    /** The server defaults this to `""`. */
    val date: String = "",
    /** The server defaults this to `""`. */
    val paymentMethod: String = "",
    /** The server defaults this to `""`. */
    val referenceNumber: String = "",
    /** The server defaults this to `""`. */
    val email: String = "",
    val amount: Double,
    /** The server defaults this to `0.0`. */
    val tip: Double = 0.0,
    /** The server defaults this to `0.0`. */
    val fee: Double = 0.0,
    /** The server defaults this to `""`. */
    val notes: String = "",
    /** The server defaults this to `""`. */
    val invoiceId: String = "",
    /** The server defaults this to `""`. */
    val invoiceNumber: String = "",
    /** Optional: omitted from the payload when null. */
    val apply: RecordPaymentArgsApply? = null,
    /** The server defaults this to `false`. */
    val autoApply: Boolean = false,
    /** Optional: omitted from the payload when null. */
    val creditToAccountCents: Long? = null,
    /** The server defaults this to `false`. */
    val sendConfirmationEmail: Boolean = false,
    /** Optional: omitted from the payload when null. */
    val idempotencyKey: String? = null,
    /** Optional: omitted from the payload when null. */
    val settledByInvoicePaymentId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
        put("kinfolkName", kinfolkName)
        put("client", client)
        put("address", address)
        put("date", date)
        put("paymentMethod", paymentMethod)
        put("referenceNumber", referenceNumber)
        put("email", email)
        put("amount", amount)
        put("tip", tip)
        put("fee", fee)
        put("notes", notes)
        put("invoiceId", invoiceId)
        put("invoiceNumber", invoiceNumber)
        if (apply != null) put("apply", apply.toPayload())
        put("autoApply", autoApply)
        if (creditToAccountCents != null) put("creditToAccountCents", creditToAccountCents)
        put("sendConfirmationEmail", sendConfirmationEmail)
        if (idempotencyKey != null) put("idempotencyKey", idempotencyKey)
        if (settledByInvoicePaymentId != null) put("settledByInvoicePaymentId", settledByInvoicePaymentId)
    }
}

/** Nested in the `recordPayment` contract. */
data class RecordPaymentResultApplication(
    val invoiceId: String,
    val invoiceNumber: String,
    val paymentId: String,
    val appliedCents: Long,
    /** One of `unpaid`, `partial`, `settled`, `overpaid`. `""` when the payload omits it. */
    val state: String,
    val totalCents: Long,
    val paidCents: Long,
    val amountDueCents: Long,
    val overpaidCents: Long,
)

/**
 * Fail-soft decode of `RecordPaymentResultApplication` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRecordPaymentResultApplication(raw: Map<String, Any?>?): RecordPaymentResultApplication =
    RecordPaymentResultApplication(
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = (raw?.get("invoiceNumber") as? String).orEmpty(),
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        state = (raw?.get("state") as? String).orEmpty(),
        totalCents = (raw?.get("totalCents") as? Number)?.toLong() ?: 0L,
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
        overpaidCents = (raw?.get("overpaidCents") as? Number)?.toLong() ?: 0L,
    )

/** Response from the `recordPayment` callable. */
data class RecordPaymentResult(
    val ok: Boolean,
    val paymentId: String,
    val kinfolkId: String,
    val amountCents: Long,
    val tipCents: Long,
    val feeCents: Long,
    /** One of `gross`, `net`, `unknown`. `""` when the payload omits it. */
    val tipBasis: String,
    val appliedCents: Long,
    val unappliedCents: Long,
    val proceedsCents: Long,
    val tipNetCents: Long,
    val autoApply: Boolean,
    val application: RecordPaymentResultApplication?,
    val creditedToAccountCents: Long,
    val confirmationEmailSent: Boolean,
    /** Null when the payload omits the key. */
    val confirmationAppOnly: Boolean? = null,
    val householdNoPortalAccount: Boolean,
    val officeNoticePending: Boolean,
    /** Null when the payload omits the key. */
    val replayed: Boolean? = null,
)

/**
 * Fail-soft decode of `RecordPaymentResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRecordPaymentResult(raw: Map<String, Any?>?): RecordPaymentResult =
    RecordPaymentResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        tipCents = (raw?.get("tipCents") as? Number)?.toLong() ?: 0L,
        feeCents = (raw?.get("feeCents") as? Number)?.toLong() ?: 0L,
        tipBasis = (raw?.get("tipBasis") as? String).orEmpty(),
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        unappliedCents = (raw?.get("unappliedCents") as? Number)?.toLong() ?: 0L,
        proceedsCents = (raw?.get("proceedsCents") as? Number)?.toLong() ?: 0L,
        tipNetCents = (raw?.get("tipNetCents") as? Number)?.toLong() ?: 0L,
        autoApply = raw?.get("autoApply") as? Boolean ?: false,
        application = contractRawMap(raw?.get("application"))?.let { nested -> decodeRecordPaymentResultApplication(nested) },
        creditedToAccountCents = (raw?.get("creditedToAccountCents") as? Number)?.toLong() ?: 0L,
        confirmationEmailSent = raw?.get("confirmationEmailSent") as? Boolean ?: false,
        confirmationAppOnly = raw?.get("confirmationAppOnly") as? Boolean,
        householdNoPortalAccount = raw?.get("householdNoPortalAccount") as? Boolean ?: false,
        officeNoticePending = raw?.get("officeNoticePending") as? Boolean ?: false,
        replayed = raw?.get("replayed") as? Boolean,
    )

// ---------- redeemCredit ----------

/** Request payload for the `redeemCredit` callable. */
data class RedeemCreditArgs(
    val invoiceId: String,
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
    /**
     * Always `accountBalance` on the wire.
     * The server defaults this to `"accountBalance"`.
     */
    val target: String = "accountBalance",
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
        put("target", target)
    }
}

/** Response from the `redeemCredit` callable. */
data class RedeemCreditResult(
    val ok: Boolean,
    val redeemedAmountCents: Long,
    /** Always `accountBalance` on the wire. */
    val target: String,
    val newAccountBalanceCents: Long?,
)

/**
 * Fail-soft decode of `RedeemCreditResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRedeemCreditResult(raw: Map<String, Any?>?): RedeemCreditResult =
    RedeemCreditResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        redeemedAmountCents = (raw?.get("redeemedAmountCents") as? Number)?.toLong() ?: 0L,
        target = (raw?.get("target") as? String).orEmpty(),
        newAccountBalanceCents = (raw?.get("newAccountBalanceCents") as? Number)?.toLong(),
    )

// ---------- repairInvoicePayments ----------

/** Request payload for the `repairInvoicePayments` callable. */
data class RepairInvoicePaymentsArgs(
    /**
     * One of `detect`, `repair`.
     * The server defaults this to `"detect"`.
     */
    val mode: String = "detect",
    /** The server defaults this to `200L`. */
    val limit: Long = 200L,
    /** Optional: omitted from the payload when null. */
    val startAfterId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("mode", mode)
        put("limit", limit)
        if (startAfterId != null) put("startAfterId", startAfterId)
    }
}

/** Nested in the `repairInvoicePayments` contract. */
data class RepairInvoicePaymentsResultFinding(
    val invoiceId: String,
    val invoiceNumber: String?,
    val kinfolkId: String?,
    val totalCents: Long,
    val paidCents: Long,
    val claimedAmountDueCents: Long,
    val correctAmountDueCents: Long,
    val understatedCents: Long,
    val status: String,
)

/**
 * Fail-soft decode of `RepairInvoicePaymentsResultFinding` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRepairInvoicePaymentsResultFinding(raw: Map<String, Any?>?): RepairInvoicePaymentsResultFinding =
    RepairInvoicePaymentsResultFinding(
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = raw?.get("invoiceNumber") as? String,
        kinfolkId = raw?.get("kinfolkId") as? String,
        totalCents = (raw?.get("totalCents") as? Number)?.toLong() ?: 0L,
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        claimedAmountDueCents = (raw?.get("claimedAmountDueCents") as? Number)?.toLong() ?: 0L,
        correctAmountDueCents = (raw?.get("correctAmountDueCents") as? Number)?.toLong() ?: 0L,
        understatedCents = (raw?.get("understatedCents") as? Number)?.toLong() ?: 0L,
        status = (raw?.get("status") as? String).orEmpty(),
    )

/**
 * The `skipped` map of [RepairInvoicePaymentsResult].
 * Entries whose key or value is the wrong type are dropped, never defaulted.
 */
private fun decodeRepairInvoicePaymentsResultSkipped(value: Any?): Map<String, Long> =
    buildMap<String, Long> {
        (value as? Map<*, *>)?.forEach { (entryKey, entryValue) ->
            if (entryKey !is String) return@forEach
            val decoded = (entryValue as? Number)?.toLong() ?: return@forEach
            put(entryKey, decoded)
        }
    }

/** Response from the `repairInvoicePayments` callable. */
data class RepairInvoicePaymentsResult(
    val ok: Boolean,
    /** One of `detect`, `repair`. `""` when the payload omits it. */
    val mode: String,
    val scanned: Long,
    val findings: List<RepairInvoicePaymentsResultFinding>,
    val repaired: Long,
    /** Keys: `no_payments`, `payments_cover_total`, `no_total`, `balance_already_correct`, `would_lower_balance`, `written_off`. */
    val skipped: Map<String, Long>,
    val nextCursor: String?,
)

/**
 * Fail-soft decode of `RepairInvoicePaymentsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRepairInvoicePaymentsResult(raw: Map<String, Any?>?): RepairInvoicePaymentsResult =
    RepairInvoicePaymentsResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        mode = (raw?.get("mode") as? String).orEmpty(),
        scanned = (raw?.get("scanned") as? Number)?.toLong() ?: 0L,
        findings = (raw?.get("findings") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeRepairInvoicePaymentsResultFinding(nested) } },
        repaired = (raw?.get("repaired") as? Number)?.toLong() ?: 0L,
        skipped = decodeRepairInvoicePaymentsResultSkipped(raw?.get("skipped")),
        nextCursor = raw?.get("nextCursor") as? String,
    )

// ---------- runAutoApply ----------

/** Request payload for the `runAutoApply` callable. */
data class RunAutoApplyArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `runAutoApply` callable. */
data class RunAutoApplyResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of ``, `invoice_missing`, `invoice_not_collectable`, `no_household`, `no_credit`. `""` when the payload omits it. */
    val skipped: String,
    val appliedCents: Long,
    val amountDueCents: Long,
    val accountBalanceCents: Long,
)

/**
 * Fail-soft decode of `RunAutoApplyResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRunAutoApplyResult(raw: Map<String, Any?>?): RunAutoApplyResult =
    RunAutoApplyResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        skipped = (raw?.get("skipped") as? String).orEmpty(),
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
        accountBalanceCents = (raw?.get("accountBalanceCents") as? Number)?.toLong() ?: 0L,
    )

// ---------- giveAccountCredit ----------

/** Request payload for the `giveAccountCredit` callable. */
data class GiveAccountCreditArgs(
    val kinfolkId: String,
    val amountCents: Long,
    val reason: String,
    val idempotencyKey: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
        put("amountCents", amountCents)
        put("reason", reason)
        put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `giveAccountCredit` callable. */
data class GiveAccountCreditResult(
    val ok: Boolean,
    val creditId: String,
    val amountCents: Long,
    val newAccountBalanceCents: Long,
    val replayed: Boolean,
)

/**
 * Fail-soft decode of `GiveAccountCreditResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGiveAccountCreditResult(raw: Map<String, Any?>?): GiveAccountCreditResult =
    GiveAccountCreditResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        creditId = (raw?.get("creditId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        newAccountBalanceCents = (raw?.get("newAccountBalanceCents") as? Number)?.toLong() ?: 0L,
        replayed = raw?.get("replayed") as? Boolean ?: false,
    )

// ---------- applyAccountCredit ----------

/** Request payload for the `applyAccountCredit` callable. */
data class ApplyAccountCreditArgs(
    val invoiceId: String,
    val amountCents: Long,
    val idempotencyKey: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("amountCents", amountCents)
        put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `applyAccountCredit` callable. */
data class ApplyAccountCreditResult(
    val ok: Boolean,
    val invoiceId: String,
    val paymentId: String,
    val appliedCents: Long,
    val amountDueCents: Long,
    val accountBalanceCents: Long,
    val replayed: Boolean,
)

/**
 * Fail-soft decode of `ApplyAccountCreditResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeApplyAccountCreditResult(raw: Map<String, Any?>?): ApplyAccountCreditResult =
    ApplyAccountCreditResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
        accountBalanceCents = (raw?.get("accountBalanceCents") as? Number)?.toLong() ?: 0L,
        replayed = raw?.get("replayed") as? Boolean ?: false,
    )

// ---------- getAccountCreditHistory ----------

/** Request payload for the `getAccountCreditHistory` callable. */
data class GetAccountCreditHistoryArgs(
    /** Optional: omitted from the payload when null. */
    val kinfolkId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (kinfolkId != null) put("kinfolkId", kinfolkId)
    }
}

/** Nested in the `getAccountCreditHistory` contract. */
data class GetAccountCreditHistoryResultCreditApplication(
    val appliedAtMs: Long,
    val amountCents: Long,
    val invoiceId: String,
    val invoiceNumber: String?,
)

/**
 * Fail-soft decode of `GetAccountCreditHistoryResultCreditApplication` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetAccountCreditHistoryResultCreditApplication(raw: Map<String, Any?>?): GetAccountCreditHistoryResultCreditApplication =
    GetAccountCreditHistoryResultCreditApplication(
        appliedAtMs = (raw?.get("appliedAtMs") as? Number)?.toLong() ?: 0L,
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = raw?.get("invoiceNumber") as? String,
    )

/** Nested in the `getAccountCreditHistory` contract. */
data class GetAccountCreditHistoryResultCredit(
    val creditId: String,
    val amountCents: Long,
    val reason: String,
    val givenAtMs: Long,
    val remainingCents: Long,
    val fullyAppliedAtMs: Long?,
    val applications: List<GetAccountCreditHistoryResultCreditApplication>,
)

/**
 * Fail-soft decode of `GetAccountCreditHistoryResultCredit` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetAccountCreditHistoryResultCredit(raw: Map<String, Any?>?): GetAccountCreditHistoryResultCredit =
    GetAccountCreditHistoryResultCredit(
        creditId = (raw?.get("creditId") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        reason = (raw?.get("reason") as? String).orEmpty(),
        givenAtMs = (raw?.get("givenAtMs") as? Number)?.toLong() ?: 0L,
        remainingCents = (raw?.get("remainingCents") as? Number)?.toLong() ?: 0L,
        fullyAppliedAtMs = (raw?.get("fullyAppliedAtMs") as? Number)?.toLong(),
        applications = (raw?.get("applications") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetAccountCreditHistoryResultCreditApplication(nested) } },
    )

/** Nested in the `getAccountCreditHistory` contract. */
data class GetAccountCreditHistoryResultUse(
    val useId: String,
    val usedAtMs: Long,
    val amountCents: Long,
    val invoiceId: String,
    val invoiceNumber: String?,
)

/**
 * Fail-soft decode of `GetAccountCreditHistoryResultUse` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetAccountCreditHistoryResultUse(raw: Map<String, Any?>?): GetAccountCreditHistoryResultUse =
    GetAccountCreditHistoryResultUse(
        useId = (raw?.get("useId") as? String).orEmpty(),
        usedAtMs = (raw?.get("usedAtMs") as? Number)?.toLong() ?: 0L,
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = raw?.get("invoiceNumber") as? String,
    )

/** Nested in the `getAccountCreditHistory` contract. */
data class GetAccountCreditHistoryResultEarlierCredit(
    val amountCents: Long,
    val remainingCents: Long,
)

/**
 * Fail-soft decode of `GetAccountCreditHistoryResultEarlierCredit` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetAccountCreditHistoryResultEarlierCredit(raw: Map<String, Any?>?): GetAccountCreditHistoryResultEarlierCredit =
    GetAccountCreditHistoryResultEarlierCredit(
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        remainingCents = (raw?.get("remainingCents") as? Number)?.toLong() ?: 0L,
    )

/** Response from the `getAccountCreditHistory` callable. */
data class GetAccountCreditHistoryResult(
    val ok: Boolean,
    val kinfolkId: String,
    val accountBalanceCents: Long,
    val credits: List<GetAccountCreditHistoryResultCredit>,
    val uses: List<GetAccountCreditHistoryResultUse>,
    val earlierCredit: GetAccountCreditHistoryResultEarlierCredit?,
)

/**
 * Fail-soft decode of `GetAccountCreditHistoryResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeGetAccountCreditHistoryResult(raw: Map<String, Any?>?): GetAccountCreditHistoryResult =
    GetAccountCreditHistoryResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        accountBalanceCents = (raw?.get("accountBalanceCents") as? Number)?.toLong() ?: 0L,
        credits = (raw?.get("credits") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetAccountCreditHistoryResultCredit(nested) } },
        uses = (raw?.get("uses") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeGetAccountCreditHistoryResultUse(nested) } },
        earlierCredit = contractRawMap(raw?.get("earlierCredit"))?.let { nested -> decodeGetAccountCreditHistoryResultEarlierCredit(nested) },
    )

// ---------- listUnappliedPayments ----------

/** Request payload for the `listUnappliedPayments` callable. */
data class ListUnappliedPaymentsArgs(
    val kinfolkId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("kinfolkId", kinfolkId)
    }
}

/** Nested in the `listUnappliedPayments` contract. */
data class ListUnappliedPaymentsResultPayment(
    val paymentId: String,
    val kinfolkId: String,
    val invoiceId: String,
    val invoiceNumber: String,
    val amountCents: Long,
    val amountResolved: Boolean,
    val feeCents: Long,
    val reason: String,
    val receivedAtMs: Long,
    val referenceNumber: String,
)

/**
 * Fail-soft decode of `ListUnappliedPaymentsResultPayment` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUnappliedPaymentsResultPayment(raw: Map<String, Any?>?): ListUnappliedPaymentsResultPayment =
    ListUnappliedPaymentsResultPayment(
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = (raw?.get("invoiceNumber") as? String).orEmpty(),
        amountCents = (raw?.get("amountCents") as? Number)?.toLong() ?: 0L,
        amountResolved = raw?.get("amountResolved") as? Boolean ?: false,
        feeCents = (raw?.get("feeCents") as? Number)?.toLong() ?: 0L,
        reason = (raw?.get("reason") as? String).orEmpty(),
        receivedAtMs = (raw?.get("receivedAtMs") as? Number)?.toLong() ?: 0L,
        referenceNumber = (raw?.get("referenceNumber") as? String).orEmpty(),
    )

/** Nested in the `listUnappliedPayments` contract. */
data class ListUnappliedPaymentsResultOpenInvoice(
    val invoiceId: String,
    val invoiceNumber: String,
    val amountDueCents: Long,
)

/**
 * Fail-soft decode of `ListUnappliedPaymentsResultOpenInvoice` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUnappliedPaymentsResultOpenInvoice(raw: Map<String, Any?>?): ListUnappliedPaymentsResultOpenInvoice =
    ListUnappliedPaymentsResultOpenInvoice(
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        invoiceNumber = (raw?.get("invoiceNumber") as? String).orEmpty(),
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
    )

/** Response from the `listUnappliedPayments` callable. */
data class ListUnappliedPaymentsResult(
    val ok: Boolean,
    val kinfolkId: String,
    val payments: List<ListUnappliedPaymentsResultPayment>,
    val openInvoices: List<ListUnappliedPaymentsResultOpenInvoice>,
)

/**
 * Fail-soft decode of `ListUnappliedPaymentsResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeListUnappliedPaymentsResult(raw: Map<String, Any?>?): ListUnappliedPaymentsResult =
    ListUnappliedPaymentsResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        payments = (raw?.get("payments") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUnappliedPaymentsResultPayment(nested) } },
        openInvoices = (raw?.get("openInvoices") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeListUnappliedPaymentsResultOpenInvoice(nested) } },
    )

// ---------- resolveUnappliedPayment ----------

/** Request payload for the `resolveUnappliedPayment` callable. */
data class ResolveUnappliedPaymentArgs(
    val paymentId: String,
    val creditCents: Long,
    val creditReason: String,
    val applyInvoiceId: String,
    val applyCents: Long,
    val idempotencyKey: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("paymentId", paymentId)
        put("creditCents", creditCents)
        put("creditReason", creditReason)
        put("applyInvoiceId", applyInvoiceId)
        put("applyCents", applyCents)
        put("idempotencyKey", idempotencyKey)
    }
}

/** Response from the `resolveUnappliedPayment` callable. */
data class ResolveUnappliedPaymentResult(
    val ok: Boolean,
    val paymentId: String,
    val kinfolkId: String,
    val paymentCents: Long,
    val creditedCents: Long,
    val creditId: String,
    val appliedCents: Long,
    val appliedInvoiceId: String,
    val appliedInvoiceNumber: String,
    val appliedInvoiceState: String,
    val appliedInvoiceAmountDueCents: Long,
    val keptCents: Long,
    val newAccountBalanceCents: Long,
    val replayed: Boolean,
)

/**
 * Fail-soft decode of `ResolveUnappliedPaymentResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeResolveUnappliedPaymentResult(raw: Map<String, Any?>?): ResolveUnappliedPaymentResult =
    ResolveUnappliedPaymentResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        paymentId = (raw?.get("paymentId") as? String).orEmpty(),
        kinfolkId = (raw?.get("kinfolkId") as? String).orEmpty(),
        paymentCents = (raw?.get("paymentCents") as? Number)?.toLong() ?: 0L,
        creditedCents = (raw?.get("creditedCents") as? Number)?.toLong() ?: 0L,
        creditId = (raw?.get("creditId") as? String).orEmpty(),
        appliedCents = (raw?.get("appliedCents") as? Number)?.toLong() ?: 0L,
        appliedInvoiceId = (raw?.get("appliedInvoiceId") as? String).orEmpty(),
        appliedInvoiceNumber = (raw?.get("appliedInvoiceNumber") as? String).orEmpty(),
        appliedInvoiceState = (raw?.get("appliedInvoiceState") as? String).orEmpty(),
        appliedInvoiceAmountDueCents = (raw?.get("appliedInvoiceAmountDueCents") as? Number)?.toLong() ?: 0L,
        keptCents = (raw?.get("keptCents") as? Number)?.toLong() ?: 0L,
        newAccountBalanceCents = (raw?.get("newAccountBalanceCents") as? Number)?.toLong() ?: 0L,
        replayed = raw?.get("replayed") as? Boolean ?: false,
    )

// ---------- resendQuote ----------

/** Request payload for the `resendQuote` callable. */
data class ResendQuoteArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `resendQuote` callable. */
data class ResendQuoteResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `ResendQuoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeResendQuoteResult(raw: Map<String, Any?>?): ResendQuoteResult =
    ResendQuoteResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- convertQuoteToInvoice ----------

/** Request payload for the `convertQuoteToInvoice` callable. */
data class ConvertQuoteToInvoiceArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `convertQuoteToInvoice` callable. */
data class ConvertQuoteToInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
)

/**
 * Fail-soft decode of `ConvertQuoteToInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeConvertQuoteToInvoiceResult(raw: Map<String, Any?>?): ConvertQuoteToInvoiceResult =
    ConvertQuoteToInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
    )

// ---------- withdrawQuote ----------

/** Request payload for the `withdrawQuote` callable. */
data class WithdrawQuoteArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `withdrawQuote` callable. */
data class WithdrawQuoteResult(
    val ok: Boolean,
    val invoiceId: String,
    /** One of `quote`, `draft`, `cancelled`, `credit`, `redeemed`, `paid`, `zero`, `open`, `written_off`. `""` when the payload omits it. */
    val status: String,
    val releasedSessionIds: List<String>,
)

/**
 * Fail-soft decode of `WithdrawQuoteResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeWithdrawQuoteResult(raw: Map<String, Any?>?): WithdrawQuoteResult =
    WithdrawQuoteResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        status = (raw?.get("status") as? String).orEmpty(),
        releasedSessionIds = (raw?.get("releasedSessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
    )

// ---------- reviewAndSendDraftInvoice ----------

/** Request payload for the `reviewAndSendDraftInvoice` callable. */
data class ReviewAndSendDraftInvoiceArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `reviewAndSendDraftInvoice` callable. */
data class ReviewAndSendDraftInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `ReviewAndSendDraftInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeReviewAndSendDraftInvoiceResult(raw: Map<String, Any?>?): ReviewAndSendDraftInvoiceResult =
    ReviewAndSendDraftInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- previewInvoiceNotice ----------

/** Request payload for the `previewInvoiceNotice` callable. */
data class PreviewInvoiceNoticeArgs(
    val invoiceId: String,
    /** One of `reminder`, `reviewSend`, `receipt`. */
    val action: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("action", action)
    }
}

/** Nested in the `previewInvoiceNotice` contract. */
data class PreviewInvoiceNoticeResultEmail(
    val on: Boolean,
    val address: String,
)

/**
 * Fail-soft decode of `PreviewInvoiceNoticeResultEmail` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePreviewInvoiceNoticeResultEmail(raw: Map<String, Any?>?): PreviewInvoiceNoticeResultEmail =
    PreviewInvoiceNoticeResultEmail(
        on = raw?.get("on") as? Boolean ?: false,
        address = (raw?.get("address") as? String).orEmpty(),
    )

/** Nested in the `previewInvoiceNotice` contract. */
data class PreviewInvoiceNoticeResultSms(
    val on: Boolean,
    val address: String,
)

/**
 * Fail-soft decode of `PreviewInvoiceNoticeResultSms` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePreviewInvoiceNoticeResultSms(raw: Map<String, Any?>?): PreviewInvoiceNoticeResultSms =
    PreviewInvoiceNoticeResultSms(
        on = raw?.get("on") as? Boolean ?: false,
        address = (raw?.get("address") as? String).orEmpty(),
    )

/** Nested in the `previewInvoiceNotice` contract. */
data class PreviewInvoiceNoticeResultPush(
    val on: Boolean,
)

/**
 * Fail-soft decode of `PreviewInvoiceNoticeResultPush` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePreviewInvoiceNoticeResultPush(raw: Map<String, Any?>?): PreviewInvoiceNoticeResultPush =
    PreviewInvoiceNoticeResultPush(
        on = raw?.get("on") as? Boolean ?: false,
    )

/** Response from the `previewInvoiceNotice` callable. */
data class PreviewInvoiceNoticeResult(
    val ok: Boolean,
    val key: String,
    val hasRecipient: Boolean,
    val recipientName: String,
    val email: PreviewInvoiceNoticeResultEmail,
    val sms: PreviewInvoiceNoticeResultSms,
    val push: PreviewInvoiceNoticeResultPush,
    /** One of `operator`, `marketing`, or null when the payload omits it. */
    val disabled: String?,
    val householdGateLive: Boolean,
)

/**
 * Fail-soft decode of `PreviewInvoiceNoticeResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodePreviewInvoiceNoticeResult(raw: Map<String, Any?>?): PreviewInvoiceNoticeResult =
    PreviewInvoiceNoticeResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        key = (raw?.get("key") as? String).orEmpty(),
        hasRecipient = raw?.get("hasRecipient") as? Boolean ?: false,
        recipientName = (raw?.get("recipientName") as? String).orEmpty(),
        email = decodePreviewInvoiceNoticeResultEmail(contractRawMap(raw?.get("email"))),
        sms = decodePreviewInvoiceNoticeResultSms(contractRawMap(raw?.get("sms"))),
        push = decodePreviewInvoiceNoticeResultPush(contractRawMap(raw?.get("push"))),
        disabled = raw?.get("disabled") as? String,
        householdGateLive = raw?.get("householdGateLive") as? Boolean ?: false,
    )

// ---------- sendInvoiceReminder ----------

/** Request payload for the `sendInvoiceReminder` callable. */
data class SendInvoiceReminderArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `sendInvoiceReminder` callable. */
data class SendInvoiceReminderResult(
    val ok: Boolean,
    val invoiceId: String,
    val sent: Boolean,
    /** One of `sent`, `recent`, `in-progress`, `suppressed`. `""` when the payload omits it. */
    val reason: String,
    val lastReminderAtMs: Long?,
    val nextReminderAllowedAtMs: Long?,
    /** Null when the payload omits the key. */
    val appOnly: Boolean? = null,
)

/**
 * Fail-soft decode of `SendInvoiceReminderResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeSendInvoiceReminderResult(raw: Map<String, Any?>?): SendInvoiceReminderResult =
    SendInvoiceReminderResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        sent = raw?.get("sent") as? Boolean ?: false,
        reason = (raw?.get("reason") as? String).orEmpty(),
        lastReminderAtMs = (raw?.get("lastReminderAtMs") as? Number)?.toLong(),
        nextReminderAllowedAtMs = (raw?.get("nextReminderAllowedAtMs") as? Number)?.toLong(),
        appOnly = raw?.get("appOnly") as? Boolean,
    )

// ---------- retryInvoiceCheckoutClose ----------

/** Request payload for the `retryInvoiceCheckoutClose` callable. */
data class RetryInvoiceCheckoutCloseArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Response from the `retryInvoiceCheckoutClose` callable. */
data class RetryInvoiceCheckoutCloseResult(
    val ok: Boolean,
    val invoiceId: String,
    val closedCount: Long,
    val failedCount: Long,
)

/**
 * Fail-soft decode of `RetryInvoiceCheckoutCloseResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeRetryInvoiceCheckoutCloseResult(raw: Map<String, Any?>?): RetryInvoiceCheckoutCloseResult =
    RetryInvoiceCheckoutCloseResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        closedCount = (raw?.get("closedCount") as? Number)?.toLong() ?: 0L,
        failedCount = (raw?.get("failedCount") as? Number)?.toLong() ?: 0L,
    )

// ---------- unarchiveInvoice ----------

/** Request payload for the `unarchiveInvoice` callable. */
data class UnarchiveInvoiceArgs(
    val invoiceId: String,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
    }
}

/** Nested in the `unarchiveInvoice` contract. */
data class UnarchiveInvoiceResultNotReclaimed(
    val sessionId: String,
    /** One of `on_other_invoice`, `cancelled`, `not_found`. `""` when the payload omits it. */
    val reason: String,
    val invoiceNumber: String,
)

/**
 * Fail-soft decode of `UnarchiveInvoiceResultNotReclaimed` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeUnarchiveInvoiceResultNotReclaimed(raw: Map<String, Any?>?): UnarchiveInvoiceResultNotReclaimed =
    UnarchiveInvoiceResultNotReclaimed(
        sessionId = (raw?.get("sessionId") as? String).orEmpty(),
        reason = (raw?.get("reason") as? String).orEmpty(),
        invoiceNumber = (raw?.get("invoiceNumber") as? String).orEmpty(),
    )

/** Response from the `unarchiveInvoice` callable. */
data class UnarchiveInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    val reclaimedSessionIds: List<String>,
    val notReclaimed: List<UnarchiveInvoiceResultNotReclaimed>,
    val notice: String,
)

/**
 * Fail-soft decode of `UnarchiveInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeUnarchiveInvoiceResult(raw: Map<String, Any?>?): UnarchiveInvoiceResult =
    UnarchiveInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        reclaimedSessionIds = (raw?.get("reclaimedSessionIds") as? List<*>).orEmpty().mapNotNull { it as? String },
        notReclaimed = (raw?.get("notReclaimed") as? List<*>).orEmpty().mapNotNull { contractRawMap(it)?.let { nested -> decodeUnarchiveInvoiceResultNotReclaimed(nested) } },
        notice = (raw?.get("notice") as? String).orEmpty(),
    )

// ---------- writeOffInvoice ----------

/** Request payload for the `writeOffInvoice` callable. */
data class WriteOffInvoiceArgs(
    val invoiceId: String,
    val amountCents: Long,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("amountCents", amountCents)
    }
}

/** Response from the `writeOffInvoice` callable. */
data class WriteOffInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    val writeOffId: String,
    val writtenOffCents: Long,
)

/**
 * Fail-soft decode of `WriteOffInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeWriteOffInvoiceResult(raw: Map<String, Any?>?): WriteOffInvoiceResult =
    WriteOffInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        writeOffId = (raw?.get("writeOffId") as? String).orEmpty(),
        writtenOffCents = (raw?.get("writtenOffCents") as? Number)?.toLong() ?: 0L,
    )

// ---------- updateInvoice ----------

/** Nested in the `updateInvoice` contract. */
data class UpdateInvoiceArgsPatchLineItem(
    val description: String,
    val qty: Double,
    val unitCents: Long,
    /** Optional: omitted from the payload when null. */
    val discountCents: Long? = null,
    /** Optional: omitted from the payload when null. */
    val sessionId: String? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("description", description)
        put("qty", qty)
        put("unitCents", unitCents)
        if (discountCents != null) put("discountCents", discountCents)
        if (sessionId != null) put("sessionId", sessionId)
    }
}

/**
 * Nested in the `updateInvoice` contract.
 * The server also enforces a cross-field rule this class cannot express (zod .refine);
 * a payload that satisfies these types can still be refused.
 */
data class UpdateInvoiceArgsPatch(
    /** Optional: omitted from the payload when null. */
    val invoiceNumber: String? = null,
    /** Optional: omitted from the payload when null. */
    val date: String? = null,
    /** Optional: omitted from the payload when null. */
    val dueDate: String? = null,
    /** Optional: omitted from the payload when null. */
    val terms: String? = null,
    /**
     * One of `due_on_receipt`, `due_on_first_visit`, `due_on_last_visit`, `net_1_after_last_visit`, `net_2_after_last_visit`, `net_3_after_last_visit`, `net_4_after_last_visit`, `net_5_after_last_visit`, `net_6_after_last_visit`, `net_7_after_last_visit`, `net_14_after_last_visit`, `net_30_after_last_visit`, `net_1_before_first_visit`, `net_2_before_first_visit`, `net_3_before_first_visit`, `net_4_before_first_visit`, `net_5_before_first_visit`, `net_6_before_first_visit`, `net_7_before_first_visit`, `net_14_before_first_visit`, `net_30_before_first_visit`, `net_7`, `net_14`, `net_30`, `custom`.
     * Optional: omitted from the payload when null.
     */
    val termsCode: String? = null,
    /** Optional: omitted from the payload when null. */
    val kinfolkName: String? = null,
    /** Optional: omitted from the payload when null. */
    val client: String? = null,
    /** Optional: omitted from the payload when null. */
    val address: String? = null,
    /** Optional: omitted from the payload when null. */
    val discount: String? = null,
    /** Optional: omitted from the payload when null. */
    val lineItems: List<UpdateInvoiceArgsPatchLineItem>? = null,
    /** Optional: omitted from the payload when null. */
    val invoiceDiscountCents: Long? = null,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        if (invoiceNumber != null) put("invoiceNumber", invoiceNumber)
        if (date != null) put("date", date)
        if (dueDate != null) put("dueDate", dueDate)
        if (terms != null) put("terms", terms)
        if (termsCode != null) put("termsCode", termsCode)
        if (kinfolkName != null) put("kinfolkName", kinfolkName)
        if (client != null) put("client", client)
        if (address != null) put("address", address)
        if (discount != null) put("discount", discount)
        if (lineItems != null) put("lineItems", lineItems.map { it.toPayload() })
        if (invoiceDiscountCents != null) put("invoiceDiscountCents", invoiceDiscountCents)
    }
}

/** Request payload for the `updateInvoice` callable. */
data class UpdateInvoiceArgs(
    val invoiceId: String,
    val patch: UpdateInvoiceArgsPatch,
) {
    /**
     * The wire payload for this request, in the `recordPaymentPayload` convention:
     * a pure map, no Firebase types, so a test can assert it without static init.
     */
    fun toPayload(): Map<String, Any?> = buildMap<String, Any?> {
        put("invoiceId", invoiceId)
        put("patch", patch.toPayload())
    }
}

/** Nested in the `updateInvoice` contract. */
data class UpdateInvoiceResultTotals(
    val subtotalCents: Long,
    val totalCents: Long,
    val paidCents: Long,
    val amountDueCents: Long,
)

/**
 * Fail-soft decode of `UpdateInvoiceResultTotals` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeUpdateInvoiceResultTotals(raw: Map<String, Any?>?): UpdateInvoiceResultTotals =
    UpdateInvoiceResultTotals(
        subtotalCents = (raw?.get("subtotalCents") as? Number)?.toLong() ?: 0L,
        totalCents = (raw?.get("totalCents") as? Number)?.toLong() ?: 0L,
        paidCents = (raw?.get("paidCents") as? Number)?.toLong() ?: 0L,
        amountDueCents = (raw?.get("amountDueCents") as? Number)?.toLong() ?: 0L,
    )

/** Response from the `updateInvoice` callable. */
data class UpdateInvoiceResult(
    val ok: Boolean,
    val invoiceId: String,
    val totals: UpdateInvoiceResultTotals,
)

/**
 * Fail-soft decode of `UpdateInvoiceResult` from a callable payload.
 * Pure, and it never throws: a missing or wrong-typed value falls back to the
 * neutral one for its type, and a list entry of the wrong type is dropped.
 */
internal fun decodeUpdateInvoiceResult(raw: Map<String, Any?>?): UpdateInvoiceResult =
    UpdateInvoiceResult(
        ok = raw?.get("ok") as? Boolean ?: false,
        invoiceId = (raw?.get("invoiceId") as? String).orEmpty(),
        totals = decodeUpdateInvoiceResultTotals(contractRawMap(raw?.get("totals"))),
    )
