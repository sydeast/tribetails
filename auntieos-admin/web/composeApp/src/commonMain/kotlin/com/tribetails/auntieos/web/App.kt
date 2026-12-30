package com.tribetails.auntieos.web

import androidx.compose.animation.AnimatedContent
import androidx.compose.animation.fadeIn
import androidx.compose.animation.fadeOut
import androidx.compose.animation.togetherWith
import androidx.compose.foundation.background
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.size
import com.tribetails.auntieos.web.ui.components.AuntieSpinner
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.RouteToastHost
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.unit.dp
import com.tribetails.auntieos.web.config.FeatureFlags
import com.tribetails.auntieos.web.config.LocalFeatureFlags
import com.tribetails.auntieos.web.data.AuthClient
import com.tribetails.auntieos.web.data.AuthUser
import com.tribetails.auntieos.web.branding.brandIdentity
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.screens.LocalServiceCatalog
import com.tribetails.auntieos.web.screens.ServiceCatalog
import com.tribetails.auntieos.web.screens.serviceCatalog
import com.tribetails.auntieos.web.data.NotificationEntry
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.ui.shell.unreadNotificationCount
import kotlinx.coroutines.flow.Flow
import com.tribetails.auntieos.web.screens.activity.ActivityLogScreen
import com.tribetails.auntieos.web.screens.admin.TemplatesTab
import com.tribetails.auntieos.web.screens.admin.templatesTabFromSlug
import com.tribetails.auntieos.web.screens.auth.SignInScreen
import com.tribetails.auntieos.web.screens.communicate.CommunicateScreen
import com.tribetails.auntieos.web.screens.directory.DirectoryScreen
import com.tribetails.auntieos.web.screens.home.HomeScreen
import com.tribetails.auntieos.web.screens.inbox.InboxScreen
import com.tribetails.auntieos.web.screens.notifications.NotificationsScreen
import com.tribetails.auntieos.web.screens.invoices.InvoiceDetailScreen
import com.tribetails.auntieos.web.screens.invoices.InvoicesScreen
import com.tribetails.auntieos.web.screens.kintales.KinTaleListFilter
import com.tribetails.auntieos.web.screens.kintales.KinTaleLogsScreen
import com.tribetails.auntieos.web.screens.kintales.KinTaleReportScreen
import com.tribetails.auntieos.web.screens.media.MediaGalleryScreen
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreAuntieDataSource
import com.tribetails.auntieos.web.screens.booking.BookingScreen
import com.tribetails.auntieos.web.screens.schedule.ScheduleScreen
import com.tribetails.auntieos.web.screens.sessions.KinCareSessionsScreen
import com.tribetails.auntieos.web.screens.settings.SettingsScreen
import com.tribetails.auntieos.web.screens.trainingdocs.TrainingDocumentsScreen
import com.tribetails.auntieos.web.theme.AuntieAppTheme
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.screens.settings.hydratedTheme
import com.tribetails.auntieos.web.screens.settings.hydratedPersonalization
import com.tribetails.auntieos.web.data.installAuntieImageLoader
import com.tribetails.auntieos.web.ui.shell.AppShell
import com.tribetails.auntieos.web.ui.shell.Destination
import com.tribetails.auntieos.web.ui.shell.Route
import com.tribetails.auntieos.web.ui.shell.parseHash
import com.tribetails.auntieos.web.ui.shell.routeWarning
import com.tribetails.auntieos.web.ui.shell.routeToHash
import com.tribetails.auntieos.web.ui.shell.currentHash
import com.tribetails.auntieos.web.ui.shell.setHash
import com.tribetails.auntieos.web.ui.shell.observeHash
import kotlinx.coroutines.delay
import kotlinx.coroutines.launch

private sealed interface AuthGateState {
    object Resolving : AuthGateState
    object SignedOut : AuthGateState
    object NonAdmin : AuthGateState
    // [testMode] is OFF for a normal admin, active for a Stage 0I test admin.
    data class SignedIn(val user: AuthUser, val testMode: com.tribetails.auntieos.web.data.TestMode) : AuthGateState
}

