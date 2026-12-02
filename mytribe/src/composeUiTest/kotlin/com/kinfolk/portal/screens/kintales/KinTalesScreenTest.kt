@file:OptIn(androidx.compose.ui.test.ExperimentalTestApi::class)

package com.kinfolk.portal.screens.kintales

import androidx.compose.ui.test.assertCountEquals
import androidx.compose.ui.test.assertIsDisplayed
import androidx.compose.ui.test.assertTextEquals
import androidx.compose.ui.test.getBoundsInRoot
import androidx.compose.ui.test.onNodeWithTag
import androidx.compose.ui.test.onAllNodesWithTag
import androidx.compose.ui.test.onAllNodesWithText
import androidx.compose.ui.test.onNodeWithText
import androidx.compose.ui.test.performClick
import androidx.compose.ui.test.runComposeUiTest
import com.kinfolk.portal.firebase.FakeFunctionsClient
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.screens.setThemedContent
import com.kinfolk.portal.util.clockTime
import com.kinfolk.portal.util.kinTaleVisitDayLabel
import kotlinx.serialization.json.add
import kotlinx.serialization.json.buildJsonArray
import kotlinx.serialization.json.buildJsonObject
import kotlinx.serialization.json.put
import kotlin.test.Test

class KinTalesScreenTest {

