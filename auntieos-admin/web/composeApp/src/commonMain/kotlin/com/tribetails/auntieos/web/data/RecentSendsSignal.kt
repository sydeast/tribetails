package com.tribetails.auntieos.web.data

import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow

/**
 * #2066: says a send just went out (a draft send, a broadcast, a one-off email
 * or text), so Communicate's Recent panel reloads instead of waiting for a
 * press on Reload. The web's `recentSendsSignal.ts`.
 */
object RecentSendsSignal {
    private val sends = MutableStateFlow(0)

    /** Bumped once per send that went out. */
    val version: StateFlow<Int> = sends

    fun announce() {
        sends.value += 1
    }
}
