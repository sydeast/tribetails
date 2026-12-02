package com.kinfolk.portal

import org.junit.Assert.assertNotNull
import org.junit.Assert.assertSame
import org.junit.Assert.assertTrue
import org.junit.Test
import org.junit.runner.RunWith
import org.robolectric.RobolectricTestRunner
import org.robolectric.RuntimeEnvironment
import org.robolectric.annotation.Config

/**
 * #2306: `KinfolkPortalApplication.onCreate` installs the on-disk crash
 * handler. It used to install a new one on every call, each holding the
 * previous handler and its own Application; Robolectric builds an Application
 * per test method in one JVM, so every Application a run made stayed in
 * memory. The admin app had the same leak (#2301).
 */
@RunWith(RobolectricTestRunner::class)
@Config(sdk = [35])
class PortalCrashHandlerTest {

    private val app: KinfolkPortalApplication
        get() = RuntimeEnvironment.getApplication() as KinfolkPortalApplication

    @Test
    fun startingTheApplicationAgainDoesNotStackAnotherCrashHandler() {
        // Robolectric has already run onCreate once for this test.
        val installed = Thread.getDefaultUncaughtExceptionHandler()
        assertNotNull("app startup installs the on-disk crash handler", installed)

        app.onCreate()
        app.onCreate()

        assertSame(
            "every onCreate wrapped the previous handler, keeping every Application reachable",
            installed,
            Thread.getDefaultUncaughtExceptionHandler(),
        )
    }

    @Test
    fun theCrashHandlerWritesTheReportForTheCurrentApplication() {
        val crashFile = app.getFileStreamPath("last_crash.txt")
        crashFile.delete()

        Thread.getDefaultUncaughtExceptionHandler()!!
            .uncaughtException(Thread.currentThread(), IllegalStateException("boom-2306"))

        assertTrue("the crash report was not written for this Application", crashFile.exists())
        assertTrue(crashFile.readText().contains("boom-2306"))
        crashFile.delete()
    }
}
