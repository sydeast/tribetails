package com.kinfolk.portal

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals

/**
 * #2137: a backticked test name becomes part of a compiled class name (the
 * `runTest { }` lambda's class carries it). A non-ASCII character there, an em
 * dash in two names, made every MyTribe Gradle test task fail before a single
 * test ran on a machine whose default encoding is not UTF-8. Test names stay
 * plain ASCII.
 */
class AsciiTestNamesTest {
    private val backtickedName = Regex("fun `([^`]*)`")

    @Test
    fun everyBacktickedTestNameIsPlainAscii() {
        // Gradle runs this with the project directory (mytribe/) as the working directory.
        val src = File("src")
        val offenders = src.walkTopDown()
            .filter { it.isFile && it.extension == "kt" }
            .flatMap { file ->
                backtickedName.findAll(file.readText()).map { it.groupValues[1] }
                    .filter { name -> name.any { it.code > 0x7E } }
                    .map { name -> "${file.relativeTo(src)}: $name" }
            }
            .toList()
        assertEquals(emptyList(), offenders)
        // Guard against the scan silently finding nothing (a wrong working directory).
        check(src.resolve("commonTest").isDirectory) { "src/commonTest not found from ${File(".").absolutePath}" }
    }
}
