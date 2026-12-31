package com.tribetails.auntieos.data.repository

import com.google.firebase.functions.FirebaseFunctions
import com.tribetails.auntieos.util.AuntieLog
import java.util.concurrent.ConcurrentHashMap
import kotlinx.coroutines.CancellationException

/** #2907: the callables that answer a household's request. */
enum class WarmableCallable(val callable: String) {
    ManageBookingSeries("manageBookingSeries"),
    ResolveReschedule("resolveBookingRescheduleRequest"),
    ResolveCancellation("resolveBookingCancellationRequest"),
}

/**
 * #2907: wake the Cloud Run instance behind an answer before the Admin sends
 * it.
 *
 * Every callable is its own service and sleeps when idle. On 2026-12-30 "Book
 * it" took about 8 seconds to come back, most of it the service starting. The
 * request queue sends one warm call as it opens, so the service is up by the
 * time the answer is sent. Twins: the admin web's `lib/warmCallable.ts` and the
 * portal's `WarmOnOpen.kt` (#1504).
 *
 * The payload is exactly `{ "__warm": true }`, which `wrapCallable` answers
 * before the handler runs: nothing is read or written and nobody is told.
 * Never throws except for cancellation: a failed warm call only means the
 * answer starts cold.
 */
class CallableWarmer(
    private val nowMs: () -> Long = System::currentTimeMillis,
    private val send: suspend (name: String, payload: Map<String, Any>) -> Unit = { name, payload ->
        FirebaseFunctions.getInstance("us-central1").getHttpsCallable(name).call(payload).awaitCallable()
    },
) {
    private val warmedAt = ConcurrentHashMap<WarmableCallable, Long>()

    suspend fun warm(target: WarmableCallable) {
        val now = nowMs()
        val last = warmedAt[target]
        if (last != null && now - last < WARM_AGAIN_AFTER_MS) return
        warmedAt[target] = now
        try {
            send(target.callable, mapOf("__warm" to true))
        } catch (c: CancellationException) {
            warmedAt.remove(target)
            throw c
        } catch (t: Throwable) {
            warmedAt.remove(target)
            AuntieLog.w("${target.callable} did not warm up: ${t.message}")
        }
    }

    companion object {
        /** Cloud Run keeps an idle instance for minutes, so asking again sooner is wasted. */
        const val WARM_AGAIN_AFTER_MS = 5 * 60_000L
        val shared = CallableWarmer()
    }
}
