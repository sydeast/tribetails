package com.tribetails.auntieos.web.screens.communicate

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.staticCompositionLocalOf
import androidx.compose.ui.Modifier
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.ui.components.AuntieChipGroup
import com.tribetails.auntieos.web.ui.components.AuntieFieldLabel

/**
 * #2725 ruling, 2026-12-01: two writing voices, Auntie and LAINA (the owner's
 * professional pen name). The owner chooses, on each message she writes and
 * sends, which of them it teaches, and she can ask either one for a draft.
 *
 * The wire values are the server's (`mytribe/functions/src/lib/voiceTraining.ts`
 * and `auntieos-admin/web/functions/voices.js`); admin web keeps the same ones
 * in `src/lib/voices.ts`, Android in `ui/communicate/WritingVoice.kt`. Auntie
 * is the default: a send that carries no choice teaches Auntie, as every send
 * did before.
 */
enum class WritingVoice(val wire: String, val label: String) {
    AUNTIE("auntie", "Auntie"),
    LAINA("laina", "LAINA"),
    ;

    /**
     * The `voice` a generate request carries: LAINA's name, or nothing at all
     * for Auntie. The server refuses a blank voice, so Auntie's is left out.
     */
    val requestValue: String? get() = if (this == LAINA) wire else null

    companion object {
        /** The voice the generator says wrote a draft; anything but LAINA is Auntie. */
        fun fromWire(raw: String?): WritingVoice = if (raw?.trim() == LAINA.wire) LAINA else AUNTIE
    }
}

/** What the owner picks on a send: the voice it teaches, or both. */
enum class TrainsChoice(val label: String, val voices: List<String>) {
    AUNTIE("Auntie", listOf(WritingVoice.AUNTIE.wire)),
    LAINA("LAINA", listOf(WritingVoice.LAINA.wire)),
    BOTH("Both", listOf(WritingVoice.AUNTIE.wire, WritingVoice.LAINA.wire)),
}

/**
 * Auntie, unless the owner picks. An Auntie is never offered the choice, so her
 * sends carry this, as admin web's do; the server keeps only the owner's choice
 * anyway, and reads anyone else's send as Auntie's.
 */
val DEFAULT_TRAINS_CHOICE = TrainsChoice.AUNTIE

/**
 * #2725: what Ask LAINA says when the generator answering does not write as
 * LAINA yet (it answers as Auntie and names no voice). Her draft is never shown
 * under her name when Auntie wrote it. Admin web and Android say the same.
 */
const val LAINA_NOT_READY_COPY = "LAINA cannot write drafts yet. Ask Auntie for now."

/**
 * Null when the generator answered in the voice that was asked. When LAINA was
 * asked and the reply does not say LAINA wrote it, the words to show instead.
 */
fun voiceMismatch(asked: WritingVoice, answered: String?): String? =
    if (asked == WritingVoice.LAINA && WritingVoice.fromWire(answered) != WritingVoice.LAINA) LAINA_NOT_READY_COPY else null

/** "Auntie is writing…", "Ask LAINA again", "Ask Auntie": one Ask button's words. */
fun askVoiceLabel(voice: WritingVoice, generating: WritingVoice?, hasAskedBefore: Boolean): String = when {
    generating == voice -> "${voice.label} is writing…"
    hasAskedBefore -> "Ask ${voice.label} again"
    else -> "Ask ${voice.label}"
}

/** The label over an offered draft: whose words they are. */
fun voiceDraftLabel(voice: WritingVoice): String = "${voice.label}'s draft"

/**
 * #2725: whether the signed-in person is an Auntie, provided by the signed-in
 * app from the same claim read Home uses. LAINA is the owner's own pen name, so
 * an Auntie is never offered her nor the Teaches choice. Unprovided, it reads
 * as an Auntie: the choice stays hidden until the app says otherwise.
 */
val LocalIsAuntie = staticCompositionLocalOf { true }

/**
 * #2725: the "Teaches" choice on a send the owner wrote: Auntie, LAINA or Both.
 * Auntie is preselected by the caller. Drawn only for the owner ([visible]).
 */
@Composable
fun VoiceChoice(
    value: TrainsChoice,
    onChange: (TrainsChoice) -> Unit,
    visible: Boolean,
    enabled: Boolean = true,
    modifier: Modifier = Modifier,
) {
    if (!visible) return
    Column(modifier = modifier, verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2)) {
        AuntieFieldLabel(text = "Teaches")
        AuntieChipGroup(
            options = TrainsChoice.entries.toList(),
            selected = setOf(value),
            onSelectionChange = { next -> next.firstOrNull()?.let(onChange) },
            label = { it.label },
            singleSelect = true,
            enabled = { enabled },
        )
    }
}
