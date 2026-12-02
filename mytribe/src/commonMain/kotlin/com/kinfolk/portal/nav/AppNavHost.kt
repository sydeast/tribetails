package com.kinfolk.portal.nav

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.padding
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import androidx.navigation.NavGraph.Companion.findStartDestination
import androidx.navigation.NavHostController
import androidx.navigation.compose.NavHost
import androidx.navigation.compose.composable
import androidx.navigation.compose.navigation
import androidx.navigation.NavDestination.Companion.hasRoute
import androidx.navigation.compose.rememberNavController
import androidx.navigation.navDeepLink
import androidx.navigation.toRoute
import com.kinfolk.portal.auth.AuthRepository
import com.kinfolk.portal.auth.SecureResetScreen
import com.kinfolk.portal.auth.SignInScreen
import com.kinfolk.portal.config.BusinessPublicCard
import com.kinfolk.portal.firebase.FirestoreClient
import com.kinfolk.portal.firebase.FunctionsClient
import com.kinfolk.portal.launch.LaunchSignOutButton
import com.kinfolk.portal.launch.TribePickerScreen
import com.kinfolk.portal.notifications.NotificationCatalogRepository
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.push.PushRegistrationCoordinator
import com.kinfolk.portal.portal.TribeSummary
import com.kinfolk.portal.screens.about.AboutScreen
import com.kinfolk.portal.screens.account.AccountSettingsScreen
import com.kinfolk.portal.screens.claim.ClaimInviteScreen
import com.kinfolk.portal.screens.gallery.GalleryScreen
import com.kinfolk.portal.screens.home.HomeScreen
import com.kinfolk.portal.screens.invoices.InvoiceDetailScreen
import com.kinfolk.portal.screens.invoices.InvoicesScreen
import com.kinfolk.portal.screens.invoices.payMethodsFor
import com.kinfolk.portal.screens.invoices.rememberInvoicesController
import com.kinfolk.portal.screens.kin.KinAddEditScreen
import com.kinfolk.portal.screens.kin.KinDetailHost
import com.kinfolk.portal.screens.kin.KinScreen
import com.kinfolk.portal.screens.kin.rememberKinController
import com.kinfolk.portal.screens.kintales.KinTaleViewer
import com.kinfolk.portal.screens.kintales.KinTalesScreen
import com.kinfolk.portal.screens.notifications.NotificationSettingsScreen
import com.kinfolk.portal.screens.schedule.BookingEnvelopeScreen
import com.kinfolk.portal.screens.schedule.BookingWizardScreen
import com.kinfolk.portal.screens.schedule.KinCareDetailScreen
import com.kinfolk.portal.screens.schedule.ScheduleHandoff
import com.kinfolk.portal.screens.schedule.ScheduleScreen
import com.kinfolk.portal.screens.tribe.TribeHubScreen
import com.kinfolk.portal.screens.tribe.TribeScreen
import com.kinfolk.portal.share.SharedKinTaleScreen
import com.kinfolk.portal.ui.LaunchErrorScreen
import com.kinfolk.portal.ui.NoTribesOnboarding
import com.kinfolk.portal.ui.NotFoundScreen
import com.kinfolk.portal.util.openExternalUrl
import kotlinx.coroutines.flow.first

/** Dirty-flag key the detail destinations set so Schedule reloads on return. */
private const val SCHEDULE_DIRTY = "schedule_dirty"

/**
 * Single top-level NavHost for the whole app. The launch funnel above
 * (resolved into [startRoute] via [startRouteFor]) decides the start
 * destination; this host owns the pre-shell screens, the unauth deep-link
 * terminals, and the signed-in ShellGraph (primary nav dests + avatar-menu
 * dests + details) wrapped in the responsive TabShell chrome.
 *
 * The funnel is reactive, but a NavHost reads startDestination only once, so
 * the caller passes the latest [startRoute] and this host re-navigates whenever
 * it changes (sign-out, picker pick, claim accepted) clearing the back stack.
 *
 * The signed-in [shellFamilyName] and shell controllers come from the caller,
 * which already resolves getMyHome for the active kinfolk.
 */
