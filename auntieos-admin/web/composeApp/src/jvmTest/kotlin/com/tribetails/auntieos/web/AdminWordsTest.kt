package com.tribetails.auntieos.web
import java.io.File
import kotlin.test.Test
import kotlin.test.assertEquals
import kotlin.test.assertTrue
import kotlin.test.fail
/**
 * #2916: the Admin reads Kin, Kinfolk, KinCare, KinTale, Auntie and Tribe. Not
 * "client", "pet", "sitter", "Visit Report" or a lower-case "kinfolk"; no vendor
 * name for the upload service, no "AI recap", US spelling ("meters").
 *
 * The desktop half of `auntieos-admin/src/adminWords.test.ts`. Desktop is not
 * built by CI, so this runs with the rest of `:composeApp:jvmTest` by hand.
 */
class AdminWordsTest {

    private data class Rule(val name: String, val test: Regex, val allow: (String) -> Boolean = { false })
    private val rules = listOf(
        Rule("lower-case kinfolk", Regex("""(?<![\w./$-])kinfolk(?![\w:/=-]|\.[a-z])""")),
        Rule(
            "client, pet or sitter",
            Regex("""\b(clients?|pets?|sitters?)\b""", RegexOption.IGNORE_CASE),
            // Google and Stripe call their own credential a "client"; that is their word.
            allow = { Regex("OAuth|Google accepted|Stripe Connect client ID", RegexOption.IGNORE_CASE).containsMatchIn(it) },
        ),
        Rule(
            "the upload service's vendor name",
            Regex("""cloudinary""", RegexOption.IGNORE_CASE),
            allow = { Regex("""cloudinary\.com|/api/cloudinary""", RegexOption.IGNORE_CASE).containsMatchIn(it) },
        ),
        Rule("Visit Report", Regex("""visit[ _-]reports?\b""", RegexOption.IGNORE_CASE), allow = { it == "visit_report" }),
        Rule("AI recap", Regex("""\bAI (recap|summary)\b""", RegexOption.IGNORE_CASE)),
        Rule("British spelling", Regex("""\bmetres?\b""", RegexOption.IGNORE_CASE)),
    )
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
    /** A sentence or a label, not a key: it has a space, or it starts with a capital. */
    private fun isReadable(text: String): Boolean {
        val t = text.trim()
        if (t.isEmpty()) return false
        if (t.any { it.isWhitespace() }) return true
        return t[0].isUpperCase() && t.all { it.isLetter() }
    }
    private fun offenders(src: String, name: String): List<String> =
        withoutComments(src).lines().flatMapIndexed { index, line ->
            // Log lines and developer checks are not what a person reads.
            if (Regex("""AuntieLog\.|\bLog\.|require\(|Regex\(""").containsMatchIn(line)) return@flatMapIndexed emptyList<String>()
            literal.findAll(line)
                .map { it.groupValues[1].replace(Regex("""\$\{[^}]*\}|\$\w+"""), " ") }
                .filter { isReadable(it) && !it.startsWith("^") }
                .flatMap { text ->
                rules.filter { it.test.containsMatchIn(text) && !it.allow(text) }
                    .map { "$name:${index + 1}: [${it.name}] ${text.trim().take(90)}" }
            }.toList()
        }

    private fun sources(): List<File> {
        var dir: File? = File(System.getProperty("user.dir") ?: ".").absoluteFile
        while (dir != null) {
            if (File(dir, "src/commonMain/kotlin").isDirectory) {
                return listOf("src/commonMain/kotlin", "src/jvmMain/kotlin")
                    .map { File(dir, it) }
                    .filter { it.isDirectory }
                    .flatMap { d -> d.walkTopDown().filter { it.isFile && it.extension == "kt" }.toList() }
            }
            dir = dir.parentFile
        }
        fail("Could not find src/commonMain/kotlin above ${System.getProperty("user.dir")}")
    }
    @Test
    fun scannerCatchesWhatItIsMeantTo() {
        val hits = offenders(
            """val a = "Talk to your kinfolk"
            |val b = "kinfolk"
            |val c = "Arrival must be within (metres)"
            |// "a client in a comment"
            """.trimMargin(),
            "x.kt",
        )
        assertEquals(2, hits.size, hits.toString())
    }
    @Test
    fun readsARealSetOfFiles() {
        assertTrue(sources().size > 150, "found only ${sources().size} source files")
    }
    @Test
    fun noStringTheAdminCanReadBreaksTheHouseWords() {
        val found = sources().flatMap { offenders(it.readText(), it.name) }
        assertEquals(emptyList(), found, "admin words (#2916):\n" + found.joinToString("\n"))
    }
}
