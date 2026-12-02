package com.kinfolk.portal.portal

import com.kinfolk.portal.components.RoutePoint

/** Same shape KinTaleMedia already has (WriteDtos.kt), minus `expiresAtMs` — the list response is a preview, not the gallery's signed-URL contract. */
data class KinTaleThumb(
    val id: String,
    val url: String,
    val contentType: String?,
)

/** One care task the Auntie's checklist recorded as DONE for this visit (task-25, P4). */
data class KinTaleChecklistItem(
    val key: String,
    val text: String,
    /**
     * #2056: the Kin this task was done for, by name. Empty on a once-per-visit
     * task, when no name could be read, and from an older deployed function.
     */
    val kinNames: List<String> = emptyList(),
)

/** #2051: one Kin's mood on a sent tale, the Kin by name and the mood in the template's words. */
data class KinTaleMood(
    val kinName: String,
    /** `"😊 Happy"`, or the label alone when the template has no emoji. */
    val mood: String,
)

data class KinTale(
    val id: String,
    /**
     * The Auntie-written headline `getMyKinTales` sends as `title` (#2166).
     * Empty for a tale that has none (one written before titles existed);
     * the cards then fall back to the body's opening, as the web portal does.
     */
    val title: String = "",
    val body: String,
    val authorDisplayName: String?,
    val mediaIds: List<String>,
    val sentAtMs: Long?,
    /**
     * The stored `sentAt` text, sent only when [sentAtMs] is null (a migrated
     * row whose free text holds no readable date), so the card shows what was
     * stored instead of nothing (#1775).
     */
    val sentAtText: String? = null,
    val shared: Boolean,
    /** Optional GPS visit route forwarded by AuntieOS on DEPARTED. Empty list = no route. */
    val gpsRoute: List<RoutePoint> = emptyList(),
    /** Optional summary metrics. Null when AuntieOS did not include them. */
    val gpsDistanceMeters: Double? = null,
    val gpsDurationSeconds: Long? = null,
    /**
     * Preview media for the feed card's thumbnail strip (task-24, P3):
     * at most the first 8 of `mediaIds`, resolved server-side. Empty on an
     * older deployed function that doesn't send `thumbs` yet, same as a
     * tale with no media — the screen can't tell the two apart and doesn't
     * need to (no row is the correct render for both).
     */
    val thumbs: List<KinTaleThumb> = emptyList(),
    /**
     * When the Auntie arrived / departed, resolved server-side from the
     * visit's session (task-25, P4). Null means not recorded — never zero,
     * never "now". `departedAtIso` can be null while `arrivedAtIso` is set (a
     * departure that was never stamped).
     */
    val arrivedAtIso: String? = null,
    val departedAtIso: String? = null,
    /**
     * Care tasks checked done on this visit. CHECKED ITEMS ONLY — an item
     * that wasn't checked has no entry here and must never be shown as "not
     * done" (the source data can't tell "left undone" apart from "not
     * applicable to this visit"). Empty when nothing was recorded.
     */
    val checklist: List<KinTaleChecklistItem> = emptyList(),
    /**
     * #2056: what the tale is about. Each is absent on a tale with no visit
     * behind it and from an older deployed function. [visitDate] is the
     * business day of the visit, `YYYY-MM-DD`; print it with
     * `kinTaleVisitDayLabel`. [kinNames] are names, never ids.
     */
    val serviceLabel: String? = null,
    val visitDate: String? = null,
    val kinNames: List<String> = emptyList(),
    /** #2051: each Kin's mood. Empty when none, and from an older deployed function. */
    val kinMoods: List<KinTaleMood> = emptyList(),
)

data class KinTalesResult(
    val tales: List<KinTale>,
    val hasMore: Boolean,
)

data class ShareLinkCreated(
    val shareId: String,
    val shareUrl: String,
)

enum class CommentAuthorRole { Kinfolk, Admin, Guest }

data class KinTaleComment(
    val id: String,
    val authorRole: CommentAuthorRole,
    val authorDisplayName: String?,
    /** The writer's sign-in uid, for marking the reader's own comment (#2378). Null for a guest. */
    val authorUid: String? = null,
    /**
     * False when [authorDisplayName] is the household's name rather than the
     * person's, so the reader's own comment reads "You" (#2378). Null from a
     * server that does not say.
     */
    val authorNameIsPerson: Boolean? = null,
    /** Set when authorRole=Guest (unauth shared-link viewer). */
    val guestName: String? = null,
    val body: String,
    val parentCommentId: String? = null,
    val createdAtMs: Long?,
)

/** A single love/heart toggle per kinfolk per tale — mirrors the mockup's
 *  "You and 2 others loved this" line (kinTaleEngagement.ts's
 *  toggleKinTaleLove/getKinTaleReaction). */
data class KinTaleReaction(
    val loved: Boolean,
    val loveCount: Int,
)
