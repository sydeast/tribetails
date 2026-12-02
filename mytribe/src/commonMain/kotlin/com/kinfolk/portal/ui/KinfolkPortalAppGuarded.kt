package com.kinfolk.portal.ui

import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.fillMaxSize
import androidx.compose.material3.CircularProgressIndicator
import androidx.compose.material3.Surface
import androidx.compose.runtime.Composable
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import androidx.compose.runtime.setValue
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.runtime.collectAsState
import com.kinfolk.portal.auth.AuthRepository
import com.kinfolk.portal.auth.AuthState
import com.kinfolk.portal.auth.SignOutFailure
import com.kinfolk.portal.firebase.FunctionsClient
import com.kinfolk.portal.push.PushRegistrationCoordinator
import com.kinfolk.portal.firebase.platformAuthBackend
import com.kinfolk.portal.firebase.platformFunctionsClient
import com.kinfolk.portal.launch.LaunchDestination
import com.kinfolk.portal.util.readInitialClaimInviteId
import com.kinfolk.portal.util.readInitialSecureResetParams
import com.kinfolk.portal.util.readInitialShareToken
import com.kinfolk.portal.util.readInitialUnknownLink
import com.kinfolk.portal.launch.rememberLaunchDestination
import com.kinfolk.portal.nav.AppNavHost
import com.kinfolk.portal.nav.shellStartRoute
import com.kinfolk.portal.portal.MyHomeResult
import com.kinfolk.portal.portal.PortalApi
import com.kinfolk.portal.portal.ForegroundCalls
import com.kinfolk.portal.portal.PortalWarmup
import com.kinfolk.portal.theme.KinfolkPortalTheme
import kotlin.coroutines.cancellation.CancellationException
import kotlin.time.Clock
import kotlinx.coroutines.launch
import kotlinx.datetime.TimeZone
import kotlinx.datetime.toLocalDateTime
import coil3.ImageLoader
import coil3.compose.setSingletonImageLoaderFactory
import coil3.request.crossfade
import com.kinfolk.portal.media.installCoilNetwork

