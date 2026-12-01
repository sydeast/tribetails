package com.tribetails.auntieos.ui.invoices

import com.tribetails.auntieos.data.contracts.UpdateInvoiceArgsPatch
import com.tribetails.auntieos.data.contracts.UpdateInvoiceArgsPatchLineItem
import com.tribetails.auntieos.data.model.Invoice
import com.tribetails.auntieos.data.model.InvoiceLineItem
import com.tribetails.auntieos.domain.InvoiceEditScope
import com.tribetails.auntieos.domain.InvoiceTermsCode
import com.tribetails.auntieos.domain.parseInvoiceTermsCode
import com.tribetails.auntieos.domain.MAX_QTY
import com.tribetails.auntieos.domain.MAX_UNIT_CENTS
import com.tribetails.auntieos.domain.centsToInputDollars
import com.tribetails.auntieos.domain.formatCents
import com.tribetails.auntieos.domain.formatQty
import com.tribetails.auntieos.domain.invoiceDerivedTotalCents
import com.tribetails.auntieos.domain.invoiceEditScopeOf
import com.tribetails.auntieos.domain.invoiceLineItems
import com.tribetails.auntieos.domain.lineQtyProblem
import com.tribetails.auntieos.domain.lineUnitProblem
import com.tribetails.auntieos.domain.parseDollarsToCents
import com.tribetails.auntieos.domain.parseQty
import com.tribetails.auntieos.ui.admin.dueDateOrderProblem
import com.tribetails.auntieos.ui.admin.isValidNewInvoiceIsoDate
import com.tribetails.auntieos.ui.admin.validateComposerMoney

/**
 * The invoice editor (#1174): the admin web's edit form
 * (`auntieos-admin/src/components/InvoiceDetail.tsx`, `startEditing` and
 * `saveEdit`) on Android, saved through the `updateInvoice` callable.
 *
 * Pure, so the gating and the payload are unit-tested without a screen.
 *
 * THE SAVE IS A PATCH, NEVER A REBUILT INVOICE. `updateInvoice` takes a
 * `.strict()` patch, and this file only ever puts into it the fields the form
 * controls AND the operator changed. Nothing is read back out of the form into
 * an [Invoice] and written whole, so a field this form has no control for
 * (termsCode, sessionIds, the money the server derives) cannot be wiped by a
 * save. The household name, client, address and legacy `discount` text are
 * controlled since #1198, and go in only when changed, like the rest.
 */

/** One row mid-edit. Text, because a half-typed field is not a number. */
data class InvoiceEditLine(
    val description: String = "",
    val qtyText: String = "1",
    val unitText: String = "",
    val discountText: String = "",
    /**
     * The visit this line bills for, or `""` on a typed line (#408).
     *
     * A BOUND ROW IS NOT EDITABLE, same ruling as the web editor: its money is
     * the visit's, so the row offers the visit and a Remove, never four fields
     * to type over it with. It is carried through the save, because the patch
     * replaces `lineItems` wholesale and a dropped id would cut the line loose
     * from the work it bills for.
     */
    val sessionId: String = "",
) {
    val isBound: Boolean get() = sessionId.isNotBlank()
}

