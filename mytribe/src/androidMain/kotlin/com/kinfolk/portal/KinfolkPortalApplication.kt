package com.kinfolk.portal

import android.app.Application
import android.content.Context
import android.os.Build
import android.util.Log
import com.kinfolk.portal.config.MapboxPortalConfig
import io.sentry.android.core.SentryAndroid

class KinfolkPortalApplication : Application() {

    override fun onCreate() {
        super.onCreate()
        appContext = applicationContext

        // Read any pre-Sentry crash from the previous launch. Forwarded to
        // Sentry after init so cold-launch crashes that pre-empt Sentry are
        // still visible in the dashboard.
        val priorCrashReport = readPreviousCrashReport(applicationContext)

        // Install the uncaught-exception handler BEFORE Sentry init so even a
        // crash inside Sentry.init() leaves a stacktrace on disk for the next
        // launch to recover.
        installDefensiveCrashHandler(applicationContext)

        // The Maps SDK's access token, set here and nowhere else, because
        // Application.onCreate is the only place that runs before every Activity
        // and Composable - including RouteMap, the one screen element that
        // builds a MapView. Issue #520: a kinfolk watching a KinCare visit has
        // to see actual streets, and Maps SDK v11 cannot load a style without a
        // credential.
        //
        // Deliberately NOT inside the isRobolectric guard below. Sentry is
        // skipped under test because it leaks events into the production
        // project; this leaks nothing, and it is the thing the test observes.
        // applyAccessToken swallows the UnsatisfiedLinkError the native SDK
        // raises under Robolectric and records that startup did its part.
        val mapboxToken = MapboxPortalConfig.applyAccessToken(BuildConfig.MAPBOX_PUBLIC_TOKEN)
        if (mapboxToken is MapboxPortalConfig.TokenApplication.NoTokenConfigured) {
            // Not a crash and not a user-facing error: RouteMap draws the Canvas
            // polyline instead, which is what shipped before #520.
            Log.w(TAG, "No MAPBOX_PUBLIC_TOKEN in this build: routes draw without a basemap")
        }

        // Skip Sentry under Robolectric so unit-test runs don't pollute the
        // production project (see AUNTIEOS-ADMIN-4 retrofit-404 incident:
        // 67 fake "users" / 476 events from robolectric runs reporting to
        // prod). FINGERPRINT under Robolectric contains "robolectric".
        val isRobolectric =
            Build.FINGERPRINT?.contains("robolectric", ignoreCase = true) == true
        if (!isRobolectric && SENTRY_DSN.isNotBlank()) {
            try {
                SentryAndroid.init(this) { options ->
                    options.dsn = SENTRY_DSN
                    options.environment = "production"
                    options.release = "com.kinfolk.portal@0.2.0+2"
                    options.isEnableAutoSessionTracking = true
                    // #1067: a coroutine cancellation is never an error event.
                    options.setBeforeSend { event, _ ->
                        if (com.kinfolk.portal.error.isCancellation(event.throwable)) null else event
                    }
                }
                if (priorCrashReport != null) {
                    io.sentry.Sentry.captureMessage(
                        "pre-sentry-crash recovered from disk\n$priorCrashReport",
                        io.sentry.SentryLevel.FATAL
                    )
                }
            } catch (t: Throwable) {
                Log.e(TAG, "Sentry init failed", t)
            }
        }

        // No App Check here (R3 ruling, 2026-09-27,
        // mytribe/docs/O3_APP_CHECK_RULING_2026-07-13.md), superseding O-3's
        // D1/Phase 2. This app is sideloaded and will never be in the Play
        // Console, so Play Integrity could never verify a token: every launch
        // spent one failed attestation request and a captured Sentry
        // exception for a check the server does not enforce on Android (App
        // Check is log-only). The debug provider is removed with it: nothing
        // outside this file ever read the attestation state it fed, so a
        // developer registering a debug token bought nothing. Sign-in plus
        // the callables' own rate limits (functions/src/lib/rateLimit.ts,
        // functions/src/auth/loginSecurity.ts) are what actually guard this
        // app.
    }

    companion object {
        private const val TAG = "KinfolkPortalApp"

        // Public DSN — sentry-android DSNs are designed to be embedded in
        // shipped binaries. Rate-limit + project-scope are enforced server-side.
        private const val SENTRY_DSN =
            "https://30ae974c24b363cfd621ad377924d4a1@o4511074771533824.ingest.us.sentry.io/4511343937847296"

        @Volatile
        var appContext: Context? = null
            private set
    }
}

private const val CRASH_FILE = "last_crash.txt"

/**
 * Where the crash handler below writes: the Application that most recently ran
 * `onCreate`. Held apart from the handler so the handler is installed once per
 * process and never again.
 */
@Volatile
private var crashReportContext: Context? = null
private var crashHandlerInstalled = false
/**
 * Installs the on-disk crash handler ONCE, and points it at [ctx].
 *
 * #2306: it used to wrap whatever default handler was already there on every
 * call, capturing that handler and [ctx]. On a device that is one wrapper per
 * process. Under Robolectric a new Application is built for every test method
 * in one JVM, so the chain kept every Application the run had made reachable
 * from a JVM-wide static: the leak that ran the admin Android suite out of
 * memory (#2301). A second call now only moves [crashReportContext].
 */
@Synchronized
private fun installDefensiveCrashHandler(ctx: Context) {
    crashReportContext = ctx
    if (crashHandlerInstalled) return
    crashHandlerInstalled = true
    val prior = Thread.getDefaultUncaughtExceptionHandler()
    Thread.setDefaultUncaughtExceptionHandler { thread, throwable ->
        try {
            val sb = StringBuilder()
            sb.append("thread=").append(thread.name).append('\n')
            sb.append("when=").append(System.currentTimeMillis()).append('\n')
            sb.append("os.sdk=").append(Build.VERSION.SDK_INT).append('\n')
            sb.append("device=").append(Build.MANUFACTURER).append(' ').append(Build.MODEL).append('\n')
            sb.append("fingerprint=").append(Build.FINGERPRINT).append('\n')
            sb.append("---\n")
            sb.append(android.util.Log.getStackTraceString(throwable))
            crashReportContext?.openFileOutput(CRASH_FILE, Context.MODE_PRIVATE)
                ?.use { it.write(sb.toString().toByteArray()) }
        } catch (_: Throwable) {
            // best-effort — do not mask the original crash
        }
        prior?.uncaughtException(thread, throwable)
    }
}

private fun readPreviousCrashReport(ctx: Context): String? {
    return try {
        val f = ctx.getFileStreamPath(CRASH_FILE) ?: return null
        if (!f.exists()) return null
        val text = f.readText()
        android.util.Log.e("KinfolkPortalApp", "Recovered prior-launch crash:\n$text")
        f.delete()
        text
    } catch (_: Throwable) {
        null
    }
}