    @Test
    fun empty_rendersEmptyState() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("tales", buildJsonArray {})
            put("hasMore", false)
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("No KinTales yet").assertIsDisplayed()
        onNodeWithText("All").assertIsDisplayed()
        onNodeWithText("Notes").assertIsDisplayed()
        onNodeWithText("Gallery").assertIsDisplayed()
    }

    @Test
    fun talesRender_authorBodyAndPhotoBadge() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("title", "Fetch champion")
                    put("body", "Kai played fetch today.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray { add("m1"); add("m2") })
                    put("sentAtMs", 1_700_000_000_000L)
                    put("shared", false)
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Fetch champion").assertIsDisplayed()
        onNodeWithText("FROM AUNTIE AVERY · ", substring = true).assertIsDisplayed()
        onNodeWithText("Kai played fetch today.").assertIsDisplayed()
        // The full-gallery control reads "View Gallery (2)" (task-24 follow-up:
        // "N photos" misdescribed a tale whose media includes video, so it no
        // longer says "photos" — matches web's "View Gallery" naming).
        onNodeWithText("View Gallery (2)").assertIsDisplayed()
    }

    @Test
    fun galleryFilter_hidesTextOnlyTales() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-text")
                    put("title", "Story time")
                    put("body", "Just a story.")
                    put("authorDisplayName", "Auntie")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Just a story.").assertIsDisplayed()
        onNodeWithText("Gallery").performClick()
        waitForIdle()
        onNodeWithText("Nothing in Gallery yet").assertIsDisplayed()
    }

    @Test
    fun error_rendersFailureCard() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubError("getMyKinTales", IllegalStateException("server-down"))
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Couldn't load KinTales").assertIsDisplayed()
    }

    // task-24 (P3): the feed card shows its media up front instead of hiding
    // it one click deep. Tiles are asserted via their testTag rather than by
    // inspecting the async image itself — KinfolkRemoteImage's load state is
    // Coil-network-dependent and out of scope here; the tile container
    // renders synchronously regardless of whether the image ever resolves.

    @Test
    fun thumbStrip_rendersUpToEightTilesInMediaOrder() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-many")
                    put("body", "Twelve photos today.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray { (1..12).forEach { add("m$it") } })
                    put("shared", false)
                    put("thumbs", buildJsonArray {
                        (1..12).forEach { i ->
                            add(buildJsonObject {
                                put("id", "m$i")
                                put("url", "https://cdn.example/m$i.jpg")
                                put("contentType", "image/jpeg")
                            })
                        }
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleThumbTile").assertCountEquals(8)
    }

    @Test
    fun thumbStrip_onePhotoRendersOneTile() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-one")
                    put("body", "One photo today.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray { add("only") })
                    put("shared", false)
                    put("thumbs", buildJsonArray {
                        add(buildJsonObject {
                            put("id", "only")
                            put("url", "https://cdn.example/only.jpg")
                            put("contentType", "image/jpeg")
                        })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleThumbTile").assertCountEquals(1)
    }

    @Test
    fun thumbStrip_videoTileShowsPlayGlyphNotAnImage() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-video")
                    put("body", "A video today.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray { add("clip") })
                    put("shared", false)
                    put("thumbs", buildJsonArray {
                        add(buildJsonObject {
                            put("id", "clip")
                            put("url", "https://cdn.example/clip.mp4")
                            put("contentType", "video/mp4")
                        })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleThumbTile").assertCountEquals(1)
        onNodeWithText("▶️").assertIsDisplayed()
    }

    @Test
    fun thumbStrip_noMediaRendersNoTilesAtAll() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t-none")
                    put("title", "Lore only")
                    put("body", "Just a story, no photos.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    // `thumbs` omitted entirely, same as an older deployed
                    // function that doesn't send it yet — must not crash.
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Just a story, no photos.").assertIsDisplayed()
        onAllNodesWithTag("kinTaleThumbTile").assertCountEquals(0)
    }

    // task-25 (P4): visit facts — arrival/departure times and the checked-only
    // task checklist. A missing time renders nothing for that half (fail-loud:
    // never a fabricated time); the checklist renders checked items only.

    @Test
    fun visitFacts_bothTimesPresent_rendersBoth() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("arrivedAtIso", "2026-08-06T14:02:00.000Z")
                    put("departedAtIso", "2026-08-06T14:41:00.000Z")
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        // Computed via the same `clockTime` the component calls, not hardcoded —
        // the rendered hour depends on the test runner's own time zone.
        onNodeWithText(
            "Arrived ${clockTime("2026-08-06T14:02:00.000Z")} · Departed ${clockTime("2026-08-06T14:41:00.000Z")}",
        ).assertIsDisplayed()
    }

    @Test
    fun visitFacts_departureAbsent_showsOnlyArrival() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("arrivedAtIso", "2026-08-06T14:02:00.000Z")
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("Arrived ${clockTime("2026-08-06T14:02:00.000Z")}").assertIsDisplayed()
    }

    @Test
    fun checklist_checkedItemsRenderAsChips() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("checklist", buildJsonArray {
                        add(buildJsonObject { put("key", "peed"); put("text", "Peed") })
                        add(buildJsonObject { put("key", "fed"); put("text", "Fed") })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleChecklistChip").assertCountEquals(2)
        onNodeWithText("Peed").assertIsDisplayed()
        onNodeWithText("Fed").assertIsDisplayed()
    }

    /** #2051 ruling 2026-12-01: a mood chip per Kin under the sent tale. */
    @Test
    fun kinMood_rendersOneChipPerKin() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "A fine walk.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("kinMoods", buildJsonArray {
                        add(buildJsonObject { put("kinName", "Biscuit"); put("mood", "😊 Happy") })
                        add(buildJsonObject { put("kinName", "Mochi"); put("mood", "Very happy") })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleMoodChip").assertCountEquals(2)
        onNodeWithText("KIN MOOD").assertIsDisplayed()
        onNodeWithText("Biscuit: 😊 Happy").assertIsDisplayed()
        onNodeWithText("Mochi: Very happy").assertIsDisplayed()
    }

    @Test
    fun checklist_absent_rendersNoChipsAndNoLabel() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("title", "Walk day")
                    put("body", "A fine walk, no checklist.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("A fine walk, no checklist.").assertIsDisplayed()
        onAllNodesWithTag("kinTaleChecklistChip").assertCountEquals(0)
        onAllNodesWithTag("kinTaleMoodChip").assertCountEquals(0)
    }

    // #2056: the tale says which KinCare, which day and which Kin it is about,
    // and a care task ticked for one Kin names that Kin.

    @Test
    fun about_namesTheKinCareTheKinAndTheDay_andFedNamesItsOneKin() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "Four at the door.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("serviceLabel", "30 Minute Quick Check")
                    put("visitDate", "2026-11-10")
                    put("kinNames", buildJsonArray { add("Biscuit"); add("Mochi"); add("Pip"); add("Tux") })
                    put("arrivedAtIso", "2026-11-10T15:02:00.000Z")
                    put("checklist", buildJsonArray {
                        add(buildJsonObject {
                            put("key", "fed"); put("text", "Fed")
                            put("kinNames", buildJsonArray { add("Biscuit") })
                        })
                        add(buildJsonObject { put("key", "lights_off"); put("text", "Lights turned off") })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag("kinTaleAbout").assertTextEquals("30 Minute Quick Check · Biscuit, Mochi, Pip and Tux")
        onNodeWithTag("kinTaleVisitFacts").assertTextEquals(
            "${kinTaleVisitDayLabel("2026-11-10")} · Arrived ${clockTime("2026-11-10T15:02:00.000Z")}",
        )
        onAllNodesWithTag("kinTaleChecklistChip").assertCountEquals(2)
        onNodeWithText("Fed for Biscuit").assertIsDisplayed()
        onNodeWithText("Lights turned off").assertIsDisplayed()
    }

    @Test
    fun about_anOlderTaleWithNoneOfIt_drawsAsBefore() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("title", "Park day")
                    put("body", "An older tale.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("checklist", buildJsonArray {
                        add(buildJsonObject { put("key", "fed"); put("text", "Fed") })
                    })
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("An older tale.").assertIsDisplayed()
        onAllNodesWithTag("kinTaleAbout").assertCountEquals(0)
        onAllNodesWithTag("kinTaleVisitFacts").assertCountEquals(0)
        onNodeWithText("Fed").assertIsDisplayed()
    }

    @Test
    fun about_aDayAloneShowsTheDayAndNoEmptyFirstLine() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "t1")
                    put("body", "Day only.")
                    put("authorDisplayName", "Auntie Avery")
                    put("mediaIds", buildJsonArray {})
                    put("shared", false)
                    put("visitDate", "2026-11-10")
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag("kinTaleAbout").assertCountEquals(0)
        onNodeWithTag("kinTaleVisitFacts").assertTextEquals(kinTaleVisitDayLabel("2026-11-10")!!)
    }

    private fun taleJson(id: String, body: String, sentAtMs: Long) = buildJsonObject {
        put("id", id)
        put("title", "Tale $id")
        put("body", body)
        put("authorDisplayName", "Maya")
        put("mediaIds", buildJsonArray {})
        put("sentAtMs", sentAtMs)
        put("shared", false)
    }
    @Test
    fun focusTaleId_pagesPastTheFirstPageUntilTheTaleIsFound() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stubSequence("getMyKinTales",
            buildJsonObject {
                put("hasMore", true)
                put("tales", buildJsonArray { add(taleJson("a", "First page tale.", 300)) })
            },
            buildJsonObject {
                put("hasMore", false)
                put("tales", buildJsonArray { add(taleJson("deep", "Deep tale body.", 100)) })
            },
        )
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake), focusTaleId = "deep") }
        waitForIdle()
        onNodeWithText("Deep tale body.").assertIsDisplayed()
        kotlin.test.assertEquals(2, fake.calls.count { it.first == "getMyKinTales" })
    }

    @Test
    fun aMigratedTaleWithNoReadableDateShowsItsStoredText() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                add(buildJsonObject {
                    put("id", "junk")
                    put("title", "Spring visit")
                    put("body", "A migrated visit.")
                    put("authorDisplayName", "Maya")
                    put("mediaIds", buildJsonArray {})
                    put("sentAtText", "sometime in the spring")
                    put("shared", false)
                })
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("A migrated visit.").assertIsDisplayed()
        onNodeWithText("FROM AUNTIE MAYA · sometime in the spring").assertIsDisplayed()
    }

    // #2166: the card head shows the tale's headline as the web portal does:
    // the Auntie's title whole, else the body's opening (90 on the first card,
    // which web features, 70 on the rest), and no line at all when neither.
    private fun headlineTale(id: String, title: String?, body: String) = buildJsonObject {
        put("id", id)
        if (title != null) put("title", title)
        put("body", body)
        put("authorDisplayName", "Maya")
        put("mediaIds", buildJsonArray {})
        put("sentAtText", "sometime in the spring")
        put("shared", false)
    }
    private val longBody =
        "Miso ate every bite of dinner, then claimed the windowsill for the whole afternoon and watched the birds."
    @Test
    fun headline_titleLeadsTheCardAboveTheByline() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray { add(headlineTale("t1", "Miso claimed the windowsill", "Dinner went well.")) })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag(KIN_TALE_HEADLINE_TAG).assertTextEquals("Miso claimed the windowsill").assertIsDisplayed()
        val headlineBottom = onNodeWithTag(KIN_TALE_HEADLINE_TAG).getBoundsInRoot().bottom
        val bylineTop = onNodeWithText("FROM AUNTIE MAYA · sometime in the spring").getBoundsInRoot().top
        kotlin.test.assertTrue(headlineBottom <= bylineTop, "headline sits above the byline")
        onNodeWithText("Dinner went well.").assertIsDisplayed()
    }
    @Test
    fun headline_aLongTitleIsShownWhole() = runComposeUiTest {
        val title = "Miso ate every bite, then claimed the windowsill, then the couch, then the whole bed for the night"
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray { add(headlineTale("t1", title, "Dinner went well.")) })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithTag(KIN_TALE_HEADLINE_TAG).assertTextEquals(title)
    }
    @Test
    fun headline_oldTalesWithoutATitleShowTheBodyOpening() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray {
                // `title` absent: an old tale, from before titles existed.
                add(headlineTale("first", null, longBody))
                add(headlineTale("second", "", longBody))
            })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        val headlines = onAllNodesWithTag(KIN_TALE_HEADLINE_TAG)
        headlines.assertCountEquals(2)
        headlines[0].assertTextEquals(longBody.take(90).trim())
        headlines[1].assertTextEquals(longBody.take(70).trim())
    }
    @Test
    fun headline_noTitleAndNoBodyDrawsNoHeadlineLine() = runComposeUiTest {
        val fake = FakeFunctionsClient()
        fake.stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray { add(headlineTale("t1", "  ", "")) })
        })
        setThemedContent { KinTalesScreen("The Foster", "3", PortalApi(fake)) }
        waitForIdle()
        onAllNodesWithTag(KIN_TALE_HEADLINE_TAG).assertCountEquals(0)
        onNodeWithText("FROM AUNTIE MAYA · sometime in the spring").assertIsDisplayed()
    }

    private fun commentThreadFake() = FakeFunctionsClient().apply {
        stub("getMyKinTales", buildJsonObject {
            put("hasMore", false)
            put("tales", buildJsonArray { add(headlineTale("t1", "Park day", "Kai ran the loop.")) })
        })
        stub("getKinTaleReaction", buildJsonObject { put("loved", false); put("loveCount", 0) })
        stub("getKinTaleComments", buildJsonObject {
            put("comments", buildJsonArray {
                add(buildJsonObject {
                    put("id", "c1"); put("authorRole", "kinfolk"); put("authorUid", "me")
                    put("authorDisplayName", "The Ortega household"); put("authorNameIsPerson", false)
                    put("body", "So happy to see this"); put("createdAtMs", 1L)
                })
                add(buildJsonObject {
                    put("id", "c2"); put("authorRole", "kinfolk"); put("authorUid", "sam")
                    put("authorDisplayName", "Sam"); put("authorNameIsPerson", true)
                    put("body", "Same here"); put("createdAtMs", 2L)
                })
            })
        })
    }

    @Test
    fun REGRESSION_2378_ownComment_readsYou_withTheComposersAvatar() = runComposeUiTest {
        val fake = commentThreadFake()
        setThemedContent {
            KinTalesScreen("The Ortega", "3", PortalApi(fake), viewer = KinTaleViewer(uid = "me", name = "Robin"))
        }
        waitForIdle()
        onNodeWithText("So happy to see this").assertExists()
        onNodeWithText("You").assertExists()
        onAllNodesWithText("The Ortega household").assertCountEquals(0)
        onNodeWithText("Sam").assertExists()
        // The composer and the reader's own comment share one avatar tone and letter.
        onAllNodesWithTag("kintale-avatar-me").assertCountEquals(2)
        onAllNodesWithText("R").assertCountEquals(2)
        onAllNodesWithTag("kintale-avatar-c2").assertCountEquals(1)
    }

    @Test
    fun noSignedInReader_marksNoCommentAsYours() = runComposeUiTest {
        val fake = commentThreadFake()
        setThemedContent { KinTalesScreen("The Ortega", "3", PortalApi(fake)) }
        waitForIdle()
        onNodeWithText("The Ortega household").assertExists()
        onAllNodesWithText("You").assertCountEquals(0)
        // Only the composer is "me".
        onAllNodesWithTag("kintale-avatar-me").assertCountEquals(1)
    }
}
