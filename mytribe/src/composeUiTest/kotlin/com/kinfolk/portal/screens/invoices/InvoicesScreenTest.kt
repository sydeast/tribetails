@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.invoices

import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.screens.setThemedContent
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test

class InvoicesScreenTest {

    private fun emptyStub(fake: FakeFunctionsClient) {
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
    }

    @Test
    fun empty_rendersBothEmptyMessages() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        emptyStub(fake)
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("No open invoices").assertIsDisplayed()
        onNodeWithText("No paid invoices yet").assertIsDisplayed()
    }

    @Test
    fun openAndPaid_rendersBothCards() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "inv_1731000000000_ab12cd")
                    put("invoiceNumber", "1001")
                    put("kinfolkId", "3")
                    put("amountDue", 120.0)
                    put("total", 120.0)
                    put("isPaid", false)
                    put("status", "open")
                    put("client", "Buddy (Nora)")
                    put("dueDate", "Sep 17, 2999") // #1976: not past due, so the chip reads PENDING
                })
            })
            put("paid", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1000")
                    put("invoiceNumber", JsonNull)
                    put("kinfolkId", "3")
                    put("amountDue", 0.0)
                    put("total", 250.0)
                    put("isPaid", true)
                    put("status", "paid")
                    put("client", "Buddy (Nora)")
                    put("date", "Aug 11, 2025")
                })
            })
            put("credits", buildJsonArray {})
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Invoice #1001").assertIsDisplayed()
        // #1848: the stored id is on no row. The paid row has no number.
        onNodeWithText("Invoice with no number").assertIsDisplayed()
        onNodeWithText("inv_1731000000000_ab12cd", substring = true).assertDoesNotExist()
        onNodeWithText("Invoice #1000").assertDoesNotExist()
        onNodeWithText("PENDING").assertIsDisplayed()
        onNodeWithText("PAID").assertIsDisplayed()
        onNodeWithText("Pay \$120.00").assertIsDisplayed()
    }

    @Test
    fun creditsBucket_showsRedeemButtons() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "credit-1")
                    put("kinfolkId", "3")
                    put("amountDue", -25.0)
                    put("total", -25.0)
                    put("status", "credit")
                    put("creditAmountCents", 2500L)
                    put("client", "Buddy (Nora)")
                    put("originalPaymentIntentId", "pi_xyz")
                })
            })
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Credits").assertIsDisplayed()
        onNodeWithText("Save to Account Balance").assertIsDisplayed()
        // #1338: the server refuses card refunds (no-refunds ruling), so the
        // button is never offered, even when a payment intent is on file.
        onNodeWithText("Return to Original Payment Method").assertDoesNotExist()
    }

    @Test
    fun creditWithoutOriginalPi_offersOnlyAccountBalance() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "credit-no-pi")
                    put("kinfolkId", "3")
                    put("amountDue", -10.0)
                    put("status", "credit")
                    put("creditAmountCents", 1000L)
                    put("client", "Old Visit")
                })
            })
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Save to Account Balance").assertIsDisplayed()
        onNodeWithText("Return to Original Payment Method").assertDoesNotExist()
        onNodeWithText("Original card not on file. Only Account Balance is available.").assertDoesNotExist()
    }

    @Test
    fun accountBalance_rendersWhenPositive() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 1500L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Account Balance").assertIsDisplayed()
        onNodeWithText("\$15.00").assertIsDisplayed()
    }

    // #1872: credit is never spent automatically, so the balance card says who
    // applies it and makes no promise about the next invoice.
    @Test
    fun accountBalance_saysTheAuntieAppliesIt_notThatItComesOffByItself() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 1500L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("What you can spend. Your Auntie applies it to an invoice for you.").assertIsDisplayed()
        onNodeWithText("What you can spend. It comes off your next invoice.").assertDoesNotExist()
    }

    // #1872: after the admin applies $25.00 of a $120.00 balance to a $100.00
    // invoice, one payload comes back. The balance and the amount asked for
    // both read from it and agree.
    @Test
    fun afterAnAdminAppliesCredit_theBalanceAndTheInvoiceAgree() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 9500L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1026")
                    put("kinfolkId", "3")
                    put("amountDue", 75.0)
                    put("total", 100.0)
                    put("paidCents", 2500L)
                    put("partiallyPaid", true)
                    put("isPaid", false)
                    put("status", "open")
                    put("client", "Buddy (Nora)")
                    put("dueDate", "Nov 19, 2026")
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("\$95.00").assertIsDisplayed()
        onNodeWithText("Pay \$75.00").assertIsDisplayed()
        onNodeWithText("Pay \$100.00").assertDoesNotExist()
    }

    @Test
    fun redeemedCredit_showsTargetLabel() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 5000L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "credit-done")
                    put("kinfolkId", "3")
                    put("amountDue", -50.0)
                    put("status", "credit")
                    put("creditAmountCents", 5000L)
                    put("creditTarget", "accountBalance")
                    put("creditRedeemedAtMs", 1_700_000_000_000L)
                    put("client", "Buddy")
                })
            })
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Saved to Account Balance").assertIsDisplayed()
        // This server does not say what is left, so the card does not either (#2922).
        onNodeWithText("It was saved to your account balance.").assertIsDisplayed()
        onNodeWithText("REDEEMED").assertIsDisplayed()
    }

    @Test
    fun openInvoiceCardClick_firesOnOpenInvoice() = runComposeUiTest {
        // Detail selection is lifted into nav: tapping a card emits the id and
        // the host routes to InvoiceDetailRoute (detail render covered in
        // InvoiceDetailScreenTest).
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "inv_1731000000000_ab12cd")
                    put("invoiceNumber", "1001")
                    put("kinfolkId", "3")
                    put("amountDue", 120.0)
                    put("total", 120.0)
                    put("isPaid", false)
                    put("status", "open")
                    put("client", "Buddy (Nora)")
                    put("dueDate", "Sep 17, 2025")
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        var opened: String? = null
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake), onOpenInvoice = { opened = it })
        }
        waitForIdle()
        onNodeWithText("Invoice #1001").performClick()
        waitForIdle()
        // #1848: the row prints the number; the tap still carries the id.
        kotlin.test.assertEquals("inv_1731000000000_ab12cd", opened)
    }

    @Test
    fun error_rendersErrorState() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyInvoices", IllegalStateException("permission-denied"))
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Couldn't load invoices").assertIsDisplayed()
    }

    // ---- #1039: a SECONDARY with billing access can answer a quote too, so
    // the row can no longer assume the viewer is the one who did. ----
    private fun quoteStub(fake: FakeFunctionsClient, decidedByUid: String?, decidedByName: String?) {
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "q1")
                    put("kinfolkId", "3")
                    put("amountDue", 240.0)
                    put("total", 240.0)
                    put("isPaid", false)
                    put("status", "quote")
                    put("client", "Buddy (Nora)")
                    put("quoteDecision", "denied")
                    decidedByUid?.let { put("quoteDecidedByUid", it) }
                    decidedByName?.let { put("quoteDecidedByName", it) }
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
    }

    @Test
    fun declinedQuote_viewerWasTheActor_rowSaysYou() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        quoteStub(fake, decidedByUid = "u1", decidedByName = "Sam")
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake), viewerUid = "u1")
        }
        waitForIdle()
        onNodeWithText("You declined this").assertIsDisplayed()
    }

    @Test
    fun declinedQuote_householdMateWasTheActor_rowNamesThem() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        quoteStub(fake, decidedByUid = "u2", decidedByName = "Sam")
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake), viewerUid = "u1")
        }
        waitForIdle()
        onNodeWithText("Sam declined this").assertIsDisplayed()
    }

    @Test
    fun declinedQuote_noStoredActor_rowIsNeutralRatherThanGuessingYou() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        quoteStub(fake, decidedByUid = null, decidedByName = null)
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake), viewerUid = "u1")
        }
        waitForIdle()
        onNodeWithText("Declined").assertIsDisplayed()
    }

    // #1848: the CREDITS panel names the invoice by its number, or in words.
    @Test
    fun creditRows_printTheNumberOrSayThereIsNone() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "inv_1731000000000_ab12cd")
                    put("invoiceNumber", "1042")
                    put("kinfolkId", "3")
                    put("amountDue", -20.0)
                    put("total", 0.0)
                    put("isPaid", false)
                    put("status", "credit")
                    put("client", "Buddy (Nora)")
                    put("creditAmountCents", 2000L)
                })
                add(buildJsonObject {
                    put("id", "inv_1731000000001_ef34gh")
                    put("invoiceNumber", JsonNull)
                    put("kinfolkId", "3")
                    put("amountDue", -10.0)
                    put("total", 0.0)
                    put("isPaid", false)
                    put("status", "credit")
                    put("client", "Buddy (Nora)")
                    put("creditAmountCents", 1000L)
                })
            })
        })
        setThemedContent {
            InvoicesScreen("The Foster", "3", PortalApi(fake))
        }
        waitForIdle()
        onNodeWithText("Credit \u2022 Invoice #1042").assertExists()
        onNodeWithText("Credit \u2022 Invoice with no number").assertExists()
        onNodeWithText("inv_1731", substring = true).assertDoesNotExist()
    }
}