/** The whole form, opened from a stored invoice. */
data class InvoiceEditDraft(
    val invoiceNumber: String,
    val date: String,
    val dueDate: String,
    val terms: String,
    /**
     * #1609: the terms as the same picker New invoice uses. Null for an invoice
     * whose terms carry no code (typed or imported); those stay as stored until
     * a code is picked.
     */
    val termsCode: InvoiceTermsCode? = null,
    /** #1609: the code the invoice carried when the form opened, to tell a new pick from none. */
    val storedTermsCode: InvoiceTermsCode? = null,
    val lines: List<InvoiceEditLine>,
    val invoiceDiscountText: String,
    /**
     * Whether this invoice HAD line items when editing began.
     *
     * Load-bearing. `updateInvoice` recomputes the money of an itemized invoice
     * and leaves an un-itemized one alone, and the presence of `lineItems` in
     * the patch is what itemizes it. An edit that only fixes a due date must not
     * send `lineItems: []`, or a real $40 invoice becomes $0.
     */
    val wasItemized: Boolean,
    /** The STORED editScope when the form opened. Never re-derived from the money. */
    val scope: InvoiceEditScope,
    /**
     * The household name, client, billing address and legacy discount text
     * (#1198). No defaults: a draft that did not seed them from the invoice
     * would read every one as changed and blank it on save.
     */
    val kinfolkName: String,
    val client: String,
    val address: String,
    /** The LEGACY free-text discount ("10% loyalty"): display-only, never money. */
    val discount: String,
    /**
     * #1593: the dates the invoice carried when the form opened. The due-date
     * order is judged only once an edit moves a date or the terms, as the
     * server judges it. Null when not seeded, which judges every edit.
     */
    val storedDate: String? = null,
    val storedDueDate: String? = null,
) {
    /** Lines and discounts are editable only under `all`; `metadataOnly` shows them read-only. */
    val moneyEditable: Boolean get() = scope == InvoiceEditScope.ALL
}

/** A stored line, opened for editing. Keeps its binding. */
fun invoiceEditLineOf(line: InvoiceLineItem): InvoiceEditLine = InvoiceEditLine(
    description = line.description,
    qtyText = formatQty(line.qty),
    unitText = centsToInputDollars(line.unitCents),
    discountText = if (line.discountCents > 0L) centsToInputDollars(line.discountCents) else "",
    sessionId = line.sessionId,
)

/**
 * #2592: EVERY stored line as an edit row, the unreadable ones included, or
 * NULL when the invoice was never itemized (a value that is not a list).
 *
 * [invoiceLineItems] drops a row whose quantity or price cannot be read, which
 * is right for showing an invoice and wrong for editing one: the save REPLACES
 * the stored list, so a dropped row was deleted by a save nobody made for that
 * purpose. Here it opens with the boxes it could not read left empty, so the
 * save refuses and names it until it is fixed or removed on purpose.
 */
fun invoiceEditRowsOf(raw: Any?): List<InvoiceEditLine>? {
    val list = raw as? List<*> ?: return null
    return list.map { entry ->
        val map = entry as? Map<*, *> ?: return@map InvoiceEditLine(qtyText = "")
        val qty = (map["qty"] as? Number)?.toDouble()?.takeIf { it.isFinite() }
        val unitCents = (map["unitCents"] as? Number)?.toLong()
        val discountCents = (map["discountCents"] as? Number)?.toLong() ?: 0L
        InvoiceEditLine(
            description = map["description"] as? String ?: "",
            qtyText = qty?.let(::formatQty).orEmpty(),
            unitText = unitCents?.let(::centsToInputDollars).orEmpty(),
            discountText = if (discountCents > 0L) centsToInputDollars(discountCents) else "",
            sessionId = (map["sessionId"] as? String).orEmpty(),
        )
    }
}
/**
 * The form for [invoice], or NULL when the stored scope offers no edit.
 *
 * The stored `editScope` decides only whether to OFFER the form, exactly as on
 * web; the server still enforces on the write and its refusal is shown
 * verbatim. An absent or unknown scope reads as `none` (see
 * `invoiceEditScopeOf`), so nothing is offered for a doc the server has not
 * classified.
 */
fun invoiceEditDraftOf(invoice: Invoice): InvoiceEditDraft? {
    val scope = invoiceEditScopeOf(invoice)
    if (scope == InvoiceEditScope.NONE) return null
    val stored = invoiceLineItems(invoice)
    return InvoiceEditDraft(
        invoiceNumber = invoice.invoiceNumber,
        date = invoice.date,
        dueDate = invoice.dueDate,
        terms = invoice.terms,
        termsCode = parseInvoiceTermsCode(invoice.termsCode),
        storedTermsCode = parseInvoiceTermsCode(invoice.termsCode),
        // #2592: every stored line, so a save never deletes one nobody removed.
        lines = invoiceEditRowsOf(invoice.lineItems).orEmpty(),
        invoiceDiscountText = if (invoice.invoiceDiscountCents > 0L) centsToInputDollars(invoice.invoiceDiscountCents) else "",
        wasItemized = stored != null,
        scope = scope,
        kinfolkName = invoice.kinfolkName,
        client = invoice.client,
        address = invoice.address,
        discount = invoice.discount,
        storedDate = invoice.date,
        storedDueDate = invoice.dueDate,
    )
}

