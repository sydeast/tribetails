package com.tribetails.auntieos.util

import android.util.Log
import io.sentry.Sentry
import io.sentry.SentryLevel

object AuntieLog {
    private const val TAG = "AuntieOS"

    /**
     * Redact a phone number for logging. Phone numbers ship to Sentry via
     * breadcrumbs + captured events; raw PII in dev logs is a GDPR exposure.
     * Returns `***<last4>` so dev can still correlate without leaking the number.
     */
    fun redactPhone(phone: String?): String {
        if (phone.isNullOrBlank()) return "<empty>"
        val tail = phone.takeLast(4)
        return "***$tail"
    }

    /**
     * Redact a personal-name field. Names alone aren't keys but combined with
     * a phone fragment they're identifiable. Use kinfolkId for correlation
     * when both are available.
     */
    fun redactName(name: String?): String {
        if (name.isNullOrBlank()) return "<anon>"
        return "<name>"
    }

    fun d(message: String) {
        Log.d(TAG, message)
        Sentry.addBreadcrumb(message)
    }

    fun i(message: String) {
        Log.i(TAG, message)
        Sentry.addBreadcrumb(message)
    }

    /**
     * Logcat plus a Sentry breadcrumb, and never a Sentry event (#1559).
     *
     * For a step that is worth seeing on the timeline of a later error but is
     * not itself a defect, such as a retry that may still recover. [i] does the
     * same today; this names the intent so a later change to [i] cannot turn a
     * retry back into an event.
     */
    fun breadcrumb(message: String) {
        Log.i(TAG, message)
        Sentry.addBreadcrumb(message)
    }
    fun w(message: String, throwable: Throwable? = null) {
        Log.w(TAG, message, throwable)
        report(message, throwable, SentryLevel.WARNING)
    }

    fun e(message: String, throwable: Throwable? = null) {
        Log.e(TAG, message, throwable)
        report(message, throwable, SentryLevel.ERROR)
    }

    /**
     * AUNTIEOS-ADMIN-19 / AUNTIEOS-ADMIN-W: a transport failure (device offline,
     * cannot reach our servers) or an FCM/Play-Services "push isn't available on
     * this device" failure is not an application defect, so it does not get a
     * Sentry error event: that would report every offline read as a bug for as
     * long as the device stays offline. It still gets a breadcrumb, carrying the
     * exception's own class and message, so it is visible on the timeline of a
     * *real* error reported moments later from the same session.
     * AUNTIEOS-ADMIN-21: that includes an offline failure wrapped under another
     * exception, and Firebase Auth's own [com.google.firebase.FirebaseNetworkException];
     * see [isOfflineFailure].
     *
     * #1067 (AUNTIEOS-ADMIN-1X, AUNTIEOS-ADMIN-1Z): a coroutine cancellation,
     * bare or chained under a wrapper, is a scope being torn down (Compose
     * leaving composition, a ViewModel clearing), not an error. It is dropped
     * entirely, not even a breadcrumb: it fires on every navigation away from
     * a screen with a load in flight and would only crowd the timeline.
     */
    private fun report(message: String, throwable: Throwable?, level: SentryLevel) {
        when {
            throwable == null -> Sentry.captureMessage(message, level)
            isCancellation(throwable) -> Unit
            isQuietFailure(throwable) -> {
                Sentry.addBreadcrumb(
                    "$message (${throwable.javaClass.simpleName}: ${throwable.message})"
                )
            }
            else -> Sentry.captureException(throwable)
        }
    }

    /**
     * Whether [throwable] is the device being offline (or push being
     * unavailable), so it is a breadcrumb rather than an event. Walking the
     * cause chain reads `cause` on every link, and a log call must never throw
     * into its caller: if that read fails, the error is reported as usual, so
     * nothing is hidden by the check itself.
     */
    private fun isQuietFailure(throwable: Throwable): Boolean =
        try {
            isOfflineFailure(throwable) || isFcmUnavailable(throwable)
        } catch (e: RuntimeException) {
            false
        }
}