@Composable
fun AppNavHost(
    startRoute: Any,
    repo: AuthRepository,
    functions: FunctionsClient,
    portalApi: PortalApi,
    firestoreClient: FirestoreClient,
    notificationCatalog: NotificationCatalogRepository?,
    /** #1787: lets Notification Settings show a failed push registration with a Retry. */
    pushCoordinator: PushRegistrationCoordinator? = null,
    shellKinfolkId: String?,
    shellFamilyName: String,
    /** #1290: the signed-in person, for the header avatar. Blank falls back to [shellFamilyName]. */
    shellPersonName: String = "",
    onPersonNameChanged: (String) -> Unit = {},
    shellLogoUrl: String = "",
    /** #1369: `getMyHome.businessName`, for the footer. Blank draws no name. */
    shellBusinessName: String = "",
    /**
     * #1321: `business_public/card.name`, the PRE-AUTH business name for the
     * sign-in and email-action screens, which have no `getMyHome` to read.
     * Cached copy first, then live; blank omits the "by ..." line.
     */
    publicBusinessName: String = "",
    /**
     * #1411: the whole public card (name, phone, hours, privacy policy) for the
     * About screen. The same read as [publicBusinessName], cached first then
     * live, so About draws before any tribe is picked and when offline.
     */
    publicCard: BusinessPublicCard = BusinessPublicCard(),
    shellBanner: com.kinfolk.portal.portal.PortalBanner = com.kinfolk.portal.portal.PortalBanner(),
    shellBannerDismissedByUser: Boolean = false,
    onDismissBannerPerUser: ((bannerId: String) -> Unit)? = null,
    shellHomeSections: List<com.kinfolk.portal.portal.PortalHomeSection> = emptyList(),
    shellChat: com.kinfolk.portal.portal.PortalChat = com.kinfolk.portal.portal.PortalChat(),
    /**
     * #1005: `getMyHome.billingAccess`. False hides the Invoices link, Home's
     * "View invoices" and Account's Billing Details, and sends the invoice
     * routes back to Home, with no error shown.
     */
    shellBillingAccess: Boolean = true,
    /**
     * The count on the header bell. #1833: live, from the app's one listener
     * (portal/UnreadBadge.kt); before its first snapshot it is the count
     * `getMyHome` loaded with (#1316), which the notifications list keeps in
     * step through [onUnreadNotificationsChanged].
     */
    shellUnreadNotifications: Int = 0,
    onUnreadNotificationsChanged: (Int) -> Unit = {},
    /** #1833: moves when the bell's listener sees a row arrive or change; the open list reloads on it. */
    notificationsRevision: Int = 0,
    /** #1833: a row tapped on the list stops counting on the bell at once... */
    onNotificationReadLocally: (notificationId: String) -> Unit = {},
    /** ...and counts again if the server refused the read. */
    onNotificationReadRefused: (notificationId: String) -> Unit = {},
    /** #2329: the server took the read; the bell believes its next snapshot. */
    onNotificationReadConfirmed: (notificationId: String) -> Unit = {},
    /**
     * #2329: the scope a tapped row's read is sent from. A tap opens another
     * screen, so the list's own scope would end before the answer came back.
     */
    notificationReadScope: kotlinx.coroutines.CoroutineScope? = null,
    cameFromPicker: Boolean,
    resolveTribes: suspend () -> List<TribeSummary>,
    onPick: (kinfolkId: String) -> Unit,
    onSignOut: () -> Unit,
    onBackToDirectory: () -> Unit,
    onRefresh: () -> Unit,
    /** #1293: "Back to Home" on the not-found screen; the caller clears the unknown launch link. */
    onNotFoundHome: () -> Unit = {},
    /**
     * The "message Auntie" mailto on the no-tribes funnel. Nothing renders
     * `AppNavHost` from a test today (`NoTribesOnboardingTest` drives the
     * component directly and it already takes `onMessageAuntie`), so this call
     * site leaks nothing right now. It is seamed anyway so that
     * `UrlOpenerSeamGuardTest` needs no allowlist: one rule, no exception list
     * to keep up to date.
     */
    openUrl: (String) -> Unit = { openExternalUrl(it) },
    // #2549: called once the household is on a screen other than the one a
    // launch link opened. See the effect below.
    onLaunchLinkLeft: () -> Unit = {},
    navController: NavHostController = rememberNavController(),
) {
    // The funnel is reactive but the NavHost start destination is read once.
    // Re-navigate (clearing the back stack) whenever the resolved start route
    // changes, so sign-out / picker-pick / claim-accepted flip the whole screen
    // exactly as the old gate did.
    var lastStartKey by remember { mutableStateOf(routeKey(startRoute)) }
    LaunchedEffect(startRoute) {
        val key = routeKey(startRoute)
        if (key != lastStartKey) {
            lastStartKey = key
            navController.navigate(startRoute) {
                popUpTo(0) { inclusive = true }
                launchSingleTop = true
            }
        }
    }
    // #2549: once the household is on any screen other than the one a launch
    // link opened (claim, reset, shared KinTale, not found), that link is
    // used. Android keeps the fact in the screen's saved state, so a rebuild
    // (dark mode, font size, the app ended in the background) does not open
    // the used link again. A rebuild while still on the link's screen does.
    val leftLaunchLink by rememberUpdatedState(onLaunchLinkLeft)
    LaunchedEffect(navController) {
        navController.currentBackStackEntryFlow.collect { entry ->
            if (LAUNCH_LINK_ROUTES.none { entry.destination.hasRoute(it) }) leftLaunchLink()
        }
    }

    bindPlatformHistory(navController)

    // Shell-scoped controllers + chrome wrapper. Keyed on the active kinfolk so
    // switching tribes (rare) rebuilds them. Safe to build with a placeholder
    // id when not signed in; the shell graph is only entered with a real id.
    val kinId = shellKinfolkId ?: ""
    // #1039: the signed-in viewer's own uid, read off the same repo the
    // shell already holds, so the invoice screens can tell "you accepted
    // this quote" from "Sam accepted this quote" instead of assuming the
    // reader is always the one who answered.
    val authState by repo.state.collectAsState()
    val viewerUid = (authState as? com.kinfolk.portal.auth.AuthState.SignedIn)?.uid
    val invoicesController = rememberInvoicesController(kinId, portalApi)
    val kinController = rememberKinController(kinId, portalApi)
    val messageAuntieController = com.kinfolk.portal.screens.messages.rememberMessageAuntieController(kinId, portalApi)

    @Composable
    fun Shell(content: @Composable (Modifier) -> Unit) {
        TabShell(
            familyName = shellPersonName.ifBlank { shellFamilyName },
            logoUrl = shellLogoUrl,
            businessName = shellBusinessName,
            navController = navController,
            onSignOut = onSignOut,
            onBackToDirectory = if (cameFromPicker) onBackToDirectory else null,
            banner = shellBanner,
            bannerDismissedByUser = shellBannerDismissedByUser,
            onDismissBannerPerUser = onDismissBannerPerUser,
            billingAccess = shellBillingAccess,
            unreadNotifications = shellUnreadNotifications,
            content = content,
        )
    }

    /** #1005: an invoice route reached without billing access goes back to Home. */
    @Composable
    fun LeaveBilling() {
        LaunchedEffect(Unit) {
            navController.navigate(HomeRoute) {
                popUpTo(navController.graph.findStartDestination().id)
                launchSingleTop = true
            }
        }
    }

    // #1413: Messages is a narrow tab, so every entry point reaches it the way
    // a tab tap does: pop to the HomeRoute LEAF (findStartDestination, never
    // the ShellGraph node) saving the tab stack it leaves, and restore any
    // saved Messages stack. A plain navigate from the Schedule CTA would stack
    // MessageAuntieRoute on top of Schedule; because Messages is now a chrome
    // destination, the next tab tap would save that stack and a later Schedule
    // tap would restore it with Messages still on top, the old "Account
    // Settings locks the page" shape. Back from Messages lands on Home.
    //
    // saveState is hardcoded true because both callers (the Home quick-start
    // and the Schedule CTA) sit on chrome screens. A caller on a detail or
    // wizard leaf must not use this: saving from a leaf is the corrupt stack
    // TabShell.navigateTab guards against with isShellChromeDestination.
    fun openMessages() {
        navController.navigate(MessageAuntieRoute) {
            popUpTo(navController.graph.findStartDestination().id) { saveState = true }
            launchSingleTop = true
            restoreState = true
        }
    }

    // #2259: a tapped push opens the thing it is about. Only once the signed-in
    // shell is the start route, so a tap while signed out waits through
    // sign-in, and after the start-route effect above, whose popUpTo(0) would
    // otherwise wipe the destination. Taken once: a recomposition, a rotation
    // or coming back to the app never opens it a second time.
    val pendingPush by com.kinfolk.portal.push.PendingPushOpen.pending.collectAsState()
    val shellOnScreen = startRoute is ShellGraph
    // The entry a push opened the notifications list for (its line was cut, or
    // it carries the office's note). Dropped when the list leaves the screen.
    var pushEntryId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(pendingPush, shellOnScreen) {
        if (pendingPush == null || !shellOnScreen) return@LaunchedEffect
        navController.currentBackStackEntryFlow.first()
        val target = com.kinfolk.portal.push.PendingPushOpen.take() ?: return@LaunchedEffect
        pushEntryId = (target as? com.kinfolk.portal.portal.NotificationTarget.Entry)?.notificationId
        val destination = com.kinfolk.portal.push.pushOpenDestination(target)
        if (destination == MessageAuntieRoute) {
            openMessages()
        } else {
            navController.navigate(destination) { launchSingleTop = true }
        }
    }
    // #2401: Stripe returned a card payment to this app. The invoice it names
    // opens, and after a finished checkout the bill is checked. Same gate as
    // the push tap above (the signed-in shell is the start route), plus one
    // more: only the window the household is looking at takes it. Android can
    // open a link in a second window of this app, stacked on the one the
    // household paid from, and the one underneath must not take the link out
    // from under the one on screen. Taken once.
    val pendingCheckoutReturn by com.kinfolk.portal.screens.invoices.PendingCheckoutReturn.pending.collectAsState()
    val windowFocused = androidx.compose.ui.platform.LocalWindowInfo.current.isWindowFocused
    LaunchedEffect(pendingCheckoutReturn, shellOnScreen, windowFocused) {
        if (pendingCheckoutReturn == null || !shellOnScreen || !windowFocused) return@LaunchedEffect
        navController.currentBackStackEntryFlow.first()
        val ret = com.kinfolk.portal.screens.invoices.PendingCheckoutReturn.take() ?: return@LaunchedEffect
        // Without billing access the invoice route leaves for Home by itself
        // (#1005), and there is no bill this member may read to check.
        if (shellBillingAccess) invoicesController.onCheckoutReturn(ret)
        navController.navigate(InvoiceDetailRoute(ret.invoiceId)) { launchSingleTop = true }
    }
    // #2427: Stripe returned a card setup to this app. Account Settings opens
    // and reads the card again. Same gates as the card payment's return above,
    // and taken once. Without billing access there is no card to read and no
    // Add a card that could have sent the household to Stripe, so nothing opens.
    val pendingCardSetupReturn by com.kinfolk.portal.screens.account.PendingCardSetupReturn.pending.collectAsState()
    var cardSetupReturn by remember { mutableStateOf<com.kinfolk.portal.screens.account.CardSetupReturn?>(null) }
    LaunchedEffect(pendingCardSetupReturn, shellOnScreen, windowFocused) {
        if (pendingCardSetupReturn == null || !shellOnScreen || !windowFocused) return@LaunchedEffect
        navController.currentBackStackEntryFlow.first()
        val ret = com.kinfolk.portal.screens.account.PendingCardSetupReturn.take() ?: return@LaunchedEffect
        if (!shellBillingAccess) return@LaunchedEffect
        cardSetupReturn = ret
        navController.navigate(AccountRoute) { launchSingleTop = true }
    }
    // #1281: lives above the NavHost, so it outlasts the wizard's destination
    // and reaches Schedule's. See ScheduleHandoff.
    var scheduleHandoff by remember { mutableStateOf<ScheduleHandoff?>(null) }
    NavHost(navController = navController, startDestination = startRoute) {
        // ---- Pre-shell funnel ----
        composable<SignInRoute> {
            // Sign-in success flips the reactive gate, which re-navigates here.
            SignInScreen(repo = repo, onSignedIn = {}, businessName = publicBusinessName)
        }
        composable<NoTribesRoute> {
            // No shell chrome here, so overlay the pre-shell sign-out
            // affordance — without it a claimed-but-unlinked account is stuck.
            Box(modifier = Modifier.fillMaxSize()) {
                NoTribesOnboarding(
                    onMessageAuntie = {
                        openUrl("mailto:auntie@tribetails.com?subject=MyTribe%20account%20setup%20help")
                    },
                )
                LaunchSignOutButton(
                    onSignOut = onSignOut,
                    modifier = Modifier.align(Alignment.TopEnd).padding(16.dp),
                )
            }
        }
        composable<TribePickerRoute> {
            var tribes by remember { mutableStateOf<List<TribeSummary>?>(null) }
            LaunchedEffect(Unit) { tribes = resolveTribes() }
            TribePickerScreen(tribes = tribes, onPick = onPick, onSignOut = onSignOut)
        }
        composable<NotFoundRoute> { NotFoundScreen(onHome = onNotFoundHome) }
        composable<LaunchErrorRoute> { entry ->
            LaunchErrorScreen(
                message = entry.toRoute<LaunchErrorRoute>().message,
                onRetry = onRefresh,
                onSignOut = onSignOut,
            )
        }

        // ---- Unauth deep-link terminals ----
        // #905: the project's one Firebase email action URL, on the host every
        // real link uses. The web page answers at both paths, the manifest claims
        // both, so both are declared here too.
        composable<SecureResetRoute>(
            deepLinks = listOf(
                navDeepLink<SecureResetRoute>(
                    basePath = "https://kinfolk.tribetails.com/account/secure-reset",
                ),
                navDeepLink<SecureResetRoute>(
                    basePath = "https://kinfolk.tribetails.com/account/action",
                ),
            ),
        ) { entry ->
            val r = entry.toRoute<SecureResetRoute>()
            SecureResetScreen(
                oobCode = r.oobCode,
                repo = repo,
                onSignIn = {
                    navController.navigate(SignInRoute) {
                        popUpTo(0) { inclusive = true }
                        launchSingleTop = true
                    }
                },
                mode = r.mode,
                continueUrl = r.continueUrl,
                businessName = publicBusinessName,
            )
        }
        composable<ShareRoute>(
            deepLinks = listOf(
                navDeepLink<ShareRoute>(basePath = "https://kinfolk.tribetails.com/share"),
                navDeepLink<ShareRoute>(basePath = "mytribe://share"),
            ),
        ) { entry ->
            SharedKinTaleScreen(shareId = entry.toRoute<ShareRoute>().shareId)
        }
        composable<ClaimRoute>(
            deepLinks = listOf(
                navDeepLink<ClaimRoute>(basePath = "https://kinfolk.tribetails.com/claim"),
                navDeepLink<ClaimRoute>(basePath = "mytribe://claim"),
            ),
        ) { entry ->
            ClaimInviteScreen(
                inviteId = entry.toRoute<ClaimRoute>().inviteId,
                functions = functions,
                repo = repo,
                onClaimed = { onRefresh() }, // gate resolves to ShellGraph
                onCancel = { onSignOut() },
            )
        }

        // ---- Signed-in shell ----
        navigation<ShellGraph>(startDestination = HomeRoute) {
            composable<HomeRoute> {
                Shell { mod ->
                    Box(mod) {
                        HomeScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            sections = shellHomeSections,
                            onOpenSchedule = { navController.navigate(ScheduleRoute) { launchSingleTop = true } },
                            onOpenBooking = { visitId, batchId -> navController.navigate(KinCareDetailRoute(batchId, visitId)) },
                            onOpenKinTales = { navController.navigate(KinTalesRoute()) { launchSingleTop = true } },
                            onOpenKinTale = { taleId -> navController.navigate(KinTalesRoute(taleId)) { launchSingleTop = true } },
                            onBookVisit = { navController.navigate(BookingWizardRoute(startWeekly = false)) },
                            // #1462: the Balance due line; null hides it for a member without billing access.
                            onOpenInvoices = if (shellBillingAccess) {
                                { navController.navigate(InvoicesRoute) { launchSingleTop = true } }
                            } else {
                                null
                            },
                            handoff = scheduleHandoff,
                            onHandoffTaken = { scheduleHandoff = null },
                            pushCoordinator = pushCoordinator,
                        )
                    }
                }
            }
            composable<ScheduleRoute> { entry ->
                Shell { mod ->
                    val reloadSignal by entry.savedStateHandle
                        .getStateFlow(SCHEDULE_DIRTY, 0)
                        .collectAsState()
                    Box(mod) {
                        ScheduleScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            firestoreClient = firestoreClient,
                            onOpenKinCare = { visitId, batchId -> navController.navigate(KinCareDetailRoute(batchId, visitId)) },
                            onOpenEnvelope = { batchId -> navController.navigate(BookingEnvelopeRoute(batchId)) },
                            onOpenWizard = { navController.navigate(BookingWizardRoute(startWeekly = false)) },
                            onOpenRecurring = { navController.navigate(BookingWizardRoute(startWeekly = true)) },
                            reloadSignal = reloadSignal,
                            handoff = scheduleHandoff,
                            onHandoffTaken = { scheduleHandoff = null },
                        )
                    }
                }
            }
            composable<KinTalesRoute> { entry ->
                val taleId = entry.toRoute<KinTalesRoute>().taleId
                Shell { mod ->
                    Box(mod) {
                        KinTalesScreen(
                            shellFamilyName,
                            kinId,
                            portalApi,
                            focusTaleId = taleId,
                            // #2378: the reader, so their own comments read "You" with the header's avatar.
                            viewer = KinTaleViewer(uid = viewerUid, name = shellPersonName.ifBlank { shellFamilyName }),
                        )
                    }
                }
            }
            composable<KinRoute> {
                Shell { mod ->
                    Box(mod) {
                        KinScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onOpenKin = { kinId2 -> navController.navigate(KinDetailRoute(kinId2)) },
                            controller = kinController,
                        )
                    }
                }
            }
            composable<InvoicesRoute> {
                if (!shellBillingAccess) {
                    LeaveBilling()
                    return@composable
                }
                Shell { mod ->
                    Box(mod) {
                        InvoicesScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onOpenInvoice = { invoiceId -> navController.navigate(InvoiceDetailRoute(invoiceId)) },
                            controller = invoicesController,
                            viewerUid = viewerUid,
                        )
                    }
                }
            }

            // Drawer destinations
            composable<TribeRoute> {
                Shell { mod ->
                    Box(mod) {
                        TribeHubScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onEditProfile = { navController.navigate(TribeEditRoute) },
                            onOpenKinDetail = { kinId2 -> navController.navigate(KinDetailRoute(kinId2)) },
                            onManageKin = { navController.navigate(KinRoute) { launchSingleTop = true } },
                            onOpenGallery = { navController.navigate(GalleryRoute) },
                        )
                    }
                }
            }
            composable<GalleryRoute> {
                Shell { mod ->
                    Box(mod) {
                        GalleryScreen(
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onBack = { navController.popBackStack() },
                            onOpenKinDetail = { kinId2 -> navController.navigate(KinDetailRoute(kinId2)) },
                            onOpenTale = { taleId -> navController.navigate(KinTalesRoute(taleId)) },
                        )
                    }
                }
            }
            composable<TribeEditRoute> {
                Shell { mod -> Box(mod) { TribeScreen(shellFamilyName, kinId, portalApi) } }
            }
            composable<AccountRoute> {
                Shell { mod ->
                    Box(mod) {
                        AccountSettingsScreen(
                            shellFamilyName,
                            portalApi,
                            kinfolkId = kinId,
                            onSignOut = onSignOut,
                            billingAccess = shellBillingAccess,
                            onAccountSaved = { onPersonNameChanged(resolveShellPersonName(it.displayName, it.email, shellFamilyName)) },
                            repo = repo,
                            cardSetupReturn = cardSetupReturn,
                            onCardSetupReturnSeen = { cardSetupReturn = null },
                        )
                    }
                }
            }
            composable<NotificationsRoute> {
                Shell { mod -> Box(mod) { NotificationSettingsScreen(shellFamilyName, portalApi, notificationCatalog, pushCoordinator = pushCoordinator) } }
            }
            // #1316: the list behind the bell. A tap marks the row read and
            // opens the thing it is about: the visit, the booking request, the
            // invoice, or the KinTales tab on that tale. A row about a whole
            // request with no batch to open lands on Schedule.
            composable<NotificationsListRoute> {
                androidx.compose.runtime.DisposableEffect(Unit) { onDispose { pushEntryId = null } }
                Shell { mod ->
                    Box(mod) {
                        com.kinfolk.portal.screens.notifications.NotificationsListScreen(
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            openedEntryId = pushEntryId,
                            onOpenVisit = { visitId, batchId -> navController.navigate(KinCareDetailRoute(batchId, visitId)) },
                            onOpenBookingRequest = { batchId -> navController.navigate(BookingEnvelopeRoute(batchId)) },
                            onOpenSchedule = { navController.navigate(ScheduleRoute) { launchSingleTop = true } },
                            onOpenInvoice = { invoiceId -> navController.navigate(InvoiceDetailRoute(invoiceId)) },
                            onOpenKinTale = { taleId -> navController.navigate(KinTalesRoute(taleId)) { launchSingleTop = true } },
                            onOpenKinTales = { navController.navigate(KinTalesRoute()) { launchSingleTop = true } },
                            onOpenKin = { id -> navController.navigate(KinDetailRoute(id)) },
                            onOpenKinList = { navController.navigate(KinRoute) { launchSingleTop = true } },
                            onOpenTribe = { navController.navigate(TribeRoute) { launchSingleTop = true } },
                            // #1874: a reply from the office opens Messages, the way every entry point does.
                            onOpenMessages = { openMessages() },
                            onUnreadCount = onUnreadNotificationsChanged,
                            liveRevision = notificationsRevision,
                            onReadLocally = onNotificationReadLocally,
                            onReadRefused = onNotificationReadRefused,
                            onReadConfirmed = onNotificationReadConfirmed,
                            readScope = notificationReadScope,
                        )
                    }
                }
            }
            // #1411: "About {business}", from the avatar menu. Takes only the
            // public card and the version, no PortalApi and no kinfolkId.
            composable<AboutRoute> {
                Shell { mod -> Box(mod) { AboutScreen(card = publicCard, openUrl = openUrl) } }
            }

            // Message Auntie (16.4): two-way conversation, reached via the Schedule
            // CTA or the ScreenHeader chip. Renders inside the shell chrome.
            composable<MessageAuntieRoute> {
                Shell { mod ->
                    Box(mod) {
                        com.kinfolk.portal.screens.messages.MessageAuntieScreen(
                            familyName = shellFamilyName,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            chat = shellChat,
                            onBack = { navController.popBackStack() },
                            controller = messageAuntieController,
                        )
                    }
                }
            }

            // Detail destinations: stay inside the bottom-bar Scaffold (chrome
            // visible), matching current UX where details render in the body.
            composable<KinDetailRoute> { entry ->
                Shell { mod ->
                    Box(mod) {
                        KinDetailHost(
                            familyName = shellFamilyName,
                            kinId = entry.toRoute<KinDetailRoute>().kinId,
                            controller = kinController,
                            onBack = { navController.popBackStack() },
                            onEdit = { id -> navController.navigate(KinAddEditRoute(id)) },
                        )
                    }
                }
            }
            composable<KinAddEditRoute> { entry ->
                Shell { mod ->
                    Box(mod) {
                        KinAddEditScreen(
                            kinId = entry.toRoute<KinAddEditRoute>().kinId,
                            controller = kinController,
                            onClose = { navController.popBackStack() },
                        )
                    }
                }
            }
            composable<InvoiceDetailRoute> { entry ->
                if (!shellBillingAccess) {
                    LeaveBilling()
                    return@composable
                }
                Shell { mod ->
                    Box(mod) {
                        val invoiceId = entry.toRoute<InvoiceDetailRoute>().invoiceId
                        // #2356: a list loaded earlier in the session does not hold
                        // an invoice sent since, so an invoice it lacks is read
                        // again before anything is said about it.
                        val invoiceRead = com.kinfolk.portal.screens.invoices.rememberInvoiceRead(
                            invoiceId = invoiceId,
                            held = { invoicesController.find(invoiceId) != null },
                            read = { invoicesController.reload() },
                        )
                        val invoice = invoicesController.find(invoiceId)
                        val view = com.kinfolk.portal.screens.invoices.invoiceDetailView(
                            found = invoice != null,
                            freshlyRead = invoiceRead.freshlyRead,
                            readFailed = invoicesController.error != null,
                        )
                        if (invoice != null) {
                            InvoiceDetailScreen(
                                familyName = shellFamilyName,
                                invoice = invoice,
                                paying = invoicesController.paying == invoice.id,
                                redeeming = invoicesController.redeeming == invoice.id,
                                downloadingPdf = invoicesController.downloadingPdf == invoice.id,
                                // ISSUE #409: the bill's own options when it has
                                // them, the business-wide list otherwise.
                                payMethods = payMethodsFor(invoice, invoicesController.payMethods),
                                decidingQuote = invoicesController.decidingQuote == invoice.id,
                                quoteError = invoicesController.quoteErrorFor(invoice.id),
                                viewerUid = viewerUid,
                                checkingPayment = invoicesController.checkingPayment == invoice.id,
                                paymentNotSeen = invoicesController.paymentNotSeen == invoice.id,
                                paymentNotChecked = invoicesController.paymentNotChecked == invoice.id,
                                paymentBeingRecorded = invoicesController.paymentBeingRecorded == invoice.id,
                                payError = invoicesController.payErrorFor(invoice.id),
                                pdfError = invoicesController.pdfErrorFor(invoice.id),
                                onCheckPaymentAgain = { invoicesController.checkPaymentAgain(invoice.id) },
                                onPayMethod = { method -> invoicesController.startPayMethod(invoice, method) },
                                onQuoteDecision = { accept -> invoicesController.startQuoteDecision(invoice, accept) },
                                onRedeem = { tgt -> invoicesController.startRedeem(invoice, tgt) },
                                onDownloadPdf = { invoicesController.startDownloadPdf(invoice) },
                                onBack = { navController.popBackStack() },
                            )
                        } else if (view == com.kinfolk.portal.screens.invoices.InvoiceDetailView.Missing) {
                            // #2356: a fresh read of the invoices does not hold
                            // this one (an unsent draft, a removed invoice). It
                            // used to spin here for good.
                            com.kinfolk.portal.screens.invoices.InvoiceMissing(
                                onBackToInvoices = {
                                    navController.navigate(InvoicesRoute) {
                                        popUpTo(navController.graph.findStartDestination().id)
                                        launchSingleTop = true
                                    }
                                },
                            )
                        } else if (view == com.kinfolk.portal.screens.invoices.InvoiceDetailView.Failed) {
                            // The read itself failed: said plainly, with a way
                            // to try again, never a spinner that does not end.
                            com.kinfolk.portal.screens.invoices.InvoiceReadFailed(onRetry = invoiceRead::retry)
                        } else {
                            Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                                CircularProgressIndicator()
                            }
                        }
                    }
                }
            }
            composable<KinCareDetailRoute> { entry ->
                Shell { mod ->
                    Box(mod) {
                        val r = entry.toRoute<KinCareDetailRoute>()
                        KinCareDetailScreen(
                            kinCareId = r.visitId,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onBack = {
                                markScheduleDirty(navController)
                                navController.popBackStack()
                            },
                            // #1363: open the KinTales tab on this visit's tale.
                            onOpenKinTale = { taleId -> navController.navigate(KinTalesRoute(taleId)) { launchSingleTop = true } },
                            onOpenInvoice = { invoiceId -> navController.navigate(InvoiceDetailRoute(invoiceId)) },
                            // #1466: Messages is a chrome destination, so this
                            // reaches it the tab way, popping to the Home leaf.
                            // Not openMessages(): that helper saves the stack it
                            // leaves, which is only safe from a chrome screen,
                            // and this is a detail leaf. From a leaf
                            // TabShell.navigateTab pops clean with no
                            // save/restore, and so does this.
                            onOpenMessages = {
                                navController.navigate(MessageAuntieRoute) {
                                    popUpTo(navController.graph.findStartDestination().id)
                                    launchSingleTop = true
                                }
                            },
                        )
                    }
                }
            }
            composable<BookingEnvelopeRoute> { entry ->
                Shell { mod ->
                    Box(mod) {
                        BookingEnvelopeScreen(
                            batchId = entry.toRoute<BookingEnvelopeRoute>().batchId,
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onBack = { navController.popBackStack() },
                            onOpenKinCare = { visitId, batchId -> navController.navigate(KinCareDetailRoute(batchId, visitId)) },
                        )
                    }
                }
            }
            composable<BookingWizardRoute> { entry ->
                Shell { mod ->
                    Box(mod) {
                        BookingWizardScreen(
                            kinfolkId = kinId,
                            portalApi = portalApi,
                            onClose = { navController.popBackStack() },
                            onComplete = { fresh ->
                                // #1345: Home and Schedule are the only entry
                                // points, and each takes the handoff. Guarded
                                // so a handoff never waits for a screen that
                                // does not read it and surfaces out of context.
                                val back = navController.previousBackStackEntry?.destination
                                if (back?.hasRoute(ScheduleRoute::class) == true || back?.hasRoute(HomeRoute::class) == true) {
                                    scheduleHandoff = ScheduleHandoff(bookings = fresh, notice = "Booking requested")
                                }
                                markScheduleDirty(navController)
                                navController.popBackStack()
                            },
                            startWeekly = entry.toRoute<BookingWizardRoute>().startWeekly,
                        )
                    }
                }
            }
        }
    }
}

/**
 * Bumps the Schedule entry's dirty flag so it reloads when a mutating detail
 * returns. The Schedule entry is the one we pop back to (previousBackStackEntry
 * resolves to it when the Schedule tab opened the detail; if the detail was
 * reached via an envelope, the flag is harmlessly set on whatever entry we
 * return to and Schedule still re-reads next time it is shown).
 */
private fun markScheduleDirty(navController: NavHostController) {
    val target = navController.previousBackStackEntry ?: return
    val current = target.savedStateHandle.get<Int>(SCHEDULE_DIRTY) ?: 0
    target.savedStateHandle[SCHEDULE_DIRTY] = current + 1
}