/**
 * #1593: a typed due date before the invoice date, as this edit would leave the
 * invoice, or null. Same scope as `updateInvoice`: only an edit that moves a
 * date or the terms is judged, so an old invoice already in that state can
 * still take a new address; and only a typed due date (no code, or custom),
 * never one that newly picked terms set.
 */
fun invoiceEditDueOrderProblem(draft: InvoiceEditDraft): String? {
    val picked = draft.termsCode?.takeIf { it != draft.storedTermsCode }
    if (picked != null && picked != InvoiceTermsCode.CUSTOM) return null
    val touched = picked != null ||
        draft.storedDate == null ||
        draft.date != draft.storedDate ||
        draft.dueDate != draft.storedDueDate
    if (!touched) return null
    return dueDateOrderProblem(draft.date, draft.dueDate, (picked ?: draft.storedTermsCode)?.wire)
}
/**
 * #2509: a due date typed beside rule terms is a date picked by hand, so the
 * picker moves to "A date I pick myself", which is what `updateInvoice` stores.
 * Typed back to the stored date, the picker returns to the invoice's own rule.
 * Terms with no code keep their words: their due date is already typed.
 */
fun InvoiceEditDraft.withTypedDueDate(typed: String): InvoiceEditDraft {
    val stored = storedTermsCode
    val storedDue = storedDueDate
    if (stored == null || stored == InvoiceTermsCode.CUSTOM || storedDue == null) return copy(dueDate = typed)
    if (typed.trim() == storedDue.trim()) {
        return copy(dueDate = typed, termsCode = if (termsCode == InvoiceTermsCode.CUSTOM) stored else termsCode)
    }
    return copy(dueDate = typed, termsCode = if (termsCode == stored) InvoiceTermsCode.CUSTOM else termsCode)
}
/**
 * #2509: picking rule terms hands the due date back to the rule, so a date
 * typed a moment ago is dropped rather than left to switch the terms on save.
 */
fun InvoiceEditDraft.withPickedTerms(code: InvoiceTermsCode?): InvoiceEditDraft {
    val rule = code != null && code != InvoiceTermsCode.CUSTOM
    return copy(termsCode = code, dueDate = if (rule) storedDueDate ?: dueDate else dueDate)
}
/**
 * `updateInvoice`'s zod `.max()` for the four descriptive fields (#1198), with
 * the label the dialog shows. Checked before the round trip so an over-long
 * address gets a sentence naming the field instead of a generic refusal.
 */
internal val INVOICE_EDIT_HEADER_TEXT_MAX: Map<String, Pair<String, Int>> = mapOf(
    "kinfolkName" to ("Household" to 200),
    "client" to ("Kinfolk" to 200),
    "address" to ("Address" to 500),
    "discount" to ("Discount note" to 200),
)

/** What [invoiceEditLinesParse] made of the rows. [lines] is null when any row could not be read. */
data class InvoiceEditLinesParse(
    val lines: List<InvoiceLineItem>?,
    val invoiceDiscountCents: Long,
    val error: String?,
)

/**
 * The rows as money, or the first reason they are not. Same rules and the same
 * sentences as the web editor's `parseDraftLines`: a row is never partly
 * salvaged, and the server's own bounds and money validator run here as a
 * courtesy before the round trip.
 */