@Composable
fun App() {
    // One-time Coil 3 image-loader registration (KinTale thumbnails, media, avatars).
    // #867 review: built on auntieHttpClient, so image loads have timeouts and the
    // desktop test guard. AuntieAppTheme installs the same loader.
    installAuntieImageLoader()

    // FOUC fix (2026-06-09): warm-start the theme from the synchronous local cache
    // (localStorage on web / JVM prefs on desktop) so the FIRST paint already matches
    // the operator's saved theme. The Firestore profile below stays authoritative and
    // reconciles once it loads. A first-ever boot (no cache) still uses the defaults.
    val cachedTheme = remember { com.tribetails.auntieos.web.theme.decodeThemeCache(com.tribetails.auntieos.web.theme.readThemeCache()) }
    var themeMode by remember { mutableStateOf(cachedTheme?.mode ?: com.tribetails.auntieos.web.theme.ThemeMode.DARK) }
    // 17.1: accent / density / font-scale, applied app-wide + persisted to users/{uid}.
    var personalization by remember { mutableStateOf(cachedTheme?.personalization ?: com.tribetails.auntieos.web.theme.ThemePersonalization()) }
    // Persist every theme change (operator toggle OR the Firestore rehydrate below) to
    // the local cache so the next reload warm-starts with the correct theme.
    LaunchedEffect(themeMode, personalization) {
        com.tribetails.auntieos.web.theme.writeThemeCache(
            com.tribetails.auntieos.web.theme.encodeThemeCache(themeMode, personalization),
        )
    }
    val auth     = remember { AuthClient() }

    val authUser by auth.authStateStream().collectAsState(initial = null)
    var resolved by remember { mutableStateOf(false) }
    // null = not yet checked; non-null = claims read complete (admin flag + test mode).
    var claimsChecked by remember { mutableStateOf<Boolean?>(null) }
    var adminVerified by remember { mutableStateOf(false) }
    // The Auntie role, read with the claims below so Home knows it on its first
    // paint, as admin web reads it off the access the admin layout resolved.
    var isAuntie by remember { mutableStateOf(false) }
    var testMode by remember { mutableStateOf(com.tribetails.auntieos.web.data.TestMode.OFF) }

    // Mark resolved as soon as Firebase reports any auth state, OR after a short
    // grace period in case onAuthStateChanged hasn't fired yet (offline, etc.).
    LaunchedEffect(authUser) { if (authUser != null) resolved = true }
    LaunchedEffect(Unit) { delay(1200L); resolved = true }
    LaunchedEffect(authUser?.uid) {
        if (authUser == null) {
            claimsChecked = null
            adminVerified = false
            isAuntie = false
            testMode = com.tribetails.auntieos.web.data.TestMode.OFF
            com.tribetails.auntieos.web.data.FirestoreClient.setSessionTestMode(com.tribetails.auntieos.web.data.TestMode.OFF)
            // #867 re-review: a broadcast draft and its key belong to the admin who wrote it.
            com.tribetails.auntieos.web.screens.communicate.BroadcastDraftSession.clear()
        } else {
            // Stage 0I: a single forced token read resolves BOTH the admin flag and the
            // testTribeId claim. A test admin (claim present, admin:false) is allowed in
            // and runs scoped; a normal admin (admin:true, no claim) runs unscoped.
            val admin = auth.isCurrentUserAdmin(forceRefresh = true)
            val tm = auth.currentTestMode(forceRefresh = false)
            isAuntie = auth.isCurrentUserAuntie(forceRefresh = false)
            adminVerified = admin
            testMode = tm
            // Set the session scope BEFORE the gate flips to SignedIn so the very first
            // stream a screen opens is already constrained (never an unscoped first read).
            com.tribetails.auntieos.web.data.FirestoreClient.setSessionTestMode(tm)
            claimsChecked = true
        }
    }

    val gate: AuthGateState = when {
        !resolved        -> AuthGateState.Resolving
        authUser == null -> AuthGateState.SignedOut
        claimsChecked == null -> AuthGateState.Resolving
        // Allowed in iff a real admin OR a Stage 0I test admin (scoped). Everyone
        // else (signed-in but no admin claim and no test claim) is denied.
        !com.tribetails.auntieos.web.data.allowIntoApp(adminVerified, testMode) -> AuthGateState.NonAdmin
        else             -> AuthGateState.SignedIn(authUser!!, testMode)
    }

    AuntieAppTheme(themeMode = themeMode, personalization = personalization) {
        AnimatedContent(
            targetState = gate,
            transitionSpec = { fadeIn() togetherWith fadeOut() },
            label = "authGate",
        ) { state ->
            when (state) {
                AuthGateState.Resolving   -> ResolvingSplash()
                AuthGateState.SignedOut   -> SignInScreen(auth = auth, onSignedIn = { /* authStateStream flips the gate */ })
                AuthGateState.NonAdmin    -> NonAdminScreen(auth = auth)
                is AuthGateState.SignedIn -> SignedInApp(
                    auth             = auth,
                    user             = state.user,
                    testMode         = state.testMode,
                    isAuntie         = isAuntie,
                    themeMode        = themeMode,
                    onThemeModeChange = { themeMode = it },
                    personalization  = personalization,
                    onPersonalizationChange = { personalization = it },
                )
            }
        }
    }
}

