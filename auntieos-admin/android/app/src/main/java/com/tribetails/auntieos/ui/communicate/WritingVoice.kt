package com.tribetails.auntieos.ui.communicate

import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Column
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.setValue
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.ui.components.AuntieChipGroup
import com.tribetails.auntieos.ui.components.AuntieFieldLabel
import com.tribetails.auntieos.ui.theme.AuntieTheme

/**
 * #2725 ruling, 2026-12-01: two writing voices, Auntie and LAINA (the owner's
 * professional pen name). The owner chooses, on each message she writes and
 * sends, which of them it teaches, and she can ask either one for a draft.
 *
 * The wire values are the server's (`mytribe/functions/src/lib/voiceTraining.ts`
 * and `auntieos-admin/web/functions/voices.js`); admin web keeps the same ones
 * in `src/lib/voices.ts`. A household send starts on Auntie, as every send did
 * before; a send outside the tribe starts on None (ruling 2026-12-03).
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

/**
 * What the owner picks on a send: the voice it teaches, both, or (outside the
 * tribe only) none. [NONE] goes to the server as an empty list, which it keeps
 * as "not learned from"; a list is never left out and never a blank string.
 */
enum class TrainsChoice(val label: String, val voices: List<String>) {
    NONE("None", emptyList()),
    AUNTIE("Auntie", listOf(WritingVoice.AUNTIE.wire)),
    LAINA("LAINA", listOf(WritingVoice.LAINA.wire)),
    BOTH("Both", listOf(WritingVoice.AUNTIE.wire, WritingVoice.LAINA.wire)),
}

/** The choices a send offers: None only on a send outside the tribe. */
fun trainsChoices(withNone: Boolean): List<TrainsChoice> =
    TrainsChoice.values().filter { withNone || it != TrainsChoice.NONE }

/**
 * Where a household send starts: Auntie, unless the owner picks. An Auntie is
 * never offered the choice, so her sends carry this, as admin web's do; the
 * server keeps only the owner's choice anyway.
 */
val DEFAULT_TRAINS_CHOICE = TrainsChoice.AUNTIE

/**
 * Ruling 2026-12-03: an email or text to someone outside the tribe (Send
 * outside the tribe) teaches no voice unless the owner ticks one, so it starts
 * on None. Household sends start on [DEFAULT_TRAINS_CHOICE].
 */
val OUTSIDE_TRAINS_CHOICE = TrainsChoice.NONE
/**
 * Ruling 2026-12-03: is this text thread with someone outside the tribe? A
 * thread that names no household (no kinfolkId, not on the roster) is.
 */
fun isOutsideThread(kinfolkId: String?): Boolean = kinfolkId.isNullOrBlank()
/**
 * Where an Inbox or Messaging text reply starts: Auntie on a household's
 * thread, None on a thread that names no household.
 */
fun replyTrainsChoice(kinfolkId: String?): TrainsChoice =
    if (isOutsideThread(kinfolkId)) OUTSIDE_TRAINS_CHOICE else DEFAULT_TRAINS_CHOICE

/**
 * #2725: what Ask LAINA says when the generator answering does not write as
 * LAINA yet (it answers as Auntie and names no voice). Her draft is never shown
 * under her name when Auntie wrote it. Admin web says the same.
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
 * #2725: is this sign-in the owner? Null until the claim is read, false on any
 * failure, so LAINA and the voice choice stay hidden from an Auntie and from
 * a sign-in whose role could not be read.
 */
@Composable
fun rememberIsOwner(): Boolean {
    val repository = remember { AuntieOSApp.instance.repository }
    var isOwner by remember { mutableStateOf(false) }
    LaunchedEffect(Unit) { isOwner = repository.isCurrentUserOwner().getOrDefault(false) }
    return isOwner
}

internal const val VOICE_CHOICE_TAG = "voice-choice"

/** #2913: what the choice does. "Teaches" named no voice and no message. */
const val VOICE_LEARNS_FROM_MESSAGE = "Which voice learns from this message"

/** #2913: on an AI draft only the owner's edits teach, so the label says edits. */
const val VOICE_LEARNS_FROM_EDITS = "Which voice learns from your edits"

/**
 * #2725: which writing voice learns from what the owner wrote: Auntie, LAINA or Both,
 * and None too when [withNone] (a send outside the tribe). The caller holds the
 * starting value. Drawn only for the owner ([visible]).
 */
@Composable
fun VoiceChoice(
    value: TrainsChoice,
    onChange: (TrainsChoice) -> Unit,
    visible: Boolean,
    enabled: Boolean = true,
    withNone: Boolean = false,
    legend: String = VOICE_LEARNS_FROM_MESSAGE,
    modifier: Modifier = Modifier,
) {
    if (!visible) return
    Column(
        modifier = modifier.testTag(VOICE_CHOICE_TAG),
        verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space2),
    ) {
        AuntieFieldLabel(text = legend)
        AuntieChipGroup(
            options = trainsChoices(withNone),
            selected = setOf(value),
            onSelectionChange = { next -> next.firstOrNull()?.let(onChange) },
            label = { it.label },
            singleSelect = true,
            enabled = { enabled },
        )
    }
}
