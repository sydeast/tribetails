package com.kinfolk.portal.testing

import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail

/**
 * #2920 (a regression of #1825), the Android half of the web test
 * `householdWords.test.ts`.
 *
 * A household reads KinCare, Kin, Kinfolk, KinTale, Auntie and Tribe. Never
 * visit, pet, client or sitter, and never she, her or his for an Auntie or a
 * Kinfolk. #1825 was closed with one pass over two screens and no test, so every
 * string added after it was free to bring the word back. This reads every string
 * literal in the app's source.
 *
 * A lowercase one-word literal ("visit", "pets.updated") is an id, a key or a
 * tag and is not read. A one-word literal that starts with a capital is a label
 * and is.
 */
class HouseholdWordsTest {

    private val banned = Regex("""\b(visits?|pets?|clients?|sitters?|she|her|hers|his|him)\b""", RegexOption.IGNORE_CASE)

    private fun moduleRoot(): File {
        var dir: File? = File(System.getProperty("user.dir")).absoluteFile
        while (dir != null) {
            if (File(dir, "src/commonMain").isDirectory && File(dir, "build.gradle.kts").isFile) return dir
            dir = dir.parentFile
        }
        fail("Could not find the mytribe module root from ${System.getProperty("user.dir")}")
    }

    private fun sources(): List<File> {
        val root = moduleRoot()
        return listOf("src/commonMain", "src/androidMain", "src/firebaseMain")
            .map { File(root, it) }
            .filter { it.isDirectory }
            .flatMap { dir -> dir.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList() }
    }

    /** Source with comments blanked, keeping line numbers. */
    private fun withoutComments(src: String): String {
        val out = StringBuilder()
        var i = 0
        var inString = false
        while (i < src.length) {
            val c = src[i]
            val d = src.getOrNull(i + 1)
            if (!inString && c == '/' && d == '/') {
                while (i < src.length && src[i] != '\n') i++
                continue
            }
            if (!inString && c == '/' && d == '*') {
                val end = src.indexOf("*/", i + 2).let { if (it == -1) src.length else it + 2 }
                for (k in i until end) out.append(if (src[k] == '\n') '\n' else ' ')
                i = end
                continue
            }
            if (c == '\\' && inString) {
                out.append(c).append(d ?: ' ')
                i += 2
                continue
            }
            if (c == '"') inString = !inString
            if (c == '\n') inString = false
            out.append(c)
            i++
        }
        return out.toString()
    }

    private val literal = Regex(""""((?:[^"\\\n]|\\.)*)"""")

    private fun isReadable(text: String): Boolean {
        val t = text.trim()
        if (t.isEmpty()) return false
        if (t.any { it.isWhitespace() }) return true
        return t[0].isUpperCase() && t.all { it.isLetter() }
    }

    private fun offenders(src: String, name: String): List<String> =
        withoutComments(src).lines().flatMapIndexed { index, line ->
            literal.findAll(line)
                .map { it.groupValues[1] }
                .filter { isReadable(it) && banned.containsMatchIn(it) }
                .map { "$name:${index + 1}: ${it.trim().take(90)}" }
                .toList()
        }

    @Test
    fun scannerCatchesWhatItIsMeantTo() {
        val hits = offenders("""val a = "Book a visit"
            |val b = "visit"
            |val c = "Tell her"
            |// "a visit in a comment"
        """.trimMargin(), "x.kt")
        assertEquals(2, hits.size, hits.toString())
    }

    @Test
    fun readsARealSetOfFiles() {
        assertTrue(sources().size > 80, "found only ${sources().size} source files")
    }

    @Test
    fun noStringAHouseholdCanReadSaysVisitPetClientSitterSheHerOrHis() {
        val root = moduleRoot()
        val found = sources().flatMap { offenders(it.readText(), it.relativeTo(root).path) }
        assertEquals(emptyList(), found, "household words (#2920):\n" + found.joinToString("\n"))
    }
}
