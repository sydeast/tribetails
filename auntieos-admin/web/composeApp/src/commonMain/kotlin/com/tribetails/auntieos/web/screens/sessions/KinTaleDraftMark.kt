package com.tribetails.auntieos.web.screens.sessions

import androidx.compose.runtime.compositionLocalOf
import com.tribetails.auntieos.web.data.KinCareReport

/**
 * #2257: the Auntie Time card says when its visit already has a saved KinTale
 * draft: the button reads "Finish the KinTale" and reopens it (#2040).
 *
 * The board reads the same reports stream the composer finds the draft in, and
 * applies the composer's test (`newestSavedDraft`): positively a DRAFT, never
 * sent, tied to a visit. So the card says "Finish" exactly when the button
 * reopens a draft. Provided beside [LocalAuntieTimeZone]; empty until the read
 * answers, and on a failed read, so the button keeps its usual words.
 */
internal val LocalKinTaleDraftVisits = compositionLocalOf<Set<String>> { emptySet() }

/** The visit ids with a saved, unsent KinTale draft. Pure; unit-tested. */
internal fun visitsWithSavedDraft(reports: List<KinCareReport>): Set<String> =
    reports.filter {
        it.sessionId.isNotBlank() && it.status.trim().uppercase() == "DRAFT" && it.sentAt.isBlank()
    }.map { it.sessionId.trim() }.toSet()

/** The card button's words, by whether the visit has a saved draft. */
internal fun sendTheKinTaleLabel(hasDraft: Boolean): String =
    if (hasDraft) "Finish the KinTale" else "Send the KinTale"