@Composable
private fun SignedInApp(
    auth: AuthClient,
    user: AuthUser,
    testMode: com.tribetails.auntieos.web.data.TestMode,
    /** The Auntie's sign-in: Home draws no money for her, as admin web does. */
    isAuntie: Boolean,
    themeMode: com.tribetails.auntieos.web.theme.ThemeMode,
    onThemeModeChange: (com.tribetails.auntieos.web.theme.ThemeMode) -> Unit,
    personalization: com.tribetails.auntieos.web.theme.ThemePersonalization,
    onPersonalizationChange: (com.tribetails.auntieos.web.theme.ThemePersonalization) -> Unit,
) {
    val initialRoute = remember { parseHash(currentHash()) }
    var current by remember { mutableStateOf(initialRoute.dest) }
    // 17.4 fail-loud: surfaced when the current hash names no screen (router -> Home).
    var routeWarn by remember { mutableStateOf(routeWarning(currentHash())) }
    var selectedInvoiceId by remember { mutableStateOf(if (initialRoute.dest == Destination.Invoices) initialRoute.detailId else null) }
    // N1: a notification "Create quote" lands on Invoices with the quote composer
    // pre-seeded for this kinfolk; consumed once the composer opens.
    var composeQuoteForKinfolkId by remember { mutableStateOf<String?>(null) }
    // #2899: Home's Outstanding opens Invoices on its Open tab, until Invoices is left.
    var invoicesStartOnOpen by remember { mutableStateOf(false) }
    LaunchedEffect(current) { if (current != Destination.Invoices) invoicesStartOnOpen = false }
    // #2028: the visit request a notification opened Bookings for (household/request id).
    var bookingsFocusRequest by remember { mutableStateOf<String?>(null) }
    // #2121: the Kin removal request a notice opened Bookings for, until Bookings takes it.
    var bookingsFocusKinRemoval by remember { mutableStateOf<String?>(null) }
    // #1927: the household conversation a message notice opened the Inbox on, until the Inbox opens it.
    var inboxFocusKinfolkId by remember { mutableStateOf<String?>(null) }
    // #1199: the visit an invoice's bound line opened in Auntie Time; dropped on leaving it.
    // #2099: a visit notification's Open sets it too.
    var visitToOpenId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(current) { if (current != Destination.Sessions) visitToOpenId = null }
    var reportSessionId by remember { mutableStateOf(if (initialRoute.dest == Destination.KinTales) initialRoute.detailId else null) }
    // #1594: the KinTale list's search and sort, held above the list so a
    // KinTale opened from it closes back onto the same filtered list. Leaving
    // KinTales lets it go, as the web list opens fresh from the rail.
    val kinTaleListFilter = remember { KinTaleListFilter() }
    LaunchedEffect(current) { if (current != Destination.KinTales) kinTaleListFilter.reset() }
    // #2355: the KinTale a notification's Open named, by its report id; dropped on leaving KinTales.
    var noticeReportId by remember { mutableStateOf<String?>(null) }
    LaunchedEffect(current) { if (current != Destination.KinTales) noticeReportId = null }
    // #1563: a stored KinTale draft handed to Communicate from KinTales or Home.
    // Communicate clears it once applied, so the next visit opens blank.
    var openDraft by remember { mutableStateOf<com.tribetails.auntieos.web.data.GeneratedDraft?>(null) }
    var mediaEntityId by remember { mutableStateOf(if (initialRoute.dest == Destination.MediaGallery) initialRoute.detailId else null) }
    var mediaEntityType by remember { mutableStateOf(if (initialRoute.dest == Destination.MediaGallery) initialRoute.detailType else null) }
    var mediaEntityName by remember { mutableStateOf<String?>(null) }
    // Directory deep-link target (global search / hash). detailId = kinfolkId,
    // detailType = kinId (opens the kin under that kinfolk). Null = list view.
    var directoryKinfolkId by remember { mutableStateOf(if (initialRoute.dest == Destination.Directory) initialRoute.detailId else null) }
    var directoryKinId by remember { mutableStateOf(if (initialRoute.dest == Destination.Directory) initialRoute.detailType else null) }
    // #1003: the payment an `invoice.payment.unapplied` notice points at. Not in
    // the hash; set only by that notice and cleared by every other navigation.
    var directoryDecidePaymentId by remember { mutableStateOf<String?>(null) }
    // null = list view, "" = create-new editor, "<id>" = edit-existing editor
    var editingFormSchemaId by remember { mutableStateOf(if (initialRoute.dest == Destination.FormSchemas) initialRoute.detailId else null) }
    // Active tab on the merged Templates screen (Decision 2). Seeded from the route's
    // detail segment; legacy template-bank / template-assignment slugs map here too.
    var templatesTab by remember {
        mutableStateOf(
            if (initialRoute.dest == Destination.Templates) templatesTabFromSlug(initialRoute.detailId)
            else TemplatesTab.Bank,
        )
    }
    val firestoreClient = remember { FirestoreClient() }
    // #1592: every screen names a stored service against this catalog.
    val catalogSettings by remember { firestoreClient.businessSettingsStream() }
        .collectAsState(initial = FirestoreResult.Loading)
    val serviceCatalog = (catalogSettings as? FirestoreResult.Data)?.value?.serviceCatalog() ?: ServiceCatalog()
    val signOutScope = rememberReportingScope("app")

    // Feature flags: fetch once after auth; on failure keep the compile-time
    // defaults (the shipped baseline, not fabricated data) per the fail-loud
    // exception MyTribe documents. Provided to the whole tree via LocalFeatureFlags.
    var featureFlags by remember { mutableStateOf(FeatureFlags.DEFAULT) }
    LaunchedEffect(user.uid) {
        when (val r = firestoreClient.getFeatureFlags()) {
            is WriteResult.Ok -> featureFlags = FeatureFlags.fromOverrides(r.value)
            is WriteResult.Err -> { /* keep defaults; suggested items stay dark */ }
        }
    }

    // Shell-bell unread count. Unread is the honest pending-dispatch proxy.
    val notifFlow: Flow<FirestoreResult<List<NotificationEntry>>> =
        remember(firestoreClient) { firestoreClient.notificationsStream() }
    val notifResult by notifFlow.collectAsState(initial = FirestoreResult.Loading)
    val unreadCount = (notifResult as? FirestoreResult.Data)?.value?.let { unreadNotificationCount(it) } ?: 0

    // 17.2 Branding: resolve the operator's brand identity off the live settings
    // doc (blank fields fall back to the shipped defaults inside brandIdentity).
    val brandSettingsResult by remember(firestoreClient) { firestoreClient.businessSettingsStream() }
        .collectAsState(initial = FirestoreResult.Loading)
    val brand = brandIdentity((brandSettingsResult as? FirestoreResult.Data)?.value ?: BusinessSettings())

    // 17.4 Nav editor: per-operator nav tokens off the live profile (empty -> default).
    val navProfileResult by remember(firestoreClient, user.uid) { firestoreClient.userProfileStream(user.uid) }
        .collectAsState(initial = FirestoreResult.Loading)
    val navProfile = (navProfileResult as? FirestoreResult.Data)?.value
    val navConfig = navProfile?.navConfig ?: emptyList()

    // Rehydrate the operator's saved theme + personalization ONCE, app-wide, as
    // soon as their profile first loads. This is hoisted to the app shell: it
    // used to live inside SettingsScreen, so the theme only synced when Settings
    // was opened, flipping the whole app dark->light on that one navigation
    // (prod 2026-06-08). The once-flag prevents a later in-app theme change from
    // being reverted by a stale profile stream re-emit.
    var themeRehydrated by remember(user.uid) { mutableStateOf(false) }
    LaunchedEffect(navProfile, themeRehydrated) {
        val p = navProfile
        if (p != null && !themeRehydrated) {
            val savedTheme = hydratedTheme(p, themeMode)
            if (savedTheme != themeMode) onThemeModeChange(savedTheme)
            val savedPersonalization = hydratedPersonalization(p)
            if (savedPersonalization != personalization) onPersonalizationChange(savedPersonalization)
            themeRehydrated = true
        }
    }

    // ---- Shell global search (Stage 0C / Phase 2) ----
    // Real client-side search over the live kinfolk / kin / KinTale streams. The
    // matcher is the pure [globalSearch]; this block only owns the input + debounce
    // and surfaces a stream error fail-loud rather than silently empty.
    val auntieDataSource = remember(firestoreClient) { FirestoreAuntieDataSource(firestoreClient) }
    var searchQuery by remember { mutableStateOf("") }
    var debouncedQuery by remember { mutableStateOf("") }
    LaunchedEffect(searchQuery) {
        val q = searchQuery.trim()
        if (q.isEmpty()) {
            debouncedQuery = ""
        } else {
            delay(180L) // debounce keystrokes
            debouncedQuery = q
        }
    }
    val kinfolkSearchResult by remember(firestoreClient) { firestoreClient.kinfolkStream() }
        .collectAsState(initial = FirestoreResult.Loading)
    val kinSearchResult by remember(auntieDataSource) { auntieDataSource.allKinStream() }
        .collectAsState(initial = FirestoreResult.Loading)
    val reportsSearchResult by remember(firestoreClient) { firestoreClient.reportsStream() }
        .collectAsState(initial = FirestoreResult.Loading)

    // Fail loud: if any stream errors while the user is searching, show the error
    // instead of pretending there are no matches.
    val searchError: String? = if (debouncedQuery.isBlank()) null else when {
        kinfolkSearchResult is FirestoreResult.Error -> (kinfolkSearchResult as FirestoreResult.Error).message
        kinSearchResult is FirestoreResult.Error -> (kinSearchResult as FirestoreResult.Error).message
        reportsSearchResult is FirestoreResult.Error -> (reportsSearchResult as FirestoreResult.Error).message
        else -> null
    }
    val searchResults = remember(debouncedQuery, kinfolkSearchResult, kinSearchResult, reportsSearchResult) {
        if (debouncedQuery.isBlank() || searchError != null) emptyList()
        else com.tribetails.auntieos.web.ui.shell.globalSearch(
            query = debouncedQuery,
            kinfolk = (kinfolkSearchResult as? FirestoreResult.Data)?.value.orEmpty(),
            kin = (kinSearchResult as? FirestoreResult.Data)?.value.orEmpty(),
            tales = (reportsSearchResult as? FirestoreResult.Data)?.value.orEmpty(),
        )
    }

    // state -> URL: reflect the active route in the browser hash.
    val activeRoute = Route(
        dest = current,
        detailId = when (current) {
            Destination.Invoices     -> selectedInvoiceId
            Destination.KinTales     -> reportSessionId
            Destination.FormSchemas  -> editingFormSchemaId
            Destination.MediaGallery -> mediaEntityId
            Destination.Directory    -> directoryKinfolkId
            // Reflect the active Templates tab in the hash, but keep #/templates clean
            // for the default Bank tab (only emit the detail for Assignment).
            Destination.Templates    -> if (templatesTab == TemplatesTab.Assignment) templatesTab.slug else null
            else -> null
        },
        detailType = when (current) {
            Destination.MediaGallery -> mediaEntityType
            Destination.Directory    -> directoryKinId
            else -> null
        },
    )
    LaunchedEffect(activeRoute) { setHash(routeToHash(activeRoute)) }

    // URL -> state: respond to back/forward and manual hash edits.
    LaunchedEffect(Unit) {
        observeHash { h ->
            val r = parseHash(h)
            current = r.dest
            routeWarn = routeWarning(h)
            selectedInvoiceId   = if (r.dest == Destination.Invoices) r.detailId else null
            reportSessionId     = if (r.dest == Destination.KinTales) r.detailId else null
            editingFormSchemaId = if (r.dest == Destination.FormSchemas) r.detailId else null
            mediaEntityId       = if (r.dest == Destination.MediaGallery) r.detailId else null
            mediaEntityType     = if (r.dest == Destination.MediaGallery) r.detailType else null
            directoryKinfolkId  = if (r.dest == Destination.Directory) r.detailId else null
            directoryKinId      = if (r.dest == Destination.Directory) r.detailType else null
            directoryDecidePaymentId = null
            if (r.dest == Destination.Templates) templatesTab = templatesTabFromSlug(r.detailId)
        }
    }

    CompositionLocalProvider(
        LocalFeatureFlags provides featureFlags,
        LocalServiceCatalog provides serviceCatalog,
        com.tribetails.auntieos.web.data.LocalTestMode provides testMode,
        // #2725: LAINA and the Teaches choice are the owner's alone.
        com.tribetails.auntieos.web.screens.communicate.LocalIsAuntie provides isAuntie,
    ) {
    AppShell(
        current = current,
        onNavigate = {
            routeWarn = null
            selectedInvoiceId = null
            reportSessionId = null
            noticeReportId = null
            mediaEntityId = null
            mediaEntityType = null
            mediaEntityName = null
            editingFormSchemaId = null
            directoryKinfolkId = null
            directoryKinId = null
            directoryDecidePaymentId = null
            current = it
        },
        onSignOut = { signOutScope.launch { auth.signOut() } },
        accountName = user.email?.substringBefore("@")?.replaceFirstChar { it.uppercase() } ?: "Auntie",
        accountRole = if (testMode.active) "Test admin · sandbox" else "Sole operator · admin",
        onAccountClick = { current = Destination.AccountSettings },
        unreadCount = unreadCount,
        brandLogoUrl = brand.logoUrl,
        brandWordmark = brand.wordmark,
        brandTagline = brand.tagline,
        navConfig = navConfig,
        routeError = routeWarn,
        testMode = testMode,
        searchQuery = searchQuery,
        onSearchQueryChange = { searchQuery = it },
        searchResults = searchResults,
        searchError = searchError,
        onOpenSearchResult = { result ->
            val r = com.tribetails.auntieos.web.ui.shell.routeForSearchResult(result)
            // Reset all detail state, then apply the search target's route.
            selectedInvoiceId = if (r.dest == Destination.Invoices) r.detailId else null
            reportSessionId = if (r.dest == Destination.KinTales) r.detailId else null
            noticeReportId = null
            mediaEntityId = null
            mediaEntityType = null
            mediaEntityName = null
            editingFormSchemaId = null
            directoryKinfolkId = if (r.dest == Destination.Directory) r.detailId else null
            directoryKinId = if (r.dest == Destination.Directory) r.detailType else null
            directoryDecidePaymentId = null
            current = r.dest
            // Clear the query so the dropdown closes after navigation.
            searchQuery = ""
        },
    ) {
        // #854: hosted here, above every tab's `when(current)` case and every
        // screen's own nested router (Directory, KinCareSessions, ...), so a
        // save confirmation survives the navigation it triggers no matter
        // which screen or sub-route the operator lands on.
        RouteToastHost {
        when (current) {
            Destination.Home        -> HomeScreen(
                authUser = user,
                isAuntie = isAuntie,
                onNavigate = { current = it },
                onOpenDraft = { draft -> openDraft = draft; current = Destination.Communicate },
                // #2002: a Today's Pack row opens its visit, a Gatekeeper row its household.
                onOpenVisit = { sessionId -> visitToOpenId = sessionId; current = Destination.Sessions },
                onOpenHousehold = { kinfolkId ->
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    directoryKinfolkId = kinfolkId
                    current = Destination.Directory
                },
                onOpenOutstanding = {
                    selectedInvoiceId = null
                    invoicesStartOnOpen = true
                    current = Destination.Invoices
                },
            )
            Destination.Communicate -> CommunicateScreen(
                openDraft = openDraft,
                onDraftConsumed = { openDraft = null },
            )
            Destination.Directory   -> DirectoryScreen(
                initialKinfolkId = directoryKinfolkId,
                initialKinId     = directoryKinId,
                initialDecidePaymentId = directoryDecidePaymentId,
                // K1: recent-tale rows on a kinfolk profile open the tale (cross-destination).
                onOpenTale       = { sessId -> reportSessionId = sessId; current = Destination.KinTales },
            )
            Destination.KinTales    -> {
                val sessId = reportSessionId
                val noticeReport = noticeReportId
                if (noticeReport != null) {
                    val dataSource = remember(firestoreClient) { FirestoreAuntieDataSource(firestoreClient) }
                    com.tribetails.auntieos.web.screens.kintales.KinTaleByReportScreen(
                        reportId   = noticeReport,
                        dataSource = dataSource,
                        onBack     = { noticeReportId = null },
                        client     = firestoreClient,
                    )
                } else if (sessId != null) {
                    val dataSource = remember(firestoreClient) { FirestoreAuntieDataSource(firestoreClient) }
                    KinTaleReportScreen(
                        sessionId  = sessId,
                        dataSource = dataSource,
                        onBack     = { reportSessionId = null },
                    )
                } else {
                    KinTaleLogsScreen(
                        onOpenReport = { reportSessionId = it },
                        onOpenDraft = { draft -> openDraft = draft; current = Destination.Communicate },
                        listFilter = kinTaleListFilter,
                    )
                }
            }
            Destination.Bookings    -> BookingScreen(
                focusRequestKey = bookingsFocusRequest,
                onFocusRequestConsumed = { bookingsFocusRequest = null },
                focusKinRemovalId = bookingsFocusKinRemoval,
                onKinRemovalFocusConsumed = { bookingsFocusKinRemoval = null },
            )
            Destination.Sessions    -> KinCareSessionsScreen(initialKinCareId = visitToOpenId, isAuntie = isAuntie)
            Destination.Schedule    -> ScheduleScreen()
            Destination.Invoices    -> {
                val selId = selectedInvoiceId
                if (selId != null) {
                    InvoiceDetailScreen(
                        invoiceId = selId,
                        onBack    = { selectedInvoiceId = null },
                        onOpenVisit = { visitId -> visitToOpenId = visitId; current = Destination.Sessions },
                        // #1955: the household name opens its kinfolk profile.
                        onOpenKinfolk = { kinfolkId ->
                            selectedInvoiceId = null
                            directoryKinfolkId = kinfolkId
                            directoryKinId = null
                            directoryDecidePaymentId = null
                            current = Destination.Directory
                        },
                    )
                } else {
                    InvoicesScreen(
                        onInvoiceClick = { invoiceId -> selectedInvoiceId = invoiceId },
                        composeQuoteForKinfolkId = composeQuoteForKinfolkId,
                        onQuoteComposerConsumed = { composeQuoteForKinfolkId = null },
                        startOnOpen = invoicesStartOnOpen,
                    )
                }
            }
            Destination.MediaGallery -> {
                val eId   = mediaEntityId
                val eType = mediaEntityType
                val eName = mediaEntityName
                if (eId != null && eType != null) {
                    MediaGalleryScreen(
                        entityId   = eId,
                        entityType = eType,
                        entityName = eName ?: "",
                        onBack     = { current = Destination.Directory },
                    )
                } else {
                    MediaGalleryScreen(
                        entityId   = "",
                        entityType = "kinfolk",
                        entityName = "",
                        onBack     = { current = Destination.Directory },
                    )
                }
            }
            Destination.Inbox       -> InboxScreen(
                focusKinfolkId = inboxFocusKinfolkId,
                onFocusConsumed = { inboxFocusKinfolkId = null },
            )
            Destination.Activity     -> ActivityLogScreen()
            Destination.AccountSettings -> com.tribetails.auntieos.web.screens.account.AccountSettingsScreen(
                authUser = user,
                auth = auth,
                onOpenNotifications = { current = Destination.MyNotifications },
            )
            Destination.MyNotifications -> com.tribetails.auntieos.web.screens.account.MyNotificationsScreen(
                authUser = user,
                onBack = { current = Destination.AccountSettings },
            )
            Destination.Gallery      -> com.tribetails.auntieos.web.screens.media.GalleryScreen()
            Destination.Settings     -> SettingsScreen(
                authUser          = user,
                auth              = auth,
                themeMode         = themeMode,
                onThemeModeChange = onThemeModeChange,
                personalization   = personalization,
                onPersonalizationChange = onPersonalizationChange,
            )
            Destination.TrainingDocs -> TrainingDocumentsScreen()
            Destination.Notifications -> NotificationsScreen(
                ownUid = user.uid,
                onOpenTarget = { targetType, targetId ->
                    // Stage 2 Step 4: "open linked item" routes a notification to the
                    // booking/invoice/kintale/kinfolk it concerns. Reset all detail
                    // state first, then apply the target route.
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinfolkId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    when (val screen = com.tribetails.auntieos.web.screens.notifications.notificationTargetScreen(targetType, targetId)) {
                        is com.tribetails.auntieos.web.screens.notifications.NotificationTargetScreen.Invoice -> {
                            selectedInvoiceId = screen.invoiceId; current = Destination.Invoices
                        }
                        // #2355: a notification names the KinTale by its report,
                        // not by its visit; the screen finds the visit itself.
                        is com.tribetails.auntieos.web.screens.notifications.NotificationTargetScreen.KinTale -> {
                            noticeReportId = screen.reportId; current = Destination.KinTales
                        }
                        is com.tribetails.auntieos.web.screens.notifications.NotificationTargetScreen.Household -> {
                            directoryKinfolkId = screen.kinfolkId; current = Destination.Directory
                        }
                        // #2099: the visit itself, on its KinCare detail, which
                        // says so when the visit is gone. This used to drop the
                        // id and land on the Bookings list.
                        is com.tribetails.auntieos.web.screens.notifications.NotificationTargetScreen.Visit -> {
                            visitToOpenId = screen.sessionId; current = Destination.Sessions
                        }
                        com.tribetails.auntieos.web.screens.notifications.NotificationTargetScreen.None -> {
                            /* unknown/blank target: no-op (no fake nav) */
                        }
                    }
                },
                onCreateQuote = { kinfolkId ->
                    // N1: open the quote composer on Invoices, seeded with this kinfolk.
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinfolkId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    composeQuoteForKinfolkId = kinfolkId
                    current = Destination.Invoices
                },
                onOpenVisitRequest = { kinfolkId, batchId ->
                    // #2028: the request itself, on Bookings' Visit requests, not
                    // a booking (a waiting request has no booking record yet).
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinfolkId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    bookingsFocusRequest = com.tribetails.auntieos.web.screens.notifications.visitRequestKey(kinfolkId, batchId)
                    current = Destination.Bookings
                },
                onOpenConversation = { kinfolkId ->
                    // #1927: the household's conversation on Inbox, not its profile.
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinfolkId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    inboxFocusKinfolkId = kinfolkId
                    current = Destination.Inbox
                },
                onOpenKinRemoval = { requestId ->
                    // #2121: the waiting removal requests on Bookings, this one marked,
                    // not the household profile (which cannot answer it).
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinfolkId = null
                    directoryKinId = null
                    directoryDecidePaymentId = null
                    bookingsFocusKinRemoval = requestId
                    current = Destination.Bookings
                },
                onOpenUnappliedPayment = { kinfolkId, paymentId ->
                    // #1003: the household profile, with that payment's Decide dialog.
                    selectedInvoiceId = null
                    reportSessionId = null
                    directoryKinId = null
                    directoryKinfolkId = kinfolkId
                    directoryDecidePaymentId = paymentId ?: ""
                    current = Destination.Directory
                },
            )
            Destination.Templates -> com.tribetails.auntieos.web.screens.admin.TemplatesScreen(
                initialTab = templatesTab,
                onTabChange = { templatesTab = it },
            )
            Destination.FormSchemas -> {
                val editId = editingFormSchemaId
                if (editId != null) {
                    com.tribetails.auntieos.web.screens.admin.formschemas.FormSchemaEditorScreen(
                        schemaId = editId,
                        onBack   = { editingFormSchemaId = null },
                    )
                } else {
                    com.tribetails.auntieos.web.screens.admin.formschemas.FormSchemaListScreen(
                        onOpenEditor = { editingFormSchemaId = it },
                    )
                }
            }
            Destination.FeatureFlags -> com.tribetails.auntieos.web.screens.admin.FeatureFlagsScreen()
        }
        }
    }
    }
}

@Composable
private fun ResolvingSplash() {
    val c = AuntieTheme.colors
    Box(
        modifier = Modifier.fillMaxSize().background(c.background),
        contentAlignment = Alignment.Center,
    ) {
        AuntieSpinner(
            modifier = Modifier.size(36.dp),
            color    = c.primary,
        )
    }
}

@Composable
private fun NonAdminScreen(auth: AuthClient) {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope("app")
    Box(
        modifier = Modifier.fillMaxSize().background(c.background),
        contentAlignment = Alignment.Center,
    ) {
        androidx.compose.foundation.layout.Column(
            horizontalAlignment = Alignment.CenterHorizontally,
        ) {
            androidx.compose.material3.Text(
                text = "Admin access required.",
                color = c.textPrimary,
                style = AuntieTheme.typography.titleLarge,
            )
            androidx.compose.foundation.layout.Spacer(modifier = Modifier.height(12.dp))
            PrimaryButton(
                label   = "Sign out",
                onClick = { scope.launch { auth.signOut() } },
            )
        }
    }
}
