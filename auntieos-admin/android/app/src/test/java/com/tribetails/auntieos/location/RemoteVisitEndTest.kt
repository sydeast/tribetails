package com.tribetails.auntieos.location

import org.junit.Assert.assertFalse
import org.junit.Assert.assertTrue
import org.junit.Test

/** #2388: which visit states stop a tracking phone that did not tap Departed itself. */
class RemoteVisitEndTest {

    @Test
    fun `a visit departed, completed or cancelled anywhere stops the tracker`() {
        assertTrue(RemoteVisitEnd.ended("DEPARTED"))
        assertTrue(RemoteVisitEnd.ended("COMPLETED"))
        assertTrue(RemoteVisitEnd.ended("CANCELLED"))
        assertTrue(RemoteVisitEnd.ended(" departed "))
    }

    @Test
    fun `a visit still under way, or undone back to arrived, keeps tracking`() {
        assertFalse(RemoteVisitEnd.ended("ARRIVED"))
        assertFalse(RemoteVisitEnd.ended("ON_MY_WAY"))
        assertFalse(RemoteVisitEnd.ended("SCHEDULED"))
        assertFalse(RemoteVisitEnd.ended(""))
    }

    @Test
    fun `a watch stops only after it has seen the visit under way`() {
        val watch = RemoteVisitEnd.Watch()
        // Right after Undo departed the cache can still read DEPARTED.
        assertFalse(watch.onStatus("DEPARTED"))
        assertFalse(watch.onStatus("ARRIVED"))
        assertTrue(watch.onStatus("DEPARTED"))
    }
}
