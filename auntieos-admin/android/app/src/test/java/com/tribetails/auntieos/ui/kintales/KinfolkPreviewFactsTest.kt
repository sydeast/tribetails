package com.tribetails.auntieos.ui.kintales

import com.tribetails.auntieos.data.model.CareTaskCopy
import com.tribetails.auntieos.data.model.CareTaskDone
import com.tribetails.auntieos.data.model.ChecklistItem
import com.tribetails.auntieos.data.model.FieldResponse
import com.tribetails.auntieos.data.model.KinCareReport
import com.tribetails.auntieos.data.model.KinTaleTemplate
import org.junit.Assert.assertEquals
import org.junit.Test
import java.time.LocalDate
import java.time.ZoneId

/** #2057: the kinfolk preview's visit line and care task chips. */
class KinfolkPreviewFactsTest {
    private val items = listOf(
        ChecklistItem(key = "fed", text = "Fed", scope = "PER_PET", order = 0),
        ChecklistItem(key = "lights_off", text = "Lights turned off", scope = "PER_VISIT", order = 1),
    )
    private val template = KinTaleTemplate(checklistItems = items)
    private val zone = ZoneId.of("America/Chicago")

    @Test
    fun `the sent copy is read and one task for two Kin is one row`() {
        val report = KinCareReport(
            status = "SENT",
            careTasks = CareTaskCopy(
                v = 1,
                items = items,
                done = listOf(
                    CareTaskDone(key = "fed", kinId = "k1", text = "Fed"),
                    CareTaskDone(key = "fed", kinId = "k2", text = "Fed"),
                    CareTaskDone(key = "lights_off", kinId = "k1", text = "Lights turned off"),
                ),
            ),
        )
        assertEquals(
            listOf(DoneCareTask("fed", "Fed", listOf("k1", "k2")), DoneCareTask("lights_off", "Lights turned off", emptyList())),
            doneCareTasks(report, KinTaleTemplate()),
        )
    }

    @Test
    fun `without a copy the ticks are labelled off the template and unknown keys drop`() {
        val report = KinCareReport(
            fieldResponses = mapOf(
                "k1|fed" to FieldResponse(fieldKey = "fed", kinId = "k1", boolValue = true),
                "k1|gone" to FieldResponse(fieldKey = "gone", kinId = "k1", boolValue = true),
                "lights_off" to FieldResponse(fieldKey = "lights_off", boolValue = false),
            ),
        )
        assertEquals(listOf(DoneCareTask("fed", "Fed", listOf("k1"))), doneCareTasks(report, template))
    }

    @Test
    fun `an empty sent copy means nothing was ticked`() {
        val report = KinCareReport(
            careTasks = CareTaskCopy(v = 1, items = items, done = emptyList()),
            fieldResponses = mapOf("k1|fed" to FieldResponse(fieldKey = "fed", kinId = "k1", boolValue = true)),
        )
        assertEquals(emptyList<DoneCareTask>(), doneCareTasks(report, template))
    }

    @Test
    fun `labels name the Kin like the household feed and drop a Kin with no name`() {
        val names = mapOf("k1" to "Biscuit", "k2" to "Mochi", "k3" to "Pip")
        assertEquals("Fed for Biscuit, Mochi and Pip", doneCareTaskLabel(DoneCareTask("fed", "Fed", listOf("k1", "k2", "k3"))) { names[it].orEmpty() })
        assertEquals("Fed", doneCareTaskLabel(DoneCareTask("fed", "Fed", listOf("kx"))) { names[it].orEmpty() })
    }

    @Test
    fun `visit line reads the day then the clock taps on the 12-hour clock`() {
        val today = LocalDate.of(2026, 7, 20)
        assertEquals(
            "Thu, Jul 16 · Arrived 9:02 AM · Departed 1:45 PM",
            kinfolkVisitLine("2026-07-16", "2026-07-16T09:02:00", "2026-07-16T18:45:00.000Z", zone, today),
        )
        assertEquals("Wed, Dec 31, 2025 · Arrived 12:05 AM", kinfolkVisitLine("2025-12-31", "2025-12-31T00:05:00", null, zone, today))
        assertEquals("", kinfolkVisitLine("", "garbage", "", zone, today))
    }
}