fun invoiceEditLinesParse(rows: List<InvoiceEditLine>, invoiceDiscountText: String): InvoiceEditLinesParse {
    val lines = mutableListOf<InvoiceLineItem>()
    rows.forEachIndexed { i, d ->
        val description = d.description.trim()
        if (description.isEmpty()) return InvoiceEditLinesParse(null, 0L, "Line ${i + 1} needs a description.")
        val where = "\"$description\""
        // #2592: a line from a visit has no boxes to type a figure into. A
        // stored one whose quantity or price cannot be read is named, never dropped.
        if (d.sessionId.isNotBlank() && (parseQty(d.qtyText) == null || parseDollarsToCents(d.unitText) == null)) {
            return InvoiceEditLinesParse(
                null,
                0L,
                "The line $where comes from a visit, and its quantity or price cannot be read. " +
                    "Remove it to save, or open the visit to fix it.",
            )
        }
        val qty = parseQty(d.qtyText)
            ?: return InvoiceEditLinesParse(null, 0L, "Quantity for $where must be a number greater than zero.")
        if (qty > MAX_QTY) {
            return InvoiceEditLinesParse(null, 0L, "Quantity for $where cannot be more than ${MAX_QTY.toLong()}.")
        }
        val unitCents = parseDollarsToCents(d.unitText)
            ?: return InvoiceEditLinesParse(null, 0L, "Unit price for $where needs a dollar amount, for example 25.00.")
        if (unitCents > MAX_UNIT_CENTS) {
            return InvoiceEditLinesParse(
                null,
                0L,
                "Unit price for $where cannot be more than ${formatCents(MAX_UNIT_CENTS)}.",
            )
        }
        var discountCents = 0L
        if (d.discountText.isNotBlank()) {
            discountCents = parseDollarsToCents(d.discountText)
                ?: return InvoiceEditLinesParse(null, 0L, "Discount for $where needs a dollar amount, or leave it empty.")
        }
        lines.add(
            InvoiceLineItem(
                description = description,
                qty = qty,
                unitCents = unitCents,
                discountCents = discountCents,
                sessionId = d.sessionId,
            ),
        )
    }
    var invoiceDiscountCents = 0L
    if (invoiceDiscountText.isNotBlank()) {
        invoiceDiscountCents = parseDollarsToCents(invoiceDiscountText)
            ?: return InvoiceEditLinesParse(null, 0L, "Invoice discount needs a dollar amount, or leave it empty.")
    }
    validateComposerMoney(lines, invoiceDiscountCents)?.let { return InvoiceEditLinesParse(null, 0L, it) }
    return InvoiceEditLinesParse(lines, invoiceDiscountCents, null)
}

/** The patch to send, or the sentence that says why there is nothing to send. */
data class InvoiceEditPatchOutcome(val patch: UpdateInvoiceArgsPatch?, val error: String?)

/**
 * The `updateInvoice` patch for [draft] against the [invoice] it was opened on.
 *
 * Mirrors web's `saveEdit` field for field:
 *  - ONLY CHANGED metadata goes in. An echoed value would still stamp
 *    `updatedAt` and write an audit entry for an edit that did not happen.
 *  - Money goes in ONLY under scope `all`, and then only when the invoice was
 *    itemized or now has lines (the un-itemized guard on [InvoiceEditDraft.wasItemized]).
 *    When it goes, `lineItems` and `invoiceDiscountCents` go together.
 *  - An empty patch is refused here, as the server refuses it.
 */
