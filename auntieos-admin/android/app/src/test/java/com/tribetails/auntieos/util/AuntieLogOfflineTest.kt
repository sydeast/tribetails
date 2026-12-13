package com.tribetails.auntieos.util

import com.google.firebase.FirebaseNetworkException
import io.mockk.every
import io.mockk.mockkStatic
import io.mockk.unmockkStatic
import io.mockk.verify
import io.sentry.Sentry
import io.sentry.SentryLevel
import io.sentry.protocol.SentryId
import java.util.concurrent.ExecutionException
import org.junit.After
import org.junit.Before
import org.junit.Test

/**
 * AUNTIEOS-ADMIN-21: a phone with no connection failed its callable's token
 * fetch with an `ExecutionException` over a [FirebaseNetworkException], and
 * [AuntieLog] reported it to Sentry as an error. It is the device being
 * offline, so it is a breadcrumb. A real exception under the same wrapper
 * still goes through.
 */
class AuntieLogOfflineTest {

    @Before
    fun setUp() {
        mockkStatic(Sentry::class)
        every { Sentry.captureException(any()) } returns SentryId.EMPTY_ID
        every { Sentry.captureMessage(any(), any<SentryLevel>()) } returns SentryId.EMPTY_ID
        every { Sentry.addBreadcrumb(any<String>()) } returns Unit
    }

    @After
    fun tearDown() {
        unmockkStatic(Sentry::class)
    }

    @Test
    fun `a wrapped Firebase network failure is a breadcrumb, not an event`() {
        val offline = ExecutionException(
            "1 out of 2 underlying tasks failed",
            FirebaseNetworkException("A network error has occurred."),
        )
        AuntieLog.e("Twilio Voice token mint failed", offline)
        AuntieLog.w("Twilio Voice token mint failed", offline)
        verify(exactly = 0) { Sentry.captureException(any()) }
        verify(exactly = 2) { Sentry.addBreadcrumb(any<String>()) }
    }

    @Test
    fun `a real error under the same wrapper is still captured`() {
        val real = ExecutionException("wrapped", IllegalStateException("bad response shape"))
        AuntieLog.e("Twilio Voice token mint failed", real)
        verify(exactly = 1) { Sentry.captureException(real) }
    }
}
