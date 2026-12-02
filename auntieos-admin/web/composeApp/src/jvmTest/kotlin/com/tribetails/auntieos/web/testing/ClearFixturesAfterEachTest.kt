package com.tribetails.auntieos.web.testing

import com.tribetails.auntieos.web.data.JvmFirestoreFixtures
import org.junit.platform.engine.TestExecutionResult
import org.junit.platform.launcher.TestExecutionListener
import org.junit.platform.launcher.TestIdentifier

/**
 * #2179: every desktop JVM test starts from empty fixtures.
 *
 * [JvmFirestoreFixtures] is one object for the whole test JVM. About forty
 * classes never cleared it, so a test that asserted "no callable was sent" or
 * read `callablePayloads.single()` passed or failed on whichever class Gradle
 * ran before it (`AuntieTimeKinTaleRenderTest` after `CreateInvoiceClientTest`).
 *
 * Registered through `META-INF/services`, so it runs for every test with no
 * change to any test class. It clears AFTER each test, once its `@After` has
 * run, rather than before: JUnit 4 builds the test instance before it reports
 * the test started, so a class that sets fixtures in a property initializer
 * would have them wiped by a clear-before. Every test therefore ends clean,
 * and the first test of the run starts from the object's empty state.
 */
class ClearFixturesAfterEachTest : TestExecutionListener {
    override fun executionFinished(testIdentifier: TestIdentifier, testExecutionResult: TestExecutionResult) {
        if (testIdentifier.isTest) JvmFirestoreFixtures.clear()
    }
}