fun invoiceEditPatchOf(invoice: Invoice, draft: InvoiceEditDraft): InvoiceEditPatchOutcome {
    var invoiceNumber: String? = null
    var date: String? = null
    var dueDate: String? = null
    var terms: String? = null
    var termsCode: String? = null

    // #1609: the same sentence the server and web use.
    if (draft.invoiceNumber.trim().isEmpty()) {
        return InvoiceEditPatchOutcome(null, "An invoice needs a number. Type one, or put the old one back.")
    }
    if (draft.invoiceNumber != invoice.invoiceNumber) {
        invoiceNumber = draft.invoiceNumber.trim()
    }
    // #1609: a newly picked code. A non-custom one works out its own due date on
    // the server, so the due date is not sent alongside it.
    val pickedTerms = draft.termsCode?.takeIf { it != parseInvoiceTermsCode(invoice.termsCode) }
    if (pickedTerms != null) termsCode = pickedTerms.wire
    val dueDateFromTerms = pickedTerms != null && pickedTerms != InvoiceTermsCode.CUSTOM
    if (draft.date != invoice.date) {
        val trimmed = draft.date.trim()
        if (!isValidNewInvoiceIsoDate(trimmed)) {
            return InvoiceEditPatchOutcome(null, "The invoice date needs to be a date like 2026-10-23.")
        }
        date = trimmed
    }
    if (!dueDateFromTerms && draft.dueDate != invoice.dueDate) {
        val trimmed = draft.dueDate.trim()
        if (!isValidNewInvoiceIsoDate(trimmed)) {
            return InvoiceEditPatchOutcome(null, "The due date needs to be a date like 2026-10-23.")
        }
        dueDate = trimmed
    }
    // #1593: judged against the invoice this patch is written for.
    invoiceEditDueOrderProblem(
        draft.copy(
            storedTermsCode = parseInvoiceTermsCode(invoice.termsCode),
            storedDate = invoice.date,
            storedDueDate = invoice.dueDate,
        ),
    )?.let { return InvoiceEditPatchOutcome(null, it) }
    if (pickedTerms == null && draft.terms != invoice.terms) terms = draft.terms
    // #1198: sent as typed, like `terms`, and only when changed. An emptied
    // field is a real edit (a wrong address cleared) and goes as "".
    val header = linkedMapOf<String, String>()
    for ((key, pair) in listOf(
        "kinfolkName" to (draft.kinfolkName to invoice.kinfolkName),
        "client" to (draft.client to invoice.client),
        "address" to (draft.address to invoice.address),
        "discount" to (draft.discount to invoice.discount),
    )) {
        val (typed, stored) = pair
        if (typed == stored) continue
        val (label, max) = INVOICE_EDIT_HEADER_TEXT_MAX.getValue(key)
        if (typed.length > max) return InvoiceEditPatchOutcome(null, "$label cannot be more than $max characters.")
        header[key] = typed
    }

    var lineItems: List<UpdateInvoiceArgsPatchLineItem>? = null
    var invoiceDiscountCents: Long? = null
    if (draft.moneyEditable) {
        val parsed = invoiceEditLinesParse(draft.lines, draft.invoiceDiscountText)
        if (parsed.error != null || parsed.lines == null) return InvoiceEditPatchOutcome(null, parsed.error)
        val touchedMoney = draft.wasItemized || parsed.lines.isNotEmpty()
        if (touchedMoney) {
            lineItems = parsed.lines.map { it.toUpdateInvoiceLine() }
            invoiceDiscountCents = parsed.invoiceDiscountCents
        }
    }

    val patch = UpdateInvoiceArgsPatch(
        invoiceNumber = invoiceNumber,
        date = date,
        dueDate = dueDate,
        terms = terms,
        termsCode = termsCode,
        kinfolkName = header["kinfolkName"],
        client = header["client"],
        address = header["address"],
        discount = header["discount"],
        lineItems = lineItems,
        invoiceDiscountCents = invoiceDiscountCents,
    )
    if (patch.toPayload().isEmpty()) return InvoiceEditPatchOutcome(null, "Nothing has changed yet.")
    return InvoiceEditPatchOutcome(patch, null)
}

/** Android's [InvoiceLineItem] as the `updateInvoice` patch's line shape. */
fun InvoiceLineItem.toUpdateInvoiceLine(): UpdateInvoiceArgsPatchLineItem = UpdateInvoiceArgsPatchLineItem(
    description = description,
    qty = qty,
    unitCents = unitCents,
    // Omitted when zero, as web does: "no discount" is the absence of one.
    discountCents = discountCents.takeIf { it != 0L },
    sessionId = sessionId.takeIf { it.isNotBlank() },
)

/**
 * What the editable rows add up to so far, and how many rows cannot be read yet.
 *
 * #1593: [lineProblems] (one per row) and [discountProblem] are the refusals
 * the save would make, for the field that causes each. While any is set the
 * money has no total, and [hasTotal] is false: the preview used to print the
 * negative figure a too-large discount made (-$52.00).
 */