@Composable
fun KinfolkPortalAppGuarded(
    // #2549: the household left the screen a launch link opened. MainActivity
    // remembers it across a rebuild; web and desktop have nothing to remember.
    onLaunchLinkLeft: () -> Unit = {},
) {
    setSingletonImageLoaderFactory { ctx ->
        installCoilNetwork(ImageLoader.Builder(ctx).crossfade(true)).build()
    }
    // #1561: every screen read goes through this tracked client, so the
    // warm-up below can wait until the screen the household opened has its
    // answers before it puts twenty reads of its own on the wire.
    val foregroundCalls = remember { ForegroundCalls() }
    val functions: FunctionsClient = remember { foregroundCalls.track(platformFunctionsClient()) }
    val firestoreClient = remember { com.kinfolk.portal.firebase.platformFirestoreClient() }
    val portalApi = remember(functions, firestoreClient) { PortalApi(functions, firestoreClient) }
    // #1282: the warm-up reads through the client WITHOUT the #557 session
    // reaction, so a refusal nobody is looking at can never sign the household
    // out; the screens' own reads, through `functions` above, still can. That
    // client is also untracked, so the warm-up never waits on itself.
    val portalWarmup = remember(functions, firestoreClient) {
        PortalWarmup(functions.withoutSessionReaction(), firestoreClient, foregroundCalls)
    }
    val notificationCatalog = remember(functions) {
        com.kinfolk.portal.notifications.NotificationCatalogRepository(functions)
    }
    val repo = remember { AuthRepository(platformAuthBackend()) }
    val scope = rememberCoroutineScope()
    // #502: observe(), not refresh(). refresh() answered once and then the
    // portal stopped listening, so a session revoked mid-visit stayed invisible
    // until something else happened to ask again. The first emission is the
    // same answer refresh() resolved, and this LaunchedEffect keeps collecting
    // for as long as the app is composed, which is what owns and cancels it.
    LaunchedEffect(Unit) { repo.observe() }
    // Push registration: fires only once auth resolves to SignedIn, so the
    // web Notification permission prompt can never appear on first paint.
    // #1788: the platform's notification permission, asked only from the Enable card.
    val permissionGate = com.kinfolk.portal.push.rememberNotificationPermissionGate()
    // #1809: the root scope, so a Retry tapped on a card outlives the card. It
    // is the same scope the sign-out below runs in.
    val pushCoordinator = remember(portalApi, permissionGate) {
        PushRegistrationCoordinator(portalApi, permissionGate = permissionGate, scope = scope)
    }
    // #2140: a refused sign-out, kept for the dialog drawn over the shell.
    val signOutFailure = remember { SignOutFailure() }
    val authState by repo.state.collectAsState()
    LaunchedEffect(authState) {
        if (authState is AuthState.SignedIn) pushCoordinator.onSignedIn()
    }
    val dest by rememberLaunchDestination(repo, portalApi)
    var pickedKinfolkId by remember { mutableStateOf<String?>(null) }
    var pickedFromDirectory by remember { mutableStateOf(false) }
    var home by remember { mutableStateOf<MyHomeResult?>(null) }
    var homeError by remember { mutableStateOf<String?>(null) }
    var personName by remember { mutableStateOf("") }
    // #1316: the count the bell opens with, from getMyHome (and from the
    // notifications list's own load). #1833: it is only what the bell shows
    // until its first live snapshot; see below.
    var unreadNotifications by remember { mutableStateOf(0) }
    LaunchedEffect(home) { unreadNotifications = home?.unreadNotifications ?: 0 }
    // #1833: the bell's live count. One listener for the whole app, keyed on
    // who is signed in, so the badge moves when a notice arrives, when one is
    // read here or anywhere else, and when several are read at once, with no
    // reload. Sign-out cancels it and forgets what it held.
    val unreadBadge = remember { com.kinfolk.portal.portal.UnreadBadge() }
    val unreadBadgeModel by unreadBadge.model.collectAsState()
    val signedInUid = (authState as? AuthState.SignedIn)?.uid
    // #2259: a tapped push that has not opened yet belongs to the session it
    // was tapped in. Signing out, or another account signing in, drops it.
    // Only a settled answer counts: while the app is still finding out who is
    // signed in (every fresh start, which is what a tapped push causes), or
    // could not tell, the tap is kept.
    LaunchedEffect(authState) {
        when (val settled = authState) {
            is AuthState.SignedIn -> com.kinfolk.portal.push.PendingPushOpen.onAccount(settled.uid)
            AuthState.SignedOut -> com.kinfolk.portal.push.PendingPushOpen.onAccount(null)
            else -> Unit
        }
        // #2401: the same rule for a card payment's return link that has not
        // opened yet. It belongs to the session it arrived in.
        when (val settled = authState) {
            is AuthState.SignedIn -> com.kinfolk.portal.screens.invoices.PendingCheckoutReturn.onAccount(settled.uid)
            AuthState.SignedOut -> com.kinfolk.portal.screens.invoices.PendingCheckoutReturn.onAccount(null)
            else -> Unit
        }
        // #2427: and for a card setup's return link.
        when (val settled = authState) {
            is AuthState.SignedIn -> com.kinfolk.portal.screens.account.PendingCardSetupReturn.onAccount(settled.uid)
            AuthState.SignedOut -> com.kinfolk.portal.screens.account.PendingCardSetupReturn.onAccount(null)
            else -> Unit
        }
    }
    LaunchedEffect(signedInUid, firestoreClient) {
        unreadBadge.reset()
        if (signedInUid != null) {
            com.kinfolk.portal.portal.followUnreadBadge(
                firestore = firestoreClient,
                uid = signedInUid,
                badge = unreadBadge,
                stillSignedIn = { (repo.state.value as? AuthState.SignedIn)?.uid == signedInUid },
            )
        }
    }
    var claimInviteId by remember { mutableStateOf<String?>(readInitialClaimInviteId()) }
    val initialShareToken = remember { readInitialShareToken() }
    // #1293: a launch link we could not place; cleared by Back to Home.
    var unknownLink by remember { mutableStateOf(readInitialUnknownLink()) }
    // #1321: the public business card, for the pre-auth screens (sign-in, email
    // action). The cached copy is on screen with the first frame; the live read
    // replaces it when it returns and is cached for the next cold open. It needs
    // no user: `business_public/card` is readable by anyone, writable by no
    // client. A failed read keeps whatever was showing and is never surfaced,
    // because a missing "by ..." line is not a degraded state worth a banner.
    val publicCardCache = remember { com.kinfolk.portal.config.BusinessPublicCardCache() }
    var publicCard by remember { mutableStateOf(publicCardCache.read() ?: com.kinfolk.portal.config.BusinessPublicCard()) }
    LaunchedEffect(firestoreClient) {
        try {
            val fresh = com.kinfolk.portal.config.readBusinessPublicCard(firestoreClient)
            publicCard = fresh
            publicCardCache.write(fresh)
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) { /* keep the cached or empty card */ }
    }
    val initialSecureResetParams = remember { readInitialSecureResetParams() }
    var featureFlags by remember { mutableStateOf(com.kinfolk.portal.config.FeatureFlags()) }

    val resolvedKinfolkId = pickedKinfolkId ?: (dest as? LaunchDestination.Home)?.kinfolkId
    val cameFromPicker = pickedFromDirectory || dest is LaunchDestination.Pick

    LaunchedEffect(resolvedKinfolkId) {
        if (resolvedKinfolkId == null) {
            home = null
            homeError = null
            return@LaunchedEffect
        }
        try {
            home = portalApi.getMyHome(resolvedKinfolkId)
            homeError = null
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            home = MyHomeResult(kinfolkId = resolvedKinfolkId, displayName = "The $resolvedKinfolkId Tribe")
            homeError = t.message
        }
    }

    // #1290: the header avatar is the signed-in person, not the household. A
    // failed read leaves it blank and the shell falls back to the household name.
    LaunchedEffect(resolvedKinfolkId) {
        personName = ""
        if (resolvedKinfolkId == null) return@LaunchedEffect
        try {
            val a = portalApi.getMyAccount()
            personName = com.kinfolk.portal.nav.resolveShellPersonName(a.displayName, a.email, home?.displayName.orEmpty())
        } catch (c: CancellationException) {
            throw c
        } catch (_: Throwable) { /* avatar keeps the household fallback */ }
    }
    // #1282: once the home payload is in hand, and the screen it opens has its
    // own answers (#1561, PortalWarmup.run waits on foregroundCalls), fire
    // every portal screen's reads together so each screen's first open lands
    // on a warm instance. Keyed on
    // the payload itself: it is set once per tribe resolution (and again after a
    // tribe switch, which is a fresh open of that tribe), and it carries the
    // billing answer the money reads are gated on. A failed home read (the
    // fallback payload with homeError set) warms nothing: its billingAccess is
    // the default, not an answer, and a backend that just refused getMyHome is
    // not one to fan twenty more reads at. The effect's own scope is what
    // cancels the fan-out when the shell leaves; nothing in it throws.
    LaunchedEffect(home, homeError) {
        val payload = PortalWarmup.warmupPayload(home, homeError) ?: return@LaunchedEffect
        val today = Clock.System.now().toLocalDateTime(TimeZone.currentSystemDefault()).date
        portalWarmup.run(payload, today)
    }
    // Resolve feature flags once the kinfolk is signed in (the callable needs
    // auth). On any failure we keep the compile-time defaults: that is the
    // authoritative shipped baseline, not fake data, so silence here is correct
    // rather than a fail-loud banner.
    LaunchedEffect(resolvedKinfolkId) {
        if (resolvedKinfolkId != null) {
            try {
                featureFlags = portalApi.getFeatureFlags()
            } catch (c: CancellationException) {
                throw c
            } catch (_: Throwable) {
                // keep current featureFlags (defaults)
            }
        }
    }

    // Resolve the NavHost start destination from the launch funnel. While null
    // (auth / access / home in flight, or a session being torn down) we show the
    // spinner and do not mount the NavHost at all. The rule lives in
    // nav/StartRoute.kt so it can be tested without a Compose runtime — see
    // shellStartRoute's doc comment for why #539 makes it a security rule and
    // not just a loading nicety.
    val startRoute = shellStartRoute(
        secureReset = initialSecureResetParams,
        shareToken = initialShareToken,
        claimId = claimInviteId,
        dest = dest,
        resolvedKinfolkId = resolvedKinfolkId,
        cameFromPicker = cameFromPicker,
        homeLoaded = home != null,
        unknownLink = unknownLink,
    )

    KinfolkPortalTheme(themeId = home?.portal?.themeId ?: "default") {
        androidx.compose.runtime.CompositionLocalProvider(
            com.kinfolk.portal.config.LocalFeatureFlags provides featureFlags,
            com.kinfolk.portal.components.LocalBusinessName provides (home?.businessName ?: ""),
        ) {
            Box(modifier = Modifier.fillMaxSize()) {
                com.kinfolk.portal.components.KinfolkBackground()
                Surface(modifier = Modifier.fillMaxSize(), color = androidx.compose.ui.graphics.Color.Transparent) {
                    if (startRoute == null) {
                        Box(modifier = Modifier.fillMaxSize(), contentAlignment = Alignment.Center) {
                            CircularProgressIndicator()
                        }
                    } else {
                        AppNavHost(
                            startRoute = startRoute,
                            repo = repo,
                            functions = functions,
                            portalApi = portalApi,
                            firestoreClient = firestoreClient,
                            notificationCatalog = notificationCatalog,
                            pushCoordinator = pushCoordinator,
                            shellKinfolkId = resolvedKinfolkId,
                            shellFamilyName = home?.displayName ?: "",
                            shellPersonName = personName,
                            onPersonNameChanged = { personName = it },
                            shellLogoUrl = home?.businessLogoUrl ?: "",
                            shellBusinessName = home?.businessName ?: "",
                            publicBusinessName = publicCard.name,
                            publicCard = publicCard,
                            shellBanner = home?.portal?.banner ?: com.kinfolk.portal.portal.PortalBanner(),
                            shellBannerDismissedByUser = home?.bannerDismissedByUser ?: false,
                            shellHomeSections = home?.portal?.home ?: emptyList(),
                            shellChat = home?.portal?.chat ?: com.kinfolk.portal.portal.PortalChat(),
                            shellBillingAccess = home?.billingAccess ?: true,
                            shellUnreadNotifications = com.kinfolk.portal.portal.bellCount(
                                unreadBadgeModel.liveFor(resolvedKinfolkId),
                                unreadNotifications,
                            ),
                            onUnreadNotificationsChanged = { unreadNotifications = it },
                            notificationsRevision = unreadBadgeModel.revision,
                            onNotificationReadLocally = unreadBadge::markReadLocally,
                            onNotificationReadRefused = unreadBadge::undoLocalRead,
                            onNotificationReadConfirmed = unreadBadge::confirmLocalRead,
                            // The app's own scope: it outlives the list a tap leaves.
                            notificationReadScope = scope,
                            onDismissBannerPerUser = { bannerId ->
                                // Best-effort sync; never blocks the local hide.
                                scope.launch {
                                    try {
                                        portalApi.dismissBanner(bannerId)
                                    } catch (c: CancellationException) {
                                        throw c
                                    } catch (t: Throwable) {
                                        println("[Banner] perUser dismiss failed (ignored): ${'$'}{t.message}")
                                    }
                                }
                            },
                            cameFromPicker = cameFromPicker,
                            onNotFoundHome = { unknownLink = false },
                            resolveTribes = {
                                val ids = (dest as? LaunchDestination.Pick)?.kinfolkIds ?: emptyList()
                                portalApi.getTribeSummaries(ids)
                            },
                            onPick = { picked ->
                                pickedKinfolkId = picked
                                pickedFromDirectory = true
                                // O-5: re-mint the kinfolkId claim + force a
                                // token refresh so direct-Firestore-rules-gated
                                // reads (live GPS breadcrumbs) honor the pick,
                                // not just callable reads (which already get
                                // `picked` explicitly via kinId= params).
                                // Fire-and-forget: never blocks navigation, and
                                // a failure here doesn't strand the kinfolk —
                                // callable reads are correct either way.
                                scope.launch {
                                    try {
                                        portalApi.setActiveTribe(picked)
                                        repo.refreshIdToken()
                                    } catch (c: CancellationException) {
                                        throw c
                                    } catch (t: Throwable) {
                                        println("[TribePicker] setActiveTribe claim re-mint failed (ignored): ${t.message}")
                                    }
                                }
                            },
                            onSignOut = {
                                // #539. The two calls below need the ID token that is
                                // about to be thrown away, so they go first — but they
                                // go first on a clock. Before this, a stalled
                                // unregisterFcmToken meant repo.signOut() never ran at
                                // all: the kinfolk sat on the spinner these state
                                // resets produce, still signed in, and closing and
                                // reopening the app put them straight back into their
                                // household. tearDownSession is what guarantees the
                                // sign-out happens either way.
                                scope.launch {
                                    signOutFailure.run(
                                        cleanUp = {
                                            pushCoordinator.onSignOut()
                                            // Local sign-out only drops this device's
                                            // refresh token; the token stays valid
                                            // server-side until revoked. See
                                            // PortalApi.signOutAllDevices.
                                            portalApi.signOutAllDevices()
                                        },
                                        signOut = { repo.signOut() },
                                        // The sign-out itself refusing is the one case
                                        // where the kinfolk really is still signed in.
                                        // Re-resolve rather than strand them on the
                                        // spinner the resets below just produced, and
                                        // (#2140) say so: SignOutFailedDialog below.
                                        reResolve = { repo.refresh() },
                                    )
                                }
                                // Synchronous, and deliberately not inside the coroutine:
                                // this is what takes the authenticated screen down NOW,
                                // rather than a frame after some network call answers.
                                // shellStartRoute sees no loaded home, so it returns
                                // null: the NavHost unmounts entirely and its back stack
                                // goes with it, leaving no entry to go back to.
                                pickedKinfolkId = null
                                pickedFromDirectory = false
                                home = null
                                homeError = null
                                claimInviteId = null
                                // #2259: a push tapped and not yet opened is not
                                // kept for whoever signs in next.
                                com.kinfolk.portal.push.PendingPushOpen.clear()
                                // #2401: nor is a card payment's return link.
                                com.kinfolk.portal.screens.invoices.PendingCheckoutReturn.clear()
                                // #2427: nor a card setup's.
                                com.kinfolk.portal.screens.account.PendingCardSetupReturn.clear()
                            },
                            onBackToDirectory = {
                                pickedKinfolkId = null
                                pickedFromDirectory = false
                                home = null
                                homeError = null
                            },
                            onLaunchLinkLeft = onLaunchLinkLeft,
                            onRefresh = {
                                claimInviteId = null
                                scope.launch { repo.refresh() }
                            },
                        )
                    }
                }
                signOutFailure.message?.let { message ->
                    SignOutFailedDialog(message = message, onDismiss = signOutFailure::dismiss)
                }
            }
        }
    }
}
