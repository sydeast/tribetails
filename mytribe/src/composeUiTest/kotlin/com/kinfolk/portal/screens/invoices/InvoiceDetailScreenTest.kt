@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.invoices

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertIsEnabled
import androidx.compose.ui.test.assertIsNotEnabled
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.portal.HouseholdPayment
import com.kinfolk.portal.portal.Invoice
import com.kinfolk.portal.portal.InvoiceLineItem
import com.kinfolk.portal.portal.InvoiceStatus
import com.kinfolk.portal.portal.PayMethod
import com.kinfolk.portal.portal.PayMethodKind
import com.kinfolk.portal.portal.QuoteDecision
import com.kinfolk.portal.screens.setThemedContent
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

class InvoiceDetailScreenTest {

    private fun openInvoice() = Invoice(
        id = "inv_1731000000000_ab12cd",
        invoiceNumber = "1042",
        kinfolkId = "3",
        kinfolkName = null,
        client = "Buddy (Nora)",
        total = 195.0,
        amountDue = 100.0,
        isPaid = false,
        status = InvoiceStatus.Open,
        date = "Jun 01, 2026",
        dueDate = "Jun 17, 2999", // #1976: never past due, whatever day the suite runs
        discount = null,
        terms = null,
        paymentsHistory = null,
        address = null,
        viewed = true,
        creditAmountCents = null,
        creditTarget = null,
        creditRedeemedAtMs = null,
        originalPaymentIntentId = null,
    )

