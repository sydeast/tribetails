package com.tribetails.auntieos.ui.invoices

import androidx.lifecycle.ViewModel
import androidx.lifecycle.viewModelScope
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.data.contracts.GetInvoiceLedgerResultLedgerPayment
import com.tribetails.auntieos.data.contracts.LinkInvoiceSessionsResult
import com.tribetails.auntieos.data.contracts.MarkInvoicePaidResult
import com.tribetails.auntieos.data.contracts.RecordPaymentResultApplication
import com.tribetails.auntieos.data.model.Invoice
import com.tribetails.auntieos.data.model.KinCareSession
import com.tribetails.auntieos.data.model.Payment
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.InvoiceRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.data.repository.mintPaymentIdempotencyKey
import com.tribetails.auntieos.data.repository.refusalAmountDueCents
import com.tribetails.auntieos.domain.InvoiceState
import com.tribetails.auntieos.domain.formatCentsUsd
import com.tribetails.auntieos.domain.dollarsToCents
import com.tribetails.auntieos.domain.invoiceNumberOrNoNumber
import com.tribetails.auntieos.domain.invoicePartPaid
import com.tribetails.auntieos.domain.invoiceStateOrNull
import com.tribetails.auntieos.util.AuntieLog
import com.tribetails.auntieos.util.isSilentSendFailure
import com.tribetails.auntieos.domain.SEND_BUDGET_SECONDS
import com.tribetails.auntieos.domain.SendCheckAction
import com.tribetails.auntieos.domain.SendMarks
import com.tribetails.auntieos.domain.SilenceKind
import com.tribetails.auntieos.domain.SilenceOutcome
import com.tribetails.auntieos.domain.sendMarksOf
import com.tribetails.auntieos.domain.sendOutcomeAfterSilence
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow
import kotlinx.coroutines.launch

data class InvoiceDetailUiState(
    val invoice: Invoice? = null,
    val isLoading: Boolean = false,
    val error: String? = null,
    // Session-link state
    val availableSessions: List<KinCareSession> = emptyList(),
    val sessionsLoading: Boolean = false,
    val editMode: Boolean = false,
    val pendingSessionIds: Set<String> = emptySet(),
    /**
     * #1254: the server's refusal of the last link save, VERBATIM, shown inside
     * the Link Sessions dialog (the screen toast sits behind the modal). Null
     * when the dialog opens and once the operator changes a pick.
     */
    val linkError: String? = null,
    val saveLoading: Boolean = false,
    val toastMessage: String = "",
    val toastVisible: Boolean = false,
    val toastIsError: Boolean = false,
    /**
     * #2168: a restore that could not take every visit back. Shown as a warning
     * that stays until the operator dismisses it, like web's, because it says
     * which line to remove before the draft can be sent, and a toast that
     * vanishes after four seconds could not be read in full. Null otherwise; a
     * plain restore is a toast.
     */
    val restoreNotice: String? = null,
    /**
     * The invoice's DISPLAY ledger (spec 17 items 5/6): root `payments` rows
     * naming this invoice, as `getInvoiceLedger` returns them — every figure
     * already in INTEGER CENTS, resolved server-side.
     *
     * The type change away from `List<Payment>` IS the fix, not incidental to
     * it. `Payment.amount` is a `Double` whose unit depends on an `amountSource`
     * field the Kotlin model does not carry, so a Stripe-sourced row rendered
     * 100x too large. Nothing ambiguous reaches a formatter on this path now.
     */
    val linkedPayments: List<GetInvoiceLedgerResultLedgerPayment> = emptyList(),
    /**
     * Stage 2 Step 2, now served by the callable: same-household money that
     * names NO invoice, shown under a visible "NOT INVOICE-LINKED" warning when
     * there is no confident per-invoice payment yet. Never counted toward
     * anything, never implied to belong to this bill.
     *
     * This list used to be filtered client-side out of a raw read of the WHOLE
     * root `payments` collection, and that read is what kept the 100x defect
     * alive on this screen.
     */
    val clientPayments: List<GetInvoiceLedgerResultLedgerPayment> = emptyList(),
    /**
     * Is the ledger read still in flight?
     *
     * IT STARTS TRUE, and that is the point. Both lists above default to empty,
     * and an empty list rendered while the answer is still on the wire is the
     * panel telling the operator this invoice has no payments, a claim it has
     * no evidence for yet.
     */
    val paymentsLoading: Boolean = true,
    /**
     * The verbatim failure from `getInvoiceLedger`, or null.
     *
     * A TOAST WAS NOT ENOUGH. It was the only report of this failure, and it
     * disappears; the empty payments panel it leaves behind does not, and reads
     * as a fact about the invoice rather than about the network. Held in state
     * so the panel can say which one it is for as long as it is true.
     */
    val paymentsError: String? = null,
    /**
     * #1566: what the invoice still owes, from `getInvoiceLedger` (summed from
     * the recorded payments, the figure the server refuses an apply against).
     * The Record Payment dialog stops the applied part here and puts the rest
     * in the tip. Null until the ledger answers, and after it fails: then the
     * dialog caps nothing and the server's refusal says what is owed.
     */
    val ledgerAmountDueCents: Long? = null,
    val showRecordPayment: Boolean = false,
    val recordingPayment: Boolean = false,
    // Stage 2 tail: header receipt / reminder + draft review-and-send actions.
    val generatingReceipt: Boolean = false,
    val sendingReminder: Boolean = false,
    val sendingDraft: Boolean = false,
    /**
     * The revise-and-resend of a DECLINED quote is in flight (issue #448).
     *
     * Its own flag rather than a shared "busy": the resend sits beside the
     * draft send and the reminder on the same screen, and one shared flag would
     * grey out all three because one of them was working.
     */
    val resendingQuote: Boolean = false,
    /**
     * #2088: the confirm for turning a quote into an invoice ("convert") or
     * withdrawing it ("withdraw"), open when non-null, and the call in flight.
     */
    val quotePrompt: String? = null,
    val changingQuote: Boolean = false,
    // Stage 3 / 16.2: invoice PDF download. pdfUrlToOpen is a one-shot the screen
    // consumes (opens via Intent) then clears via consumePdfUrl().
    val generatingPdf: Boolean = false,
    val pdfUrlToOpen: String? = null,
    // A8 Payments: the operator's payment handles, for the invoice "How to pay" section.
    val businessSettings: com.tribetails.auntieos.data.model.BusinessSettings? = null,
    // Task 5.1 archive/restore. #2090: `archiveOwedCents` is set when the
    // invoice still has money owed, which archiving never touches: the prompt
    // then says why it cannot be archived and offers the write-off instead.
    val archivePrompt: Boolean = false,
    /**
     * #1609: the confirm before a household send, "reminder" or "reviewSend",
     * with the sentence naming who it reaches and how (null while it is read).
     */
    val sendConfirm: String? = null,
    val sendConfirmPreview: String? = null,
    val archiveOwedCents: Long? = null,
    val archiving: Boolean = false,
    /** #2090: the write-off confirm, open when non-null, holding the balance it names. */
    val writeOffPromptCents: Long? = null,
    val writingOff: Boolean = false,
    // #1113: the open-payment-links "Try again" is in flight.
    val retryingCheckout: Boolean = false,
    /**
     * #1174: the invoice editor, open when non-null. Built from the STORED
     * editScope by [invoiceEditDraftOf]; null for an invoice whose scope is
     * `none`, so the form cannot be opened on one the server will refuse.
     * Its own state, not [editMode], which is the linked-sessions picker.
     */
    val invoiceEdit: InvoiceEditDraft? = null,
    /** The editor's own error, shown inside the form: a parse problem or the server's refusal, verbatim. */
    val invoiceEditError: String? = null,
    val savingInvoiceEdit: Boolean = false,
)

/** #1871: the save landed but the new figures could not be read back. */
internal const val INVOICE_SAVED_FIGURES_PENDING = "Invoice saved. Close and reopen it to see the new figures."

/**
 * W4-1: this screen is invoice work, so it injects [InvoiceRepository] directly
 * rather than reaching through a facade. [repository] is still here for the
 * collaborators that are NOT invoice domain and have not been carved yet: the
 * kin-care session list, business settings, and the AuditLog writer.
 */
