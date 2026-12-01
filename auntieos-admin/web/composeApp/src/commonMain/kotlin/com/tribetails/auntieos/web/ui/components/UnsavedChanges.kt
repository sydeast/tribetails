package com.tribetails.auntieos.web.ui.components

import androidx.compose.runtime.Composable
import androidx.compose.runtime.DisposableEffect
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.remember
import androidx.compose.runtime.staticCompositionLocalOf

/**
 * #1981: which editors on the open Settings section hold edits not saved yet.
 *
 * Each editor already knows its own dirty state (it lights its Save). It
 * reports that through [ReportUnsaved]; Settings asks before a section switch
 * would drop those edits. Outside Settings no reporter is provided and
 * [ReportUnsaved] does nothing. Same rule as the admin web (`useReportUnsaved`)
 * and admin Android.
 */
val LocalUnsavedReporter = staticCompositionLocalOf<((key: Any, dirty: Boolean) -> Unit)?> { null }

/** Reports this editor's unsaved state to the Settings screen. */
@Composable
fun ReportUnsaved(dirty: Boolean) {
    val report = LocalUnsavedReporter.current
    val key = remember { Any() }
    LaunchedEffect(report, dirty) { report?.invoke(key, dirty) }
    DisposableEffect(report) { onDispose { report?.invoke(key, false) } }
}

/**
 * The editor's drafts against what they started from: true once any draft
 * differs. The first value of [current] is the baseline until [resetKey]
 * changes (the settings reloading or a save landing).
 */
@Composable
fun rememberDraftDirty(resetKey: Any?, current: List<Any?>): Boolean {
    val start = remember(resetKey) { current }
    return current != start
}