    private fun androidx.compose.ui.test.ComposeUiTest.assertCreditOffersAccountBalanceOnly(pi: String?) {
        val credit = openInvoice().copy(
            status = InvoiceStatus.Credit,
            creditAmountCents = 2500L,
            originalPaymentIntentId = pi,
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", credit, onBack = {}, onRedeem = {})
        }
        waitForIdle()
        onNodeWithText("Save to Account Balance").assertIsDisplayed()
        onNodeWithText("Return to Original Payment Method").assertDoesNotExist()
        onNodeWithText("Original card not on file. Only Account Balance is available.").assertDoesNotExist()
    }
    // #1338: the server refuses the card target (no-refunds ruling), so the
    // panel offers Account Balance and nothing else, with or without a PI.
    @Test
    fun unspentCreditWithPi_offersNoCardRefund() = runComposeUiTest {
        assertCreditOffersAccountBalanceOnly("pi_123")
    }
    @Test
    fun unspentCreditWithoutPi_offersNoCardRefundAndNoHint() = runComposeUiTest {
        assertCreditOffersAccountBalanceOnly(null)
    }
    // #1848: the title is the invoice's number, or words when it has none. Never the stored id.
    @Test
    fun title_printsTheInvoiceNumber() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Invoice #1042").assertIsDisplayed()
        onNodeWithText("inv_1731000000000_ab12cd", substring = true).assertDoesNotExist()
    }
    @Test
    fun title_saysAnInvoiceHasNoNumber() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice().copy(invoiceNumber = ""), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Invoice with no number").assertIsDisplayed()
        onNodeWithText("inv_1731000000000_ab12cd", substring = true).assertDoesNotExist()
    }
    @Test
    fun title_namesAQuoteAsAQuote() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice().copy(status = InvoiceStatus.Quote, invoiceNumber = "Q-7"), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Quote #Q-7").assertIsDisplayed()
    }
    @Test
    fun status_rendersFriendlyLabelNotEnumName() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), onBack = {})
        }
        waitForIdle()
        // Same mapping as the list chips: Open reads as "Open" (D-2026-12-30-INVOICE-OPEN-LABEL), never "Pending".
        onNodeWithText("Open").assertIsDisplayed()
        onNodeWithText("Pending").assertDoesNotExist()
    }

    @Test
    fun status_pastDuePartPaidReadsPastDueWithBothLines() = runComposeUiTest {
        // #1976 (ruling 2026-12-01): the web portal's words for the same bill.
        val late = openInvoice().copy(dueDate = "2020-01-01", paidCents = 9500L, partiallyPaid = true)
        setThemedContent {
            InvoiceDetailScreen("The Foster", late, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Past due").assertIsDisplayed()
        onNodeWithText("Due Jan 1, 2020, now past due").assertIsDisplayed()
        onNodeWithText("\$95.00 of \$195.00 paid").assertIsDisplayed()
        onNodeWithText("Open").assertDoesNotExist()
    }

    // #2334: each payment on the bill, by what it was paid with, the day and the amount.
    @Test
    fun paymentHistory_listsEachPaymentByMethodDayAndAmount() = runComposeUiTest {
        val paid = openInvoice().copy(
            status = InvoiceStatus.Paid,
            isPaid = true,
            amountDue = 0.0,
            payments = listOf(
                HouseholdPayment("p1", "Klarna", "2026-11-20", 2500L),
                HouseholdPayment("p2", "Online payment", "2026-11-01", 1000L),
                HouseholdPayment("p3", "Account credit", null, 500L),
            ),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", paid, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Payment History").assertExists()
        onNodeWithText("Klarna").assertExists()
        onNodeWithText("Nov 20, 2026").assertExists()
        onNodeWithText("\$25.00").assertExists()
        onNodeWithText("Online payment").assertExists()
        onNodeWithText("Account credit").assertExists()
        onNodeWithText("stripe", substring = true, ignoreCase = true).assertDoesNotExist()
    }

    @Test
    fun paymentHistory_aStoredStripeThatSlippedThroughReadsOnlinePayment() = runComposeUiTest {
        val paid = openInvoice().copy(
            status = InvoiceStatus.Paid,
            payments = listOf(HouseholdPayment("x", "stripe", "2026-11-20", 4000L)),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", paid, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Online payment").assertExists()
        onNodeWithText("stripe", substring = true, ignoreCase = true).assertDoesNotExist()
    }

    // #2334 / #2470: what was paid before the bill was brought over is one
    // more line, "Paid before", with its amount and no day.
    @Test
    fun paymentHistory_broughtOverPaid_showsPaidBeforeWithAmountAndNoDay() = runComposeUiTest {
        val paid = openInvoice().copy(
            status = InvoiceStatus.Paid,
            isPaid = true,
            amountDue = 0.0,
            payments = listOf(
                HouseholdPayment("p1", "Cash", "2026-11-05", 1500L),
                HouseholdPayment("paid-before", "Paid before", null, 2500L),
            ),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", paid, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Payment History").assertExists()
        onNodeWithText("Cash").assertExists()
        onNodeWithText("Nov 05, 2026").assertExists()
        onNodeWithText("Paid before").assertExists()
        onNodeWithText("\$25.00").assertExists()
        onAllNodesWithTag("payment-history-row").assertCountEquals(2)
    }
    @Test
    fun paymentHistory_noPaymentsAndNoLegacyText_drawsNoSection() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Payment History").assertDoesNotExist()
    }

    @Test
    fun lineItems_absent_rendersNoCoverageSection() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), onBack = {})
        }
        waitForIdle()
        onNodeWithText("What this covers").assertDoesNotExist()
    }

    @Test
    fun lineItems_present_rendersCoverageRows() = runComposeUiTest {
        val invoice = openInvoice().copy(
            lineItems = listOf(
                // Days that are not the invoice's own date, which reads the
                // same way now that a line's day is formatted rather than
                // printed raw: two identical labels would make the assertion
                // below ambiguous rather than wrong.
                InvoiceLineItem(
                    sessionId = "s1",
                    label = "Dog Walk",
                    dateIso = "2026-06-03",
                    amountCents = 4500L,
                    qty = null,
                    unitCents = null,
                ),
                InvoiceLineItem(
                    sessionId = "s2",
                    label = "Overnight Stay",
                    dateIso = "2026-06-04",
                    amountCents = 15000L,
                    qty = null,
                    unitCents = null,
                ),
            ),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", invoice, onBack = {})
        }
        waitForIdle()
        onNodeWithText("What this covers").assertIsDisplayed()
        onNodeWithText("Dog Walk").assertIsDisplayed()
        // The DAY, not the stored timestamp (#408).
        onNodeWithText("Jun 03, 2026").assertIsDisplayed()
        onNodeWithText("\$45.00").assertIsDisplayed()
        onNodeWithText("Overnight Stay").assertIsDisplayed()
        onNodeWithText("\$150.00").assertIsDisplayed()
    }

    /** #1974: the walk invoice. Lines $25.00, $9.00 and 2 x $600.00 with $50.00 off; $10.00 off the invoice. */
    private fun discountedInvoice() = openInvoice().copy(
        total = 1174.0,
        amountDue = 1174.0,
        discount = "Thanks for the referral",
        subtotalCents = 118_400L,
        invoiceDiscountCents = 1000L,
        lineItems = listOf(
            InvoiceLineItem("", "Drop in", null, 2500L, 1.0, 2500L, 0L),
            InvoiceLineItem("", "Supplies", null, 900L, 1.0, 900L, 0L),
            InvoiceLineItem("", "Overnight", null, 115_000L, 2.0, 60_000L, 5000L),
        ),
    )

    @Test
    fun discounts_showAsAmountsThatAddUpToTheTotal() = runComposeUiTest {
        setThemedContent { InvoiceDetailScreen("The Foster", discountedInvoice(), onBack = {}) }
        waitForIdle()
        onNodeWithText("includes \$50.00 off").assertExists()
        onNodeWithText("2 x \$600.00").assertExists()
        onNodeWithText("\$1,150.00").assertExists()
        onNodeWithTag(INVOICE_SUBTOTAL_TAG, useUnmergedTree = true).assertExists()
        onNodeWithText("\$1,184.00").assertExists()
        onNodeWithTag(INVOICE_DISCOUNT_TAG, useUnmergedTree = true).assertExists()
        onNodeWithText("(10.00)").assertExists()
        // The note sits under the amount, never as a row of its own with no figure.
        onNodeWithText("Thanks for the referral").assertExists()
        assertEquals(1, onAllNodesWithText("Discount").fetchSemanticsNodes().size)
    }

    @Test
    fun noInvoiceDiscount_showsSubtotalAndNoDiscountRow() = runComposeUiTest {
        val inv = discountedInvoice().copy(invoiceDiscountCents = 0L, discount = null)
        setThemedContent { InvoiceDetailScreen("The Foster", inv, onBack = {}) }
        waitForIdle()
        onNodeWithTag(INVOICE_SUBTOTAL_TAG, useUnmergedTree = true).assertExists()
        onNodeWithTag(INVOICE_DISCOUNT_TAG, useUnmergedTree = true).assertDoesNotExist()
        onNodeWithText("Discount").assertDoesNotExist()
    }

    @Test
    fun olderServer_orNoStoredLines_keepsTheFreeTextDiscountRow() = runComposeUiTest {
        val inv = openInvoice().copy(discount = "10% loyalty")
        setThemedContent { InvoiceDetailScreen("The Foster", inv, onBack = {}) }
        waitForIdle()
        onNodeWithText("10% loyalty").assertExists()
        onNodeWithTag(INVOICE_SUBTOTAL_TAG, useUnmergedTree = true).assertDoesNotExist()
    }
    /**
     * #408: a line drawn from a visit carries that visit's day, as an ISO
     * TIMESTAMP rather than a bare day, because the server reads it live off
     * the visit. The household must see a date, not a machine string.
     */
    @Test
    fun boundLine_rendersTheVisitDayNotTheRawTimestamp() = runComposeUiTest {
        val invoice = openInvoice().copy(
            lineItems = listOf(
                InvoiceLineItem(
                    sessionId = "s1",
                    label = "Dog walk, 2026-07-10",
                    dateIso = "2026-07-10T14:00:00.000Z",
                    amountCents = 2500L,
                    qty = 1.0,
                    unitCents = 2500L,
                ),
            ),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", invoice, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Jul 10, 2026").assertIsDisplayed()
        onNodeWithText("2026-07-10T14:00:00.000Z").assertDoesNotExist()
        // A quantity of one is not shown: it would only repeat the amount.
        onNodeWithText("1 x \$25.00").assertDoesNotExist()
    }
    /**
     * A line billed three times must not read as a bare total. The household is
     * the party least able to check a figure shown with no working.
     */
    @Test
    fun repeatedLine_showsTheWorkingBehindItsAmount() = runComposeUiTest {
        val invoice = openInvoice().copy(
            lineItems = listOf(
                InvoiceLineItem(
                    sessionId = "",
                    label = "Daily visit",
                    dateIso = null,
                    amountCents = 6000L,
                    qty = 3.0,
                    unitCents = 2000L,
                ),
            ),
        )
        setThemedContent {
            InvoiceDetailScreen("The Foster", invoice, onBack = {})
        }
        waitForIdle()
        onNodeWithText("3 x \$20.00").assertIsDisplayed()
        onNodeWithText("\$60.00").assertIsDisplayed()
    }

    @Test
    fun downloadPdf_shownEnabledAndFires() = runComposeUiTest {
        var clicked = false
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), onDownloadPdf = { clicked = true }, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Download PDF").assertIsDisplayed()
        onNodeWithText("Download PDF").assertIsEnabled()
        // The dark "coming soon" stub text is gone now that it is real.
        onNodeWithText("PDF receipts are coming soon.").assertDoesNotExist()
        onNodeWithText("Download PDF").performClick()
        waitForIdle()
        assertTrue(clicked, "Download PDF should fire onDownloadPdf")
    }

    /**
     * PR30: one CTA per configured processor, and a link method (Venmo) states
     * the amount to send because it cannot enforce it — same contract as the
     * web `PayOptions` component's own tests.
     */
    @Test
    fun payOptions_rendersOneCtaPerConfiguredMethod() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(
                    PayMethod(id = "stripe", label = "Pay with Credit Card", kind = PayMethodKind.Checkout, url = null),
                    PayMethod(id = "venmo", label = "Pay with Venmo", kind = PayMethodKind.Link, url = "https://venmo.com/u/auntie"),
                ),
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Pay with Credit Card").assertIsDisplayed()
        onNodeWithText("Pay with Venmo").assertIsDisplayed()
        onNodeWithText("Send \$100.00, then let your Auntie know it’s on its way.").assertIsDisplayed()
    }

    @Test
    fun payOptions_clickingAMethodFiresOnPayMethodWithThatMethod() = runComposeUiTest {
        var clicked: PayMethod? = null
        val venmo = PayMethod(id = "venmo", label = "Pay with Venmo", kind = PayMethodKind.Link, url = "https://venmo.com/u/auntie")
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(
                    PayMethod(id = "stripe", label = "Pay with Credit Card", kind = PayMethodKind.Checkout, url = null),
                    venmo,
                ),
                onPayMethod = { clicked = it },
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Pay with Venmo").performClick()
        waitForIdle()
        assertEquals(venmo, clicked)
    }

    @Test
    fun payOptions_rendersNothingWhenNoMethodsConfigured() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), payMethods = emptyList(), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
    }

    /**
     * ISSUE #409: a method with no link to open.
     *
     * Cash, a check, a bank transfer and Zelle-by-phone have no URL and never
     * will. The operator's own words are the whole method, so the screen draws
     * them under a heading with no button and no tap target: nothing about an
     * instructions method can become a dead link on a bill.
     */
    @Test
    fun payOptions_rendersInstructionsAsTextRatherThanAButton() = runComposeUiTest {
        var clicked: PayMethod? = null
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(
                    PayMethod(
                        id = "zelle",
                        label = "Pay with Zelle",
                        kind = PayMethodKind.Instructions,
                        url = null,
                        instructions = "Zelle to 805-555-0104 and put the invoice number in the note.",
                    ),
                ),
                onPayMethod = { clicked = it },
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Pay with Zelle").assertIsDisplayed()
        onNodeWithText("Zelle to 805-555-0104 and put the invoice number in the note.").assertIsDisplayed()
        // Same caption a link method carries, for the same reason: neither can
        // be handed an amount, so the screen has to say the figure.
        onNodeWithText("Send \$100.00, then let your Auntie know it’s on its way.").assertIsDisplayed()
        // Tapping the heading does nothing. There is no target here to fire.
        onNodeWithText("Pay with Zelle").performClick()
        waitForIdle()
        assertNull(clicked)
    }

    @Test
    fun payOptions_rendersAllThreeKindsTogether() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(
                    PayMethod(id = "stripe", label = "Pay with Credit Card", kind = PayMethodKind.Checkout, url = null),
                    PayMethod(id = "venmo", label = "Pay with Venmo", kind = PayMethodKind.Link, url = "https://venmo.com/u/auntie"),
                    PayMethod(
                        id = "cash",
                        label = "Pay in cash",
                        kind = PayMethodKind.Instructions,
                        url = null,
                        instructions = "Exact change, handed over at pickup.",
                    ),
                ),
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Pay with Credit Card").assertIsDisplayed()
        onNodeWithText("Pay with Venmo").assertIsDisplayed()
        onNodeWithText("Pay in cash").assertIsDisplayed()
        onNodeWithText("Exact change, handed over at pickup.").assertIsDisplayed()
    }
    // ---- Answering a quote (issue #385) ----
    //
    // Before this, a quote decoded as `Open` on this client: the household saw a
    // proposal presented as a pending bill, with a Pay button and no way to say
    // yes or no to it.
    private fun quote(
        decision: QuoteDecision? = null,
        decidedAtMs: Long? = null,
        decidedByUid: String? = null,
        decidedByName: String? = null,
    ) = openInvoice().copy(
        status = InvoiceStatus.Quote,
        quoteDecision = decision,
        quoteDecidedAtMs = decidedAtMs,
        quoteDecidedByUid = decidedByUid,
        quoteDecidedByName = decidedByName,
    )
    @Test
    fun quote_offersBothAnswersAndNoPayButton() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                quote(),
                payMethods = listOf(PayMethod("stripe", "Pay with Credit Card", PayMethodKind.Checkout, null)),
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Accept quote").assertIsDisplayed()
        onNodeWithText("Decline").assertIsDisplayed()
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
    }
    @Test
    fun quote_acceptAndDeclineReportWhichAnswerWasGiven() = runComposeUiTest {
        val answers = mutableListOf<Boolean>()
        setThemedContent {
            InvoiceDetailScreen("The Foster", quote(), onQuoteDecision = { answers.add(it) }, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Accept quote").performClick()
        waitForIdle()
        assertEquals(listOf(true), answers)
    }
    @Test
    fun quote_declineReportsFalse() = runComposeUiTest {
        val answers = mutableListOf<Boolean>()
        setThemedContent {
            InvoiceDetailScreen("The Foster", quote(), onQuoteDecision = { answers.add(it) }, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Decline").performClick()
        waitForIdle()
        assertEquals(listOf(false), answers)
    }
    @Test
    fun quote_bothButtonsGoDeadWhileAnAnswerIsInFlight() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", quote(), decidingQuote = true, onBack = {})
        }
        waitForIdle()
        onNodeWithText("Working…").assertIsNotEnabled()
        onNodeWithText("Decline").assertIsNotEnabled()
    }
    @Test
    fun quote_showsTheServersRefusalRatherThanSwallowingIt() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                quote(),
                quoteError = "This quote is not open for an answer right now. Ask your Auntie about it.",
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("This quote is not open for an answer right now. Ask your Auntie about it.").assertIsDisplayed()
    }
    @Test
    fun quote_alreadyDeclined_saysSoAndOffersNoButtons() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                quote(QuoteDecision.Denied, 1_755_000_000_000L, decidedByUid = "viewer-1"),
                viewerUid = "viewer-1",
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("You declined this quote", substring = true).assertIsDisplayed()
        onNodeWithText("Accept quote").assertDoesNotExist()
        onNodeWithText("Decline").assertDoesNotExist()
    }
    @Test
    fun quote_accepted_isAnOpenInvoiceThatSaysWhoAcceptedIt() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice().copy(
                    quoteDecision = QuoteDecision.Accepted,
                    quoteDecidedAtMs = 1_755_000_000_000L,
                    quoteDecidedByUid = "viewer-1",
                ),
                viewerUid = "viewer-1",
                payMethods = listOf(PayMethod("stripe", "Pay with Credit Card", PayMethodKind.Checkout, null)),
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("You accepted this quote", substring = true).assertIsDisplayed()
        onNodeWithText("Pay with Credit Card").assertIsDisplayed()
    }

    // ---- #1039: a SECONDARY with billing access can answer a quote too
    // (D-2026-09-28-BILLING-ACCESS-PAYS), so "You" is only right when the
    // viewer is the one who answered. ----
    @Test
    fun quote_declinedBySomeoneElseInTheHousehold_namesThemRatherThanSayingYou() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                quote(QuoteDecision.Denied, 1_755_000_000_000L, decidedByUid = "secondary-1", decidedByName = "Sam"),
                viewerUid = "primary-1",
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("Sam declined this quote", substring = true).assertIsDisplayed()
        onNodeWithText("You declined this quote", substring = true).assertDoesNotExist()
    }
    @Test
    fun quote_acceptedWithNoStoredActor_readsNeutralRatherThanGuessingYou() = runComposeUiTest {
        // No actor on the doc the viewer can match or name (for example a
        // quote someone else answered before #1039 stored names).
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice().copy(quoteDecision = QuoteDecision.Accepted, quoteDecidedAtMs = 1_755_000_000_000L),
                viewerUid = "primary-1",
                payMethods = listOf(PayMethod("stripe", "Pay with Credit Card", PayMethodKind.Checkout, null)),
                onBack = {},
            )
        }
        waitForIdle()
        // "Accepted Aug 12" style: the decision and its date, no subject.
        onNodeWithText("Accepted Aug", substring = true).assertIsDisplayed()
        onNodeWithText("accepted this quote", substring = true).assertDoesNotExist()
    }

    // ── #2366: back from Stripe, the bill is checked, never assumed paid ──
    private val card = PayMethod(id = "stripe", label = "Pay with Credit Card", kind = PayMethodKind.Checkout, url = null)
    @Test
    fun checkingPayment_holdsPayBackAndKeepsTheServersStatus() = runComposeUiTest {
        // KinLoading's ring is an infinite transition: drive the clock by hand.
        mainClock.autoAdvance = false
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), payMethods = listOf(card), checkingPayment = true, onBack = {})
        }
        mainClock.advanceTimeBy(16L)
        onNodeWithText("Checking payment…").assertIsDisplayed()
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
        // The status is the server's until the webhook changes it.
        onNodeWithText("Open").assertIsDisplayed()
        onNodeWithText("Paid").assertDoesNotExist()
    }
    @Test
    fun paymentNotSeen_saysSoAndOffersCheckAgainAndPay() = runComposeUiTest {
        var again = 0
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(card),
                paymentNotSeen = true,
                onCheckPaymentAgain = { again++ },
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("This payment has not shown up yet.", substring = true).assertIsDisplayed()
        onNodeWithText("Pay with Credit Card").assertIsDisplayed()
        onNodeWithText("Check again").performClick()
        waitForIdle()
        assertEquals(1, again)
    }
    @Test
    fun withNoCheck_payIsOfferedAndNothingIsSaidAboutAPayment() = runComposeUiTest {
        setThemedContent {
            InvoiceDetailScreen("The Foster", openInvoice(), payMethods = listOf(card), onBack = {})
        }
        waitForIdle()
        onNodeWithText("Pay with Credit Card").assertIsDisplayed()
        onNodeWithText("Checking payment…").assertDoesNotExist()
        onNodeWithText("This payment has not shown up yet.", substring = true).assertDoesNotExist()
    }
    @Test
    fun aPaidInvoice_showsNoCheckEvenIfOneWasRunning() = runComposeUiTest {
        mainClock.autoAdvance = false
        val paid = openInvoice().copy(status = InvoiceStatus.Paid, isPaid = true, amountDue = 0.0)
        setThemedContent {
            InvoiceDetailScreen("The Foster", paid, payMethods = listOf(card), checkingPayment = true, onBack = {})
        }
        mainClock.advanceTimeBy(16L)
        onNodeWithText("Checking payment…").assertDoesNotExist()
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
    }
    // ── #2402: the check ran out and no read got through ──
    @Test
    fun paymentNotChecked_saysSoOffersCheckAgainAndHoldsPayBack() = runComposeUiTest {
        var again = 0
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(card),
                paymentNotChecked = true,
                onCheckPaymentAgain = { again++ },
                onBack = {},
            )
        }
        waitForIdle()
        onNodeWithText("We could not check this payment. Check again in a minute.").assertIsDisplayed()
        // Nothing read since the return says the bill is still owed, so Pay is not offered.
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
        // Not the line that claims a read.
        onNodeWithText("This payment has not shown up yet.", substring = true).assertDoesNotExist()
        // The invoice itself is still on screen, with the server's status.
        onNodeWithText("Open").assertIsDisplayed()
        onNodeWithText("Paid").assertDoesNotExist()
        onNodeWithText("Check again").performClick()
        waitForIdle()
        assertEquals(1, again)
    }
    @Test
    fun checkingWinsOverACheckThatReadNothing() = runComposeUiTest {
        mainClock.autoAdvance = false
        setThemedContent {
            InvoiceDetailScreen(
                "The Foster",
                openInvoice(),
                payMethods = listOf(card),
                checkingPayment = true,
                paymentNotChecked = true,
                onBack = {},
            )
        }
        mainClock.advanceTimeBy(16L)
        onNodeWithText("Checking payment…").assertIsDisplayed()
        onNodeWithText("We could not check this payment.", substring = true).assertDoesNotExist()
        onNodeWithText("Pay with Credit Card").assertDoesNotExist()
    }
    @Test
    fun aPaidInvoice_saysNothingAboutACheckThatReadNothing() = runComposeUiTest {
        val paid = openInvoice().copy(status = InvoiceStatus.Paid, isPaid = true, amountDue = 0.0)
        setThemedContent {
            InvoiceDetailScreen("The Foster", paid, payMethods = listOf(card), paymentNotChecked = true, onBack = {})
        }
        waitForIdle()
        onNodeWithText("We could not check this payment.", substring = true).assertDoesNotExist()
        onNodeWithText("Check again").assertDoesNotExist()
    }
}
