package com.tribetails.auntieos.web.data

import kotlin.time.Clock
import kotlin.time.ExperimentalTime

/** #2907: the callables that answer a household's request. */
enum class WarmableCallable(val callable: String) {
    ManageBookingSeries("manageBookingSeries"),
    ResolveReschedule("resolveBookingRescheduleRequest"),
    ResolveCancellation("resolveBookingCancellationRequest"),
}

/** The whole warm payload. A real call never sends this shape. */
const val WARM_PAYLOAD = """{"__warm":true}"""

/**
 * #2907: wake the Cloud Run instance behind an answer before the Admin sends
 * it.
 *
 * Every callable is its own service and sleeps when idle. On 2026-12-30 "Book
 * it" took about 8 seconds to come back, most of it the service starting. The
 * request queue sends one warm call as it opens, so the service is up by the
 * time the answer is sent. Twins: admin web's `lib/warmCallable.ts` and
 * Android's `WarmCallable.kt`.
 *
 * `wrapCallable` answers [WARM_PAYLOAD] before the handler runs: nothing is
 * read or written and nobody is told. A failed warm call says nothing on
 * screen; it only means the answer starts cold.
 */
@OptIn(ExperimentalTime::class)
class CallableWarmer(
    private val nowMs: () -> Long = { Clock.System.now().toEpochMilliseconds() },
    private val send: suspend (name: String, payload: String) -> WriteResult<String> = ::platformInvokeCallable,
) {
    private val warmedAt = mutableMapOf<WarmableCallable, Long>()

    suspend fun warm(target: WarmableCallable) {
        val now = nowMs()
        val last = warmedAt[target]
        if (last != null && now - last < WARM_AGAIN_AFTER_MS) return
        warmedAt[target] = now
        val r = send(target.callable, WARM_PAYLOAD)
        if (r is WriteResult.Err) {
            warmedAt.remove(target)
            println("[WarmCallable] ${target.callable} did not warm up: ${r.message}")
        }
    }

    companion object {
        /** Cloud Run keeps an idle instance for minutes, so asking again sooner is wasted. */
        const val WARM_AGAIN_AFTER_MS = 5 * 60_000L

        val shared = CallableWarmer()
    }
}
