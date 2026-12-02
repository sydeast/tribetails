package com.kinfolk.portal.nav

import kotlinx.serialization.Serializable

/**
 * Type-safe route graph for the AndroidX Compose Navigation NavHost.
 *
 * Every route type lives in commonMain so the same graph compiles on jvm,
 * android, and js. Args are typed scalars (no lists) to keep URLs clean and
 * give compile-checked navigation via `composable<T>` / `toRoute<T>()`.
 *
 * Domain glossary: Kin = pet, Kinfolk = client, Auntie = sitter,
 * KinCare = one visit, Booking (envelope) = a batch of visits.
 */

// ---- Pre-shell (launch funnel) destinations ----
@Serializable data object SignInRoute
@Serializable data object NoTribesRoute
@Serializable data class TribePickerRoute(val isOperator: Boolean)
@Serializable data class LaunchErrorRoute(val message: String)
/**
 * The app was opened by a link it recognises as ours but could not place (#1293):
 * `/share/` with no token, `/claim/` with no invite, a path the manifest claims
 * but no screen owns. The twin of the portal web's not-found page.
 */
@Serializable data object NotFoundRoute

// ---- Unauth terminal deep-link destinations ----
/**
 * A Firebase email action link (#905). No email: the account comes from the
 * verified code. Every field but [oobCode] has a default so a link with extra
 * or missing params still matches.
 */
@Serializable data class SecureResetRoute(
    val oobCode: String,
    val mode: String = "resetPassword",
    val continueUrl: String? = null,
)
@Serializable data class ShareRoute(val shareId: String)
@Serializable data class ClaimRoute(val inviteId: String)

/** #2549: the screens a launch link opens. Leaving them uses the link. */
internal val LAUNCH_LINK_ROUTES = listOf(ClaimRoute::class, SecureResetRoute::class, ShareRoute::class, NotFoundRoute::class)

// ---- Signed-in shell graph root (nested graph hosting tabs + drawer + details) ----
@Serializable data class ShellGraph(val kinfolkId: String, val cameFromPicker: Boolean = false)

// ---- Tab destinations (bottom nav) ----
@Serializable data object HomeRoute
@Serializable data object ScheduleRoute
/** [taleId]: open the feed with that tale first (#1363). Null is the plain feed. */
@Serializable data class KinTalesRoute(val taleId: String? = null)
@Serializable data object KinRoute
@Serializable data object InvoicesRoute

// ---- Drawer destinations ----
@Serializable data object TribeRoute
@Serializable data object TribeEditRoute
@Serializable data object AccountRoute
/** Notification SETTINGS, from the avatar menu. The bell no longer opens this (#1316). */
@Serializable data object NotificationsRoute
/**
 * The notifications LIST behind the header bell (#1316): the household's recent
 * alerts, newest first, with an unread mark. A chrome destination like
 * [NotificationsRoute], because the bell reaches it the menu way (pop to Home,
 * save/restore), which is only safe from a chrome screen.
 */
@Serializable data object NotificationsListRoute
/** "About {business}" (#1411): hours, number, privacy policy, app version, off the public card. */
@Serializable data object AboutRoute

// ---- Detail destinations (lifted out of per-screen state) ----
// The household's whole photo archive (#469), reached from the Tribe hub's
// "All photos". A drill-in rather than a tab, the way the web portal's
// /gallery is one link from /tribe.
@Serializable data object GalleryRoute
@Serializable data class KinDetailRoute(val kinId: String)
@Serializable data class KinAddEditRoute(val kinId: String? = null) // null = add new
@Serializable data class InvoiceDetailRoute(val invoiceId: String)
@Serializable data class KinCareDetailRoute(val batchId: String? = null, val visitId: String)
@Serializable data class BookingEnvelopeRoute(val batchId: String)
// startWeekly pre-selects the wizard's Weekly (recurring) pattern; the Schedule
// "Set up a recurring visit" CTA passes true, "Request a Booking" passes false.
@Serializable data class BookingWizardRoute(val startWeekly: Boolean = false)

// Message Auntie (16.4): two-way conversation thread. Reached from the Schedule
// CTA and the ScreenHeader "Message Auntie" chip; kinfolkId comes from the shell.
@Serializable data object MessageAuntieRoute