class InvoiceDetailViewModel(
    private val repository: AuntieRepository = AuntieOSApp.instance.repository,
    private val invoiceRepository: InvoiceRepository = AuntieOSApp.instance.invoiceRepository,
    // W4-3: the session-link picker lists the household's visits, which is a
    // KinCare read. The LINK itself is still written by the invoice callable.
    private val kinCareRepository: KinCareRepository = AuntieOSApp.instance.kinCareRepository,
    // #2516: an unanswered Record payment key outlives this screen.
    private val heldPaymentKeys: HeldPaymentKeyStore = appHeldPaymentKeyStore(),
) : ViewModel() {

    private val _uiState = MutableStateFlow(InvoiceDetailUiState())
    val uiState: StateFlow<InvoiceDetailUiState> = _uiState.asStateFlow()

    /**
     * #825: the key that makes pressing Record twice safe.
     *
     * #2269: ONE KEY, BECAUSE [recordPayment] IS ONE CALLABLE. Record payment
     * used to be two calls (`markInvoicePaid`, then `recordPayment`) with a key
     * each. It is now one `recordPayment` call carrying an `apply`, which pays
     * the invoice, writes the ledger row and sends the notice in one server
     * transaction, so one `pay_` key names everything the press did.
     *
     * Minted on the first attempt at a payment and held for every retry of it,
     * which here means the operator pressing Record again after seeing the
     * error toast. That press is the dangerous one: the SDK reports `INTERNAL`
     * for a request that never arrived AND for a write that committed with a
     * lost reply, so the retry that repairs the first case is the retry that
     * puts the same money against the same bill twice in the second, settling
     * or overpaying an invoice on money nobody collected and crediting
     * `accountBalanceCents` a second time with money this business has no
     * refund mechanism to take back. With the key, the server answers the
     * retry from the first attempt's row.
     *
     * (Before #2297, below:) re-minted the moment the payment being submitted changes, compared at
     * submit time via [paymentSignature] rather than tracked through the
     * dialog's own state: an edited amount is a different payment, and a held
     * key would replay the first attempt and report the OLD figure back as
     * though the edit had landed.
     *
     * The signature deliberately reads the invoice ID AND THE PAYMENT ONLY, and
     * nothing off [InvoiceDetailUiState.invoice]. That invoice's `amountDue`
     * moves the instant the payment lands and the quiet reload arrives, so
     * folding it in would make a landed first attempt look like an edit to the
     * retry that follows a lost reply.
     *
     * #2297: SUPERSEDED IN PART. A KEY IS HELD FROM ITS FIRST PRESS UNTIL THE
     * SERVER ANSWERS ONE, whatever is edited and across Cancel, the same rule
     * as admin web (`lib/paymentSubmissionKey.ts`) and the desktop console.
     * The server's create of `payments/{key}` is the only thing that makes two
     * presses one payment, and "not found" after a failure can be a payment
     * still committing, so a new key while an earlier press is unresolved is
     * how a payment gets recorded twice. An answer lets the key go, so the next
     * payment (two equal cash instalments on one day) gets a new one. The
     * server marks an answer that came from an earlier press's row
     * (`replayed`); when the presses under the key had other figures
     * ([paymentSignature]) or came from an earlier opening of the form,
     * [settlePaymentKey] reads it as that earlier payment's, and the screen
     * says so instead of reporting it as the figures just typed.
     *
     * #2516: AN UNANSWERED KEY OUTLIVES THE SCREEN. It waits in
     * [heldPaymentKeys] under its invoice from the press until an answer, so
     * leaving the invoice or closing the app does not lose it. A key read back
     * from there came from an earlier opening by definition, so a replayed
     * answer under it is an earlier entry's.
     */
    private var paymentSubmissionKey: String? = null
    private var paymentSubmissionInvoiceId: String? = null
    private val paymentSubmissionSignatures = mutableSetOf<String>()
    private var paymentSubmissionOpening: Int = 0
    /** #2297: counts openings of Record payment, so a key from an earlier one is told apart. */
    private var recordPaymentOpening: Int = 0

    /** Lets the held key go: the server answered, or the payment is known to be on record. */
    private fun releasePaymentKey() {
        paymentSubmissionInvoiceId?.let { heldPaymentKeys.clear(it) }
        dropHeldKeyFromScreen()
    }

    /** Forgets the key on this screen only; a key kept for its invoice stays kept. */
    private fun dropHeldKeyFromScreen() {
        paymentSubmissionKey = null
        paymentSubmissionInvoiceId = null
        paymentSubmissionSignatures.clear()
    }

    /**
     * #2297: the server answered a press under the held key, which lets it go.
     * True when the answer is an earlier entry's: a replay, and the key came
     * from an earlier opening, or the presses under it had other figures and
     * the row's money is not this press's ([sameMoney], from
     * [answerIsThisEntry]). A replay carrying this press's money after a
     * changed figure is this press's own row: the earlier press was refused or
     * never arrived.
     */
    private fun settlePaymentKey(replayed: Boolean, sameMoney: Boolean): Boolean {
        val earlier = replayed && paymentSubmissionKey != null &&
            (paymentSubmissionOpening != recordPaymentOpening ||
                (paymentSubmissionSignatures.size > 1 && !sameMoney))
        releasePaymentKey()
        return earlier
    }

    /**
     * #1872: the Account credit box on an invoice that can take a payment.
     * Credit is never spent automatically; it goes onto this invoice only as an
     * amount she types and confirms there. Once it has moved, the payments and
     * the invoice are read again, as after Record payment, so the balance and
     * the chip show what the server decided.
     */
    val applyCredit: InvoiceApplyCreditController = InvoiceApplyCreditController(
        invoiceRepository = invoiceRepository,
        scope = viewModelScope,
        onApplied = { res, sentence ->
            loadPaymentsForInvoice(res.invoiceId)
            reloadInvoiceQuietly(res.invoiceId)
            _uiState.value = _uiState.value.copy(
                toastMessage = sentence,
                toastVisible = true,
                toastIsError = false,
            )
        },
    )

    fun loadInvoice(invoiceId: String) {
        _uiState.value = InvoiceDetailUiState(isLoading = true)
        viewModelScope.launch {
            invoiceRepository.getInvoiceById(invoiceId)
                .onSuccess { invoice ->
                    _uiState.value = _uiState.value.copy(
                        invoice   = invoice,
                        isLoading = false,
                        error     = null,
                    )
                    loadSessionsForKinfolk(invoice.kinfolkId)
                    loadPaymentsForInvoice(invoice.id)
                    loadBusinessSettings()
                }
                .onFailure { err ->
                    _uiState.value = InvoiceDetailUiState(
                        isLoading = false,
                        error = err.message ?: "Failed to load invoice",
                    )
                }
        }
    }

    /** A8 Payments: fetch the operator's payment handles for the "How to pay" section.
     *  Fail-soft: if it can't load, the section simply doesn't render (no fake handles). */
    private fun loadBusinessSettings() {
        viewModelScope.launch {
            repository.getBusinessSettings().onSuccess { bs ->
                _uiState.value = _uiState.value.copy(businessSettings = bs)
            }
        }
    }

    /**
     * BOTH PAYMENT LISTS, FROM THE CALLABLE, IN CENTS.
     *
     * This used to read the ROOT `payments` collection directly and do the
     * per-invoice join and the household fallback here, in Kotlin, on
     * `Payment.amount` — a `Double` whose unit depends on an `amountSource`
     * field the model does not carry. A Stripe-sourced row's `amount` is
     * already integer cents, so the screen rendered $13,750.00 for a $137.50
     * card payment. The rule that reads such a row honestly lives once, in the
     * server's `resolveLedgerAmountCents`; asking the callable is how this
     * screen gets it instead of keeping a second copy that can drift.
     *
     * NO kinfolkId ARGUMENT ANY MORE: the server derives the household from the
     * invoice it just read, so the two can no longer disagree about which
     * household's unattributed payments are being offered.
     *
     * Fail-loud: a failure surfaces in the toast and BOTH lists are left as they
     * were. There is deliberately no fall back to the raw Firestore read — that
     * would restore the 100x defect on exactly the days the callable is
     * unhealthy, which is the worst possible time to start guessing at money.
     *
     * AND IT NOW SURVIVES THE TOAST. The failure is also written to
     * [InvoiceDetailUiState.paymentsError] so the panel keeps saying it. A toast
     * fades; the empty list it leaves behind does not, and an empty payments
     * panel is a statement about the invoice, not about the read that failed.
     */
    fun loadPaymentsForInvoice(invoiceId: String) {
        if (invoiceId.isBlank()) {
            // Nothing to ask about, so stop claiming a read is in flight. The
            // panel would otherwise spin for the life of the screen.
            _uiState.value = _uiState.value.copy(
                paymentsLoading = false,
                paymentsError = "This invoice has no id, so its payments cannot be looked up.",
            )
            return
        }
        _uiState.value = _uiState.value.copy(paymentsLoading = true, paymentsError = null, ledgerAmountDueCents = null)
        viewModelScope.launch {
            invoiceRepository.getInvoiceLedger(invoiceId)
                .onSuccess { ledger ->
                    _uiState.value = _uiState.value.copy(
                        linkedPayments = ledger.ledgerPayments,
                        clientPayments = ledger.unlinkedKinfolkPayments,
                        ledgerAmountDueCents = ledger.amountDueCents,
                        paymentsLoading = false,
                        paymentsError = null,
                    )
                }
                .onFailure { err ->
                    AuntieLog.e("Failed to load payments for invoice $invoiceId", err)
                    _uiState.value = _uiState.value.copy(
                        paymentsLoading = false,
                        // Verbatim, never reworded: the server's own words are
                        // what tells the operator whether to retry or call someone.
                        paymentsError = err.message ?: "The payment ledger could not be read.",
                        toastMessage = "Couldn't load payments: ${err.message}",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /** Retry for the panel's own failure notice. Same read, nothing else reset. */
    fun retryPayments() {
        loadPaymentsForInvoice(_uiState.value.invoice?.id.orEmpty())
    }

    fun openRecordPayment() {
        // #2297: a payment that got its answer already let its key go. A key
        // from a press that failed stays held; see [paymentSubmissionKey].
        if (!_uiState.value.recordingPayment) recordPaymentOpening += 1
        _uiState.value = _uiState.value.copy(showRecordPayment = true)
    }
    /**
     * #2298: does nothing while a payment is being recorded. Closing the form
     * mid-call left nothing to correct when the call then failed.
     */
    fun closeRecordPayment() {
        if (_uiState.value.recordingPayment) return
        // #2297: Cancel keeps a key whose press failed; see [paymentSubmissionKey].
        _uiState.value = _uiState.value.copy(showRecordPayment = false)
    }

    /**
     * Record a payment against this invoice.
     *
     * #2269/#2230: ONE CALL. `recordPayment` with an `apply` puts the applied
     * part on the invoice (the invoice's own `payments` subcollection, the
     * balance derived from the sum of every recorded payment, read inside the
     * server's transaction so two payments at once both count), writes the
     * ledger row this screen's payments list reads, takes any account credit
     * she entered, and sends the household's confirmation, all from one server
     * transaction. It used to be two calls, `markInvoicePaid` and then
     * `recordPayment`, and an app closed between them left a paid invoice with
     * no ledger row and nobody told. The desktop console has made this one call
     * since #881.
     *
     * If the server refuses, NOTHING was recorded and the operator is told. Any
     * other failure may have landed (#2297): the payments are read again before
     * Record can be pressed, and a row under this key means it did, so its
     * answer is asked for again with the same key and the form closes. Not
     * found, the dialog stays open and the key is held, so pressing Record
     * again is a retry the server answers from the first attempt's row if it
     * lands late.
     *
     * #982: TWO FIGURES, NOT ONE. [appliedAmount] is the dialog's Amount box,
     * the part of the payment that goes on this invoice, and it travels as
     * `apply.amount`. [payment] is the whole transaction (Amount plus tip, or
     * the Payment amount box), and travels as `amount`. There is deliberately
     * no default: no figure on [payment] can say what was applied once a
     * Payment amount box is filled in.
     */
    fun recordPayment(payment: Payment, appliedAmount: Double) {
        val invoiceId = _uiState.value.invoice?.id ?: return
        _uiState.value = _uiState.value.copy(recordingPayment = true)
        // #825: one key per payment, re-minted only when the payment itself has
        // changed since it was minted. Minted HERE, outside the coroutine, so
        // that a second press while the first attempt is still in flight reads
        // the same key: a nine-second cold start is long enough for an operator
        // to press again, and two attempts overlapping is the ordinary case this
        // protects, not the exotic one.
        // #2297: a held key is kept whatever was edited, until an answer; see
        // the note on it. It never crosses invoices.
        if (paymentSubmissionKey == null || paymentSubmissionInvoiceId != invoiceId) {
            dropHeldKeyFromScreen()
            // #2516: a press on this invoice that never got its answer, from
            // an earlier screen, keeps its key.
            val kept = heldPaymentKeys.load(invoiceId)
            if (kept != null) {
                paymentSubmissionKey = kept
                paymentSubmissionOpening = RESTORED_PAYMENT_KEY_OPENING
            } else {
                paymentSubmissionKey = mintPaymentIdempotencyKey().also { heldPaymentKeys.save(invoiceId, it) }
                paymentSubmissionOpening = recordPaymentOpening
            }
            paymentSubmissionInvoiceId = invoiceId
        }
        paymentSubmissionSignatures += paymentSignature(invoiceId, payment, appliedAmount)
        val key = paymentSubmissionKey
        viewModelScope.launch {
            // #982: the applied part only. The tip is tip and the leftover is
            // leftover; neither is invoice money.
            val attempt = invoiceRepository.recordPaymentOnInvoice(
                payment = payment,
                appliedAmount = appliedAmount,
                idempotencyKey = key,
            )
            // #2297: A FAILED PRESS MAY HAVE LANDED. The SDK reports the same
            // error for a request that never arrived and for a write that
            // committed with its answer lost. Before the form can be pressed
            // again, the invoice's payments are read and the row this key
            // writes is looked for; Record stays busy meanwhile. A refusal
            // from the server recorded nothing and is not checked.
            val firstError = attempt.exceptionOrNull()
            // #2516: the key's row exists and another sign-in recorded it (a key
            // kept on this device from that sign-in's press). That payment is the
            // one on record under the key: said so, and the key is let go.
            if (firstError != null && paymentKeyInUse(firstError)) {
                releasePaymentKey()
                loadPaymentsForInvoice(invoiceId)
                reloadInvoiceQuietly(invoiceId)
                _uiState.value = _uiState.value.copy(
                    recordingPayment = false,
                    showRecordPayment = false,
                    toastMessage = PAYMENT_EARLIER_ON_RECORD,
                    toastVisible = true,
                    toastIsError = true,
                )
                return@launch
            }
            val landed = when {
                firstError == null -> PaymentLanded.NOT_CHECKED
                key != null && paymentMayHaveLanded(firstError) -> checkPaymentLanded(invoiceId, key)
                else -> PaymentLanded.NOT_CHECKED
            }
            val recorded = attempt.getOrNull() ?: if (landed == PaymentLanded.YES) {
                // It landed. The same key again is answered from the stored
                // row, so this asks for the first press's answer, and finishes
                // any notice it still owes, without recording anything twice.
                invoiceRepository.recordPaymentOnInvoice(
                    payment = payment,
                    appliedAmount = appliedAmount,
                    idempotencyKey = key,
                ).getOrNull() ?: run {
                    releasePaymentKey()
                    reloadInvoiceQuietly(invoiceId)
                    _uiState.value = _uiState.value.copy(
                        recordingPayment = false,
                        showRecordPayment = false,
                        toastMessage = PAYMENT_LANDED_NO_ANSWER,
                        toastVisible = true,
                        toastIsError = true,
                    )
                    return@launch
                }
            } else null
            if (recorded == null) {
                val err = firstError ?: IllegalStateException("recordPayment returned no answer")
                // The key is kept, whatever the check found and whatever is
                // edited next: the next press is answered from the row the
                // first attempt wrote, if it wrote one, and a first attempt
                // still committing cannot land beside it.
                //
                // #2299: a refusal may mean the balance moved since the form
                // loaded. The figure the server refused against is shown
                // straight away, and the invoice and its payments are read
                // again, so the same entry is not refused twice against an old
                // balance.
                val dueNow = refusalAmountDueCents(
                    (err as? com.google.firebase.functions.FirebaseFunctionsException)?.details,
                )
                _uiState.value = _uiState.value.copy(
                    recordingPayment = false,
                    // #2297: a check that read the payments read them after the
                    // failure, so its balance is the one that stands.
                    ledgerAmountDueCents = if (landed == PaymentLanded.NO) {
                        _uiState.value.ledgerAmountDueCents
                    } else {
                        dueNow ?: _uiState.value.ledgerAmountDueCents
                    },
                    toastMessage = recordPaymentFailureToast(err),
                    toastVisible = true,
                    toastIsError = true,
                )
                // #2297: the check is the read after a failure. Only a refusal,
                // which is not checked, reads the payments here.
                if (landed == PaymentLanded.NOT_CHECKED) reloadBalanceQuietly(invoiceId)
                reloadInvoiceQuietly(invoiceId)
                return@launch
            }
            // #825: the server answered, so this submission is done and the key
            // is released. The NEXT press of Record is a second payment the
            // operator meant to make, not a retry of this one, and holding a key
            // across it would have the server hand back the first payment and
            // report it as though the second had landed.
            // #2297: a replay of a press made with other figures, or in an
            // earlier opening, is that earlier payment's answer, and the screen
            // says so instead of reporting it as the figures just typed.
            if (settlePaymentKey(recorded.replayed == true, answerIsThisEntry(recorded, payment, appliedAmount))) {
                loadPaymentsForInvoice(invoiceId)
                reloadInvoiceQuietly(invoiceId)
                _uiState.value = _uiState.value.copy(
                    recordingPayment = false,
                    showRecordPayment = false,
                    toastMessage = PAYMENT_EARLIER_ON_RECORD,
                    toastVisible = true,
                    toastIsError = true,
                )
                return@launch
            }
            // #1511: the server's word that the confirmation reached the household
            // in the app only. Read only when she asked for one.
            val confirmationAppOnly =
                payment.sendConfirmationEmail && recorded.confirmationAppOnly == true
            val confirmationNote = recordPaymentConfirmationNote(
                requested = payment.sendConfirmationEmail,
                confirmationSent = recorded.confirmationEmailSent,
                householdNoPortalAccount = recorded.householdNoPortalAccount,
                officeNoticePending = recorded.officeNoticePending,
                confirmationAppOnly = confirmationAppOnly,
            )
            com.tribetails.auntieos.data.admin.AuditLog.fire(
                scope            = viewModelScope,
                repository       = repository,
                actionType       = "RECORD_PAYMENT",
                description      = recordPaymentAuditDescription(
                    payment.amount,
                    payment.invoiceNumber.ifBlank { "with no number" },
                    recorded.application,
                ),
                targetId         = invoiceId,
                targetCollection = "invoices",
            )
            loadPaymentsForInvoice(invoiceId)
            // Re-read the invoice so the balance and the chip show what the
            // server actually decided, not what the dialog assumed.
            reloadInvoiceQuietly(invoiceId)
            _uiState.value = _uiState.value.copy(
                recordingPayment = false,
                showRecordPayment = false,
                // #982: the credit the SERVER says it gave, in web's words.
                toastMessage = recordPaymentToast(recorded.application) + confirmationNote +
                    recordPaymentCreditNote(recorded.creditedToAccountCents),
                toastVisible = true,
                // #1511: an app-only confirmation is not the green toast. The words
                // say no email or text went out, and the tone agrees with them.
                toastIsError = confirmationAppOnly,
            )
        }
    }
    /**
     * Everything that decides WHAT is being paid, against WHICH invoice (#825).
     *
     * Deliberately excludes every busy flag, toast and loaded list on
     * [InvoiceDetailUiState]: those change while a submission is in flight, and
     * treating that as an edit would mint a new pair of keys for the retry and
     * re-arm the duplicate this exists to stop.
     *
     * The fields are listed one by one rather than taken from [Payment]'s own
     * `toString()`, for the same reason the marketing and broadcast signatures
     * list theirs: `id` is `@DocumentId` and never goes on the wire, so folding
     * it in would let a value the server never sees decide whether two presses
     * are the same payment. The four fields that do not appear
     * (`kinfolkId`, `kinfolkName`, `client`, `address`) are copied off the
     * invoice by `buildInvoicePayment` and cannot change without `invoiceId`
     * changing with them.
     *
     * #982: [appliedAmount] is in it because it is not on [payment]. With a
     * Payment amount box of $200, correcting the Amount box from 127.50 to 100
     * leaves every [Payment] field as it was, and a held `ipay_` key would
     * replay the 127.50 settlement.
     *
     * #2297: THE MONEY ONLY. The date, method, reference, email, notes and the
     * confirmation tick are not in it: correcting one of those after a lost
     * reply is a retry of the same payment, and a new key there recorded it
     * twice. A retry that ticks the confirmation is still answered with one
     * (the server finishes a copy the first attempt did not send).
     */
    private fun paymentSignature(invoiceId: String, payment: Payment, appliedAmount: Double): String = listOf(
        invoiceId,
        appliedAmount.toString(),
        payment.amount.toString(),
        payment.tip.toString(),
        payment.fee.toString(),
        payment.autoApply.toString(),
        // #988: a changed credit is a different payment, even when every other
        // box, the payment total included, is the same.
        payment.creditToAccountCents.toString(),
    ).joinToString("\u001F") // a separator no typed field can contain

    private fun loadSessionsForKinfolk(kinfolkId: String) {
        if (kinfolkId.isBlank()) return
        _uiState.value = _uiState.value.copy(sessionsLoading = true)
        viewModelScope.launch {
            kinCareRepository.getKinCareSessionsForKinfolk(kinfolkId)
                .onSuccess { sessions ->
                    _uiState.value = _uiState.value.copy(
                        availableSessions = sessions,
                        sessionsLoading   = false,
                    )
                }
                .onFailure { err ->
                    AuntieLog.e("Failed to load sessions for kinfolk $kinfolkId", err)
                    _uiState.value = _uiState.value.copy(
                        sessionsLoading = false,
                        toastMessage    = "Could not load sessions: ${err.message}",
                        toastVisible    = true,
                        toastIsError    = true,
                    )
                }
        }
    }

    fun openEditMode() {
        val current = _uiState.value.invoice?.sessionIds?.toSet() ?: emptySet()
        _uiState.value = _uiState.value.copy(editMode = true, pendingSessionIds = current, linkError = null)
    }

    fun closeEditMode() {
        _uiState.value = _uiState.value.copy(editMode = false, linkError = null)
    }

    fun toggleSessionInPending(sessionId: String) {
        val state = _uiState.value
        val pending = state.pendingSessionIds.toMutableSet()
        if (sessionId in pending) {
            pending.remove(sessionId)
        } else {
            // #1254: a visit another invoice bills cannot be ticked. The chip is
            // already disabled; this keeps the rule true for any other caller.
            val session = state.availableSessions.firstOrNull { it.id == sessionId }
            val invoice = state.invoice
            if (session != null && invoice != null &&
                (linkPickerOnOtherInvoice(session, invoice.id, invoice.sessionIds) ||
                    linkPickerCancelled(session, invoice.sessionIds))
            ) {
                return
            }
            pending.add(sessionId)
        }
        // #2091: a visit a line on this invoice bills stays linked. The chip is
        // disabled; this keeps the rule for any other caller. Edit removes the
        // line, and the server unlinks the visit with it (#1970). Only a STORED
        // link is held: a billed visit the set left out (an old half link) can
        // be ticked and unticked again before Save, as the server allows.
        val invoice = state.invoice
        if (invoice != null && sessionId !in pending && sessionId in invoice.sessionIds &&
            sessionId in linkPickerBilledIds(invoice)
        ) return
        _uiState.value = state.copy(pendingSessionIds = pending, linkError = null)
    }

    fun saveLinks() {
        val invoiceId  = _uiState.value.invoice?.id ?: return
        val newIds     = _uiState.value.pendingSessionIds.toList()

        _uiState.value = _uiState.value.copy(saveLoading = true)
        viewModelScope.launch {
            // ONE callable owns both directions (W2-2 of ADR-0002): the invoice's
            // sessionIds and every touched session's invoiceId change together in
            // one server transaction, or not at all. The added/removed delta the
            // old code computed here is derived server-side against the STORED
            // set, so two concurrent saves cannot both work from the same stale
            // snapshot, and a mid-loop session failure can no longer strand the
            // invoice claiming a session that still points elsewhere.
            val linkResult = invoiceRepository.linkInvoiceSessions(invoiceId, newIds)
            if (linkResult.isFailure) {
                AuntieLog.e("Failed to link sessions for invoice $invoiceId", linkResult.exceptionOrNull())
                _uiState.value = _uiState.value.copy(
                    saveLoading  = false,
                    // Verbatim: the server's refusal names the other invoice.
                    linkError    = linkResult.exceptionOrNull()?.message?.takeIf { it.isNotBlank() }
                        ?: "Save failed.",
                    toastMessage = "Save failed: ${linkResult.exceptionOrNull()?.message}",
                    toastVisible = true,
                    toastIsError = true,
                )
                return@launch
            }

            // #2091: the server's answer, in the web and desktop wording, which
            // says when a linked visit's price was not added to this invoice.
            val savedText = linkResult.getOrNull()?.let { invoiceSessionLinksSavedText(it) } ?: "Visits saved."
            // Refresh invoice to pick up new sessionIds + attribution + persisted state
            invoiceRepository.getInvoiceById(invoiceId)
                .onSuccess { refreshed ->
                    _uiState.value = _uiState.value.copy(
                        invoice      = refreshed,
                        saveLoading  = false,
                        editMode     = false,
                        toastMessage = savedText,
                        toastVisible = true,
                        toastIsError = false,
                    )
                }
                .onFailure {
                    // Save succeeded even if re-fetch failed - dismiss edit mode
                    _uiState.value = _uiState.value.copy(
                        saveLoading  = false,
                        editMode     = false,
                        toastMessage = "$savedText The invoice did not refresh; reopen it to see the change.",
                        toastVisible = true,
                        toastIsError = false,
                    )
                }
        }
    }

    /**
     * Stage 2 tail: generate a receipt for this invoice via the generateReceipt
     * callable. Reloads the invoice on success so any status flip is reflected.
     */
    fun generateReceipt() {
        val invoiceId = _uiState.value.invoice?.id ?: return
        if (_uiState.value.generatingReceipt) return
        _uiState.value = _uiState.value.copy(generatingReceipt = true)
        viewModelScope.launch {
            // #1567: the model carries no receipt stamp, so the "before" is read
            // from the server. Null (the read failed) only matters if the send
            // then goes silent, and then the toast says it cannot tell.
            val before = invoiceRepository.readInvoiceSendMarks(invoiceId)
            invoiceRepository.generateReceipt(invoiceId)
                .onSuccess { result ->
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = repository,
                        actionType       = "GENERATE_RECEIPT",
                        description      = "Generated receipt for invoice ${invoiceNumberOrNoNumber(_uiState.value.invoice?.invoiceNumber)}",
                        targetId         = invoiceId,
                        targetCollection = "invoices",
                    )
                    reloadInvoiceQuietly(invoiceId)
                    // #1511: an app-only send is not the green toast. A missing flag
                    // (an older function) is a channel send, as it always read.
                    val appOnly = result.appOnly == true
                    _uiState.value = _uiState.value.copy(
                        generatingReceipt = false,
                        toastMessage = com.tribetails.auntieos.domain.receiptGeneratedMessage(appOnly),
                        toastVisible = true,
                        toastIsError = appOnly,
                    )
                }
                .onFailure { err ->
                    if (isSilentSendFailure(err)) {
                        val outcome = checkAfterSilence(SendCheckAction.RECEIPT, before, invoiceId)
                        _uiState.value = _uiState.value.copy(
                            generatingReceipt = false,
                            toastMessage = outcome.message,
                            toastVisible = true,
                            toastIsError = outcome.kind != SilenceKind.SENT,
                        )
                        return@onFailure
                    }
                    _uiState.value = _uiState.value.copy(
                        generatingReceipt = false,
                        toastMessage = "Couldn't generate receipt: ${err.message}",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /** Stage 3 / 16.2: render + download the invoice PDF, then hand the URL to the
     *  screen (pdfUrlToOpen) which opens it via an Intent. Fail-loud on error. */
    fun downloadPdf() {
        val invoiceId = _uiState.value.invoice?.id ?: return
        if (_uiState.value.generatingPdf) return
        _uiState.value = _uiState.value.copy(generatingPdf = true)
        viewModelScope.launch {
            invoiceRepository.generateInvoicePdf(invoiceId)
                .onSuccess { url ->
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = repository,
                        actionType       = "DOWNLOAD_INVOICE_PDF",
                        description      = "Downloaded PDF for invoice ${invoiceNumberOrNoNumber(_uiState.value.invoice?.invoiceNumber)}",
                        targetId         = invoiceId,
                        targetCollection = "invoices",
                    )
                    _uiState.value = _uiState.value.copy(
                        generatingPdf = false,
                        pdfUrlToOpen = url,
                        toastMessage = "Opening invoice PDF.",
                        toastVisible = true,
                        toastIsError = false,
                    )
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        generatingPdf = false,
                        toastMessage = "Couldn't make the PDF: ${err.message}",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /** Clears the one-shot PDF URL after the screen has opened it. */
    fun consumePdfUrl() { _uiState.value = _uiState.value.copy(pdfUrlToOpen = null) }

    /** Fail-loud when no app can open the PDF URL (Intent threw on the screen). */
    fun pdfOpenFailed() {
        _uiState.value = _uiState.value.copy(
            toastMessage = "No app available to open the PDF.",
            toastVisible = true,
            toastIsError = true,
        )
    }

    /**
     * Stage 2 tail: send an on-demand payment reminder for this invoice via the
     * sendInvoiceReminder callable. Fail-loud: server preconditions (already-paid,
     * not-found) surface verbatim in the toast.
     */
    /**
     * #1609: open the confirm for a household send and read who it reaches. The
     * send itself waits for [confirmSend].
     */
    fun askSend(action: String) {
        val invoiceId = _uiState.value.invoice?.id ?: return
        _uiState.value = _uiState.value.copy(sendConfirm = action, sendConfirmPreview = null)
        viewModelScope.launch {
            val sentence = invoiceRepository.previewInvoiceNotice(invoiceId, action).fold(
                onSuccess = { com.tribetails.auntieos.domain.noticePreviewSentence(it) },
                onFailure = { "Couldn't check who this reaches: ${it.message ?: "the check failed"}" },
            )
            if (_uiState.value.sendConfirm == action) {
                _uiState.value = _uiState.value.copy(sendConfirmPreview = sentence)
            }
        }
    }

    fun dismissSendConfirm() {
        _uiState.value = _uiState.value.copy(sendConfirm = null, sendConfirmPreview = null)
    }

    /** #1609: the confirm's Send. */
    fun confirmSend() {
        val action = _uiState.value.sendConfirm ?: return
        dismissSendConfirm()
        when (action) {
            "reminder" -> sendReminder()
            "reviewSend" -> reviewAndSendDraft()
        }
    }

    fun sendReminder() {
        val invoiceId = _uiState.value.invoice?.id ?: return
        if (_uiState.value.sendingReminder) return
        _uiState.value = _uiState.value.copy(sendingReminder = true)
        // #1567: the reminder stamp as it stood at the press.
        val before = _uiState.value.invoice?.let { sendMarksOf(it) }
        viewModelScope.launch {
            invoiceRepository.sendInvoiceReminder(invoiceId)
                .onSuccess { outcome ->
                    // #832: only a reminder THIS press sent is audited as sent.
                    if (outcome.sent) {
                        com.tribetails.auntieos.data.admin.AuditLog.fire(
                            scope            = viewModelScope,
                            repository       = repository,
                            actionType       = "SEND_INVOICE_REMINDER",
                            description      = "Sent payment reminder for invoice ${invoiceNumberOrNoNumber(_uiState.value.invoice?.invoiceNumber)}",
                            targetId         = invoiceId,
                            targetCollection = "invoices",
                        )
                    }
                    val current = _uiState.value
                    _uiState.value = current.copy(
                        sendingReminder = false,
                        // COPY of the loaded model with the one server-written
                        // field moved, never a rebuild: every other field on the
                        // invoice stays exactly as the server sent it.
                        // Only a real time moves it: null means no reminder on
                        // record and must never blank a stamp the model holds.
                        // #1507: the app-only flag moves only with a send THIS
                        // press made; a refusal carries the earlier reminder's
                        // time and says nothing about its channels.
                        invoice = current.invoice?.let { inv ->
                            outcome.lastReminderAtMs?.let {
                                inv.copy(
                                    reminderNotifiedAtMs = it,
                                    reminderNotifiedAppOnly = if (outcome.sent) outcome.appOnly else inv.reminderNotifiedAppOnly,
                                )
                            } ?: inv
                        },
                        toastMessage = com.tribetails.auntieos.domain.reminderOutcomeMessage(outcome),
                        toastVisible = true,
                        // A refusal is not a failure, but it must not read as a
                        // success toast either: nothing was sent by this press.
                        // Nor is an app-only send (#1507): the words say no
                        // email or text went out, and the tone agrees with them.
                        toastIsError = !outcome.sent || outcome.appOnly,
                    )
                }
                .onFailure { err ->
                    if (isSilentSendFailure(err)) {
                        val outcome = checkAfterSilence(SendCheckAction.REMINDER, before, invoiceId)
                        _uiState.value = _uiState.value.copy(
                            sendingReminder = false,
                            toastMessage = outcome.message,
                            toastVisible = true,
                            toastIsError = outcome.kind != SilenceKind.SENT,
                        )
                        return@onFailure
                    }
                    _uiState.value = _uiState.value.copy(
                        sendingReminder = false,
                        toastMessage = "Couldn't send reminder: ${err.message}",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /* ------------------------------------------------------- Task 5.1 archive */

    /** Opens the archive/restore confirm. Nothing is sent until it is confirmed. */
    fun promptArchive() {
        val invoice = _uiState.value.invoice
        val owed = invoice?.let { com.tribetails.auntieos.domain.invoiceWriteOffOwedCents(it) }
        _uiState.value = _uiState.value.copy(archivePrompt = true, archiveOwedCents = owed)
    }

    fun dismissArchivePrompt() {
        if (_uiState.value.archiving) return
        _uiState.value = _uiState.value.copy(archivePrompt = false, archiveOwedCents = null)
    }

    /* ------------------------------------------------------- #2090 write-off */

    /** Opens the write-off confirm at [owedCents]. Nothing is sent until it is confirmed. */
    fun promptWriteOff(owedCents: Long) {
        if (owedCents <= 0L) return
        _uiState.value = _uiState.value.copy(
            writeOffPromptCents = owedCents,
            archivePrompt = false,
            archiveOwedCents = null,
        )
    }

    fun dismissWriteOffPrompt() {
        if (_uiState.value.writingOff) return
        _uiState.value = _uiState.value.copy(writeOffPromptCents = null)
    }

    /**
     * Writes off the balance the confirm named. The server refuses a balance
     * that moved since, in a sentence naming the new figure; that sentence is
     * shown and the invoice is re-read, so the next press offers what is owed now.
     */
    fun confirmWriteOff() {
        val invoice = _uiState.value.invoice ?: return
        val cents = _uiState.value.writeOffPromptCents ?: return
        if (_uiState.value.writingOff) return
        _uiState.value = _uiState.value.copy(writingOff = true)
        viewModelScope.launch {
            invoiceRepository.writeOffInvoice(invoice.id, cents)
                .onSuccess { writtenOff ->
                    _uiState.value = _uiState.value.copy(
                        writingOff = false,
                        writeOffPromptCents = null,
                        toastMessage = com.tribetails.auntieos.domain.writeOffNoticeText(
                            if (writtenOff > 0L) writtenOff else cents,
                        ),
                        toastVisible = true,
                        toastIsError = false,
                    )
                    reloadInvoiceQuietly(invoice.id)
                }
                .onFailure { err ->
                    // #2435: a moved balance reopens the confirm at the server's
                    // figure. The stored one can stay above what the payments
                    // leave owing, and offering it again would be refused again.
                    val moved = com.tribetails.auntieos.domain.writeOffRefusedOwedCents(err.message.orEmpty())
                        ?.takeIf { it != cents }
                    _uiState.value = _uiState.value.copy(
                        writingOff = false,
                        writeOffPromptCents = moved,
                        toastMessage = err.message.orEmpty().ifBlank { "Couldn't write off the balance." },
                        toastVisible = true,
                        toastIsError = true,
                    )
                    reloadInvoiceQuietly(invoice.id)
                }
        }
    }

    /**
     * Archives or restores the invoice, depending on which state it is in.
     *
     * #2090: an invoice with money owed is never archived. The prompt already
     * says so when this screen knows it; when the server knows better (the
     * invoice moved since it was read), its refusal turns the prompt into the
     * same explanation with the write-off offered, never an "Archive anyway".
     */
    fun confirmArchive() {
        val invoice = _uiState.value.invoice ?: return
        if (_uiState.value.archiving) return
        val restoring = com.tribetails.auntieos.domain.invoiceIsArchived(invoice)
        // #2195: a quote is archived like a draft, and named as one.
        val quote = if (restoring) {
            com.tribetails.auntieos.domain.quoteIsChangeableOnRestore(invoice)
        } else {
            com.tribetails.auntieos.domain.quoteIsChangeable(invoice)
        }
        _uiState.value = _uiState.value.copy(archiving = true)
        viewModelScope.launch {
            // #2168: (visits an archived draft let go, the restore's sentence
            // about visits it could not take back).
            val outcome: Result<Pair<Int, String>> = if (restoring) {
                invoiceRepository.unarchiveInvoice(invoice.id).map { 0 to it }
            } else {
                invoiceRepository.archiveInvoice(invoice.id).map { it to "" }
            }
            outcome
                .onSuccess { (released, notice) ->
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = repository,
                        actionType       = if (restoring) "UNARCHIVE_INVOICE" else "ARCHIVE_INVOICE",
                        description      = (if (restoring) "Restored invoice " else "Archived invoice ") +
                            invoice.invoiceNumber.ifBlank { "with no number" },
                        targetId         = invoice.id,
                        targetCollection = "invoices",
                    )
                    val message = archiveSuccessMessage(
                        restoring, released, notice, quote,
                        quoteDraft = com.tribetails.auntieos.domain.isQuoteDraft(invoice),
                    )
                    // #2168: visits a restore could not take back stay on screen
                    // until dismissed; every other outcome is a toast.
                    val lasting = restoring && notice.isNotBlank()
                    _uiState.value = _uiState.value.copy(
                        archiving = false,
                        archivePrompt = false,
                        archiveOwedCents = null,
                        restoreNotice = if (lasting) message else null,
                        toastMessage = if (lasting) "" else message,
                        toastVisible = !lasting,
                        toastIsError = false,
                    )
                    // The doc changed, so the panel must re-read it or it would
                    // go on offering Archive on an invoice that is now archived.
                    reloadInvoiceQuietly(invoice.id)
                }
                .onFailure { err ->
                    val message = err.message.orEmpty()
                    val owed = if (restoring) null else archiveRefusedOwedCents(message)
                    if (owed != null) {
                        // Not a failure: the reason, and the write-off offered.
                        _uiState.value = _uiState.value.copy(
                            archiving = false,
                            archivePrompt = true,
                            archiveOwedCents = owed,
                        )
                        reloadInvoiceQuietly(invoice.id)
                    } else {
                        _uiState.value = _uiState.value.copy(
                            archiving = false,
                            archivePrompt = false,
                            archiveOwedCents = null,
                            toastMessage = (if (restoring) "Couldn't restore: " else "Couldn't archive: ") + message,
                            toastVisible = true,
                            toastIsError = true,
                        )
                    }
                }
        }
    }

    /**
     * #1113: "Try again" on the open-payment-links line. Asks the server to
     * expire the Checkout Sessions Stripe refused to expire the first time.
     * Moves no money. The line is read off the invoice, so the invoice is
     * re-read afterwards; a failure that persists is said in the toast as well,
     * because the reason on the line may not have changed.
     */
    fun retryCheckoutClose() {
        val invoice = _uiState.value.invoice ?: return
        if (_uiState.value.retryingCheckout) return
        _uiState.value = _uiState.value.copy(retryingCheckout = true)
        viewModelScope.launch {
            invoiceRepository.retryInvoiceCheckoutClose(invoice.id)
                .onSuccess { result ->
                    reloadInvoiceQuietly(invoice.id)
                    val stillOpen = result.failedCount > 0
                    _uiState.value = _uiState.value.copy(
                        retryingCheckout = false,
                        toastMessage = if (stillOpen) {
                            "The open payment links still could not be closed. The reason is on the line above."
                        } else {
                            "Open payment links closed."
                        },
                        toastVisible = true,
                        toastIsError = stillOpen,
                    )
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        retryingCheckout = false,
                        toastMessage = "Couldn't retry: ${err.message.orEmpty()}",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }
    /**
     * Stage 2 tail: review and send a DRAFT invoice via the postInvoiceEvent callable
     * (status -> "sent"). Reloads the invoice on success so the draft affordance drops.
     */
    fun reviewAndSendDraft() {
        val invoice = _uiState.value.invoice ?: return
        if (_uiState.value.sendingDraft) return
        if (invoice.kinfolkId.isBlank()) {
            _uiState.value = _uiState.value.copy(
                toastMessage = "This invoice has no Kinfolk on record, so it cannot be sent.",
                toastVisible = true,
                toastIsError = true,
            )
            return
        }
        _uiState.value = _uiState.value.copy(sendingDraft = true)
        // #2087: a quote saved unsent goes out through this same send, as a quote.
        val quote = com.tribetails.auntieos.domain.isQuoteDraft(invoice)
        // #1567: the status as it stood at the press.
        val before = sendMarksOf(invoice)
        viewModelScope.launch {
            invoiceRepository.reviewAndSendDraftInvoice(invoice.id, invoice.kinfolkId)
                .onSuccess { sent ->
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = repository,
                        actionType       = "SEND_DRAFT_INVOICE",
                        description      = (if (quote) "Sent quote " else "Reviewed and sent draft invoice ") +
                            invoice.invoiceNumber.ifBlank { "with no number" },
                        targetId         = invoice.id,
                        targetCollection = "invoices",
                    )
                    reloadInvoiceQuietly(invoice.id)
                    // #1511: as for the receipt above.
                    val appOnly = sent.appOnly == true
                    _uiState.value = _uiState.value.copy(
                        sendingDraft = false,
                        toastMessage = if (quote) {
                            com.tribetails.auntieos.domain.quoteSentMessage(appOnly)
                        } else {
                            com.tribetails.auntieos.domain.draftSentMessage(appOnly)
                        },
                        toastVisible = true,
                        toastIsError = appOnly,
                    )
                }
                .onFailure { err ->
                    if (isSilentSendFailure(err)) {
                        val outcome = checkAfterSilence(SendCheckAction.REVIEW_SEND, before, invoice.id)
                        if (outcome.kind == SilenceKind.SENT) reloadInvoiceQuietly(invoice.id)
                        _uiState.value = _uiState.value.copy(
                            sendingDraft = false,
                            toastMessage = outcome.message,
                            toastVisible = true,
                            toastIsError = outcome.kind != SilenceKind.SENT,
                        )
                        return@onFailure
                    }
                    _uiState.value = _uiState.value.copy(
                        sendingDraft = false,
                        toastMessage = (if (quote) "Couldn't send the quote: " else "Couldn't send draft: ") + err.message,
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /**
     * Sends a DECLINED quote back out, revised (issue #448).
     *
     * The operator ruling of 2026-08-18: a decline is a step in a conversation,
     * not a dead end. This clears the household's answer server-side and
     * re-fires the issued-quote notification, so the revised quote is a live
     * question again.
     *
     * FAIL-LOUD AND VERBATIM. The server refuses an accepted quote, one still
     * waiting for an answer, and one whose due date has passed, and each
     * refusal names what to do instead — so the message is shown as written
     * rather than replaced with a generic failure sentence.
     */
    fun resendQuote() {
        val invoice = _uiState.value.invoice ?: return
        if (_uiState.value.resendingQuote) return
        _uiState.value = _uiState.value.copy(resendingQuote = true)
        viewModelScope.launch {
            // #1567: as for the receipt, the resend stamp is read from the server.
            val before = invoiceRepository.readInvoiceSendMarks(invoice.id)
            invoiceRepository.resendQuote(invoice.id)
                .onSuccess { result ->
                    // #1507: null from an older server reads as a channel send.
                    val appOnly = result.appOnly == true
                    com.tribetails.auntieos.data.admin.AuditLog.fire(
                        scope            = viewModelScope,
                        repository       = repository,
                        actionType       = "RESEND_QUOTE",
                        description      = "Revised and resent quote ${invoice.invoiceNumber.ifBlank { "with no number" }}",
                        targetId         = invoice.id,
                        targetCollection = "invoices",
                    )
                    // Quiet reload so the decline banner drops and the quote
                    // reads as waiting on an answer again, which is what it is.
                    reloadInvoiceQuietly(invoice.id)
                    _uiState.value = _uiState.value.copy(
                        resendingQuote = false,
                        toastMessage = com.tribetails.auntieos.domain.quoteResentMessage(appOnly),
                        toastVisible = true,
                        // An app-only send is not a green toast (#1507): nothing
                        // was emailed or texted, and the words say so.
                        toastIsError = appOnly,
                    )
                }
                .onFailure { err ->
                    if (isSilentSendFailure(err)) {
                        val outcome = checkAfterSilence(SendCheckAction.RESEND_QUOTE, before, invoice.id)
                        if (outcome.kind == SilenceKind.SENT) reloadInvoiceQuietly(invoice.id)
                        _uiState.value = _uiState.value.copy(
                            resendingQuote = false,
                            toastMessage = outcome.message,
                            toastVisible = true,
                            toastIsError = outcome.kind != SilenceKind.SENT,
                        )
                        return@onFailure
                    }
                    _uiState.value = _uiState.value.copy(
                        resendingQuote = false,
                        toastMessage = err.message ?: "Couldn't send the quote again.",
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /** #2088: opens the confirm for turning the quote into an invoice ("convert") or withdrawing it ("withdraw"). */
    fun promptQuoteAction(action: String) {
        if (action != "convert" && action != "withdraw") return
        _uiState.value = _uiState.value.copy(quotePrompt = action)
    }

    fun dismissQuotePrompt() {
        if (_uiState.value.changingQuote) return
        _uiState.value = _uiState.value.copy(quotePrompt = null)
    }

    /**
     * #2088: turns the quote into a draft invoice, or withdraws it. One call,
     * one transaction server-side; the refusal (accepted, archived, a line's
     * visit billed elsewhere) is the server's sentence, shown as written.
     */
    fun confirmQuoteAction() {
        val invoice = _uiState.value.invoice ?: return
        val action = _uiState.value.quotePrompt ?: return
        if (_uiState.value.changingQuote) return
        _uiState.value = _uiState.value.copy(changingQuote = true)
        viewModelScope.launch {
            val outcome: Result<String> = if (action == "convert") {
                invoiceRepository.convertQuoteToInvoice(invoice.id)
                    .map { com.tribetails.auntieos.domain.QUOTE_CONVERTED_MESSAGE }
            } else {
                invoiceRepository.withdrawQuote(invoice.id)
                    .map { com.tribetails.auntieos.domain.quoteWithdrawnMessage(it.releasedSessionIds.size) }
            }
            outcome
                .onSuccess { message ->
                    _uiState.value = _uiState.value.copy(
                        changingQuote = false,
                        quotePrompt = null,
                        toastMessage = message,
                        toastVisible = true,
                        toastIsError = false,
                    )
                    reloadInvoiceQuietly(invoice.id)
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        changingQuote = false,
                        quotePrompt = null,
                        toastMessage = (if (action == "convert") "Couldn't turn it into an invoice: " else "Couldn't withdraw it: ") +
                            (err.message ?: "no reason was given."),
                        toastVisible = true,
                        toastIsError = true,
                    )
                }
        }
    }

    /**
     * #1174: opens the invoice editor, offered per the STORED editScope only.
     * A `none` scope opens nothing; the button is not offered for it either.
     */
    fun openInvoiceEdit() {
        val invoice = _uiState.value.invoice ?: return
        val draft = invoiceEditDraftOf(invoice) ?: return
        _uiState.value = _uiState.value.copy(invoiceEdit = draft, invoiceEditError = null)
    }
    /** The form, as the operator has typed it so far. Ignored while a save is in flight. */
    fun updateInvoiceEdit(draft: InvoiceEditDraft) {
        if (_uiState.value.savingInvoiceEdit || _uiState.value.invoiceEdit == null) return
        _uiState.value = _uiState.value.copy(invoiceEdit = draft)
    }
    fun closeInvoiceEdit() {
        if (_uiState.value.savingInvoiceEdit) return
        _uiState.value = _uiState.value.copy(invoiceEdit = null, invoiceEditError = null)
    }
    /**
     * #1174: saves the editor through `updateInvoice`.
     *
     * The patch is built against the invoice the form was opened on and carries
     * only what the form controls and the operator changed
     * ([invoiceEditPatchOf]); nothing is rebuilt from form state and written
     * whole. A refusal stays in the form, verbatim, with every field as typed.
     * On success the invoice and its ledger reload, because a line edit
     * recomputes the balance server-side.
     */
    fun saveInvoiceEdit() {
        val state = _uiState.value
        val invoice = state.invoice ?: return
        val draft = state.invoiceEdit ?: return
        if (state.savingInvoiceEdit) return
        val outcome = invoiceEditPatchOf(invoice, draft)
        val patch = outcome.patch
        if (patch == null) {
            _uiState.value = state.copy(invoiceEditError = outcome.error)
            return
        }
        _uiState.value = state.copy(savingInvoiceEdit = true, invoiceEditError = null)
        viewModelScope.launch {
            invoiceRepository.updateInvoice(invoice.id, patch)
                .onSuccess {
                    // #1871: the saved invoice is read back BEFORE "Invoice
                    // updated." shows, so the toast never sits over the old
                    // quantity and total. A failed re-read keeps the old copy
                    // and says the save landed without calling it updated.
                    val refreshed = invoiceRepository.readInvoiceFromServer(invoice.id)
                    _uiState.value = _uiState.value.copy(
                        invoice = refreshed ?: _uiState.value.invoice,
                        savingInvoiceEdit = false,
                        invoiceEdit = null,
                        invoiceEditError = null,
                        toastMessage = if (refreshed != null) "Invoice updated." else INVOICE_SAVED_FIGURES_PENDING,
                        toastVisible = true,
                        toastIsError = false,
                    )
                    loadPaymentsForInvoice(invoice.id)
                }
                .onFailure { err ->
                    _uiState.value = _uiState.value.copy(
                        savingInvoiceEdit = false,
                        invoiceEditError = "Could not save: ${err.message ?: "Save failed"}",
                    )
                }
        }
    }
    /**
     * #1567: a send got no answer. Re-reads the invoice from the server and
     * says what it shows, never "couldn't send" (domain/InvoiceSendCheck.kt).
     */
    private suspend fun checkAfterSilence(
        action: SendCheckAction,
        before: SendMarks?,
        invoiceId: String,
    ): SilenceOutcome {
        val after = invoiceRepository.readInvoiceSendMarks(invoiceId)
        return sendOutcomeAfterSilence(action, SEND_BUDGET_SECONDS, before, after)
    }
    /**
     * #2297: did the press that failed land after all? `recordPayment` writes
     * its ledger row at `payments/{key}`, and `getInvoiceLedger` lists that row
     * under this invoice with the key as its `paymentId`. The read is put on
     * screen either way, so the operator sees the payments as they stand now.
     */
    private suspend fun checkPaymentLanded(invoiceId: String, key: String): PaymentLanded =
        invoiceRepository.getInvoiceLedger(invoiceId).fold(
            onSuccess = { ledger ->
                _uiState.value = _uiState.value.copy(
                    linkedPayments = ledger.ledgerPayments,
                    clientPayments = ledger.unlinkedKinfolkPayments,
                    ledgerAmountDueCents = ledger.amountDueCents,
                )
                if (ledger.ledgerPayments.any { it.paymentId == key }) PaymentLanded.YES else PaymentLanded.NO
            },
            onFailure = {
                AuntieLog.e("Payment check read failed for invoice $invoiceId", it)
                PaymentLanded.UNKNOWN
            },
        )

    /** Re-fetch the invoice into state without flipping the loading shimmer. */
    /**
     * #2299: the payments and the balance again, after a payment that did not
     * go through. Quiet: the failed payment's own message is on screen, and a
     * second toast about this read would replace it. A failed read leaves what
     * is shown as it was.
     */
    private fun reloadBalanceQuietly(invoiceId: String) {
        viewModelScope.launch {
            invoiceRepository.getInvoiceLedger(invoiceId)
                .onSuccess { ledger ->
                    _uiState.value = _uiState.value.copy(
                        linkedPayments = ledger.ledgerPayments,
                        clientPayments = ledger.unlinkedKinfolkPayments,
                        ledgerAmountDueCents = ledger.amountDueCents,
                    )
                }
                .onFailure { AuntieLog.e("Quiet balance reload failed for invoice $invoiceId", it) }
        }
    }
    private fun reloadInvoiceQuietly(invoiceId: String) {
        viewModelScope.launch {
            invoiceRepository.getInvoiceById(invoiceId)
                .onSuccess { refreshed -> _uiState.value = _uiState.value.copy(invoice = refreshed) }
                .onFailure { AuntieLog.e("Quiet reload failed for invoice $invoiceId", it) }
        }
    }

    fun dismissToast() {
        _uiState.value = _uiState.value.copy(toastVisible = false)
    }

    /** #2168: the operator closed the restore warning. */
    fun dismissRestoreNotice() {
        _uiState.value = _uiState.value.copy(restoreNotice = null)
    }
}

/**
 * True when an invoice's STORED state stamp reads draft (case-insensitive).
 * Pure; unit-tested. Delegates to the shared stamp decode
 * (domain/InvoiceActions.kt) so this and the Den list's own draft facet can
 * never drift apart - and neither re-derives state from the money.
 */
internal fun isDraftInvoice(invoice: Invoice): Boolean =
    invoiceStateOrNull(invoice) == InvoiceState.DRAFT

/*
 * ORPHANED, REPORTED, NOT DELETED.
 *
 * The two filters below were how this screen built its payment lists out of a
 * raw read of the whole root `payments` collection. That path is gone: the
 * server's `getInvoiceLedger` now does both joins, on rows whose units it has
 * resolved, and the equivalent server code is the AUTHORITY.
 *
 * They are left in place because payment code in this repo is reported rather
 * than cleaned up on a call-graph argument, and their tests
 * (`InvoicePaymentsTest`) still pin the behaviour they describe. Nothing in
 * `main` calls them any more. If they are ever wired back up they will hand a
 * `Payment.amount` to a formatter again, which is the defect this change
 * removed — so the answer to "we need this list on another screen" is another
 * callable field, not these.
 */

/**
 * #1254: true when this visit's own back-link names an invoice OTHER than
 * [invoiceId] and the visit is not already in [storedIds], the invoice's saved
 * set. The Link Sessions picker shows such a visit but will not tick it, and
 * the `linkInvoiceSessions` callable refuses it with `session_on_other_invoice`.
 *
 * Blank and whitespace back-links are unclaimed, the rule
 * `listUninvoicedSessions` uses. A visit already in the stored set stays
 * togglable whatever its back-link says, so a half-link can be undone. Same
 * rule as admin web's `onOtherInvoice` in InvoiceLinkVisitsEditor. Pure; tested.
 */
internal fun linkPickerOnOtherInvoice(
    session: KinCareSession,
    invoiceId: String,
    storedIds: Collection<String>,
): Boolean {
    if (session.id in storedIds) return false
    val claimed = session.invoiceId.trim()
    return claimed.isNotEmpty() && claimed != invoiceId
}

/**
 * #2091: the visits a line on [invoice] bills. The picker keeps them ticked and
 * will not untick them, and `linkInvoiceSessions` refuses the unlink with
 * `session_billed_on_line`: unlinking a visit a line still bills would put
 * billed work back on the un-invoiced list. Removing the line in Edit unlinks
 * it (#1970). Same rule as admin web's InvoiceLinkVisitsEditor. Pure; tested.
 */
internal fun linkPickerBilledIds(invoice: Invoice): Set<String> =
    com.tribetails.auntieos.domain.decodeInvoiceLineItems(invoice.lineItems).orEmpty()
        .map { it.sessionId.trim() }
        .filter { it.isNotEmpty() }
        .toSet()
/** #2091: the warning shown while a newly ticked visit waits to be saved. Same words as web and desktop. */
internal const val LINK_ADDS_NO_PRICE_TITLE = "Linking does not change the total"
internal const val LINK_ADDS_NO_PRICE_TEXT =
    "A visit you link here is marked as billed by this invoice and leaves the un-invoiced list, but its " +
        "price is not added. To bill a visit's price, leave it unticked and put it on an invoice from New invoice."
/**
 * The confirmation once the server saved the set, in the web and desktop
 * wording. #2091: a visit linked with no line to bill it (the server's
 * `linkedWithoutLine`) is named as not priced. Pure; tested.
 */
internal fun invoiceSessionLinksSavedText(result: LinkInvoiceSessionsResult): String {
    val a = result.added.size
    val r = result.removed.size
    if (a == 0 && r == 0) return "Linked visits unchanged."
    val parts = buildList {
        if (a > 0) add("$a linked")
        if (r > 0) add("$r unlinked")
    }
    val withoutLine = result.linkedWithoutLine.toSet()
    val unpriced = result.added.count { it in withoutLine }
    val priceNote = when {
        unpriced == 0 -> ""
        unpriced == 1 -> " The linked visit no longer shows as un-invoiced, and its price was not added to this invoice."
        else -> " The $unpriced linked visits no longer show as un-invoiced, and their prices were not added to this invoice."
    }
    return "Visits saved: ${parts.joinToString(", ")}.$priceNote"
}
/**
 * #1609: a CANCELLED visit is work that did not happen, so the picker shows it
 * but will not newly tick it, and `linkInvoiceSessions` refuses it with
 * `session_cancelled`. One already in the stored set stays togglable so it can
 * be unlinked. Same rule as admin web's InvoiceLinkVisitsEditor. Pure; tested.
 */
internal fun linkPickerCancelled(session: KinCareSession, storedIds: Collection<String>): Boolean {
    if (session.id in storedIds) return false
    val s = session.status.trim().uppercase()
    return s == "CANCELLED" || s == "CANCELED"
}
/** Payments confidently linked to an invoice via the populated Payment.invoiceId. Pure; tested. */
internal fun paymentsForInvoice(payments: List<Payment>, invoiceId: String): List<Payment> {
    if (invoiceId.isBlank()) return emptyList()
    return payments.filter { it.invoiceId == invoiceId }
}

/**
 * Best-effort payment grouping for the detail screen's DISCLOSED fallback. A Payment
 * carries a kinfolkId but, for legacy/import rows, may lack a per-invoice
 * [Payment.invoiceId] link. This returns same-kinfolk payments that are NOT already
 * linked to a specific invoice, so the UI can surface them under a visible
 * "matched by client only" warning (never implying they belong to THIS invoice).
 * Pure; tested. The server's `unlinkedKinfolkPayments` is now the authority for
 * this list; see the note above.
 */
internal fun unlinkedPaymentsForKinfolk(payments: List<Payment>, kinfolkId: String): List<Payment> {
    if (kinfolkId.isBlank()) return emptyList()
    return payments.filter { it.kinfolkId == kinfolkId && it.invoiceId.isBlank() }
}

/**
 * Build a Payment prefilled from an invoice for the Record-Payment dialog, stamping
 * invoiceId/invoiceNumber so the per-invoice join populates (spec 17 item 6). Pure; tested.
 * Mirrors the web buildInvoicePayment.
 */
internal fun buildInvoicePayment(
    invoice: Invoice,
    amount: Double,
    paymentMethod: String,
    referenceNumber: String,
    date: String,
    notes: String,
    /** GROSS: what the client tipped, before the processor fee. */
    tip: Double = 0.0,
    /** The processor's cut, off the business's proceeds. Not part of [amount]. */
    fee: Double = 0.0,
    /**
     * THE WHOLE SUM THE CLIENT HANDED OVER, when it is more than the applied
     * amount plus the tip. `0.0` means "exactly those two", the ordinary case.
     */
    paymentTotal: Double = 0.0,
    /**
     * #988: dollars the admin chose to leave as account credit, out of what would
     * otherwise be tip. Included in the transaction when [paymentTotal] is 0.
     */
    creditToAccount: Double = 0.0,
    sendConfirmationEmail: Boolean = false,
): Payment = Payment(
    kinfolkId = invoice.kinfolkId,
    kinfolkName = invoice.kinfolkName,
    // #982: copied off the invoice like the household, as admin web sends
    // `client: invoice.client`. They were left blank, so every row recorded
    // here lost the client name and address the invoice carries.
    client = invoice.client,
    address = invoice.address,
    date = date.trim(),
    paymentMethod = paymentMethod.trim(),
    referenceNumber = referenceNumber.trim(),
    // THE TRANSACTION, not the settlement. The invoice takes [amount], which the
    // caller sends separately as `apply.amount` (#982); this row records what
    // the client actually paid, which is larger whenever there was a tip or
    // money left over.
    amount = if (paymentTotal > 0.0) paymentTotal else amount + tip + creditToAccount,
    tip = tip,
    fee = fee,
    notes = notes.trim(),
    invoiceId = invoice.id,
    invoiceNumber = invoice.invoiceNumber,
    // #988: the credit is the amount she entered; `autoApply` only says there is one.
    autoApply = dollarsToCents(creditToAccount) > 0L,
    creditToAccountCents = dollarsToCents(creditToAccount),
    sendConfirmationEmail = sendConfirmationEmail,
)
/**
 * #2090: the cents the server says are still owed when it refused this archive
 * for that reason, or null for any other failure.
 *
 * READ OFF THE MESSAGE, WITH A REASON. The Android Functions SDK surfaces a
 * callable's `details` payload only through a `FirebaseFunctionsException`, and
 * this repository deliberately flattens every callable to `Result<T>`, so the
 * `details.owedCents` is not reachable here without unwinding that seam for one
 * branch. The server's sentence names the figure ("still has $9.00 owing, so it
 * cannot be archived"). A miss is safe: the operator sees the server's own
 * sentence. A false match cannot move money: it only opens a confirm.
 *
 * Pure, so the phrasing this depends on is pinned by a test rather than by hope.
 */
internal fun archiveRefusedOwedCents(message: String): Long? {
    if (!message.contains("cannot be archived", ignoreCase = true)) return null
    val match = Regex("""still has \$([0-9,]+)\.([0-9]{2}) owing""").find(message) ?: return null
    val dollars = match.groupValues[1].replace(",", "").toLongOrNull() ?: return null
    val cents = match.groupValues[2].toLongOrNull() ?: return null
    return (dollars * 100L + cents).takeIf { it > 0L }
}
/**
 * The toast for a completed archive or restore. #2090: archiving never writes
 * anything off any more, so there is no "forced" wording.
 */
internal fun archiveSuccessMessage(
    restoring: Boolean,
    /** #2168: visits an archived draft put back on the un-invoiced list. */
    released: Int = 0,
    /** #2168: the server's sentence about visits a restored draft could not take back. */
    notice: String = "",
    /** #2195: a quote, which the household stops seeing while archived. */
    quote: Boolean = false,
    /** #2195: a quote saved unsent, which stays hidden from the household after a restore. */
    quoteDraft: Boolean = false,
): String {
    if (restoring) {
        val restored = if (quote) {
            com.tribetails.auntieos.domain.quoteRestoredMessage(quoteDraft)
        } else {
            "Invoice restored to the working list."
        }
        return if (notice.isBlank()) restored else "$restored $notice"
    }
    val base = when {
        quote -> "Quote archived. The household no longer sees it."
        else -> "Invoice archived."
    }
    return when {
        released <= 0 -> base
        released == 1 -> "$base Its visit is back on the un-invoiced list."
        else -> "$base Its $released visits are back on the un-invoiced list."
    }
}
/**
 * WHAT THE SERVER SAYS HAPPENED, in the operator's words. Pure; unit-tested.
 *
 * Never "Payment recorded." alone for a partial. Reporting a payment that
 * covered half an invoice as if the invoice were done is the UI half of the
 * defect this whole change exists to remove: the operator had no way to tell,
 * from the screen, that a balance was still owed.
 *
 * A BLANK `state` GETS ITS OWN SENTENCE, and that branch is where ADR-0001
 * adoption put a ruling the deleted `decodeInvoiceSettlement` used to make in
 * the wire decoder. That decoder answered an unreadable payload with "partial",
 * which meant this function said "$0.00 is still owed" - a settlement figure
 * nobody sent. The generated decoder answers `""` instead, and `""` is not one
 * of the four states the server can send, so the only honest thing to say is
 * that the invoice's new position is unknown. It must not fall through to
 * "paid in full": that is the very claim the 2026-07-25 fix exists to stop the
 * app making on its own.
 */
/** #2516: the opening a key read back from [HeldPaymentKeyStore] belongs to: never the current one. */
private const val RESTORED_PAYMENT_KEY_OPENING = -1

/** #2297: what the check after a failed Record found. */
internal enum class PaymentLanded { NOT_CHECKED, YES, NO, UNKNOWN }

/**
 * #2297: the callable codes that are the server's own refusal. With one of
 * these the server read the request and said no, so nothing was recorded.
 * Every other failure (`INTERNAL`, `UNAVAILABLE`, `DEADLINE_EXCEEDED`, an
 * answer that could not be read, an error with no code) may have landed.
 * The same list as admin web's `paymentMayHaveLanded`.
 */
private val PAYMENT_REFUSAL_CODES = setOf(
    com.google.firebase.functions.FirebaseFunctionsException.Code.INVALID_ARGUMENT,
    com.google.firebase.functions.FirebaseFunctionsException.Code.FAILED_PRECONDITION,
    com.google.firebase.functions.FirebaseFunctionsException.Code.PERMISSION_DENIED,
    com.google.firebase.functions.FirebaseFunctionsException.Code.UNAUTHENTICATED,
    com.google.firebase.functions.FirebaseFunctionsException.Code.NOT_FOUND,
    com.google.firebase.functions.FirebaseFunctionsException.Code.ALREADY_EXISTS,
    com.google.firebase.functions.FirebaseFunctionsException.Code.OUT_OF_RANGE,
    com.google.firebase.functions.FirebaseFunctionsException.Code.RESOURCE_EXHAUSTED,
    com.google.firebase.functions.FirebaseFunctionsException.Code.ABORTED,
)

/**
 * #2297: is the money on the answered row the money this press sent? A replay
 * of an earlier press with other figures differs; a replay of this press's own
 * row (its first answer was lost) matches. The same rule as admin web's
 * `answerIsThisEntry`.
 */
internal fun answerIsThisEntry(
    answer: com.tribetails.auntieos.data.contracts.RecordPaymentResult,
    payment: Payment,
    appliedAmount: Double,
): Boolean =
    answer.amountCents == Math.round(payment.amount * 100) &&
        answer.tipCents == Math.round(payment.tip * 100) &&
        answer.feeCents == Math.round(payment.fee * 100) &&
        answer.appliedCents == Math.round(appliedAmount * 100) &&
        answer.creditedToAccountCents == payment.creditToAccountCents

/** #2297: true when a failed Record may have recorded the payment anyway. */
/** #2516: the server's already-exists for a key whose row another sign-in wrote. */
internal fun paymentKeyInUse(err: Throwable): Boolean =
    (err as? com.google.firebase.functions.FirebaseFunctionsException)?.code ==
        com.google.firebase.functions.FirebaseFunctionsException.Code.ALREADY_EXISTS

internal fun paymentMayHaveLanded(err: Throwable): Boolean {
    val code = (err as? com.google.firebase.functions.FirebaseFunctionsException)?.code ?: return true
    return code !in PAYMENT_REFUSAL_CODES
}

/**
 * #2297: the press that failed did land, and the second ask for its answer
 * failed as well. The payment is on the invoice; only its answer is missing.
 * The same words as admin web and the desktop console.
 */
internal const val PAYMENT_LANDED_NO_ANSWER =
    "The payment was recorded, but this screen did not get its details back. Check the payments below before recording another one."

/**
 * #2297: the answer is a replay of an earlier press made with other figures, or
 * in an earlier opening of the form. Money was recorded once: that earlier
 * press. The same words as admin web and the desktop console.
 */
internal const val PAYMENT_EARLIER_ON_RECORD =
    "An earlier press of Record went through, and that payment is the one on record. The amounts typed after it were not recorded. Check the payments below before recording another one."

/**
 * What the admin is told when Record payment did not come back with an answer
 * the app could use. Pure; unit-tested.
 *
 * A refusal or a failed call recorded nothing, and the server's own sentence
 * says why. #2298: an answer that could not be read is different. The call
 * went through, so the toast must not say the payment was not recorded, and it
 * carries no developer wording.
 */
internal fun recordPaymentFailureToast(err: Throwable): String =
    if (err is com.tribetails.auntieos.data.repository.PaymentAnswerUnreadable) {
        com.tribetails.auntieos.data.repository.PAYMENT_ANSWER_UNREADABLE_MESSAGE
    } else {
        "Couldn't record payment: ${err.message}"
    }
internal fun recordPaymentToast(settlement: MarkInvoicePaidResult): String =
    recordPaymentToast(settlement.state, settlement.amountDueCents, settlement.overpaidCents)

/**
 * #2269: the same sentences, from the `application` of the one `recordPayment`
 * call Record payment now makes. A response with no `application` reads as the
 * blank state: the server did not say where the invoice stands.
 */
internal fun recordPaymentToast(application: RecordPaymentResultApplication?): String =
    recordPaymentToast(application?.state.orEmpty(), application?.amountDueCents ?: 0L, application?.overpaidCents ?: 0L)

private fun recordPaymentToast(state: String, amountDueCents: Long, overpaidCents: Long): String = when (state) {
    "partial" ->
        "Partial payment recorded. ${formatCentsUsd(amountDueCents)} is still owed, and the invoice stays open."
    "overpaid" ->
        "Payment recorded and the invoice is settled. It was overpaid by ${formatCentsUsd(overpaidCents)}, which has not been turned into a credit."
    "" ->
        "Payment recorded. The server did not report where the invoice now stands, so open it to check what is still owed."
    else -> "Payment recorded. The invoice is paid in full."
}

/**
 * #866: what the operator is told about the household's confirmation, appended
 * to [recordPaymentToast].
 *
 * The `recordPayment` step is the only sender of that confirmation for a payment
 * recorded on this screen, so a confirmation she asked for and did not get has
 * to be said out loud. [confirmationSent] is null when that step failed and
 * never answered. Nothing is said when she did not ask, or when it went out.
 *
 * #866 fourth review: the server now says WHY, so the note no longer guesses.
 * [householdNoPortalAccount] is the household having no account to send to;
 * [officeNoticePending] is the office copy not going out because the admin
 * roster could not be read, which has nothing to do with the household.
 * Pure; unit-tested.
 *
 * #1511: [confirmationAppOnly] is the server's word that the confirmation was
 * written to the household's notifications list with every delivery channel
 * off. It is read before the "did not go out" branches, because the record
 * exists and only the email does not.
 */
internal fun recordPaymentConfirmationNote(
    requested: Boolean,
    confirmationSent: Boolean?,
    householdNoPortalAccount: Boolean = false,
    officeNoticePending: Boolean = false,
    confirmationAppOnly: Boolean = false,
): String {
    val household = when {
        !requested || confirmationSent == true -> ""
        confirmationAppOnly -> com.tribetails.auntieos.domain.PAYMENT_CONFIRMATION_APP_ONLY_NOTE
        confirmationSent == null ->
            " The confirmation email did not go out, because the payment ledger row did not save. Let the household know another way."
        householdNoPortalAccount ->
            " The confirmation email did not go out: the household has no portal account."
        else ->
            " The confirmation email did not go out. Let the household know another way."
    }
    val office = if (officeNoticePending) {
        " The office copy of the payment notice did not go out, because the admin roster could not be read. The household copy is not affected."
    } else {
        ""
    }
    return household + office
}
/**
 * #982: what the operator is told about account credit, appended to the toast.
 *
 * The figure is the server's `creditedToAccountCents` from `recordPayment`, and
 * only that: the client never works out a credit of its own. Nothing is said
 * when there was none, or when the ledger step failed and never answered (null).
 * Same sentence as admin web (`InvoiceDetail.tsx`, Mark paid). Pure; unit-tested.
 */
internal fun recordPaymentCreditNote(creditedToAccountCents: Long?): String =
    if (creditedToAccountCents != null && creditedToAccountCents > 0L) {
        " ${formatCentsUsd(creditedToAccountCents)} has been added to the household's " +
            "account credit. It stays there until you apply an amount to an invoice."
    } else {
        ""
    }
/**
 * The audit line for one recorded payment. Says whether the invoice was settled
 * or merely part-paid, so the audit trail cannot claim "paid" about an invoice
 * that is not. Pure; unit-tested.
 *
 * The blank-state branch is the same ruling as [recordPaymentToast]'s, and it
 * matters more here: an audit line is read back months later by someone with no
 * other record of the call, so "settled" written on a response that never said
 * so is a false entry rather than a stale toast.
 */
internal fun recordPaymentAuditDescription(
    amount: Double,
    invoiceLabel: String,
    settlement: MarkInvoicePaidResult,
): String = recordPaymentAuditDescription(amount, invoiceLabel, settlement.state, settlement.amountDueCents)

/** #2269: the same line, from the one `recordPayment` call's `application`. */
internal fun recordPaymentAuditDescription(
    amount: Double,
    invoiceLabel: String,
    application: RecordPaymentResultApplication?,
): String = recordPaymentAuditDescription(
    amount,
    invoiceLabel,
    application?.state.orEmpty(),
    application?.amountDueCents ?: 0L,
)

private fun recordPaymentAuditDescription(
    amount: Double,
    invoiceLabel: String,
    state: String,
    amountDueCents: Long,
): String = when (state) {
    "partial" ->
        "Recorded partial payment of $amount against invoice $invoiceLabel; ${formatCentsUsd(amountDueCents)} still owed"
    "" ->
        "Recorded payment of $amount against invoice $invoiceLabel; the server did not report the resulting balance"
    else -> "Recorded payment of $amount against invoice $invoiceLabel; invoice settled"
}