data class InvoiceEditPreview(
    val totalCents: Long,
    val unreadable: Int,
    val lineProblems: List<String?> = emptyList(),
    val discountProblem: String? = null,
    /** #1967: per row, the refusal for a typed Qty that cannot be read, or null. */
    val qtyProblems: List<String?> = emptyList(),
    /** #1967: per row, the refusal for a typed Unit price that cannot be read, or null. */
    val unitProblems: List<String?> = emptyList(),
) {
    val hasLineProblem: Boolean
        get() = lineProblems.any { it != null } || qtyProblems.any { it != null } || unitProblems.any { it != null }
    val hasTotal: Boolean get() = !hasLineProblem && discountProblem == null
}

/**
 * The live total under the editor. A row mid-typing contributes nothing and is
 * COUNTED as unreadable, so the total never silently means less than it shows.
 */
fun invoiceEditPreviewOf(rows: List<InvoiceEditLine>, invoiceDiscountText: String): InvoiceEditPreview {
    val readable = mutableListOf<InvoiceLineItem>()
    val lineProblems = mutableListOf<String?>()
    val qtyProblems = mutableListOf<String?>()
    val unitProblems = mutableListOf<String?>()
    var unreadable = 0
    rows.forEachIndexed { i, d ->
        val label = d.description.trim().ifEmpty { "Line ${i + 1}" }
        val qty = parseQty(d.qtyText)
        val unit = parseDollarsToCents(d.unitText)
        // #1967: a box typed and unreadable is named beside itself; only an
        // empty box leaves the row "still needing" a figure.
        val qtyProblem = lineQtyProblem(d.description, i, d.qtyText)
        val unitProblem = lineUnitProblem(d.description, i, d.unitText)
        qtyProblems.add(qtyProblem)
        unitProblems.add(unitProblem)
        var discount = 0L
        var problem: String? = null
        if (d.discountText.isNotBlank()) {
            val parsed = parseDollarsToCents(d.discountText)
            if (parsed == null) {
                problem = "Discount for \"$label\" needs a dollar amount, or leave it empty."
            } else {
                discount = parsed
            }
        }
        if (qty == null || unit == null) {
            if (qtyProblem == null && unitProblem == null) unreadable += 1
            lineProblems.add(problem)
            return@forEachIndexed
        }
        val line = InvoiceLineItem(description = label, qty = qty, unitCents = unit, discountCents = discount)
        lineProblems.add(problem ?: validateComposerMoney(listOf(line), 0L))
        readable.add(line)
    }
    var invoiceDiscount = 0L
    var discountProblem: String? = null
    if (invoiceDiscountText.isNotBlank()) {
        val parsed = parseDollarsToCents(invoiceDiscountText)
        if (parsed == null) {
            discountProblem = "Invoice discount needs a dollar amount, or leave it empty."
        } else {
            invoiceDiscount = parsed
        }
    }
    if (discountProblem == null && lineProblems.all { it == null }) {
        discountProblem = validateComposerMoney(readable, invoiceDiscount)
    }
    return InvoiceEditPreview(
        invoiceDerivedTotalCents(readable, invoiceDiscount),
        unreadable,
        lineProblems,
        discountProblem,
        qtyProblems,
        unitProblems,
    )
}

/** The rows with [index] swapped one step by [delta]; unchanged when that would leave the list. */
fun List<InvoiceEditLine>.movedBy(index: Int, delta: Int): List<InvoiceEditLine> {
    val target = index + delta
    if (index !in indices || target !in indices) return this
    val next = toMutableList()
    val moved = next[index]
    next[index] = next[target]
    next[target] = moved
    return next
}

/** The rows with [index] replaced. */
fun List<InvoiceEditLine>.replacedAt(index: Int, value: InvoiceEditLine): List<InvoiceEditLine> =
    mapIndexed { i, existing -> if (i == index) value else existing }
