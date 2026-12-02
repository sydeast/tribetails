package com.kinfolk.portal.portal

import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.screens.invoices.payMethodsFor
import kotlinx.coroutines.test.runTest
import kotlinx.serialization.json.JsonElement
import kotlinx.serialization.json.JsonNull
import kotlinx.serialization.json.JsonPrimitive
import kotlinx.serialization.json.add
import kotlinx.serialization.json.booleanOrNull
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.jsonObject
import kotlinx.serialization.json.jsonPrimitive
import kotlinx.serialization.json.put
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertFailsWith
import kotlin.test.assertNotNull
import kotlin.test.assertNull
import kotlin.test.assertTrue

class PortalApiTest {

    @Test
    fun `getMyHome decodes the basic shape`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "demo-family-001")
            put("displayName", "The Foster")
        })
        val api = PortalApi(fake)
        val res = api.getMyHome("demo-family-001")
        assertEquals("demo-family-001", res.kinfolkId)
        assertEquals("The Foster", res.displayName)
        assertEquals(1, fake.calls.size)
        assertEquals("getMyHome", fake.calls[0].first)
    }

    @Test
    fun `getMyHome decodes billingAccess, and reads a missing field as true`() = runTest {
        // #1005. Absent is an older server that gated nothing: a household
        // with access must not lose its bills to a deploy window.
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "demo-family-001")
            put("displayName", "The Foster")
            put("billingAccess", false)
        })
        assertEquals(false, PortalApi(fake).getMyHome("demo-family-001").billingAccess)

        val old = FakeFunctionsClient()
        old.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "demo-family-001")
            put("displayName", "The Foster")
        })
        assertEquals(true, PortalApi(old).getMyHome("demo-family-001").billingAccess)
    }

    @Test
    fun `getMyHome throws when displayName is missing`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject { put("kinfolkId", "x") })
        val api = PortalApi(fake)
        assertFailsWith<IllegalStateException> { api.getMyHome("x") }
    }

    @Test
    fun `getMyHome decodes payMethods, resolved never raw handles`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "demo-family-001")
            put("displayName", "The Foster")
            put("payMethods", buildJsonArray {
                add(buildJsonObject {
                    put("id", "stripe")
                    put("label", "Pay with Credit Card")
                    put("kind", "checkout")
                    put("url", JsonNull)
                })
                add(buildJsonObject {
                    put("id", "venmo")
                    put("label", "Pay with Venmo")
                    put("kind", "link")
                    put("url", "https://venmo.com/u/auntie")
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyHome("demo-family-001")
        assertEquals(2, res.payMethods.size)
        assertEquals(PayMethodKind.Checkout, res.payMethods[0].kind)
        assertNull(res.payMethods[0].url)
        assertEquals(
            PayMethod(id = "venmo", label = "Pay with Venmo", kind = PayMethodKind.Link, url = "https://venmo.com/u/auntie"),
            res.payMethods[1],
        )
    }

    @Test
    fun `getMyHome defaults payMethods to empty when the server omits it`() = runTest {
        // An old server ahead of a client rollback, or a deploy in progress —
        // not a decode failure, just no methods; callers (InvoicesController)
        // fall back to Stripe alone.
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "x")
            put("displayName", "The Foster")
        })
        val api = PortalApi(fake)
        assertEquals(emptyList(), api.getMyHome("x").payMethods)
    }

    @Test
    fun `getMyHome drops a payMethods entry with an unrecognized kind rather than throwing`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "x")
            put("displayName", "The Foster")
            put("payMethods", buildJsonArray {
                add(buildJsonObject {
                    put("id", "zelle")
                    put("label", "Pay with Zelle")
                    put("kind", "not-a-kind-this-client-knows-yet")
                })
                add(buildJsonObject {
                    put("id", "stripe")
                    put("label", "Pay with Credit Card")
                    put("kind", "checkout")
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyHome("x")
        assertEquals(1, res.payMethods.size)
        assertEquals("stripe", res.payMethods[0].id)
    }

    @Test
    fun `getMyInvoices splits open paid credits and exposes account balance`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 250L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1001")
                    put("kinfolkId", "3")
                    put("total", 315.0)
                    put("amountDue", 100.0)
                    put("isPaid", false)
                    put("status", "open")
                })
            })
            put("paid", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1000")
                    put("kinfolkId", "3")
                    put("total", 250.0)
                    put("amountDue", 0.0)
                    put("isPaid", true)
                    put("status", "paid")
                })
            })
            put("credits", buildJsonArray {
                add(buildJsonObject {
                    put("id", "credit-1")
                    put("kinfolkId", "3")
                    put("total", -25.0)
                    put("amountDue", -25.0)
                    put("status", "credit")
                    put("creditAmountCents", 2500L)
                    put("originalPaymentIntentId", "pi_xyz")
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyInvoices("3")
        assertEquals(1, res.open.size)
        assertEquals(1, res.paid.size)
        assertEquals(1, res.credits.size)
        assertEquals(250L, res.accountBalanceCents)
        assertEquals(InvoiceStatus.Open, res.open[0].status)
        assertEquals(InvoiceStatus.Credit, res.credits[0].status)
        assertEquals(2500L, res.credits[0].creditAmountCents)
        assertEquals("pi_xyz", res.credits[0].originalPaymentIntentId)
        assertTrue(res.paid[0].isPaid)
    }

    @Test
    fun `getMyInvoices keeps every invoice whatever shape the legacy viewed flag has`() = runTest {
        // #1180: `viewed` is the old system's flag. The server sends a boolean, but a
        // wrong-typed value must never drop the invoice from the list.
        fun inv(id: String, viewed: JsonElement?) = buildJsonObject {
            put("id", id)
            put("kinfolkId", "3")
            put("total", 10.0)
            put("amountDue", 10.0)
            put("status", "open")
            if (viewed != null) put("viewed", viewed)
        }
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(inv("bool-true", JsonPrimitive(true)))
                add(inv("bool-false", JsonPrimitive(false)))
                add(inv("text-yes", JsonPrimitive("Yes")))
                add(inv("explicit-null", JsonNull))
                add(inv("absent", null))
                add(inv("object", buildJsonObject { put("v", true) }))
                add(inv("array", buildJsonArray { add(true) }))
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        val res = PortalApi(fake).getMyInvoices("3")
        assertEquals(
            listOf("bool-true", "bool-false", "text-yes", "explicit-null", "absent", "object", "array"),
            res.open.map { it.id },
        )
        assertEquals(listOf(true, false, false, false, false, false, false), res.open.map { it.viewed })
    }
    @Test
    fun `redeemCredit forwards target and decodes refund result`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("redeemCredit", buildJsonObject {
            put("ok", true)
            put("redeemedAmountCents", 5000L)
            put("target", "originalPaymentMethod")
            put("refundId", "re_abc")
        })
        val api = PortalApi(fake)
        val res = api.redeemCredit("inv-c", kinfolkId = "3", target = CreditTarget.OriginalPaymentMethod)
        assertEquals(true, res.ok)
        assertEquals(5000L, res.redeemedAmountCents)
        assertEquals(CreditTarget.OriginalPaymentMethod, res.target)
        assertEquals("re_abc", res.refundId)
    }

    @Test
    fun `redeemCredit accountBalance returns updated balance`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("redeemCredit", buildJsonObject {
            put("ok", true)
            put("redeemedAmountCents", 2500L)
            put("target", "accountBalance")
            put("newAccountBalanceCents", 7500L)
        })
        val api = PortalApi(fake)
        val res = api.redeemCredit("inv-c", target = CreditTarget.AccountBalance)
        assertEquals(CreditTarget.AccountBalance, res.target)
        assertEquals(7500L, res.newAccountBalanceCents)
    }

    @Test
    fun `getMyKin maps active and noLongerWithUs`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKin", buildJsonObject {
            put("kin", buildJsonArray {
                add(buildJsonObject {
                    put("id", "k1")
                    put("name", "Buddy")
                    put("status", "active")
                    put("ageYears", 5.0)
                })
                add(buildJsonObject {
                    put("id", "k2")
                    put("name", "Mr Biggles")
                    put("status", "noLongerWithUs")
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyKin()
        assertEquals(2, res.kin.size)
        assertEquals(KinStatus.Active, res.kin[0].status)
        assertEquals(KinStatus.NoLongerWithUs, res.kin[1].status)
        assertEquals(5.0, res.kin[0].ageYears)
    }

    @Test
    fun `getMyBookings extracts liveVisit when present`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyBookings", buildJsonObject {
            put("liveVisit", buildJsonObject {
                put("id", "b1")
                put("kinfolkId", "3")
                put("status", "active")
                put("title", "Walk")
                put("startTimeMs", 1000L)
                put("visitProgress", "active")
            })
            put("upcoming", buildJsonArray {
                add(buildJsonObject {
                    put("id", "b2")
                    put("status", "confirmed")
                })
            })
            put("recent", buildJsonArray {})
            put("envelopes", buildJsonArray {
                add(buildJsonObject {
                    put("batchId", "batch-1")
                    put("envelopeStatus", "partiallyConfirmed")
                    put("pattern", "weekly")
                    put("serviceName", "Drop-in Visit")
                    put("visitCount", 2L)
                    put("confirmedCount", 1L)
                    put("completedCount", 0L)
                    put("kinCares", buildJsonArray {
                        add(buildJsonObject {
                            put("id", "kc1")
                            put("status", "confirmed")
                            put("batchId", "batch-1")
                        })
                        add(buildJsonObject {
                            put("id", "kc2")
                            put("status", "requested")
                            put("batchId", "batch-1")
                        })
                    })
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyBookings()
        val live = res.liveVisit
        assertNotNull(live)
        assertEquals(BookingStatus.Active, live.status)
        assertEquals(VisitProgress.Active, live.visitProgress)
        assertEquals(1, res.upcoming.size)
        assertTrue(res.recent.isEmpty())
        // Envelope wire shape decodes alongside the unchanged buckets.
        assertEquals(1, res.envelopes.size)
        val env = res.envelopes[0]
        assertEquals("batch-1", env.batchId)
        assertEquals(EnvelopeStatus.PartiallyConfirmed, env.envelopeStatus)
        assertEquals(2, env.visitCount)
        assertEquals(2, env.kinCares.size)
        assertEquals("kc1", env.kinCares[0].id)
        assertEquals("batch-1", env.kinCares[0].batchId)
    }

    @Test
    fun `getMyBookings decodes serviceLabel, and never surfaces a code from an older server`() = runTest {
        // #1297: the server-resolved name wins; a server without the key falls
        // back to serviceType only when it reads as a name.
        val fake = FakeFunctionsClient()
        fake.stub("getMyBookings", buildJsonObject {
            put("liveVisit", JsonNull)
            put("upcoming", buildJsonArray {
                add(buildJsonObject {
                    put("id", "named")
                    put("status", "confirmed")
                    put("serviceType", "visit_60")
                    put("serviceLabel", "60 Minute")
                })
                add(buildJsonObject {
                    put("id", "old-code")
                    put("status", "confirmed")
                    put("serviceType", "VISIT_60")
                })
                add(buildJsonObject {
                    put("id", "old-name")
                    put("status", "confirmed")
                    put("serviceType", "Overnight")
                })
                add(buildJsonObject {
                    put("id", "unresolved")
                    put("status", "confirmed")
                    put("serviceType", "visit_60")
                    put("serviceLabel", JsonNull)
                })
            })
            put("recent", buildJsonArray {})
            put("envelopes", buildJsonArray {})
        })
        val res = PortalApi(fake).getMyBookings()
        val byId = res.upcoming.associateBy { it.id }
        assertEquals("60 Minute", byId.getValue("named").serviceLabel)
        assertNull(byId.getValue("old-code").serviceLabel)
        assertEquals("Overnight", byId.getValue("old-name").serviceLabel)
        assertNull(byId.getValue("unresolved").serviceLabel)
    }
    @Test
    fun `payInvoice forwards URL pair to the function`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("payInvoice", buildJsonObject {
            put("checkoutUrl", "https://checkout.stripe.com/abc")
            put("sessionId", "cs_123")
            put("amountCents", 12500L)
            put("currency", "usd")
        })
        val api = PortalApi(fake)
        val res = api.payInvoice(
            invoiceId = "1001",
            kinfolkId = "3",
            successUrl = "https://x/ok",
            cancelUrl = "https://x/cancel",
        )
        assertEquals("cs_123", res.sessionId)
        assertEquals(12500L, res.amountCents)
        assertEquals("https://checkout.stripe.com/abc", res.checkoutUrl)
        val (name, payload) = fake.calls.single()
        assertEquals("payInvoice", name)
        assertNotNull(payload)
    }

    @Test
    fun `getMyKinTales returns empty list when stub omits tales`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject { put("hasMore", false) })
        val api = PortalApi(fake)
        val res = api.getMyKinTales()
        assertTrue(res.tales.isEmpty())
        assertEquals(false, res.hasMore)
    }

    // #2166: the headline the callable sends as `title` reaches the model.

    @Test
    fun `getMyKinTales decodes the tale's title`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1"); put("title", "Miso ate every bite"); put("body", "A fine dinner."); put("shared", false)
                })
            })
        })
        val tale = PortalApi(fake).getMyKinTales().tales.single()
        assertEquals("Miso ate every bite", tale.title)
        assertEquals("A fine dinner.", tale.body)
    }

    @Test
    fun `getMyKinTales reads an absent, null or empty title as no title`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                // An old tale written before titles existed, from a function that omits the key.
                add(buildJsonObject { put("id", "absent"); put("body", "b"); put("shared", false) })
                add(buildJsonObject { put("id", "null"); put("title", JsonNull); put("body", "b"); put("shared", false) })
                add(buildJsonObject { put("id", "empty"); put("title", ""); put("body", "b"); put("shared", false) })
                // A malformed value never crashes the feed.
                add(buildJsonObject {
                    put("id", "object"); put("title", buildJsonObject { put("x", 1) }); put("body", "b"); put("shared", false)
                })
            })
        })
        val tales = PortalApi(fake).getMyKinTales().tales
        assertEquals(listOf("absent", "null", "empty", "object"), tales.map { it.id })
        tales.forEach { assertEquals("", it.title, "tale ${it.id}") }
    }

    // task-25 (P4): visit facts — arrival/departure times and the checked-only
    // task checklist.

    @Test
    fun `getMyKinTales decodes arrivedAtIso and departedAtIso when present`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("shared", false)
                    put("arrivedAtIso", "2026-08-06T14:02:00.000Z")
                    put("departedAtIso", "2026-08-06T14:41:00.000Z")
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyKinTales()
        assertEquals("2026-08-06T14:02:00.000Z", res.tales.single().arrivedAtIso)
        assertEquals("2026-08-06T14:41:00.000Z", res.tales.single().departedAtIso)
    }

    @Test
    fun `getMyKinTales keeps the server order and decodes sentAtMs and sentAtText (1775)`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject { put("id", "new"); put("body", "b"); put("shared", false); put("sentAtMs", 1_790_000_000_000L) })
                add(buildJsonObject { put("id", "migrated"); put("body", "b"); put("shared", false); put("sentAtMs", 1_756_926_120_000L) })
                add(buildJsonObject {
                    put("id", "junk"); put("body", "b"); put("shared", false)
                    put("sentAtText", "sometime in the spring")
                })
            })
        })
        val res = PortalApi(fake).getMyKinTales()
        assertEquals(listOf("new", "migrated", "junk"), res.tales.map { it.id })
        assertEquals(1_756_926_120_000L, res.tales[1].sentAtMs)
        assertEquals(null, res.tales[1].sentAtText)
        assertEquals(null, res.tales[2].sentAtMs)
        assertEquals("sometime in the spring", res.tales[2].sentAtText)
    }
    @Test
    fun `getMyKinTales decodes null arrivedAtIso departedAtIso as null, not a crash`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("shared", false)
                    put("arrivedAtIso", JsonNull)
                    put("departedAtIso", JsonNull)
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyKinTales()
        assertNull(res.tales.single().arrivedAtIso)
        assertNull(res.tales.single().departedAtIso)
    }

    @Test
    fun `getMyKinTales omits arrivedAtIso departedAtIso entirely decodes as null`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("shared", false)
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyKinTales()
        assertNull(res.tales.single().arrivedAtIso)
        assertNull(res.tales.single().departedAtIso)
    }

    @Test
    fun `getMyKinTales decodes checklist items, defaulting to empty when absent`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-checked")
                    put("body", "x")
                    put("shared", false)
                    put("checklist", buildJsonArray {
                        add(buildJsonObject { put("key", "peed"); put("text", "Peed") })
                        add(buildJsonObject { put("key", "fed"); put("text", "Fed") })
                    })
                })
                add(buildJsonObject {
                    put("id", "t-none")
                    put("body", "y")
                    put("shared", false)
                })
            })
        })
        val api = PortalApi(fake)
        val res = api.getMyKinTales()
        val checked = res.tales.first { it.id == "t-checked" }
        assertEquals(listOf("peed", "fed"), checked.checklist.map { it.key })
        assertEquals(listOf("Peed", "Fed"), checked.checklist.map { it.text })
        assertTrue(res.tales.first { it.id == "t-none" }.checklist.isEmpty())
    }

    // #2056: which KinCare, which day, which Kin, and which Kin a task was done for.
    @Test
    fun `getMyKinTales decodes each Kin's mood (#2051), skipping blank or malformed entries`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-mood")
                    put("body", "x")
                    put("shared", false)
                    put("kinMoods", buildJsonArray {
                        add(buildJsonObject { put("kinName", "Biscuit"); put("mood", "😊 Happy") })
                        add(buildJsonObject { put("kinName", " "); put("mood", "😴 Sleepy") })
                        add(buildJsonObject { put("kinName", "Mochi"); put("mood", 7) })
                        add(JsonNull)
                        add(buildJsonObject { put("kinName", " Pip "); put("mood", "Very happy") })
                    })
                })
                add(buildJsonObject {
                    put("id", "t-old")
                    put("body", "y")
                    put("shared", false)
                })
            })
        })
        val res = PortalApi(fake).getMyKinTales()

        assertEquals(
            listOf(KinTaleMood("Biscuit", "😊 Happy"), KinTaleMood("Pip", "Very happy")),
            res.tales.first { it.id == "t-mood" }.kinMoods,
        )
        assertTrue(res.tales.first { it.id == "t-old" }.kinMoods.isEmpty())
    }

    @Test
    fun `getMyKinTales decodes what a tale is about, and an older response reads as not known`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-new")
                    put("body", "x")
                    put("shared", false)
                    put("serviceLabel", "30 Minute Quick Check")
                    put("visitDate", "2026-11-10")
                    put("kinNames", buildJsonArray { add("Biscuit"); add("Mochi") })
                    put("checklist", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "fed"); put("text", "Fed")
                            put("kinNames", buildJsonArray { add("Biscuit") })
                        })
                        add(buildJsonObject { put("key", "lights_off"); put("text", "Lights turned off") })
                    })
                })
                add(buildJsonObject {
                    put("id", "t-old")
                    put("body", "y")
                    put("shared", false)
                    put("checklist", buildJsonArray {
                        add(buildJsonObject { put("key", "fed"); put("text", "Fed") })
                    })
                })
                add(buildJsonObject {
                    put("id", "t-odd")
                    put("body", "z")
                    put("shared", false)
                    put("serviceLabel", "  ")
                    put("visitDate", JsonNull)
                    put("kinNames", buildJsonArray { add(""); add(7); add(JsonNull); add(" Pip ") })
                })
            })
        })
        val res = PortalApi(fake).getMyKinTales()

        val new = res.tales.first { it.id == "t-new" }
        assertEquals("30 Minute Quick Check", new.serviceLabel)
        assertEquals("2026-11-10", new.visitDate)
        assertEquals(listOf("Biscuit", "Mochi"), new.kinNames)
        assertEquals(listOf(listOf("Biscuit"), emptyList()), new.checklist.map { it.kinNames })

        val old = res.tales.first { it.id == "t-old" }
        assertNull(old.serviceLabel)
        assertNull(old.visitDate)
        assertTrue(old.kinNames.isEmpty())
        assertTrue(old.checklist.single().kinNames.isEmpty())

        val odd = res.tales.first { it.id == "t-odd" }
        assertNull(odd.serviceLabel)
        assertNull(odd.visitDate)
        assertEquals(listOf("Pip"), odd.kinNames)
    }

    @Test
    fun `addSecondaryContact sends kin_edit and home_access true when the PRIMARY opts in`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("addSecondaryContact", buildJsonObject { put("inviteId", "inv-1") })
        val api = PortalApi(fake)
        val id = api.addSecondaryContact(
            kinfolkId = "3",
            invitedEmail = "partner@example.com",
            secondaryLabel = "Co-Parent",
            kinEdit = true,
            homeAccess = true,
        )
        assertEquals("inv-1", id)
        val (name, payload) = fake.calls.single()
        assertEquals("addSecondaryContact", name)
        assertNotNull(payload)
        assertEquals("partner@example.com", payload["invitedEmail"]?.jsonPrimitive?.content)
        assertEquals("Co-Parent", payload["secondaryLabel"]?.jsonPrimitive?.content)
        val perms = payload["permissions"]?.jsonObject
        assertNotNull(perms)
        // The two invite-time access toggles must reach the permissions payload.
        assertEquals(true, perms["kin_edit"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["home_access"]?.jsonPrimitive?.booleanOrNull)
        // Messaging / kintales stay on by default; billing is NEVER exposed as true here.
        assertEquals(false, perms["billing_full"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["messaging_direct"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["messaging_group"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["kintales_only"]?.jsonPrimitive?.booleanOrNull)
    }

    @Test
    fun `addSecondaryContact defaults kin_edit and home_access to false`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("addSecondaryContact", buildJsonObject { put("inviteId", "inv-2") })
        val api = PortalApi(fake)
        api.addSecondaryContact(kinfolkId = "3", invitedEmail = "friend@example.com")
        val perms = fake.calls.single().second?.get("permissions")?.jsonObject
        assertNotNull(perms)
        assertEquals(false, perms["kin_edit"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(false, perms["home_access"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(false, perms["billing_full"]?.jsonPrimitive?.booleanOrNull)
    }

    @Test
    fun `listMembers parses roles status and permission flags incl home_access`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("listMembers", buildJsonObject {
            put("members", buildJsonArray {
                add(buildJsonObject {
                    put("uid", "u1")
                    put("role", "PRIMARY")
                    put("status", "ACTIVE")
                    put("secondaryLabel", JsonNull)
                    put("invitedEmail", "owner@example.com")
                    put("permissions", buildJsonObject {
                        put("billing_full", true)
                        put("messaging_direct", true)
                        put("messaging_group", true)
                        put("kin_edit", true)
                        put("kintales_only", true)
                        put("home_access", true)
                    })
                })
                add(buildJsonObject {
                    put("uid", "u2")
                    put("role", "SECONDARY")
                    put("status", "ACTIVE")
                    put("secondaryLabel", "Co-Parent")
                    put("invitedEmail", "partner@example.com")
                    put("permissions", buildJsonObject {
                        put("messaging_direct", true)
                        put("messaging_group", false)
                        put("kin_edit", true)
                        put("home_access", true)
                        // billing_full + kintales_only intentionally absent -> default false
                    })
                })
                add(buildJsonObject {
                    put("uid", "u3")
                    put("role", "SECONDARY")
                    put("status", "INVITED")
                    put("secondaryLabel", "Dog Walker")
                    put("invitedEmail", "walker@example.com")
                    put("permissions", buildJsonObject {
                        put("messaging_direct", false)
                        put("messaging_group", false)
                        put("kin_edit", false)
                        put("home_access", false)
                    })
                })
            })
        })
        val api = PortalApi(fake)
        val members = api.listMembers("3")
        assertEquals(3, members.size)

        val primary = members[0]
        assertEquals("u1", primary.uid)
        assertEquals("PRIMARY", primary.role)
        assertEquals("ACTIVE", primary.status)
        assertNull(primary.secondaryLabel)
        assertEquals("owner@example.com", primary.invitedEmail)
        assertTrue(primary.permissions.billing_full)
        assertTrue(primary.permissions.home_access)

        val sec1 = members[1]
        assertEquals("u2", sec1.uid)
        assertEquals("SECONDARY", sec1.role)
        assertEquals("Co-Parent", sec1.secondaryLabel)
        assertTrue(sec1.permissions.messaging_direct)
        assertEquals(false, sec1.permissions.messaging_group)
        assertTrue(sec1.permissions.kin_edit)
        assertTrue(sec1.permissions.home_access)
        // Absent flags default to false.
        assertEquals(false, sec1.permissions.billing_full)
        assertEquals(false, sec1.permissions.kintales_only)

        val sec2 = members[2]
        assertEquals("INVITED", sec2.status)
        assertEquals(false, sec2.permissions.home_access)
        assertEquals(false, sec2.permissions.kin_edit)

        val (name, payload) = fake.calls.single()
        assertEquals("listMembers", name)
        assertEquals("3", payload?.get("kinfolkId")?.jsonPrimitive?.content)
    }

    /**
     * RULING: "Primary kinfolk is allowed to set the permissions of the
     * secondary, including billing if they want ... besides admin, primary
     * kinfolk can set permissions for the secondary."
     *
     * This used to assert billing_full was NOT sent. It is sent now, and the
     * server's schema accepts it; kintales_only is still withheld everywhere.
     */
    @Test
    fun `updateSecondaryPermissions sends the five writable flags, billing included`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("updateSecondaryPermissions", buildJsonObject { put("ok", true) })
        val api = PortalApi(fake)
        api.updateSecondaryPermissions(
            familyId = "f1",
            targetUid = "u2",
            billingFull = true,
            messagingDirect = true,
            messagingGroup = false,
            kinEdit = true,
            homeAccess = true,
        )
        val (name, payload) = fake.calls.single()
        assertEquals("updateSecondaryPermissions", name)
        assertNotNull(payload)
        assertEquals("f1", payload["familyId"]?.jsonPrimitive?.content)
        assertEquals("u2", payload["targetUid"]?.jsonPrimitive?.content)
        val perms = payload["permissions"]?.jsonObject
        assertNotNull(perms)
        // Every writable flag reaches the payload, including a toggle-OFF (false).
        assertEquals(true, perms["billing_full"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["messaging_direct"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(false, perms["messaging_group"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["kin_edit"]?.jsonPrimitive?.booleanOrNull)
        assertEquals(true, perms["home_access"]?.jsonPrimitive?.booleanOrNull)
        // kintales_only is a product invariant no surface may turn off.
        assertNull(perms["kintales_only"])
    }
    /** A toggle-OFF must reach the server, or revoking billing would silently no-op. */
    @Test
    fun `updateSecondaryPermissions sends billing_full false when revoked`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("updateSecondaryPermissions", buildJsonObject { put("ok", true) })
        val api = PortalApi(fake)
        api.updateSecondaryPermissions(
            familyId = "f1",
            targetUid = "u2",
            billingFull = false,
            messagingDirect = true,
            messagingGroup = true,
            kinEdit = false,
            homeAccess = false,
        )
        val perms = fake.calls.single().second?.get("permissions")?.jsonObject
        assertNotNull(perms)
        assertEquals(false, perms["billing_full"]?.jsonPrimitive?.booleanOrNull)
    }

    @Test
    fun `getMyAccount handles missing optional fields`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyAccount", buildJsonObject {
            put("uid", "u1")
            put("hasPaymentMethod", false)
        })
        val api = PortalApi(fake)
        val a = api.getMyAccount()
        assertEquals("u1", a.uid)
        assertNull(a.email)
        assertNull(a.phone)
        assertEquals(false, a.hasPaymentMethod)
    }
}

/**
 * ISSUE #409: the instructions kind, and each invoice carrying the payment
 * options it was issued with.
 *
 * Decoding stays lenient throughout, for the reason `decodePayMethods` gives:
 * a server ahead of this client must cost the household one fewer button, not
 * the whole invoice screen.
 */
class PayMethodDecodeTest {

    private fun homeWith(methods: kotlinx.serialization.json.JsonArray): FakeFunctionsClient {
        val fake = FakeFunctionsClient()
        fake.stub("getMyHome", buildJsonObject {
            put("kinfolkId", "3")
            put("displayName", "The Foster")
            put("payMethods", methods)
        })
        return fake
    }

    @Test
    fun `decodes the instructions kind, words and no url`() = runTest {
        val fake = homeWith(buildJsonArray {
            add(buildJsonObject {
                put("id", "cash")
                put("label", "Pay in cash")
                put("kind", "instructions")
                put("url", JsonNull)
                put("instructions", "Exact change, handed over at pickup.")
            })
        })
        val res = PortalApi(fake).getMyHome("3")
        assertEquals(1, res.payMethods.size)
        assertEquals(PayMethodKind.Instructions, res.payMethods[0].kind)
        assertEquals("Exact change, handed over at pickup.", res.payMethods[0].instructions)
        assertNull(res.payMethods[0].url)
    }

    @Test
    fun `a link method decodes with no instructions`() = runTest {
        val fake = homeWith(buildJsonArray {
            add(buildJsonObject {
                put("id", "venmo")
                put("label", "Pay with Venmo")
                put("kind", "link")
                put("url", "https://venmo.com/u/auntie")
                put("instructions", JsonNull)
            })
        })
        assertNull(PortalApi(fake).getMyHome("3").payMethods[0].instructions)
    }

    @Test
    fun `an invoice carries its own resolved payment options`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1001")
                    put("kinfolkId", "3")
                    put("total", 50.0)
                    put("amountDue", 50.0)
                    put("isPaid", false)
                    put("status", "open")
                    put("payMethods", buildJsonArray {
                        add(buildJsonObject {
                            put("id", "stripe")
                            put("label", "Pay with Credit Card")
                            put("kind", "checkout")
                            put("url", JsonNull)
                            put("instructions", JsonNull)
                        })
                        add(buildJsonObject {
                            put("id", "zelle")
                            put("label", "Pay with Zelle")
                            put("kind", "instructions")
                            put("url", JsonNull)
                            put("instructions", "Zelle to 805-555-0104.")
                        })
                    })
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        val res = PortalApi(fake).getMyInvoices("3")
        val methods = assertNotNull(res.open[0].payMethods)
        assertEquals(listOf("stripe", "zelle"), methods.map { it.id })
        assertEquals("Zelle to 805-555-0104.", methods[1].instructions)
    }

    @Test
    fun `an invoice from a server without the field decodes to null, not empty`() = runTest {
        // Null means "ask the business-wide list instead". An EMPTY list is a
        // real answer (a settled bill offers nothing) and must not be
        // confused with it, which is why the controller falls through one and
        // not the other.
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1001")
                    put("kinfolkId", "3")
                    put("total", 50.0)
                    put("amountDue", 50.0)
                    put("isPaid", false)
                    put("status", "open")
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        assertNull(PortalApi(fake).getMyInvoices("3").open[0].payMethods)
    }

    // #2334: the bill's Payment History, by method, day and amount.
    @Test
    fun `getMyInvoices decodes each invoice's Payment History`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {})
            put("paid", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1001")
                    put("kinfolkId", "3")
                    put("total", 40.0)
                    put("amountDue", 0.0)
                    put("isPaid", true)
                    put("status", "paid")
                    put("payments", buildJsonArray {
                        add(buildJsonObject {
                            put("paymentId", "p1")
                            put("methodLabel", "Klarna")
                            put("paidDay", "2026-11-20")
                            put("amountCents", 2500L)
                        })
                        add(buildJsonObject {
                            put("paymentId", "p2")
                            put("methodLabel", "Account credit")
                            put("paidDay", JsonNull)
                            put("amountCents", 1500L)
                        })
                        // A row with no id is dropped, never drawn.
                        add(buildJsonObject { put("methodLabel", "Card") })
                    })
                })
            })
            put("credits", buildJsonArray {})
        })
        val inv = PortalApi(fake).getMyInvoices("3").paid.single()
        assertEquals(
            listOf(
                HouseholdPayment("p1", "Klarna", "2026-11-20", 2500L),
                HouseholdPayment("p2", "Account credit", null, 1500L),
            ),
            inv.payments,
        )
    }

    @Test
    fun `an invoice from a server without Payment History decodes to no rows`() = runTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyInvoices", buildJsonObject {
            put("accountBalanceCents", 0L)
            put("open", buildJsonArray {
                add(buildJsonObject {
                    put("id", "1001")
                    put("kinfolkId", "3")
                    put("total", 50.0)
                    put("amountDue", 50.0)
                    put("isPaid", false)
                    put("status", "open")
                })
            })
            put("paid", buildJsonArray {})
            put("credits", buildJsonArray {})
        })
        assertEquals(emptyList<HouseholdPayment>(), PortalApi(fake).getMyInvoices("3").open[0].payments)
    }

    @Test
    fun `a Payment History row never reads stripe or a blank`() {
        assertEquals("Klarna", paymentRowMethodLabel(HouseholdPayment("a", "Klarna", null, 1L)))
        assertEquals("Online payment", paymentRowMethodLabel(HouseholdPayment("a", "stripe", null, 1L)))
        assertEquals("Payment", paymentRowMethodLabel(HouseholdPayment("a", "  ", null, 1L)))
    }

    @Test
    fun `payMethodsFor prefers the invoice own list and falls through only on null`() {
        val home = listOf(
            PayMethod("stripe", "Pay with Credit Card", PayMethodKind.Checkout, null),
            PayMethod("paypal", "Pay with PayPal", PayMethodKind.Link, "https://paypal.me/business"),
        )
        val invoiceOwn = listOf(
            PayMethod("venmo", "Pay with Venmo", PayMethodKind.Link, "https://venmo.com/u/auntie"),
        )
        assertEquals(invoiceOwn, payMethodsFor(invoiceFixture(invoiceOwn), home))
        assertEquals(home, payMethodsFor(invoiceFixture(null), home))
        // An operator who has switched everything off, or a settled bill: the
        // server said "nothing", and putting the home list back would undo it.
        assertEquals(emptyList(), payMethodsFor(invoiceFixture(emptyList()), home))
    }

    private fun invoiceFixture(methods: List<PayMethod>?): Invoice = Invoice(
        id = "1001",
        kinfolkId = "3",
        kinfolkName = null,
        client = null,
        total = 50.0,
        amountDue = 50.0,
        isPaid = false,
        status = InvoiceStatus.Open,
        date = null,
        dueDate = null,
        discount = null,
        terms = null,
        paymentsHistory = null,
        address = null,
        viewed = false,
        creditAmountCents = null,
        creditTarget = null,
        creditRedeemedAtMs = null,
        originalPaymentIntentId = null,
        payMethods = methods,
    )
}
