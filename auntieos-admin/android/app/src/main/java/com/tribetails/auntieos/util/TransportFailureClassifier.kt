package com.tribetails.auntieos.util

import com.google.firebase.FirebaseNetworkException
import com.google.firebase.functions.FirebaseFunctionsException
import java.io.IOException
import java.net.ConnectException
import java.net.SocketTimeoutException
import java.net.UnknownHostException

/**
 * True when [error] is the device being offline or unable to reach our servers,
 * rather than a real defect in the app or the backend.
 *
 * AUNTIEOS-ADMIN-19: every read or callable failure goes through
 * [AuntieRepository] (or a caller like it) and lands in [AuntieLog.e]/[AuntieLog.w],
 * which reports every throwable to Sentry. On a phone with no signal, a
 * Firestore or callable call fails with a [FirebaseFunctionsException] wrapping
 * the underlying network failure against
 * `us-central1-auntieos-ttpc.cloudfunctions.net`. That fired a Sentry error on
 * every failed call for as long as the device stayed offline, indistinguishable
 * from a real backend defect and loud enough to bury the errors that are real.
 * [AuntieLog] uses this to downgrade those to a breadcrumb; the app's existing
 * `isOffline` banner (see `HomeUiState`) is what should tell the user, not Sentry.
 *
 * `FirebaseFunctions`'s own `onFailure` handler (`FirebaseFunctions.kt`, the
 * `call$5` OkHttp callback named in the AUNTIEOS-ADMIN-19 stack trace) maps a
 * client-side network failure two ways: an [java.io.InterruptedIOException]
 * (which [SocketTimeoutException] extends) becomes `DEADLINE_EXCEEDED`; anything
 * else, including [UnknownHostException], becomes `INTERNAL`. `UNAVAILABLE`
 * instead comes from an HTTP 503 response actually reaching the device: the
 * callable backend itself reporting trouble. That is treated as transport here
 * too, since a 503 is the same "nothing this app does will get through right
 * now" experience as no network at all, and no client-side retry fixes it
 * either. A bare `INTERNAL` or `DEADLINE_EXCEEDED` with no [IOException] cause
 * is left alone: that is the server actually throwing (a real callable bug),
 * not the network dropping the call.
 */
fun isTransportFailure(error: Throwable?): Boolean {
    if (error == null) return false
    return when (error) {
        is UnknownHostException, is SocketTimeoutException, is ConnectException -> true
        is FirebaseFunctionsException -> {
            when (error.code) {
                FirebaseFunctionsException.Code.UNAVAILABLE -> true
                FirebaseFunctionsException.Code.INTERNAL,
                FirebaseFunctionsException.Code.DEADLINE_EXCEEDED -> error.cause is IOException
                else -> false
            }
        }
        else -> false
    }
}

/**
 * True when [error] is FCM/Play-Services telling this device that push is not
 * available at all, rather than a bug in how we asked for a token.
 *
 * AUNTIEOS-ADMIN-W: on an AOSP emulator with no Play Services,
 * `FirebaseMessaging.getInstance().token` (and the legacy `FirebaseInstanceId`
 * path some Play-Services versions still route through) fails with a plain
 * `IOException("MISSING_INSTANCEID_SERVICE")`; `GmsRpc` reports the same
 * condition as `IOException("SERVICE_NOT_AVAILABLE")`. Neither is an
 * `UnknownHostException` or a timeout, so [isTransportFailure] does not catch
 * it, and neither is fixable by retrying: the device has no Instance ID
 * service to ask. `MainActivity.refreshFcmToken` and
 * `VoiceTokenManager.resolveFcmToken` use this to log and skip push
 * registration instead of reporting to Sentry.
 */
fun isFcmUnavailable(error: Throwable?): Boolean {
    if (error !is IOException) return false
    val message = error.message ?: return false
    return message.contains("MISSING_INSTANCEID_SERVICE") || message.contains("SERVICE_NOT_AVAILABLE")
}
/**
 * #1567: true when a SEND got no answer, so its outcome is unknown: the request
 * may have reached the server and finished after the phone stopped waiting.
 *
 * Wider than [isTransportFailure] on one point. A `DEADLINE_EXCEEDED` with no
 * [IOException] cause is the server's own timeout answering (a 504), not the
 * network; for a send that is still "we cannot tell", because the handler may
 * have queued the household's notice before it was stopped. The caller
 * re-reads the invoice ([com.tribetails.auntieos.domain.sendOutcomeAfterSilence])
 * rather than reporting a failure.
 */
fun isSilentSendFailure(error: Throwable?): Boolean {
    if (error == null) return false
    if (error is java.io.InterruptedIOException) return true
    if (error is FirebaseFunctionsException && error.code == FirebaseFunctionsException.Code.DEADLINE_EXCEEDED) return true
    return isTransportFailure(error)
}

/**
 * AUNTIEOS-ADMIN-21: true when [error], or anything it wraps, says the device
 * could not reach the network. This is what [AuntieLog] asks before it reports
 * a throwable to Sentry.
 *
 * Wider than [isTransportFailure] on two points, both seen in the field:
 *
 *  - A [FirebaseNetworkException] counts. Firebase Auth raises it when it
 *    cannot refresh the ID token at all, and a callable fetches that token
 *    before it sends anything, so an offline phone fails there first.
 *  - The cause chain is walked. Play Services wraps that failure in a
 *    `java.util.concurrent.ExecutionException` ("1 out of 2 underlying tasks
 *    failed", the auth and App Check token fetches run together), so the
 *    top-level class alone never matched and every offline mint on Dec 4
 *    became a Sentry error.
 *
 * [isTransportFailure] itself is left as it is: [isSilentSendFailure] reads it
 * to decide that a send's outcome is unknown, and a call that failed before
 * its token was fetched never left the phone, so its outcome is known.
 * The walk is bounded so a cause cycle cannot spin.
 */
fun isOfflineFailure(error: Throwable?): Boolean {
    var link: Throwable? = error
    var hops = 0
    while (link != null && hops < 8) {
        if (link is FirebaseNetworkException || isTransportFailure(link)) return true
        val next = link.cause
        if (next === link) return false
        link = next
        hops += 1
    }
    return false
}
