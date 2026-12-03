package com.tribetails.auntieos

import io.mockk.clearAllMocks
import io.mockk.unmockkAll
import org.junit.rules.ExternalResource

/**
 * #2308: drops what MockK keeps after a test class ends.
 *
 * MockK registers every mock in a process-wide handler map and never removes a
 * plain `mockk()` from it (only object, static and constructor mocks have a
 * dispose step), so each mock stays reachable for the rest of the run. Its
 * recorded calls go with it: a suspend call records the caller's continuation,
 * which holds the ViewModel that made the call, and a stubbed flow holds its
 * collectors. `clearAllMocks()` empties every mock's recorded calls and
 * answers, so those ViewModels (and the Application they hold) can go even
 * though the emptied mocks themselves stay. `unmockkAll()` undoes any object,
 * static or constructor mock a test left behind.
 *
 * Use it as a class rule:
 * `companion object { @JvmField @ClassRule val releaseMocks = ReleaseMocksRule() }`,
 * or as `@get:Rule` where the class already has a private companion. Either is
 * safe: tests run one class at a time in one worker, JUnit 4 builds a new test
 * instance per test, and no test keeps a mock in a companion or top-level
 * object, so no later test depends on a stub this clears.
 */
class ReleaseMocksRule : ExternalResource() {
    override fun after() {
        clearAllMocks()
        unmockkAll()
    }
}
