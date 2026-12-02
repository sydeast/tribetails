package com.tribetails.auntieos.web.screens.invoices

import androidx.compose.ui.test.ComposeUiTest
import androidx.compose.ui.test.ExperimentalTestApi
import androidx.compose.ui.test.SemanticsNodeInteractionsProvider
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runDesktopComposeUiTest
import com.tribetails.auntieos.web.data.Invoice
import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import com.tribetails.auntieos.web.data.decodeRetryCheckoutFailedCount
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.ThemeMode
import kotlinx.serialization.json.Json
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlin.test.AfterTest
import kotlin.test.BeforeTest
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertNull
import kotlin.test.assertTrue

/**
 * #2380: the desktop invoice detail says whether the open Stripe payment links
 * were closed, as admin web and Android do: "Open payment links closed (N)", or
 * "Could not close an open payment link: <Stripe's reason>" with Try again,
 * which calls `retryInvoiceCheckoutClose`. Same vectors as web's
 * `invoiceCheckoutClosure` tests.
 */
@OptIn(ExperimentalTestApi::class)
class InvoiceCheckoutClosureTest {

    @BeforeTest fun setUp() = JvmFirestoreFixtures.clear()
    @AfterTest fun tearDown() = JvmFirestoreFixtures.clear()

    private fun json(s: String): JsonElement = Json.parseToJsonElement(s)

    private fun paid(sweep: String?, closed: String? = null) = Invoice(
        _id = "inv1",
        kinfolkId = "k1",
        kinfolkName = "Wanda Thorne",
        invoiceNumber = "1029",
        status = "paid",
        total = 45.0,
        amountDue = 0.0,
        checkoutSweep = sweep?.let(::json),
        closedCheckoutSessionIds = closed?.let(::json),
    )

    private val refused = """{"expiredIds":[],"failed":[{"sessionId":"cs_1","reason":"No such checkout session."}]}"""

    // ── the reader ─────────────────────────────────────────────────────────

    @Test
    fun noSweepOrAnEmptyOneSaysNothing() {
        assertNull(invoiceCheckoutClosureOrNull(paid(null)))
        assertNull(invoiceCheckoutClosureOrNull(paid("""{"expiredIds":[],"failed":[]}""")))
        assertNull(invoiceCheckoutClosureOrNull(paid("\"odd\"")))
    }

    @Test
    fun closedLinksAreCountedAndOddEntriesSkipped() {
        val c = invoiceCheckoutClosureOrNull(paid("""{"expiredIds":["cs_1","cs_2","",3]}"""))!!
        assertEquals("Open payment links closed (2)", checkoutClosureLine(c))
    }

    @Test
    fun aRefusedLinkCarriesStripesReasonAndAStaleOneIsDropped() {
        val c = invoiceCheckoutClosureOrNull(paid(refused))!!
        assertEquals("Could not close an open payment link: No such checkout session.", checkoutClosureLine(c))
        assertNull(invoiceCheckoutClosureOrNull(paid(refused, closed = """["cs_1"]""")))
        val two = invoiceCheckoutClosureOrNull(
            paid("""{"failed":[{"sessionId":"cs_1","reason":"  "},{"sessionId":"cs_2","reason":"x"}]}"""),
        )!!
        assertEquals("Could not close 2 open payment links: Stripe refused the request.", checkoutClosureLine(two))
    }

    @Test
    fun theRetryAnswerIsReadForItsFailedCount() {
        assertEquals(1, decodeRetryCheckoutFailedCount("""{"ok":true,"invoiceId":"inv1","closedCount":0,"failedCount":1}"""))
        assertEquals(0, decodeRetryCheckoutFailedCount("not json"))
    }

    // ── the screen ─────────────────────────────────────────────────────────

    private fun SemanticsNodeInteractionsProvider.shown(text: String): Boolean =
        onAllNodesWithText(text, useUnmergedTree = true).fetchSemanticsNodes().isNotEmpty()

    private fun render(invoice: Invoice, check: ComposeUiTest.() -> Unit) = runDesktopComposeUiTest {
        JvmFirestoreFixtures.invoices = listOf(invoice)
        JvmFirestoreFixtures.sessionsForKinfolk = emptyList()
        setContent {
            AuntieAppTheme(themeMode = ThemeMode.DARK) {
                InvoiceDetailScreen(invoiceId = "inv1")
            }
        }
        waitUntil(timeoutMillis = 10_000) { shown("Download PDF") }
        check()
    }

    @Test
    fun theDetailSaysTheLinksWereClosed() = render(paid("""{"expiredIds":["cs_1"]}""")) {
        assertTrue(shown("Open payment links closed (1)"))
        assertEquals(0, onAllNodesWithTag(CHECKOUT_RETRY_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun anInvoiceWithNoOpenLinkShowsNoLine() = render(paid(null)) {
        assertEquals(0, onAllNodesWithTag(CHECKOUT_CLOSURE_TAG, useUnmergedTree = true).fetchSemanticsNodes().size)
    }

    @Test
    fun tryAgainCallsTheServerAndSaysWhatCameBack() {
        JvmFirestoreFixtures.callableResponses = mapOf(
            "retryInvoiceCheckoutClose" to """{"ok":true,"invoiceId":"inv1","closedCount":0,"failedCount":1}""",
        )
        render(paid(refused)) {
            assertTrue(shown("Could not close an open payment link: No such checkout session."))
            onNodeWithTag(CHECKOUT_RETRY_TAG, useUnmergedTree = true).performClick()
            waitUntil(timeoutMillis = 10_000) { shown(checkoutRetryNotice(1)) }
            val sent = JvmFirestoreFixtures.callablePayloads.single { it.first == "retryInvoiceCheckoutClose" }
            assertEquals("inv1", Json.parseToJsonElement(sent.second).jsonObject["invoiceId"]!!.jsonPrimitive.content)
        }
    }
}
