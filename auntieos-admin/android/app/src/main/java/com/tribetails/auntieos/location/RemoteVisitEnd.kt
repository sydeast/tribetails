package com.tribetails.auntieos.location

/**
 * #2388: the tracking phone watches its visit, and stops when the visit reads
 * ended from ANY device (another phone, admin web, the desktop console). It
 * used to stop only on its own Departed tap, and kept recording pings after
 * the visit was over.
 */
internal object RemoteVisitEnd {
    private val ENDED = setOf("DEPARTED", "COMPLETED", "CANCELLED")

    /** True when a visit in [status] is over, so its tracker should stop and save the route. */
    fun ended(status: String): Boolean = status.trim().uppercase() in ENDED

    /**
     * One watch over one visit. It stops only after it has seen the visit
     * under way: right after Undo departed the first reading can still be the
     * cached DEPARTED, and that must not stop the tracking it just resumed.
     */
    class Watch {
        private var seenUnderWay = false

        /** True when this reading should stop the tracker. */
        fun onStatus(status: String): Boolean {
            if (!ended(status)) {
                if (status.isNotBlank()) seenUnderWay = true
                return false
            }
            return seenUnderWay
        }
    }
}
