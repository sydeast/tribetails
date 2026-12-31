package com.tribetails.auntieos.web.screens.settings

import androidx.compose.foundation.background
import androidx.compose.foundation.border
import androidx.compose.foundation.clickable
import androidx.compose.foundation.interaction.MutableInteractionSource
import androidx.compose.foundation.layout.Arrangement
import androidx.compose.foundation.layout.Box
import androidx.compose.foundation.layout.BoxWithConstraints
import androidx.compose.foundation.layout.Column
import androidx.compose.foundation.layout.ColumnScope
import androidx.compose.foundation.layout.ExperimentalLayoutApi
import androidx.compose.foundation.layout.FlowRow
import androidx.compose.foundation.layout.Row
import androidx.compose.foundation.layout.Spacer
import androidx.compose.foundation.layout.fillMaxWidth
import androidx.compose.foundation.layout.height
import androidx.compose.foundation.layout.padding
import androidx.compose.foundation.layout.size
import androidx.compose.foundation.layout.width
import androidx.compose.ui.draw.drawBehind
import androidx.compose.ui.geometry.Offset
import androidx.compose.ui.graphics.Color
import androidx.compose.ui.text.style.TextAlign
import androidx.compose.foundation.shape.CircleShape
import androidx.compose.foundation.shape.RoundedCornerShape
import androidx.compose.material3.Icon
import androidx.compose.material3.Text
import androidx.compose.runtime.Composable
import androidx.compose.runtime.CompositionLocalProvider
import androidx.compose.runtime.mutableStateMapOf
import androidx.compose.runtime.LaunchedEffect
import androidx.compose.runtime.collectAsState
import androidx.compose.runtime.getValue
import androidx.compose.runtime.mutableStateOf
import androidx.compose.runtime.remember
import androidx.compose.runtime.rememberCoroutineScope
import com.tribetails.auntieos.web.observability.rememberReportingScope
import androidx.compose.runtime.rememberUpdatedState
import androidx.compose.runtime.setValue
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import androidx.compose.ui.Alignment
import androidx.compose.ui.Modifier
import androidx.compose.ui.platform.testTag
import androidx.compose.ui.draw.clip
import androidx.compose.ui.graphics.vector.ImageVector
import androidx.compose.ui.unit.dp
import androidx.compose.ui.semantics.contentDescription
import androidx.compose.ui.semantics.semantics
import com.composables.icons.lucide.Archive
import com.composables.icons.lucide.Bell
import com.composables.icons.lucide.Building2
import com.composables.icons.lucide.CalendarClock
import com.composables.icons.lucide.Camera
import com.composables.icons.lucide.Heart
import com.composables.icons.lucide.LayoutGrid
import com.composables.icons.lucide.PawPrint
import com.composables.icons.lucide.LogOut
import com.composables.icons.lucide.Lock
import com.composables.icons.lucide.LockOpen
import com.composables.icons.lucide.Lucide
import com.composables.icons.lucide.Pencil
import com.composables.icons.lucide.Users
import com.composables.icons.lucide.Trash2
import com.composables.icons.lucide.MapPin
import com.composables.icons.lucide.ExternalLink
import com.tribetails.auntieos.web.ui.components.AuntieIconButton
import com.tribetails.auntieos.web.platform.launchUri
import com.composables.icons.lucide.Menu
import com.composables.icons.lucide.Moon
import com.composables.icons.lucide.Palette
import com.composables.icons.lucide.Plane
import com.composables.icons.lucide.ShieldCheck
import com.composables.icons.lucide.SlidersHorizontal
import com.composables.icons.lucide.Sparkles
import com.composables.icons.lucide.Stethoscope
import com.composables.icons.lucide.Tags
import com.composables.icons.lucide.Wallet
import com.composables.icons.lucide.Sun
import com.composables.icons.lucide.User
import com.tribetails.auntieos.web.config.LocalFeatureFlags
import com.tribetails.auntieos.web.data.AuditLog
import com.tribetails.auntieos.web.data.AuthClient
import com.tribetails.auntieos.web.data.AuthOpResult
import com.tribetails.auntieos.web.data.PasswordResetResult
import com.tribetails.auntieos.web.ui.components.AuntiePasswordField
import com.tribetails.auntieos.web.data.VetClinic
import com.tribetails.auntieos.web.data.AuthUser
import com.tribetails.auntieos.web.data.BusinessSettings
import com.tribetails.auntieos.web.data.SettingsChecks
import com.tribetails.auntieos.web.screens.booking.NewBookingMath
import kotlinx.datetime.todayIn
import kotlin.time.Clock
import com.tribetails.auntieos.web.data.MAX_PAYMENT_INSTRUCTIONS_LENGTH
import com.tribetails.auntieos.web.data.PAYMENT_METHOD_CATALOGUE
import com.tribetails.auntieos.web.data.instructionsPlaceholderFor
import com.tribetails.auntieos.web.data.PaymentMethodKind
import com.tribetails.auntieos.web.data.PaymentOptionDraft
import com.tribetails.auntieos.web.data.PaymentHandleField
import com.tribetails.auntieos.web.data.problem
import com.tribetails.auntieos.web.data.paymentBlankWarning
import com.tribetails.auntieos.web.data.paymentDraftOf
import com.tribetails.auntieos.web.data.paymentRowCaption
import com.tribetails.auntieos.web.data.withPaymentDraft
import com.tribetails.auntieos.web.branding.DEFAULT_BRAND_TAGLINE
import com.tribetails.auntieos.web.branding.DEFAULT_BRAND_WORDMARK
import com.tribetails.auntieos.web.branding.DEFAULT_HOME_ACCENT_TAIL
import com.tribetails.auntieos.web.branding.brandingDirty
import com.tribetails.auntieos.web.branding.withBranding
import com.tribetails.auntieos.web.data.CloudNotificationOverridesRepository
import com.tribetails.auntieos.web.data.FirestoreClient
import com.tribetails.auntieos.web.data.FirestoreResult
import com.tribetails.auntieos.web.data.NotificationCatalogEntry
import com.tribetails.auntieos.web.data.NotifAudience
import com.tribetails.auntieos.web.data.alwaysEnabledFor
import com.tribetails.auntieos.web.data.gateRowCaption
import com.tribetails.auntieos.web.data.keptLockedOn
import com.tribetails.auntieos.web.data.lockedOnChannel
import com.tribetails.auntieos.web.data.lockedOnFor
import com.tribetails.auntieos.web.data.NOTIF_REQUIRED_FOR_KINFOLK
import com.tribetails.auntieos.web.data.displayTitle
import com.tribetails.auntieos.web.data.notifAudiences
import com.tribetails.auntieos.web.data.sectionedNotifications
import com.tribetails.auntieos.web.data.sharedCopyCaption
import com.tribetails.auntieos.web.data.lockReasonFor
import com.tribetails.auntieos.web.data.streamEffectiveChannel
import com.tribetails.auntieos.web.data.streamEffectiveChannelLocked
import com.tribetails.auntieos.web.data.streamEffectiveEnabled
import com.tribetails.auntieos.web.data.streamEffectiveLockedEnabled
import com.tribetails.auntieos.web.data.toggledStreamChannelLock
import com.tribetails.auntieos.web.data.toggledStreamEnabledLock
import com.tribetails.auntieos.web.data.withStreamGate
import com.tribetails.auntieos.web.data.NotificationMatrix
import com.tribetails.auntieos.web.data.MediaFile
import com.tribetails.auntieos.web.data.NotificationOverride
import com.tribetails.auntieos.web.data.UserProfile
import com.tribetails.auntieos.web.data.WriteResult
import com.tribetails.auntieos.web.data.DEFAULT_TAG_COLOR
import com.tribetails.auntieos.web.data.TAG_PALETTE
import com.tribetails.auntieos.web.data.TagColor
import com.tribetails.auntieos.web.data.TagDef
import com.tribetails.auntieos.web.data.addTag
import com.tribetails.auntieos.web.data.editTag
import com.tribetails.auntieos.web.data.normalizeTagName
import com.tribetails.auntieos.web.data.removeTag
import com.tribetails.auntieos.web.data.renameTag
import com.tribetails.auntieos.web.data.TagChange
import com.tribetails.auntieos.web.data.TagListsAfterChange
import com.tribetails.auntieos.web.data.tagListChanges
import com.tribetails.auntieos.web.theme.AccentChoice
import com.tribetails.auntieos.web.theme.AuntieTheme
import com.tribetails.auntieos.web.theme.AuntieThemePreset
import com.tribetails.auntieos.web.theme.swatch
import com.tribetails.auntieos.web.ui.shell.NavigationPanel
import com.tribetails.auntieos.web.theme.DensityChoice
import com.tribetails.auntieos.web.theme.FontScaleChoice
import com.tribetails.auntieos.web.theme.ThemeMode
import com.tribetails.auntieos.web.theme.ThemePersonalization
import com.tribetails.auntieos.web.data.Kinfolk
import com.tribetails.auntieos.web.ui.components.AuntieAvatar
import com.tribetails.auntieos.web.ui.components.AuntieBanner
import com.tribetails.auntieos.web.ui.components.AuntieBannerTone
import com.tribetails.auntieos.web.ui.components.LoadErrorBanner
import com.tribetails.auntieos.web.ui.components.AuntieChip
import com.tribetails.auntieos.web.ui.components.AuntieSelectField
import com.tribetails.auntieos.web.ui.components.AuntieDialog
import com.tribetails.auntieos.web.ui.components.AuntieIconTile
import com.tribetails.auntieos.web.ui.components.AuntieSaveBar
import com.tribetails.auntieos.web.ui.components.AuntieSettingRow
import com.tribetails.auntieos.web.ui.components.AuntieStatusPill
import com.tribetails.auntieos.web.ui.components.AuntieStatusTone
import androidx.compose.ui.text.input.KeyboardType
import com.tribetails.auntieos.web.ui.components.AuntieInfoTip
import com.tribetails.auntieos.web.ui.components.AuntieToggle
import com.tribetails.auntieos.web.ui.components.BottomBorderField
import com.tribetails.auntieos.web.ui.components.DenPanel
import com.tribetails.auntieos.web.ui.components.DenScreenHeading
import com.tribetails.auntieos.web.ui.components.GhostButton
import com.tribetails.auntieos.web.ui.components.GlassSurface
import com.tribetails.auntieos.web.ui.components.MultilineField
import com.tribetails.auntieos.web.ui.components.PrimaryButton
import com.tribetails.auntieos.web.ui.components.ScreenScaffold
import com.tribetails.auntieos.web.ui.components.SegmentedPicker
import com.tribetails.auntieos.web.ui.components.StatusToast
import com.tribetails.auntieos.web.ui.components.TagChip
import com.tribetails.auntieos.web.ui.components.color
import com.tribetails.auntieos.web.ui.components.tagPaintRole
import com.tribetails.auntieos.web.ui.components.ThemeSwatchCard
import com.tribetails.auntieos.web.ui.components.ToastKind
import kotlinx.coroutines.launch
import com.tribetails.auntieos.web.ui.shell.navKicker
import com.tribetails.auntieos.web.ui.shell.Destination
import com.tribetails.auntieos.web.ui.components.LocalUnsavedReporter
import com.tribetails.auntieos.web.ui.components.ReportUnsaved
import com.tribetails.auntieos.web.screens.cutWhole

/**
 * Settings, rebuilt in the Den aesthetic.
 *
 * The screen owns the full operator settings set (Profile, Business Profile,
 * Business Hours, Notifications, Integrations, Scheduling, Appearance, Security,
 * Time Off, Dynamic Fields). The section nav is a real single-panel switch:
 * clicking a nav item changes [SettingsSection] and the right column renders only
 * that section. The mockup's Integrations-only card concept is folded in as one
 * of those sections.
 *
 * Fail-loud notes:
 *  - Profile-picture upload is LIVE (flags.settingsProfilePicUpload, ALWAYS_ON):
 *    the avatar (with its camera badge) and the separate "Edit photo" button
 *    both trigger the same pick -> upload-to-Cloudinary -> stamp pipeline (see
 *    ProfilePanel/ProfileAvatar below). The flag can only disable it if a
 *    caller constructs FeatureFlags directly (e.g. a test); a remote Firestore
 *    override can never turn it off in prod (ALWAYS_ON, see App.kt).
 *  - Integration "status" pills reflect STATIC config in source, not a live health
 *    check, so they are labelled accordingly (no fake "Connected" glow).
 *  - The Google Calendar sync is server-backed (syncGoogleCalendarBusyEvents), and
 *    so is every scheduling toggle beside it. #517 retired the read-only
 *    placeholder rows that used to sit under it claiming otherwise: three of the
 *    four already had backing, and the fourth
 *    (enableConflictDetection / "Block bookings during busy events") now gates
 *    guardBookingBusyConflict on the server. Booking behavior owns all three.
 *  - Save buttons disable until the business_settings doc has loaded.
 */
@Composable
fun SettingsScreen(
    authUser: AuthUser,
    auth: AuthClient,
    themeMode: ThemeMode,
    onThemeModeChange: (ThemeMode) -> Unit,
    personalization: ThemePersonalization,
    onPersonalizationChange: (ThemePersonalization) -> Unit,
) {
    val dims = AuntieTheme.dims
    val scope = rememberReportingScope()
    var signingOut by remember { mutableStateOf(false) }

    val client = remember { FirestoreClient() }
    val dataSource = remember { FirestoreClientSettingsDataSource(client) }
    val vm = remember { SettingsViewModel(dataSource) }
    // #867 re-review: the settings read stops when the screen goes away.
    androidx.compose.runtime.DisposableEffect(vm) { onDispose { vm.dispose() } }
    val uiState by vm.uiState.collectAsState()

    val settingsData = (uiState.settingsResult as? FirestoreResult.Data<BusinessSettings>)?.value
    val settingsLoaded = settingsData != null

    var selectedSection by remember { mutableStateOf(SettingsSection.BusinessProfile) }

    val daysOfWeek = listOf("Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday", "Sunday")

    var businessName    by remember(settingsData) { mutableStateOf(settingsData?.businessName ?: "") }
    var businessEmail   by remember(settingsData) { mutableStateOf(settingsData?.businessEmail ?: "") }
    var businessPhone   by remember(settingsData) { mutableStateOf(settingsData?.businessPhone ?: "") }
    var businessAddress by remember(settingsData) { mutableStateOf(settingsData?.businessAddress ?: "") }
    var businessHours   by remember(settingsData) {
        mutableStateOf(settingsData?.businessHours ?: emptyMap())
    }
    var observedHolidays by remember(settingsData) {
        mutableStateOf<Set<String>>(settingsData?.observedUsHolidays?.toSet() ?: emptySet())
    }
    var companyHolidays by remember(settingsData) {
        mutableStateOf<List<String>>(settingsData?.companyHolidays ?: emptyList())
    }
    var newHolidayDate by remember { mutableStateOf("") }
    var newHolidayName by remember { mutableStateOf("") }

    // ---- Admin / Auntie profile ----
    // #897: a failed or pending read is never folded into "no profile"; see ProfileLoad.
    val profileHandle = rememberProfileLoad(client, authUser.uid)
    val profileLoad = profileHandle.load
    val profileLoaded = profileLoad.baseline
    var displayName by remember(profileLoaded) { mutableStateOf(profileLoaded?.displayName ?: "") }
    var firstName   by remember(profileLoaded) { mutableStateOf(profileLoaded?.firstName ?: "") }
    var lastName    by remember(profileLoaded) { mutableStateOf(profileLoaded?.lastName  ?: "") }
    var profilePhone by remember(profileLoaded) { mutableStateOf(profileLoaded?.phone    ?: "") }
    var profileTitle by remember(profileLoaded) { mutableStateOf(profileLoaded?.title    ?: "") }
    var profileBio   by remember(profileLoaded) { mutableStateOf(profileLoaded?.bio      ?: "") }
    var photoUrl     by remember(profileLoaded) { mutableStateOf(profileLoaded?.photoUrl ?: "") }
    var savingProfile by remember { mutableStateOf(false) }
    var profileToast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }

    // ---- 0A: theme + hours/notifications persistence ----
    var themeError by remember { mutableStateOf<String?>(null) }
    var pendingSection by remember { mutableStateOf<SettingsSection?>(null) }

    // Business-hours edits back a dedicated Save bar on the Business-hours panel.
    val hoursDirty = settingsData != null &&
        businessSettingsDirty(settingsData, businessHours)

    // NOTE: theme + personalization REHYDRATION is hoisted to the app shell
    // (SignedInApp in App.kt). It used to run here, which meant opening Settings
    // was the only thing that synced the saved theme, flipping the whole app
    // dark->light on that navigation (prod 2026-06-08). Settings only PERSISTS
    // changes now (persistTheme / persistAppearance below).

    // Theme change: update the live app theme AND persist to UserProfile. Fail loud
    // if the profile has not loaded yet (saving a fresh doc would clobber the
    // operator's other fields, so we surface the wait instead of silently dropping).
    val persistTheme: (ThemeMode) -> Unit = { mode ->
        val load = profileLoad
        if (load !is ProfileLoad.Loaded) {
            themeError = profileNotReadyMessage(load, "your theme change was not saved")
        } else {
            onThemeModeChange(mode)
            val p = load.profile ?: UserProfile(uid = authUser.uid, email = authUser.email.orEmpty())
            val next = p.withTheme(mode)
            scope.launch {
                // #897: only themeMode (and its stamp) is written.
                when (val r = client.updateUserProfile(authUser.uid, load.profile, next)) {
                    is WriteResult.Err -> themeError = "Theme not saved: ${r.message}"
                    is WriteResult.Ok  -> { themeError = null; profileHandle.saved(next) }
                }
            }
        }
    }

    // ---- 17.1 personalization (accent / density / font scale) ----
    // #10 (2026-06-08): the knobs now apply LIVE for instant preview but persist
    // ONLY via an explicit Save button. Previously every knob auto-saved to the
    // cloud; a silent write failure looked like "the color does not save". Now the
    // operator picks (sees it immediately), then Save commits with a toast, and an
    // error is surfaced fail-loud. Discard reverts to the saved profile value.
    var appearanceError by remember { mutableStateOf<String?>(null) }
    var savingAppearance by remember { mutableStateOf(false) }

    // Read the LIVE personalization inside the knob callbacks (not a stale closure),
    // so two quick changes both build on the latest state.
    val livePersonalization by rememberUpdatedState(personalization)
    val appearanceSaveMutex = remember { Mutex() }

    // Saved baseline = the operator's last-persisted personalization (or shipped
    // default until the profile loads). Dirty when the live selection differs.
    val savedPersonalization = hydratedPersonalization(profileLoaded)
    val appearanceDirty = personalization != savedPersonalization

    // Knob change: apply live for preview only. No cloud write here.
    val previewAppearance: (ThemePersonalization) -> Unit = { next ->
        appearanceError = null
        onPersonalizationChange(next)
    }

    // Explicit Save: persist the current live personalization. #897: only the knobs
    // that differ from the loaded profile are written (masked PATCH). Refused while
    // the profile read is pending or has failed.
    val saveAppearance: () -> Unit = {
        val load = profileLoad
        if (load !is ProfileLoad.Loaded) {
            appearanceError = profileNotReadyMessage(load, "your change was not saved")
        } else if (!savingAppearance) {
            val p = load.profile ?: UserProfile(uid = authUser.uid, email = authUser.email.orEmpty())
            savingAppearance = true
            val snapshot = personalization
            scope.launch {
                appearanceSaveMutex.withLock {
                    val merged = p.withAccent(snapshot.accent).withDensity(snapshot.density)
                        .withFontScale(snapshot.fontScale).withThemePreset(snapshot.themePreset)
                    when (val r = client.updateUserProfile(authUser.uid, load.profile, merged)) {
                        is WriteResult.Err -> appearanceError = "Appearance not saved: ${r.message}"
                        is WriteResult.Ok  -> { appearanceError = null; profileHandle.saved(merged) }
                    }
                    savingAppearance = false
                }
            }
        }
    }

    // Discard: revert the live preview back to the saved profile value.
    val discardAppearance: () -> Unit = {
        appearanceError = null
        onPersonalizationChange(savedPersonalization)
    }

    val appearanceControls = AppearanceControls(
        personalization = personalization,
        onAccent    = { a -> previewAppearance(livePersonalization.copy(accent = a)) },
        onDensity   = { d -> previewAppearance(livePersonalization.copy(density = d)) },
        onFontScale = { s -> previewAppearance(livePersonalization.copy(fontScale = s)) },
        onThemePreset = { p -> previewAppearance(livePersonalization.copy(themePreset = p)) },
        error = appearanceError,
        dirty = appearanceDirty,
        saving = savingAppearance,
        onSave = saveAppearance,
        onDiscard = discardAppearance,
        profileLoad = profileLoad,
        onRetryProfile = profileHandle.retry,
        retryingProfile = profileHandle.retrying,
    )

    val onSaveHours: () -> Unit = {
        settingsData?.let { base ->
            scope.launch { vm.saveSettings(editedBusinessSettings(base, businessHours)) }
        }
    }
    val onCancelHours: () -> Unit = {
        settingsData?.let { base ->
            businessHours = base.businessHours
        }
    }
    // #1981: every editor on the open section reports edits not saved yet
    // (the save bar does it for the panels that use one). A switch drops a
    // section's drafts, so it asks first, for any section, not only hours.
    val dirtyEditors = remember { mutableStateMapOf<Any, Boolean>() }
    val unsavedReporter: (Any, Boolean) -> Unit = remember(dirtyEditors) {
        { key: Any, dirty: Boolean ->
            if (dirty) dirtyEditors[key] = true else dirtyEditors.remove(key)
            Unit
        }
    }
    // Guard section changes that would silently drop unsaved edits.
    val requestSection: (SettingsSection) -> Unit = { target ->
        if (switchAsksFirst(hoursDirty, dirtyEditors.size, selectedSection, target)) pendingSection = target
        else selectedSection = target
    }

    ScreenScaffold {
        DenScreenHeading(
            kicker     = navKicker(Destination.Settings),
            title      = "How the Den",
            accentTail = "runs.",
            subtitle   = "Pick a section on the left to edit your profile, business details, hours, notifications and more.",
        )
        Spacer(Modifier.height(dims.space5))

        // #867: the panels wait on business settings ("Loading settings…"). When
        // that read fails, say so once at the top instead of every panel waiting forever.
        (uiState.settingsResult as? FirestoreResult.Error)?.let {
            LoadErrorBanner(
                "Couldn't load business settings",
                it.message,
                onRetry = vm::retrySettings,
                retrying = uiState.reloadingSettings,
            )
            Spacer(Modifier.height(dims.space5))
        }

        // ── Two-column: section nav (real switch) + the selected panel ─────────
        BoxWithConstraints(modifier = Modifier.fillMaxWidth()) {
            val twoCol = maxWidth >= 820.dp

            if (twoCol) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(dims.space5),
                    verticalAlignment = Alignment.Top,
                ) {
                    Box(modifier = Modifier.width(220.dp)) {
                        SectionNav(selected = selectedSection, onSelect = requestSection)
                    }
                    Column(modifier = Modifier.weight(1f)) {
                        SectionPanel(
                            unsavedReporter = unsavedReporter,
                            section = selectedSection,
                            authUser = authUser,
                            auth = auth,
                            client = client,
                            vm = vm,
                            uiState = uiState,
                            settingsData = settingsData,
                            settingsLoaded = settingsLoaded,
                            scope = scope,
                            themeMode = themeMode,
                            onThemeModeChange = persistTheme,
                            themeError = themeError,
                            appearance = appearanceControls,
                            hoursDirty = hoursDirty,
                            onSaveHours = onSaveHours,
                            onCancelHours = onCancelHours,
                            hoursSaveError = uiState.saveError,
                            daysOfWeek = daysOfWeek,
                            displayName = displayName, onDisplayName = { displayName = it },
                            firstName = firstName, onFirstName = { firstName = it },
                            lastName = lastName, onLastName = { lastName = it },
                            profilePhone = profilePhone, onProfilePhone = { profilePhone = it },
                            profileTitle = profileTitle, onProfileTitle = { profileTitle = it },
                            profileBio = profileBio, onProfileBio = { profileBio = it },
                            photoUrl = photoUrl, onPhotoUrl = { photoUrl = it },
                            profileLoaded = profileLoaded,
                            savingProfile = savingProfile, onSavingProfile = { savingProfile = it },
                            profileToast = profileToast, onProfileToast = { profileToast = it },
                            signingOut = signingOut, onSigningOut = { signingOut = it },
                            businessName = businessName, onBusinessName = { businessName = it },
                            businessEmail = businessEmail, onBusinessEmail = { businessEmail = it },
                            businessPhone = businessPhone, onBusinessPhone = { businessPhone = it },
                            businessAddress = businessAddress, onBusinessAddress = { businessAddress = it },
                            businessHours = businessHours, onBusinessHours = { businessHours = it },
                            observedHolidays = observedHolidays, onObservedHolidays = { observedHolidays = it },
                            companyHolidays = companyHolidays, onCompanyHolidays = { companyHolidays = it },
                            newHolidayDate = newHolidayDate, onNewHolidayDate = { newHolidayDate = it },
                            newHolidayName = newHolidayName, onNewHolidayName = { newHolidayName = it },
                        )
                    }
                }
            } else {
                Column(verticalArrangement = Arrangement.spacedBy(dims.space5)) {
                    SectionNav(selected = selectedSection, onSelect = requestSection)
                    SectionPanel(
                        unsavedReporter = unsavedReporter,
                        section = selectedSection,
                        authUser = authUser,
                        auth = auth,
                        client = client,
                        vm = vm,
                        uiState = uiState,
                        settingsData = settingsData,
                        settingsLoaded = settingsLoaded,
                        scope = scope,
                        themeMode = themeMode,
                        onThemeModeChange = persistTheme,
                        themeError = themeError,
                        appearance = appearanceControls,
                        hoursDirty = hoursDirty,
                        onSaveHours = onSaveHours,
                        onCancelHours = onCancelHours,
                        hoursSaveError = uiState.saveError,
                        daysOfWeek = daysOfWeek,
                        displayName = displayName, onDisplayName = { displayName = it },
                        firstName = firstName, onFirstName = { firstName = it },
                        lastName = lastName, onLastName = { lastName = it },
                        profilePhone = profilePhone, onProfilePhone = { profilePhone = it },
                        profileTitle = profileTitle, onProfileTitle = { profileTitle = it },
                        profileBio = profileBio, onProfileBio = { profileBio = it },
                        photoUrl = photoUrl, onPhotoUrl = { photoUrl = it },
                        profileLoaded = profileLoaded,
                        savingProfile = savingProfile, onSavingProfile = { savingProfile = it },
                        profileToast = profileToast, onProfileToast = { profileToast = it },
                        signingOut = signingOut, onSigningOut = { signingOut = it },
                        businessName = businessName, onBusinessName = { businessName = it },
                        businessEmail = businessEmail, onBusinessEmail = { businessEmail = it },
                        businessPhone = businessPhone, onBusinessPhone = { businessPhone = it },
                        businessAddress = businessAddress, onBusinessAddress = { businessAddress = it },
                        businessHours = businessHours, onBusinessHours = { businessHours = it },
                        observedHolidays = observedHolidays, onObservedHolidays = { observedHolidays = it },
                        companyHolidays = companyHolidays, onCompanyHolidays = { companyHolidays = it },
                        newHolidayDate = newHolidayDate, onNewHolidayDate = { newHolidayDate = it },
                        newHolidayName = newHolidayName, onNewHolidayName = { newHolidayName = it },
                    )
                }
            }
        }

        StatusToast(
            visible  = uiState.saveSuccess,
            message  = "Settings saved",
            kind     = ToastKind.Success,
            onDismiss = { vm.clearSaveSuccess() },
        )

        uiState.saveError?.let { err ->
            StatusToast(
                visible  = true,
                message  = err,
                kind     = ToastKind.Error,
                onDismiss = { vm.clearSaveError() },
            )
        }

        // Unsaved-changes guard: leaving Business hours with pending edits must not
        // silently drop them (fail loud, never silent loss).
        AuntieDialog(
            visible = pendingSection != null,
            title = "Discard unsaved changes?",
            onDismiss = { pendingSection = null },
            hint = UNSAVED_SWITCH_HINT,
            footer = {
                GhostButton(label = "Keep editing", onClick = { pendingSection = null })
                PrimaryButton(
                    label = "Discard changes",
                    onClick = {
                        onCancelHours()
                        pendingSection?.let { selectedSection = it }
                        pendingSection = null
                    },
                )
            },
        ) {
            Text(
                UNSAVED_SWITCH_BODY,
                style = AuntieTheme.typography.bodyMedium,
                color = AuntieTheme.colors.textDim,
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Section model + nav
// ─────────────────────────────────────────────────────────────────────────────

private enum class SettingsSection(val label: String, val icon: ImageVector) {
    BusinessProfile("Business profile", Lucide.Building2),
    BusinessHours("Business hours", Lucide.CalendarClock),
    Notifications("Notifications", Lucide.Bell),
    Integrations("Integrations", Lucide.LayoutGrid),
    KinCareTypes("Booking", Lucide.SlidersHorizontal),
    // ISSUE #519: two sections for the twenty `business_settings` fields the
    // three admin clients decoded and none of them edited. Two rather than one,
    // because they answer different questions: BookingRules is what a booking is
    // allowed to be, VisitsTracking is what happens once you are out on it.
    // Panels live in `BusinessRulesPanels.kt`.
    BookingRules("Booking rules", Lucide.CalendarClock),
    VisitsTracking("Visits and tracking", Lucide.MapPin),
    Payments("Payments", Lucide.Wallet),
    Tags("Tags", Lucide.Tags),
    VetClinics("Vet clinics", Lucide.Stethoscope),
    Appearance("Appearance", Lucide.Palette),
    Branding("Branding", Lucide.Sparkles),
    MyTribe("MyTribe", Lucide.Heart),
    Navigation("Navigation", Lucide.Menu),
    // 1C: legacy "Dynamic fields" retired. Custom fields are now authored via the
    // FormSchema editor (form_schemas is the single field-authoring system).
}

@Composable
private fun SectionNav(
    selected: SettingsSection,
    onSelect: (SettingsSection) -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    GlassSurface(cornerRadius = 18.dp, modifier = Modifier.fillMaxWidth()) {
        Column(modifier = Modifier.padding(dims.space2), verticalArrangement = Arrangement.spacedBy(2.dp)) {
            SettingsSection.entries.forEach { item ->
                val active = item == selected
                Row(
                    modifier = Modifier
                        .fillMaxWidth()
                        .clip(RoundedCornerShape(11.dp))
                        .then(if (active) Modifier.background(c.textPrimary) else Modifier)
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                        ) { onSelect(item) }
                        .padding(horizontal = dims.space3, vertical = dims.space3),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(dims.space3),
                ) {
                    Icon(
                        imageVector = item.icon,
                        contentDescription = null,
                        tint = if (active) c.background else c.textDim,
                        modifier = Modifier.size(17.dp),
                    )
                    Text(
                        text  = item.label,
                        style = AuntieTheme.typography.titleSmall,
                        color = if (active) c.background else c.textDim,
                    )
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// The single selected panel. Renders only the section the nav points at.
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun SectionPanel(
    unsavedReporter: (Any, Boolean) -> Unit,
    section: SettingsSection,
    authUser: AuthUser,
    auth: AuthClient,
    client: FirestoreClient,
    vm: SettingsViewModel,
    uiState: SettingsUiState,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    scope: kotlinx.coroutines.CoroutineScope,
    themeMode: ThemeMode,
    onThemeModeChange: (ThemeMode) -> Unit,
    themeError: String?,
    appearance: AppearanceControls,
    hoursDirty: Boolean,
    onSaveHours: () -> Unit,
    onCancelHours: () -> Unit,
    hoursSaveError: String?,
    daysOfWeek: List<String>,
    displayName: String, onDisplayName: (String) -> Unit,
    firstName: String, onFirstName: (String) -> Unit,
    lastName: String, onLastName: (String) -> Unit,
    profilePhone: String, onProfilePhone: (String) -> Unit,
    profileTitle: String, onProfileTitle: (String) -> Unit,
    profileBio: String, onProfileBio: (String) -> Unit,
    photoUrl: String, onPhotoUrl: (String) -> Unit,
    profileLoaded: UserProfile?,
    savingProfile: Boolean, onSavingProfile: (Boolean) -> Unit,
    profileToast: Pair<String, ToastKind>?, onProfileToast: (Pair<String, ToastKind>?) -> Unit,
    signingOut: Boolean, onSigningOut: (Boolean) -> Unit,
    businessName: String, onBusinessName: (String) -> Unit,
    businessEmail: String, onBusinessEmail: (String) -> Unit,
    businessPhone: String, onBusinessPhone: (String) -> Unit,
    businessAddress: String, onBusinessAddress: (String) -> Unit,
    businessHours: Map<String, String>, onBusinessHours: (Map<String, String>) -> Unit,
    observedHolidays: Set<String>, onObservedHolidays: (Set<String>) -> Unit,
    companyHolidays: List<String>, onCompanyHolidays: (List<String>) -> Unit,
    newHolidayDate: String, onNewHolidayDate: (String) -> Unit,
    newHolidayName: String, onNewHolidayName: (String) -> Unit,
) {
    CompositionLocalProvider(LocalUnsavedReporter provides unsavedReporter) {
    when (section) {
        SettingsSection.BusinessProfile -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            BusinessProfilePanel(
                authUser = authUser, client = client, vm = vm, uiState = uiState,
                settingsData = settingsData, settingsLoaded = settingsLoaded, scope = scope,
                businessName = businessName, onBusinessName = onBusinessName,
                businessEmail = businessEmail, onBusinessEmail = onBusinessEmail,
                businessPhone = businessPhone, onBusinessPhone = onBusinessPhone,
                businessAddress = businessAddress, onBusinessAddress = onBusinessAddress,
                businessHours = businessHours,
            )
            WeatherAreaPanel(
                authUser = authUser, client = client, vm = vm, uiState = uiState,
                settingsData = settingsData, settingsLoaded = settingsLoaded, scope = scope,
            )
            // ISSUE #519: `timeZone` had no editor on any admin surface while five
            // server behaviors read it. It sits with the business's own identity,
            // following the issue's grouping.
            TimeZonePanel(
                settingsData = settingsData, settingsLoaded = settingsLoaded, vm = vm, scope = scope,
            )
        }
        SettingsSection.BusinessHours -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            BusinessHoursPanel(
                daysOfWeek = daysOfWeek,
                businessHours = businessHours, onBusinessHours = onBusinessHours,
                dirty = hoursDirty, onSave = onSaveHours, onCancel = onCancelHours,
                saveError = hoursSaveError,
                storedHours = settingsData?.businessHours ?: emptyMap(),
            )
            // #7: Google Calendar sync + busy-block now live under Business Hours.
            GcalSyncPanel(
                settingsData = settingsData, settingsLoaded = settingsLoaded,
                vm = vm, scope = scope, saveError = uiState.saveError,
            )
            // #5: Time off now lives under Business Hours.
            TimeOffPanel(
                client = client, vm = vm, settingsData = settingsData, settingsLoaded = settingsLoaded, scope = scope,
                businessName = businessName, businessEmail = businessEmail,
                businessPhone = businessPhone, businessAddress = businessAddress,
                businessHours = businessHours,
                observedHolidays = observedHolidays, onObservedHolidays = onObservedHolidays,
                companyHolidays = companyHolidays, onCompanyHolidays = onCompanyHolidays,
                newHolidayDate = newHolidayDate, onNewHolidayDate = onNewHolidayDate,
                newHolidayName = newHolidayName, onNewHolidayName = onNewHolidayName,
            )
        }
        SettingsSection.Notifications -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            // SCHEDULE FIRST. It answers whether anything sends at all and at what
            // hour, which outranks the matrix below it: with sending off or no
            // hour set, nothing in that matrix can fire whatever each row says.
            NotificationSchedulePanel(
                settingsData = settingsData, settingsLoaded = settingsLoaded, vm = vm, scope = scope,
            )
            // The per-notification gate matrix is the single source of truth for which
            // channels each notification offers. The old global pause + coarse
            // Email/SMS/Push boxes were removed; this panel persists each change itself.
            NotificationMatrixPanel()
            // #1102: self-loading; the addresses the app will not mail or text.
            DoNotSendPanel()
        }
        SettingsSection.Integrations -> IntegrationsPanel(settingsResult = uiState.settingsResult)
        SettingsSection.KinCareTypes -> Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            KinCareTypesPanel(
                settingsData = settingsData,
                settingsLoaded = settingsLoaded,
                vm = vm,
                scope = scope,
                saveError = uiState.saveError,
            )
            // #7: booking behavior (auto-confirm + snap) now lives under Booking.
            BookingBehaviorPanel(settingsData = settingsData, settingsLoaded = settingsLoaded, vm = vm)
        }
        SettingsSection.BookingRules -> BookingRulesPanel(
            settingsData = settingsData, settingsLoaded = settingsLoaded, vm = vm, scope = scope,
        )
        SettingsSection.VisitsTracking -> VisitsTrackingPanel(
            settingsData = settingsData, settingsLoaded = settingsLoaded, vm = vm, scope = scope,
        )
        // #1966: the Payment terms every new invoice starts on, first.
        SettingsSection.Payments -> Column(verticalArrangement = Arrangement.spacedBy(AuntieTheme.dims.space4)) {
            InvoiceTermsPanel(
                settingsData = settingsData,
                settingsLoaded = settingsLoaded,
                save = { vm.saveSettings(it) },
            )
            PaymentOptionsPanel(
                authUser = authUser, client = client, vm = vm, uiState = uiState,
                settingsData = settingsData, settingsLoaded = settingsLoaded, scope = scope,
            )
        }
        SettingsSection.Tags -> TagVocabularyPanel(
            settingsData = settingsData, settingsLoaded = settingsLoaded,
            client = client, vm = vm, scope = scope,
        )
        SettingsSection.VetClinics -> VetClinicsPanel(vm = vm)
        SettingsSection.Appearance -> AppearancePanel(
            themeMode = themeMode, onThemeModeChange = onThemeModeChange,
            themeError = themeError, appearance = appearance,
        )
        SettingsSection.Branding -> BrandingPanel(
            authUser = authUser,
            client = client,
            settingsData = settingsData,
            settingsLoaded = settingsLoaded,
            vm = vm,
            scope = scope,
            saveError = uiState.saveError,
        )
        SettingsSection.MyTribe -> MyTribePanel(
            authUser = authUser,
            client = client,
            vm = vm,
            settingsData = settingsData,
            settingsLoaded = settingsLoaded,
            scope = scope,
            saveError = uiState.saveError,
        )
        SettingsSection.Navigation -> NavigationPanel(authUser = authUser)
    }
    }
}

/** #1981: the ask before a section switch drops unsaved edits. Pure; tested. */
internal const val UNSAVED_SWITCH_HINT = "Your edits in this section have not been saved yet."
internal const val UNSAVED_SWITCH_BODY = "Switching sections drops them and keeps what was last saved."
/** #1981: a switch to another section asks first while anything on this one is unsaved. Pure; tested. */
internal fun <S> switchAsksFirst(
    hoursDirty: Boolean,
    dirtyEditors: Int,
    selected: S,
    target: S,
): Boolean = target != selected && (hoursDirty || dirtyEditors > 0)

// ─────────────────────────────────────────────────────────────────────────────
// Profile
// ─────────────────────────────────────────────────────────────────────────────

@Composable
internal fun ProfilePanel(
    authUser: AuthUser,
    auth: AuthClient,
    client: FirestoreClient,
    scope: kotlinx.coroutines.CoroutineScope,
    displayName: String, onDisplayName: (String) -> Unit,
    firstName: String, onFirstName: (String) -> Unit,
    lastName: String, onLastName: (String) -> Unit,
    profilePhone: String, onProfilePhone: (String) -> Unit,
    profileTitle: String, onProfileTitle: (String) -> Unit,
    profileBio: String, onProfileBio: (String) -> Unit,
    photoUrl: String, onPhotoUrl: (String) -> Unit,
    profileLoad: ProfileLoad,
    onRetryProfile: () -> Unit,
    retryingProfile: Boolean,
    onProfileSaved: (UserProfile) -> Unit,
    savingProfile: Boolean, onSavingProfile: (Boolean) -> Unit,
    profileToast: Pair<String, ToastKind>?, onProfileToast: (Pair<String, ToastKind>?) -> Unit,
    signingOut: Boolean, onSigningOut: (Boolean) -> Unit,
) {
    var confirmingSignOut by remember { mutableStateOf(false) }
    // #897: the profile this form was seeded from, and the one a save diffs against.
    val profileLoaded = profileLoad.baseline
    // What Save would leave on the document. Built from the loaded profile, so the
    // fields this form does not show ride along unchanged and drop out of the diff.
    val edited = (profileLoaded ?: UserProfile()).copy(
        uid         = authUser.uid,
        email       = authUser.email ?: profileLoaded?.email.orEmpty(),
        displayName = displayName,
        firstName   = firstName,
        lastName    = lastName,
        phone       = profilePhone,
        title       = profileTitle,
        photoUrl    = photoUrl,
        bio         = profileBio,
    )
    val profileDirty = profileLoad.isLoaded && profileFormChanged(profileLoaded, edited)
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val flags = LocalFeatureFlags.current
    // Tracks the in-flight avatar upload so the Edit-photo button (and the
    // avatar/camera-badge, which triggers the same pipeline) show progress
    // and cannot be double-fired. Reset on Ok or Err (fail loud, never fake).
    var uploadingAvatar by remember { mutableStateOf(false) }

    // Single upload trigger shared by the avatar/camera-badge and the "Edit
    // photo" button below: pick a file -> upload to Cloudinary -> stamp
    // users/{uid}.photoUrl. The actual two-step fail-loud logic lives in
    // [runAvatarUploadPipeline] (extracted so a jvmTest can drive it with fake
    // upload/stamp lambdas, with no live FirestoreClient/network required).
    val triggerAvatarUpload: () -> Unit = {
        uploadingAvatar = true
        scope.launch {
            runAvatarUploadPipeline(
                upload = { client.uploadMedia(authUser.uid, "USER", byteArrayOf(), "image/jpeg") },
                stamp  = { mediaId -> client.setMediaProfilePhoto(mediaId, "USER", authUser.uid) },
                onPhotoUrl = onPhotoUrl,
                onToast = onProfileToast,
                onAuditSuccess = {
                    AuditLog.fire(
                        scope            = scope,
                        client           = client,
                        actorId          = authUser.uid,
                        actionType       = "UPDATE_PROFILE_PHOTO",
                        description      = "Updated profile photo",
                        targetId         = authUser.uid,
                        targetCollection = "users",
                    )
                },
            )
            uploadingAvatar = false
        }
    }

    DenPanel(title = "Profile", subtitle = "Who the kinfolk see on your KinTales and replies.") {
        (profileLoad as? ProfileLoad.Failed)?.let {
            LoadErrorBanner(
                "Couldn't load your profile",
                it.message,
                onRetry = onRetryProfile,
                retrying = retryingProfile,
            )
            Spacer(Modifier.height(dims.space3))
        }
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(dims.space4),
        ) {
            ProfileAvatar(
                photoUrl = photoUrl,
                initials = UserProfile(
                    displayName = displayName,
                    firstName   = firstName,
                    lastName    = lastName,
                    email       = authUser.email ?: "",
                ).initials,
                uploadEnabled = flags.settingsProfilePicUpload,
                uploading = uploadingAvatar,
                onUpload = triggerAvatarUpload,
            )
            Column(modifier = Modifier.weight(1f), verticalArrangement = Arrangement.spacedBy(2.dp)) {
                Text(
                    text  = displayName.ifBlank { authUser.email ?: "Signed in" },
                    style = AuntieTheme.typography.titleLarge,
                    color = c.textPrimary,
                )
                Text(
                    text  = profileTitle.ifBlank { "Admin" },
                    style = AuntieTheme.typography.bodySmall,
                    color = c.primary,
                )
                // #1950: the sign-in email is the last line. The account's stored id is
                // never drawn (the mock's `uid:` badge is not built).
                Text(
                    text  = authUser.email ?: "No email on file",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            }
        }

        Spacer(Modifier.height(dims.space3))

        // Profile-picture upload. The wasmJs/JVM upload pipeline self-picks a file,
        // uploads to Cloudinary, and writes a media_files doc; setMediaProfilePhoto
        // then stamps users/{uid}.photoUrl + flips isProfilePhoto in one atomic admin
        // batch. Two-step is fail-loud: an upload Ok followed by a stamp Err surfaces
        // "photo uploaded but profile save failed", never a fake success. This button
        // and the avatar/camera-badge above both call [triggerAvatarUpload] - one
        // pipeline, two entry points.
        if (flags.settingsProfilePicUpload) {
            GhostButton(
                label   = if (uploadingAvatar) "Uploading photo" else "Edit photo",
                enabled = !uploadingAvatar,
                onClick = triggerAvatarUpload,
            )
        } else {
            // Kill-switch OFF: photo upload is built + live by default (the if-branch
            // above); this only shows when an admin disables it. Honest disabled
            // state, not "not wired" (the pipeline exists on web + android).
            AuntieBanner(
                tone = AuntieBannerTone.Info,
                dashed = true,
                title = "Photo upload disabled",
                pillLabel = "Disabled",
                body = {
                    Text(
                        "Profile-photo upload is turned off in Feature Flags. Re-enable it to change the avatar.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                },
            )
        }

        Spacer(Modifier.height(dims.space4))

        Row(horizontalArrangement = Arrangement.spacedBy(dims.space3), modifier = Modifier.fillMaxWidth()) {
            BottomBorderField(
                value         = firstName,
                onValueChange = onFirstName,
                label         = "First Name",
                modifier      = Modifier.weight(1f),
            )
            BottomBorderField(
                value         = lastName,
                onValueChange = onLastName,
                label         = "Last Name",
                modifier      = Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(dims.space3))
        BottomBorderField(
            value         = displayName,
            onValueChange = onDisplayName,
            label         = "Display Name",
            modifier      = Modifier.fillMaxWidth(),
        )
        Spacer(Modifier.height(dims.space3))
        Row(horizontalArrangement = Arrangement.spacedBy(dims.space3), modifier = Modifier.fillMaxWidth()) {
            BottomBorderField(
                value         = profilePhone,
                onValueChange = onProfilePhone,
                label         = "Phone",
                modifier      = Modifier.weight(1f),
            )
            BottomBorderField(
                value         = profileTitle,
                onValueChange = onProfileTitle,
                label         = "Title / Role",
                modifier      = Modifier.weight(1f),
            )
        }
        Spacer(Modifier.height(dims.space3))
        MultilineField(
            value         = profileBio,
            onValueChange = onProfileBio,
            label         = "Bio",
            placeholder   = "A short note for your team",
            modifier      = Modifier.fillMaxWidth(),
        )

        Spacer(Modifier.height(dims.space4))

        Row(
            modifier = Modifier.fillMaxWidth(),
            horizontalArrangement = Arrangement.spacedBy(dims.space2),
        ) {
            PrimaryButton(
                label   = when {
                    savingProfile -> "Saving"
                    profileLoad is ProfileLoad.Loading -> "Loading profile…"
                    else -> "Save Profile"
                },
                // #897: never while the read is pending or failed (the form would be
                // blank), and never with nothing to write.
                enabled = !savingProfile && profileDirty,
                onClick = {
                    val load = profileLoad as? ProfileLoad.Loaded
                    if (load != null && !savingProfile) {
                        onSavingProfile(true)
                        val updated = edited
                        scope.launch {
                            onProfileToast(when (val r = client.updateUserProfile(authUser.uid, load.profile, updated)) {
                                is WriteResult.Ok  -> {
                                    onProfileSaved(updated)
                                    AuditLog.fire(
                                        scope            = scope,
                                        client           = client,
                                        actorId          = authUser.uid,
                                        actionType       = "UPDATE_PROFILE",
                                        description      = "Updated profile for ${updated.displayLabel}",
                                        targetId         = authUser.uid,
                                        targetCollection = "users",
                                    )
                                    "Profile saved" to ToastKind.Success
                                }
                                is WriteResult.Err -> "Save failed: ${r.message}" to ToastKind.Error
                            })
                            onSavingProfile(false)
                        }
                    }
                },
                modifier = Modifier.weight(1f),
            )
            GhostButton(
                label   = if (signingOut) "Signing out" else "Sign out",
                enabled = !signingOut,
                // #2132: the press asks first; only the confirm ends the session.
                onClick = { confirmingSignOut = true },
                leading = {
                    Icon(Lucide.LogOut, contentDescription = null, tint = c.textDim, modifier = Modifier.size(14.dp))
                },
            )
        }
        com.tribetails.auntieos.web.ui.shell.SignOutConfirmDialog(
            visible = confirmingSignOut,
            onCancel = { confirmingSignOut = false },
            onConfirm = {
                confirmingSignOut = false
                onSigningOut(true)
                scope.launch { auth.signOut() }
            },
        )

        profileToast?.let { (msg, kind) ->
            StatusToast(visible = true, message = msg, kind = kind, onDismiss = { onProfileToast(null) })
        }
    }
}

/**
 * #518: the testable core of [ProfilePanel]'s avatar-upload pipeline, pulled out of
 * the composable so a jvmTest can drive it with fake [upload]/[stamp] lambdas - no
 * live FirestoreClient, no network, no Cloudinary account required (the real call
 * site passes `client::uploadMedia` / `client::setMediaProfilePhoto`, closing over
 * the signed-in uid).
 *
 * Fail-loud, two-step: an upload [WriteResult.Ok] followed by a stamp
 * [WriteResult.Err] surfaces "photo uploaded but profile save failed", never a fake
 * success, and a cancelled/empty picker result (blank `_id`/`storageUrl`) is
 * likewise never faked as a save.
 */
internal suspend fun runAvatarUploadPipeline(
    upload: suspend () -> WriteResult<MediaFile>,
    stamp: suspend (mediaId: String) -> WriteResult<Unit>,
    onPhotoUrl: (String) -> Unit,
    onToast: (Pair<String, ToastKind>) -> Unit,
    onAuditSuccess: () -> Unit,
) {
    when (val up = upload()) {
        is WriteResult.Err -> onToast("Photo upload failed: ${up.message}" to ToastKind.Error)
        is WriteResult.Ok -> {
            val media = up.value
            if (media._id.isBlank() || media.storageUrl.isBlank()) {
                // Cancelled picker / no asset: do not fake a success.
                onToast("No photo selected" to ToastKind.Error)
            } else when (val stamp2 = stamp(media._id)) {
                is WriteResult.Ok -> {
                    onPhotoUrl(media.storageUrl)
                    onAuditSuccess()
                    onToast("Profile photo updated" to ToastKind.Success)
                }
                is WriteResult.Err -> onToast(
                    "Photo uploaded but profile save failed: ${stamp2.message}" to ToastKind.Error,
                )
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Business Profile
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun BusinessProfilePanel(
    authUser: AuthUser,
    client: FirestoreClient,
    vm: SettingsViewModel,
    uiState: SettingsUiState,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    scope: kotlinx.coroutines.CoroutineScope,
    businessName: String, onBusinessName: (String) -> Unit,
    businessEmail: String, onBusinessEmail: (String) -> Unit,
    businessPhone: String, onBusinessPhone: (String) -> Unit,
    businessAddress: String, onBusinessAddress: (String) -> Unit,
    businessHours: Map<String, String>,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    // #1410: a local draft like WeatherAreaPanel's, reset when the loaded copy
    // changes, rather than one more state pair threaded through SectionPanel.
    // Checked as it is typed: a link firestore.rules would refuse keeps Save off
    // and says why beside the field.
    var privacyPolicyUrl by remember(settingsData?.privacyPolicyUrl) { mutableStateOf(settingsData?.privacyPolicyUrl.orEmpty()) }
    val privacyPolicyError = privacyPolicyUrlError(privacyPolicyUrl)
    // #1409: the business name is required. Checked on the live value, so a
    // stored blank says "Enter the business name." the moment the panel opens,
    // and Save stays off until one is typed; firestore.rules refuses it anyway.
    val nameError = businessNameError(businessName)
    // #1593: both may be blank; anything typed has to read as an email / a US number.
    val emailError = SettingsChecks.businessEmailProblem(businessEmail)
    val phoneError = SettingsChecks.businessPhoneProblem(businessPhone)
    // #1783: every sentence shows, but only a field that is part of the save holds
    // Save back. The name is checked on every save, so a stored blank keeps it off.
    val stored = settingsData ?: BusinessSettings()
    val profileBlocked = SettingsChecks.blocksSave(nameError, businessName, stored.businessName, alwaysChecked = true) ||
        SettingsChecks.blocksSave(emailError, businessEmail, stored.businessEmail) ||
        SettingsChecks.blocksSave(phoneError, businessPhone, stored.businessPhone) ||
        SettingsChecks.blocksSave(privacyPolicyError, privacyPolicyUrl, stored.privacyPolicyUrl)
    DenPanel(title = "Business Profile", subtitle = "The contact details kinfolk and invoices use.") {
        when (uiState.settingsResult) {
            is FirestoreResult.Loading -> EmptyHintLine("Loading settings", c.textDim)
            is FirestoreResult.Error ->
                EmptyHintLine("Error: ${(uiState.settingsResult as FirestoreResult.Error).message}", c.error)
            else -> {
                Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                    BottomBorderField(
                        value = businessName, onValueChange = onBusinessName,
                        label = "Business Name", required = true,
                        isError = nameError != null, errorMessage = nameError,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    BottomBorderField(
                        value = businessEmail, onValueChange = onBusinessEmail,
                        label = "Business Email",
                        isError = emailError != null, errorMessage = emailError,
                        keyboardType = KeyboardType.Email,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    // #1564: every business email goes to this address.
                    businessEmailNotice(businessEmail)?.let { notice ->
                        Text(
                            notice,
                            style = AuntieTheme.typography.bodySmall,
                            color = AuntieTheme.colors.warning,
                        )
                    }
                    BottomBorderField(
                        value = businessPhone, onValueChange = onBusinessPhone,
                        label = "Business Phone",
                        isError = phoneError != null, errorMessage = phoneError,
                        keyboardType = KeyboardType.Phone,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    BottomBorderField(
                        value = businessAddress, onValueChange = onBusinessAddress,
                        label = "Business Address", modifier = Modifier.fillMaxWidth(),
                    )
                    BottomBorderField(
                        value = privacyPolicyUrl, onValueChange = { privacyPolicyUrl = it },
                        label = "Privacy policy link", placeholder = "https://",
                        isError = privacyPolicyError != null, errorMessage = privacyPolicyError,
                        keyboardType = KeyboardType.Uri,
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(dims.space1))
                    PrimaryButton(
                        label   = if (settingsLoaded) "Save" else "Loading settings…",
                        enabled = settingsLoaded && !profileBlocked,
                        onClick = {
                            scope.launch {
                                val updated = (settingsData ?: BusinessSettings()).copy(
                                    // An unedited field is handed back as stored, so a
                                    // stored bad value is never part of this save.
                                    businessName        = if (businessName != stored.businessName) businessName.trim() else stored.businessName,
                                    businessEmail       = businessEmail,
                                    businessPhone       = businessPhone,
                                    businessAddress     = businessAddress,
                                    privacyPolicyUrl    = if (privacyPolicyUrl != stored.privacyPolicyUrl) privacyPolicyUrl.trim() else stored.privacyPolicyUrl,
                                )
                                vm.saveSettings(updated)
                                AuditLog.fire(
                                    scope            = scope,
                                    client           = client,
                                    actorId          = authUser.uid,
                                    actionType       = "UPDATE_SETTINGS",
                                    description      = "Updated business settings",
                                    targetId         = updated._id,
                                    targetCollection = "business_settings",
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Payment options (#1177: a switch per method, parity with web #409)
// ─────────────────────────────────────────────────────────────────────────────
/**
 * ISSUE #1177: the same editor the React admin has (`PaymentOptionsSection`,
 * `auntieos-admin/src/screens/settings/sections.tsx`). One row per method in
 * [PAYMENT_METHOD_CATALOGUE]: a switch, then the handle box (link methods) or the
 * "What kinfolk should do" box (instruction methods) while the switch is on. Card,
 * Klarna and Affirm are a switch alone.
 *
 * ONE SAVE BUTTON, not a save per flip: a switch and the handle beside it are one
 * decision ("offer Venmo, at this handle"), so the switch does not persist before
 * the operator has typed where the money goes. Turning a method off hides its box
 * and keeps its value. The save goes through [withPaymentDraft], which writes the
 * shape the web writes and carries forward every stored key this panel does not show.
 */
@Composable
private fun PaymentOptionsPanel(
    authUser: AuthUser,
    client: FirestoreClient,
    vm: SettingsViewModel,
    uiState: SettingsUiState,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    scope: kotlinx.coroutines.CoroutineScope,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    DenPanel(
        title = "Payment options",
        // No explanatory copy under the title (2026-09-11 ruling): the panel's
        // explanation is a tooltip, same words as the web panel's.
        trailing = {
            AuntieInfoTip(
                "Turn on the ways kinfolk can pay you. What is on here shows up on new invoices and " +
                    "prints on the PDF. Invoices already sent keep the options they were sent with.",
            )
        },
    ) {
        when (uiState.settingsResult) {
            is FirestoreResult.Loading -> EmptyHintLine("Loading settings", c.textDim)
            is FirestoreResult.Error ->
                EmptyHintLine("Error: ${(uiState.settingsResult as FirestoreResult.Error).message}", c.error)
            else -> {
                val base = settingsData ?: BusinessSettings()
                val saved = paymentDraftOf(base).normalized()
                // Re-seeded only when the SAVED values change (a poll bringing new
                // data, or this panel's own save landing), never mid-edit otherwise.
                var draft by remember(saved) { mutableStateOf(saved) }
                val dirty = draft.normalized() != saved
                // #1593: every handle is checked, shown or not: a handle under a
                // method switched off is still saved when it changed.
                val handleProblems = PaymentHandleField.entries.associateWith { f -> f.problem(draft.handles[f].orEmpty()) }
                // A stored handle nobody touched is not sent, so it never holds the save up.
                val handleBlocking = PaymentHandleField.entries.any { f ->
                    handleProblems[f] != null && draft.handles[f].orEmpty().trim() != saved.handles[f].orEmpty()
                }
                // The wait between the tap and the write landing: a spinner on the
                // button and every control held still, as the web panel does.
                var saving by remember { mutableStateOf(false) }
                val editable = settingsLoaded && !saving
                Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                    PAYMENT_METHOD_CATALOGUE.forEachIndexed { index, method ->
                        val option = draft.options[method.id] ?: PaymentOptionDraft(method.defaultEnabled, "")
                        val handle = method.handleField?.let { draft.handles[it] }.orEmpty()
                        AuntieSettingRow(
                            title = method.label,
                            description = paymentRowCaption(method),
                            showDivider = false,
                            trailing = {
                                AuntieToggle(
                                    checked = option.enabled,
                                    onCheckedChange = { next ->
                                        draft = draft.copy(options = draft.options + (method.id to option.copy(enabled = next)))
                                    },
                                    enabled = editable,
                                    modifier = Modifier.semantics { contentDescription = "Offer ${method.label}" },
                                )
                            },
                        )
                        val field = method.handleField
                        // A changed handle that would be refused stays on screen even with
                        // its method switched off, so the reason Save is off is visible.
                        val handleChangedAndRefused = field != null && handleProblems[field] != null &&
                            handle.trim() != saved.handles[field].orEmpty()
                        if ((option.enabled || handleChangedAndRefused) && method.kind == PaymentMethodKind.LINK && field != null) {
                            val handleError = handleProblems[field]
                            BottomBorderField(
                                value = handle,
                                onValueChange = { draft = draft.copy(handles = draft.handles + (field to it)) },
                                label = "${method.label} handle",
                                placeholder = field.placeholder,
                                enabled = editable,
                                isError = handleError != null,
                                errorMessage = handleError,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        if (option.enabled && method.kind == PaymentMethodKind.INSTRUCTIONS) {
                            BottomBorderField(
                                value = option.instructions,
                                onValueChange = { next ->
                                    draft = draft.copy(
                                        options = draft.options +
                                            (method.id to option.copy(instructions = cutWhole(next, MAX_PAYMENT_INSTRUCTIONS_LENGTH))),
                                    )
                                },
                                label = "What kinfolk should do",
                                placeholder = method.instructionsPlaceholderFor(settingsData?.businessName.orEmpty()),
                                enabled = editable,
                                singleLine = false,
                                modifier = Modifier.fillMaxWidth(),
                            )
                        }
                        paymentBlankWarning(method, option, handle)?.let {
                            Text(it, style = AuntieTheme.typography.bodySmall, color = c.warning)
                        }
                        if (index < PAYMENT_METHOD_CATALOGUE.lastIndex) {
                            Box(Modifier.fillMaxWidth().height(1.dp).background(c.border))
                        }
                    }
                    Spacer(Modifier.height(dims.space1))
                    Row(
                        horizontalArrangement = Arrangement.spacedBy(dims.space2),
                        verticalAlignment = Alignment.CenterVertically,
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        // #1593: puts every switch, handle and instruction back to what is saved.
                        GhostButton(
                            label = "Cancel",
                            enabled = editable && dirty,
                            onClick = { draft = saved },
                        )
                        PrimaryButton(
                            // `loading` turns the button into a spinner for the write.
                            label   = if (settingsLoaded) "Save payment options" else "Loading settings…",
                            enabled = editable && dirty && !handleBlocking,
                            loading = saving,
                            onClick = {
                                if (!saving && dirty) {
                                    saving = true
                                    scope.launch {
                                        val updated = base.withPaymentDraft(draft)
                                        try {
                                            vm.saveSettings(updated)
                                        } finally {
                                            saving = false
                                        }
                                        // Logged only when the write landed; a failed save
                                        // already shows its error and changed nothing.
                                        if (vm.uiState.value.saveError == null) {
                                            AuditLog.fire(
                                                scope            = scope,
                                                client           = client,
                                                actorId          = authUser.uid,
                                                actionType       = "UPDATE_SETTINGS",
                                                description      = "Updated payment options",
                                                targetId         = updated._id,
                                                targetCollection = "business_settings",
                                            )
                                        }
                                    }
                                }
                            },
                            modifier = Modifier.weight(1f),
                        )
                    }
                }
            }
        }
    }
}
/**
 * A8 W16/W17: the weather widgets' coverage area. A place NAME (city / metro / ZIP), not
 * a street address: the operator sets the area they serve (e.g. "Austin, TX") and never
 * has to expose their home/business address. Self-contained like PaymentOptionsPanel.
 */
@Composable
private fun WeatherAreaPanel(
    authUser: AuthUser,
    client: FirestoreClient,
    vm: SettingsViewModel,
    uiState: SettingsUiState,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    scope: kotlinx.coroutines.CoroutineScope,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    DenPanel(
        title = "Weather area",
        subtitle = "Where the Home weather widgets forecast for. Enter a city, metro, or ZIP (e.g. \"Austin, TX\"), not your street address. For a metro the centre point covers the whole area.",
    ) {
        when (uiState.settingsResult) {
            is FirestoreResult.Loading -> EmptyHintLine("Loading settings", c.textDim)
            is FirestoreResult.Error ->
                EmptyHintLine("Error: ${(uiState.settingsResult as FirestoreResult.Error).message}", c.error)
            else -> {
                var area by remember(settingsData?.weatherLocation) { mutableStateOf(settingsData?.weatherLocation.orEmpty()) }
                ReportUnsaved(area != settingsData?.weatherLocation.orEmpty())
                Column(verticalArrangement = Arrangement.spacedBy(dims.space3)) {
                    BottomBorderField(
                        value = area, onValueChange = { area = it },
                        label = "City, metro, or ZIP", placeholder = "Austin, TX",
                        modifier = Modifier.fillMaxWidth(),
                    )
                    Spacer(Modifier.height(dims.space1))
                    PrimaryButton(
                        label   = if (settingsLoaded) "Save" else "Loading settings…",
                        enabled = settingsLoaded,
                        onClick = {
                            scope.launch {
                                val updated = (settingsData ?: BusinessSettings()).copy(weatherLocation = area.trim())
                                vm.saveSettings(updated)
                                AuditLog.fire(
                                    scope            = scope,
                                    client           = client,
                                    actorId          = authUser.uid,
                                    actionType       = "UPDATE_SETTINGS",
                                    description      = "Updated weather area",
                                    targetId         = updated._id,
                                    targetCollection = "business_settings",
                                )
                            }
                        },
                        modifier = Modifier.fillMaxWidth(),
                    )
                }
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Business Hours
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun BusinessHoursPanel(
    daysOfWeek: List<String>,
    businessHours: Map<String, String>,
    onBusinessHours: (Map<String, String>) -> Unit,
    dirty: Boolean,
    onSave: () -> Unit,
    onCancel: () -> Unit,
    saveError: String?,
    storedHours: Map<String, String> = emptyMap(),
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    DenPanel(title = "Business hours", subtitle = "When the Den is open for visits. Use 24h ranges like 09:00-17:00, or leave blank for closed.") {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
            daysOfWeek.forEach { day ->
                val current = businessHours[day] ?: ""
                // #1593: blank is Closed; anything else is HH:MM-HH:MM, closing after
                // opening. The sentence sits under the day it is about.
                val problem = SettingsChecks.weekdayHoursProblem(current)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                ) {
                    Text(
                        day.take(3),
                        style = AuntieTheme.typography.labelSmall,
                        color = c.textDim,
                        modifier = Modifier.width(36.dp),
                    )
                    BottomBorderField(
                        value         = current,
                        onValueChange = { onBusinessHours(businessHours + (day to it)) },
                        label         = "",
                        placeholder   = "09:00-17:00 or leave blank if closed",
                        isError       = problem != null,
                        errorMessage  = problem,
                        modifier      = Modifier.weight(1f),
                    )
                }
            }
            // #1783: a stored bad day shows its sentence; only a changed day holds Save back.
            val hoursOk = !SettingsChecks.hoursBlockSave(storedHours, businessHours, daysOfWeek)
            if (saveError != null) {
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed") {
                    Text(saveError, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            AuntieSaveBar(
                dirty = dirty,
                saveEnabled = dirty && hoursOk,
                onCancel = onCancel,
                onSave = onSave,
                dirtyLabel = "Unsaved hours",
                savedLabel = "Hours saved",
            )
        }
    }
}


// ─────────────────────────────────────────────────────────────────────────────
// Notifications
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Phase 15.2, per-notification type × channel matrix. Self-contained: loads the
 * catalog + saved overrides via [CloudNotificationOverridesRepository], renders a
 * toggle per notification type plus a toggle per allowed channel, and persists each
 * change immediately (optimistic, reverts on failure). Catalog-required channels and
 * alwaysEnabled types render as locked toggles. Fail-loud on load/save errors.
 */
@Composable
private fun NotificationMatrixPanel() {
    val c = AuntieTheme.colors
    val scope = rememberReportingScope()
    val repo = remember { CloudNotificationOverridesRepository() }
    var matrix by remember { mutableStateOf<NotificationMatrix?>(null) }
    var loading by remember { mutableStateOf(true) }
    var loadError by remember { mutableStateOf<String?>(null) }
    var saveError by remember { mutableStateOf<String?>(null) }

    suspend fun reload() {
        loading = true
        when (val r = repo.getMatrix()) {
            is WriteResult.Ok -> { matrix = r.value; loadError = null }
            is WriteResult.Err -> loadError = r.message
        }
        loading = false
    }
    LaunchedEffect(Unit) { reload() }

    var selectedTab by remember { mutableStateOf(NotifAudience.Business) }

    fun persist(entry: NotificationCatalogEntry, edited: NotificationOverride) {
        val m = matrix ?: return
        // #2382: a locked confirmation's Kinfolk copy and email are saved on, so an
        // off stored before the ruling cannot make every later edit on the row fail.
        val override = edited.keptLockedOn(entry)
        matrix = m.copy(overrides = m.overrides + (entry.key to override)) // optimistic
        scope.launch {
            when (val r = repo.saveOverride(entry.key, override)) {
                is WriteResult.Ok -> saveError = null
                is WriteResult.Err -> { saveError = r.message; reload() } // revert to server truth
            }
        }
    }

    // Build the full current override for an entry so a single-field edit preserves the rest.
    fun currentOverride(m: NotificationMatrix, entry: NotificationCatalogEntry): NotificationOverride =
        m.overrides[entry.key] ?: NotificationOverride(
            enabled = m.effectiveEnabled(entry.key),
            channels = entry.allowedChannels.associateWith { m.effectiveChannel(entry.key, it) },
        )

    DenPanel(
        title = "Notification gate",
        subtitle = "This is the gate. For each notification, turn a channel on to OFFER it in people's " +
            "own notification settings, Lock it to force it on, or turn it off to hide it. Locked rows " +
            "carry your reason, written right under the row. Each tab gates one audience, and a " +
            "notification can serve more than one.",
    ) {
        when {
            loading -> Text("Loading notification settings…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            loadError != null -> AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't load notification settings") {
                Text(loadError!!, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            else -> {
                val m = matrix!!
                Column {
                    if (saveError != null) {
                        AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed") {
                            Text(saveError!!, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        }
                        Spacer(Modifier.height(12.dp))
                    }
                    if (m.catalog.isEmpty()) {
                        Text("No notification types in the catalog yet.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }

                    // #12: Flowbite-style underline tabs with icons (Business / Staff / Kinfolk).
                    NotifTabBar(catalog = m.catalog, selected = selectedTab, onSelect = { selectedTab = it })
                    Spacer(Modifier.height(6.dp))
                    // Operator pain: "I can't tell which is a business vs a kinfolk
                    // notification." Spell out what the selected audience tab governs.
                    Text(
                        notifAudienceBlurb(selectedTab),
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                        modifier = Modifier.fillMaxWidth().padding(bottom = 10.dp),
                    )

                    // #13: aligned column header. The channel cells line up with each row below.
                    NotifMatrixHeaderRow()

                    // A row shown under tab T edits streams[T] (a per-stream overlay),
                    // never the flat fields, so a shared key can gate each audience's
                    // copy independently. Display state falls back field-by-field to
                    // the flat (legacy) values until a stream is touched.
                    val stream = selectedTab.stream
                    val shown = m.catalog.filter { selectedTab in it.notifAudiences() }
                    if (shown.isEmpty()) {
                        Text("No notifications in this tab.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    // Rows grouped by workflow section (same taxonomy as My Notifications);
                    // unmatched categories fall into a trailing "Other" (never dropped).
                    sectionedNotifications(shown, selectedTab).forEach { (section, rows) ->
                        NotifSectionHeader(section.title)
                        rows.forEach { entry ->
                            NotifMatrixRow(
                                entry = entry,
                                matrix = m,
                                audience = selectedTab,
                                onToggleEnabled = { newEnabled ->
                                    persist(entry, currentOverride(m, entry).withStreamGate(stream) { it.copy(enabled = newEnabled) })
                                },
                                onToggleChannel = { channel, newVal ->
                                    persist(
                                        entry,
                                        currentOverride(m, entry).withStreamGate(stream) {
                                            it.copy(channels = it.channels + (channel to newVal))
                                        },
                                    )
                                },
                                onToggleEnabledLock = {
                                    persist(entry, toggledStreamEnabledLock(m, entry, stream))
                                },
                                onToggleChannelLock = { channel ->
                                    persist(entry, toggledStreamChannelLock(m, entry, stream, channel))
                                },
                                onSaveLockReason = { text ->
                                    // "" is the explicit wire signal to clear the reason.
                                    persist(entry, currentOverride(m, entry).copy(lockReason = text))
                                },
                            )
                        }
                    }
                }
            }
        }
    }
}

/**
 * #12: Flowbite-style "tabs with icons". An underline tab bar: the active tab carries
 * a 2dp accent indicator that sits on the row's hairline baseline; inactive tabs are
 * muted. Each tab is icon + label + a faint count. Matches the reference the operator
 * picked, rendered in the Den palette (accent = primary).
 */
@Composable
private fun NotifTabBar(
    catalog: List<NotificationCatalogEntry>,
    selected: NotifAudience,
    onSelect: (NotifAudience) -> Unit,
) {
    val c = AuntieTheme.colors
    val baseline = c.borderSoft
    Row(
        modifier = Modifier.fillMaxWidth().drawBehind {
            val y = size.height - 1.dp.toPx() / 2
            drawLine(baseline, Offset(0f, y), Offset(size.width, y), 1.dp.toPx())
        },
    ) {
        NotifAudience.entries.sortedBy { it.order }.forEach { tab ->
            val count = catalog.count { tab in it.notifAudiences() }
            val active = tab == selected
            val tint = if (active) c.primary else c.textDim
            Column(
                horizontalAlignment = Alignment.CenterHorizontally,
                modifier = Modifier
                    .clip(RoundedCornerShape(topStart = 8.dp, topEnd = 8.dp))
                    .clickable { onSelect(tab) },
            ) {
                Row(
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(8.dp),
                    modifier = Modifier.padding(horizontal = 18.dp, vertical = 12.dp),
                ) {
                    Icon(notifTabIcon(tab), contentDescription = null, tint = tint, modifier = Modifier.size(16.dp))
                    Text(tab.title, style = AuntieTheme.typography.labelMedium, color = tint)
                    Text(
                        count.toString(),
                        style = AuntieTheme.typography.labelSmall,
                        color = if (active) c.primary.copy(alpha = 0.7f) else c.textFaint,
                    )
                }
                Box(Modifier.fillMaxWidth().height(2.dp).background(if (active) c.primary else Color.Transparent))
            }
        }
    }
}

private fun notifTabIcon(tab: NotifAudience) = when (tab) {
    NotifAudience.Business -> Lucide.Building2
    NotifAudience.Staff -> Lucide.PawPrint
    NotifAudience.Kinfolk -> Lucide.Users
}

/** Plain-language explainer of what each audience tab governs (operator clarity). */
private fun notifAudienceBlurb(tab: NotifAudience): String = when (tab) {
    NotifAudience.Business ->
        "Your owner hat: bookings, invoices, payments, security, and ratings. What the business hears."
    NotifAudience.Staff ->
        "What your Aunties see day to day: visit notes, KinTale comments, Kin updates, the schedule digest."
    NotifAudience.Kinfolk ->
        "What families receive: their own confirmations, arrivals, visit reports, and receipts."
}

// #13: the four notification columns, in a fixed order so header + rows align.
private val NOTIF_CHANNEL_COLS = listOf("email", "sms", "push")
private val NOTIF_CELL_WIDTH = 64.dp

@Composable
private fun NotifMatrixHeaderRow() {
    val c = AuntieTheme.colors
    Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Spacer(Modifier.weight(1f))
        listOf("On/Off", "Email", "SMS", "Push").forEach { label ->
            Text(
                label,
                style = AuntieTheme.typography.labelSmall,
                color = c.textDim,
                modifier = Modifier.width(NOTIF_CELL_WIDTH),
                textAlign = TextAlign.Center,
            )
        }
    }
}

/** Subtle workflow-section header inside the matrix: small caps title over a hairline. */
@Composable
private fun NotifSectionHeader(title: String) {
    val c = AuntieTheme.colors
    Column(Modifier.fillMaxWidth().padding(top = 14.dp)) {
        Text(title.uppercase(), style = AuntieTheme.typography.labelSmall, color = c.textFaint)
        Spacer(Modifier.height(6.dp))
        Box(Modifier.fillMaxWidth().height(1.dp).background(c.borderSoft))
    }
}

@Composable
private fun NotifMatrixRow(
    entry: NotificationCatalogEntry,
    matrix: NotificationMatrix,
    audience: NotifAudience,
    onToggleEnabled: (Boolean) -> Unit,
    onToggleChannel: (String, Boolean) -> Unit,
    onToggleEnabledLock: () -> Unit,
    onToggleChannelLock: (String) -> Unit,
    onSaveLockReason: (String) -> Unit,
) {
    val c = AuntieTheme.colors
    val stream = audience.stream
    // #2382: a confirmation locked on for this audience is drawn on and fixed,
    // whatever an older stored override says, because the send ignores that off.
    val lockedOn = entry.lockedOnFor(stream)
    val enabled = lockedOn || streamEffectiveEnabled(matrix, entry.key, stream)
    val enabledLockOn = streamEffectiveLockedEnabled(matrix, entry.key, stream)
    val anyChannelLockOn = NOTIF_CHANNEL_COLS.any { streamEffectiveChannelLocked(matrix, entry.key, stream, it) }
    Column(Modifier.fillMaxWidth().padding(vertical = 8.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            Column(Modifier.weight(1f).padding(end = 8.dp)) {
                Text(entry.displayTitle(), style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                // Per-stream: a key can be locked on for kinfolk yet optional here.
                // "Required for Kinfolk" for the five #2382 confirmations (enforced),
                // "Meant to stay on" for the advisory flag (#451), never "Always on".
                entry.gateRowCaption(stream)?.let { caption ->
                    Text(caption, style = AuntieTheme.typography.labelSmall, color = c.textFaint)
                }
                // Shared key: name the other audience's copy so the operator knows
                // this row only gates the copy for the tab they are on.
                sharedCopyCaption(entry, audience)?.let { caption ->
                    Text(caption, style = AuntieTheme.typography.labelSmall, color = c.textFaint)
                }
            }
            // On/Off cell.
            NotifCell(
                on = enabled,
                show = true,
                locked = enabledLockOn,
                fixed = lockedOn,
                onToggle = { onToggleEnabled(!enabled) },
                onToggleLock = onToggleEnabledLock,
            )
            // Channel cells, in the fixed column order. The gate offers all three
            // channels (Email / SMS / Push) for every notification, so each renders a
            // real Enable/Disable toggle plus a Lock control. Everything shown (and
            // saved) here is the CURRENT TAB's stream overlay, falling back to the
            // flat legacy values until touched.
            NOTIF_CHANNEL_COLS.forEach { channel ->
                val channelFixed = entry.lockedOnChannel(stream, channel)
                val channelOn = channelFixed || streamEffectiveChannel(matrix, entry.key, stream, channel)
                NotifCell(
                    on = channelOn,
                    show = true,
                    fixed = channelFixed,
                    // On/Off supersedes channels: the toggle greys out (inert) when
                    // the notification's master is off, but stays visible.
                    enabledToggle = enabled,
                    locked = streamEffectiveChannelLocked(matrix, entry.key, stream, channel),
                    onToggle = { onToggleChannel(channel, !channelOn) },
                    onToggleLock = { onToggleChannelLock(channel) },
                )
            }
        }
        // Any active lock in this stream view reveals the reason editor: locked rows
        // promise the recipient a "why", and this is where the operator writes it.
        if (enabledLockOn || anyChannelLockOn || lockedOn || entry.alwaysEnabledFor(stream)) {
            NotifLockReasonEditor(
                entryKey = entry.key,
                reason = lockReasonFor(matrix, entry.key),
                onSave = onSaveLockReason,
            )
        }
    }
}

private const val LOCK_REASON_MAX = 300

/**
 * Compact inline editor for the operator's lock reason, shown under a row whenever it
 * carries an active lock in the current stream view. Reuses the BottomBorderField
 * inline-edit pattern. Saving persists through saveBusinessNotificationOverride; an
 * empty save clears the reason (the wire treats "" as an explicit clear).
 */
@Composable
private fun NotifLockReasonEditor(
    entryKey: String,
    reason: String?,
    onSave: (String) -> Unit,
) {
    val c = AuntieTheme.colors
    var editing by remember(entryKey) { mutableStateOf(false) }
    var draft by remember(entryKey) { mutableStateOf(reason.orEmpty()) }
    if (!editing) {
        Row(
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth().padding(top = 2.dp),
        ) {
            Text(
                reason ?: "Tell folks why this one stays on",
                style = AuntieTheme.typography.labelSmall,
                color = if (reason != null) c.textDim else c.textFaint,
            )
            Icon(
                imageVector = Lucide.Pencil,
                contentDescription = if (reason != null) "Edit the reason folks see" else "Add the reason folks see",
                tint = c.textFaint,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable { draft = reason.orEmpty(); editing = true }
                    .padding(3.dp)
                    .size(13.dp),
            )
        }
    } else {
        val tooLong = draft.length > LOCK_REASON_MAX
        Row(
            verticalAlignment = Alignment.Bottom,
            horizontalArrangement = Arrangement.spacedBy(10.dp),
            modifier = Modifier.fillMaxWidth().padding(top = 4.dp),
        ) {
            BottomBorderField(
                value = draft,
                onValueChange = { draft = it },
                label = "Why it stays on",
                placeholder = "Tell folks why this one stays on",
                errorMessage = if (tooLong) "Keep it under 300 characters" else null,
                modifier = Modifier.weight(1f),
                onImeAction = { if (!tooLong) { onSave(draft.trim()); editing = false } },
            )
            PrimaryButton(
                label = "Save",
                enabled = !tooLong,
                onClick = { onSave(draft.trim()); editing = false },
            )
            GhostButton(label = "Cancel", onClick = { editing = false })
        }
    }
}

/** One aligned matrix cell: a toggle over a tiny lock chip. Empty when [show] is false. */
@Composable
private fun NotifCell(
    on: Boolean,
    show: Boolean,
    locked: Boolean,
    onToggle: () -> Unit,
    onToggleLock: () -> Unit,
    enabledToggle: Boolean = true,
    /**
     * #2382: locked on by ruling, not by the operator. The toggle is drawn on and
     * disabled, and the lock is drawn closed with nothing to click.
     */
    fixed: Boolean = false,
) {
    val c = AuntieTheme.colors
    Column(
        modifier = Modifier.width(NOTIF_CELL_WIDTH),
        horizontalAlignment = Alignment.CenterHorizontally,
        verticalArrangement = Arrangement.spacedBy(2.dp),
    ) {
        if (show && fixed) {
            AuntieToggle(checked = true, enabled = false, onCheckedChange = {})
            Icon(
                imageVector = Lucide.Lock,
                contentDescription = NOTIF_REQUIRED_FOR_KINFOLK,
                tint = c.primary,
                modifier = Modifier.padding(3.dp).size(14.dp),
            )
        } else if (show) {
            AuntieToggle(checked = on, enabled = enabledToggle, onCheckedChange = { onToggle() })
            Icon(
                imageVector = if (locked) Lucide.Lock else Lucide.LockOpen,
                contentDescription = if (locked) "Locked on for this audience (tap to unlock)" else "Lock on for this audience",
                tint = if (locked) c.primary else c.textFaint,
                modifier = Modifier
                    .clip(RoundedCornerShape(6.dp))
                    .clickable { onToggleLock() }
                    .padding(3.dp)
                    .size(14.dp),
            )
        } else {
            Text("·", style = AuntieTheme.typography.bodySmall, color = c.textFaint)
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// KinCare types (serviceRates editor)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * Phase 15, web KinCare-types editor. Edits the three KinCare maps on
 * BusinessSettings: `serviceRates` (the service-type -> rate map Schedule + the
 * new-visit dialog read when booking), `serviceDurations` (type -> minutes, a
 * blank length writes no key) and `serviceStartTimeBooking` (type -> true for the
 * types the operator sets the start time of, issue #1092). Issue #1095: until
 * this edited all three, the fallback console could not type a length or flag an
 * overnight. The folding rules are the pure functions in KinCareTypeRows.kt, the
 * same as admin web and Android.
 *
 * Self-contained: edits a local copy, saves the whole BusinessSettings via the VM;
 * the platform save diffs it and writes each changed map whole.
 */
@Composable
private fun KinCareTypesPanel(
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    vm: SettingsViewModel,
    scope: kotlinx.coroutines.CoroutineScope,
    saveError: String?,
) {
    val c = AuntieTheme.colors
    fun baseRows() = settingsData?.let { kinCareRows(it.serviceRates, it.serviceDurations, it.serviceStartTimeBooking) } ?: emptyList()
    var rows by remember(settingsData) { mutableStateOf(baseRows()) }
    var newType by remember(settingsData) { mutableStateOf("") }
    var newLength by remember(settingsData) { mutableStateOf("") }
    var newRate by remember(settingsData) { mutableStateOf("") }
    var saving by remember { mutableStateOf(false) }
    // The "needs a length" refusal. Set by Save, cleared by the next edit.
    var refusal by remember(settingsData) { mutableStateOf<String?>(null) }
    val dirty = settingsLoaded && settingsData != null && kinCareRowsDirty(settingsData, rows)
    // #1593: checked on the rows as typed, before the fold drops a blank name.
    val rowProblems = kinCareRowProblems(rows)
    val newLengthProblem = SettingsChecks.durationProblem(newType.trim().ifEmpty { "New type" }, newLength)
    val newRateProblem = SettingsChecks.priceProblem(newType.trim().ifEmpty { "New type" }, newRate)
    fun edit(next: List<KinCareTypeRow>) { rows = next; refusal = null }
    DenPanel(
        title = "KinCare types",
        subtitle = "The service types and rates kinfolk pick when booking. Used by Schedule and the new-visit dialog.",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(14.dp)) {
            if (!settingsLoaded) {
                Text("Loading…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            } else {
                if (rows.isEmpty()) {
                    Text("No KinCare types yet. Add one below.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
                rows.forEachIndexed { i, row ->
                    val problems = rowProblems[i]
                    Column(verticalArrangement = Arrangement.spacedBy(6.dp), modifier = Modifier.fillMaxWidth()) {
                        Row(
                            verticalAlignment = Alignment.Top,
                            horizontalArrangement = Arrangement.spacedBy(10.dp),
                            modifier = Modifier.fillMaxWidth(),
                        ) {
                            BottomBorderField(
                                value = row.type,
                                onValueChange = { v -> edit(rows.toMutableList().also { it[i] = row.copy(type = v) }) },
                                label = "Type",
                                isError = problems.name != null,
                                errorMessage = problems.name,
                                modifier = Modifier.weight(2f),
                            )
                            BottomBorderField(
                                value = row.duration,
                                onValueChange = { v -> edit(rows.toMutableList().also { it[i] = row.copy(duration = v) }) },
                                label = "Length (minutes)",
                                placeholder = kinCareDurationPlaceholder(row),
                                keyboardType = KeyboardType.Number,
                                isError = problems.duration != null,
                                errorMessage = problems.duration,
                                modifier = Modifier.weight(1f),
                            )
                            BottomBorderField(
                                value = row.rate,
                                onValueChange = { v -> edit(rows.toMutableList().also { it[i] = row.copy(rate = v) }) },
                                label = "Rate",
                                placeholder = "No price set",
                                isError = problems.rate != null,
                                errorMessage = problems.rate,
                                modifier = Modifier.weight(1f),
                            )
                            GhostButton(label = "Remove", onClick = { edit(rows.toMutableList().also { it.removeAt(i) }) })
                        }
                        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(8.dp)) {
                            AuntieToggle(
                                checked = row.startTime,
                                onCheckedChange = { on -> edit(rows.toMutableList().also { it[i] = row.copy(startTime = on) }) },
                            )
                            Text(KIN_CARE_START_TIME_LABEL, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                            AuntieInfoTip(KIN_CARE_START_TIME_TIP)
                        }
                    }
                }
                // Add-row
                Row(
                    verticalAlignment = Alignment.Bottom,
                    horizontalArrangement = Arrangement.spacedBy(10.dp),
                    modifier = Modifier.fillMaxWidth(),
                ) {
                    BottomBorderField(value = newType, onValueChange = { newType = it }, label = "New type", placeholder = "e.g. Drop-in visit", modifier = Modifier.weight(2f))
                    BottomBorderField(
                        value = newLength, onValueChange = { newLength = it }, label = "Length (minutes)", placeholder = "Not set",
                        keyboardType = KeyboardType.Number,
                        isError = newLengthProblem != null, errorMessage = newLengthProblem,
                        modifier = Modifier.weight(1f),
                    )
                    BottomBorderField(
                        value = newRate, onValueChange = { newRate = it }, label = "Rate", placeholder = "No price set",
                        isError = newRateProblem != null, errorMessage = newRateProblem,
                        modifier = Modifier.weight(1f),
                    )
                    PrimaryButton(
                        label = "Add",
                        enabled = newType.isNotBlank() && newLengthProblem == null && newRateProblem == null,
                        onClick = {
                            edit(rows + KinCareTypeRow(type = newType.trim(), duration = newLength.trim(), rate = newRate.trim()))
                            newType = ""; newLength = ""; newRate = ""
                        },
                    )
                }
                refusal?.let { msg ->
                    AuntieBanner(tone = AuntieBannerTone.Error, title = "Not saved") {
                        Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }
                saveError?.let { msg ->
                    AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed") {
                        Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                }
                AuntieSaveBar(
                    dirty = dirty,
                    saveEnabled = dirty && !saving && settingsData != null && !kinCareProblemsBlockSave(settingsData, rows),
                    onCancel = { rows = baseRows(); refusal = null },
                    onSave = {
                        settingsData?.let { b ->
                            // Refused before anything is written: the server ends a
                            // start-time visit by the type's length, and with none it
                            // would book a visit with no end.
                            val missing = kinCareStartTimeMissingLength(rows)
                            if (missing != null) {
                                refusal = kinCareNeedsLengthMessage(missing)
                                return@let
                            }
                            saving = true
                            scope.launch {
                                vm.saveSettings(kinCareRowsApplied(b, rows))
                                saving = false
                            }
                        }
                    },
                    dirtyLabel = "Unsaved KinCare types",
                    savedLabel = "KinCare types saved",
                )
            }
        }
    }
}
// ─────────────────────────────────────────────────────────────────────────────
// Tags (2026-07-19): the two tag vocabularies that label kinfolk and kin
// ─────────────────────────────────────────────────────────────────────────────
//
// Ports the React admin's Tags settings screen (screens/TagsEditor.tsx). Both
// admins read and write the same `business_settings.householdTags` / `.petTags`
// arrays, so the two must agree on what a TagDef is. The tag rules themselves
// (normalize, dedupe, cap, edit) live in TagModels.kt and are shared, not
// re-implemented here; this panel is the shell over them.
//
// Add / recolor / re-emoji / remove only. Renaming would orphan every assignment
// pointing at the old name (the name IS the key), so v1 has no rename: remove
// then add.
//
// #2205: Save sends what changed as named changes (each new name, each colour or
// emoji change) through `changeBusinessTags`, never the lists. The server applies
// them to the lists as stored, so a tag added on another device is kept and one
// deleted there is not brought back. Remove is the #713 cascade, the same as the
// React editor: it confirms, then `removeBusinessTag` takes the tag off the list
// AND off every household or Kin carrying it, right away, without waiting for Save.

/**
 * The accessible name of a palette swatch. An unrecognized token labels itself
 * rather than going blank, so a color written by a newer build is still pickable.
 */
internal fun tagColorLabel(token: String): String = when (token) {
    "teal"   -> "Teal"
    "orange" -> "Orange"
    "pink"   -> "Pink"
    "purple" -> "Purple"
    "coral"  -> "Coral"
    "gold"   -> "Gold"
    "green"  -> "Green"
    else     -> token
}

/** A small curated emoji set (no picker dependency); the field beside it takes anything else. */
internal val CURATED_TAG_EMOJI: List<String> =
    listOf("⭐", "🐾", "❤️", "🔥", "🦴", "🏠", "🚩", "💊", "🍗", "⚠️", "✅", "💤", "🌙", "📌")

/** How long a typed icon may be. Matches the React field's maxLength: room for one emoji plus modifiers. */
internal const val MAX_TAG_ICON_LENGTH: Int = 8

/** Cap a typed icon instead of rejecting it, so typing past the limit is not a dead keystroke. */
internal fun clampTagIcon(raw: String): String = cutWhole(raw, MAX_TAG_ICON_LENGTH)

/**
 * True when either vocabulary differs from what was loaded. Compares whole
 * [TagDef]s, so a change to `css` alone counts: that field is React's paint value
 * and dropping it on a Kotlin save would break the other admin.
 */
internal fun tagVocabularyDirty(
    baseHousehold: List<TagDef>,
    basePet: List<TagDef>,
    household: List<TagDef>,
    pet: List<TagDef>,
): Boolean = household != baseHousehold || pet != basePet

/** What Save sends: the adds and recolours across both lists, never the lists. Pure; tested. */
internal fun tagVocabularySaveChanges(
    baseHousehold: List<TagDef>,
    basePet: List<TagDef>,
    household: List<TagDef>,
    pet: List<TagDef>,
): List<TagChange> =
    tagListChanges("household", baseHousehold, household) + tagListChanges("pet", basePet, pet)

/** The heads-up over the editor: a delete is the #713 cascade. The React editor's words. */
internal const val TAG_REMOVE_HEADS_UP: String =
    "Removing a tag deletes it everywhere. It comes off the list here and off every household or Kin " +
        "carrying it, as soon as you confirm. Adding the same name back later starts it with nobody on it."

/** The confirm prompt before a delete runs. Pure; tested. */
internal fun tagRemoveConfirmBody(scopeWire: String, name: String): String =
    if (scopeWire == "household") {
        "This takes \"$name\" off the household tag list and off every household carrying it. " +
            "It happens right away, without waiting for Save, and it cannot be undone."
    } else {
        "This takes \"$name\" off the Kin tag list and off every Kin carrying it. " +
            "It happens right away, without waiting for Save, and it cannot be undone."
    }

/** #1990: what a rename did, by the server's count. Pure; tested. */
internal fun tagRenamedSummary(scopeWire: String, from: String, to: String, recordsTouched: Int): String {
    val one = if (scopeWire == "household") "household" else "Kin"
    val many = if (scopeWire == "household") "households" else "Kin"
    return when (recordsTouched) {
        0 -> "\"$from\" is now \"$to\". No $many were carrying it."
        1 -> "\"$from\" is now \"$to\" on 1 $one."
        else -> "\"$from\" is now \"$to\" on $recordsTouched $many."
    }
}

/** #1990: the line under the Rename dialog's name box. Pure; tested. */
internal fun tagRenameBody(scopeWire: String): String =
    (if (scopeWire == "household") "Every household carrying it keeps it under the new name." else "Every Kin carrying it keeps it under the new name.") +
        " It happens right away, without waiting for Save."

/** What a delete did, by the server's count. Pure; tested. */
internal fun tagRemovedSummary(scopeWire: String, name: String, recordsTouched: Int): String {
    val one = if (scopeWire == "household") "household" else "Kin"
    val many = if (scopeWire == "household") "households" else "Kin"
    return when (recordsTouched) {
        0 -> "\"$name\" is gone. No $many were carrying it."
        1 -> "\"$name\" is gone. It came off 1 $one."
        else -> "\"$name\" is gone. It came off $recordsTouched $many."
    }
}

@Composable
private fun TagVocabularyPanel(
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    client: FirestoreClient,
    vm: SettingsViewModel,
    scope: kotlinx.coroutines.CoroutineScope,
) {
    val c = AuntieTheme.colors
    // What the server holds, as last answered by a save or a delete here, until the
    // live read catches up (then re-seeded from it).
    var stored by remember(settingsData) {
        mutableStateOf(TagListsAfterChange(settingsData?.householdTags ?: emptyList(), settingsData?.petTags ?: emptyList()))
    }
    // Seeded from the loaded doc and re-seeded whenever it changes, the same
    // convention KinCareTypesPanel uses.
    var household by remember(settingsData) { mutableStateOf(settingsData?.householdTags ?: emptyList()) }
    var pet by remember(settingsData) { mutableStateOf(settingsData?.petTags ?: emptyList()) }
    var saving by remember { mutableStateOf(false) }
    var saveError by remember { mutableStateOf<String?>(null) }
    // The tag Remove was pressed on (scope wire, name), held until the operator confirms.
    var pendingRemove by remember { mutableStateOf<Pair<String, String>?>(null) }
    var removing by remember { mutableStateOf(false) }
    var removeError by remember { mutableStateOf<String?>(null) }
    var removedMessage by remember { mutableStateOf<String?>(null) }
    // #1990: the tag Rename was pressed on (scope wire, name), the name being
    // typed, and the refusal said in the dialog.
    var pendingRename by remember { mutableStateOf<Pair<String, String>?>(null) }
    var renameDraft by remember { mutableStateOf("") }
    var renaming by remember { mutableStateOf(false) }
    var renameError by remember { mutableStateOf<String?>(null) }
    var renamedMessage by remember { mutableStateOf<String?>(null) }
    val requestRename: (String, String) -> Unit = { scopeWire, name ->
        pendingRename = scopeWire to name
        renameDraft = name
        renameError = null
    }

    val dirty = settingsLoaded && settingsData != null &&
        tagVocabularyDirty(stored.household, stored.pet, household, pet)

    Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
        AuntieBanner(tone = AuntieBannerTone.Info, dashed = true, pillLabel = "Heads up") {
            Text(TAG_REMOVE_HEADS_UP, style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }

        removeError?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Remove failed", onDismiss = { removeError = null }) {
                Column(verticalArrangement = Arrangement.spacedBy(4.dp)) {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    Text(
                        "The tag is still on the list, so you can try again.",
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
            }
        }
        removedMessage?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Success, title = "Tag removed", onDismiss = { removedMessage = null }) {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        renamedMessage?.let { msg ->
            AuntieBanner(tone = AuntieBannerTone.Success, title = "Tag renamed", onDismiss = { renamedMessage = null }) {
                Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }

        if (!settingsLoaded) {
            DenPanel(title = "Tags", subtitle = "The tags you put on households and Kin.") {
                Text("Loading…", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        } else {
            TagVocabSection(
                title = "Household tags",
                subtitle = "Label a household (a kinfolk), e.g. VIP or Slow pay. Broadcasts and KinTale rules can target them.",
                scopeNoun = "household",
                tags = household,
                onChange = { household = it },
                onRequestRemove = { name -> pendingRemove = "household" to name },
                onRequestRename = { name -> requestRename("household", name) },
                enabled = !saving && !removing && !renaming,
            )
            TagVocabSection(
                title = "Kin tags",
                subtitle = "Label a Kin, e.g. Reactive or On meds.",
                scopeNoun = "Kin",
                tags = pet,
                onChange = { pet = it },
                onRequestRemove = { name -> pendingRemove = "pet" to name },
                onRequestRename = { name -> requestRename("pet", name) },
                enabled = !saving && !removing && !renaming,
            )

            saveError?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed", onDismiss = { saveError = null }) {
                    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                        Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                        GhostButton(
                            label = "Reload tags",
                            enabled = !saving,
                            onClick = {
                                saveError = null
                                vm.retrySettings()
                            },
                        )
                    }
                }
            }

            AuntieSaveBar(
                dirty = dirty,
                saveEnabled = dirty && !saving && !removing && settingsData != null,
                onCancel = {
                    household = stored.household
                    pet = stored.pet
                },
                onSave = {
                    val changes = tagVocabularySaveChanges(stored.household, stored.pet, household, pet)
                    if (changes.isEmpty()) {
                        household = stored.household
                        pet = stored.pet
                    } else {
                        saving = true
                        saveError = null
                        scope.launch {
                            when (val r = client.changeBusinessTags(changes)) {
                                is WriteResult.Ok -> {
                                    // The lists as the server now holds them, tags
                                    // added elsewhere included.
                                    stored = r.value
                                    household = r.value.household
                                    pet = r.value.pet
                                }
                                is WriteResult.Err -> saveError = "Couldn't save tags: ${r.message}"
                            }
                            saving = false
                        }
                    }
                },
                dirtyLabel = if (saving) "Saving…" else "Unsaved tags",
                savedLabel = "Tags saved",
            )
        }
    }

    val renameTarget = pendingRename
    AuntieDialog(
        visible = renameTarget != null,
        title = "Rename \"${renameTarget?.second ?: ""}\"",
        onDismiss = { if (!renaming) pendingRename = null },
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", enabled = !renaming, onClick = { pendingRename = null })
            PrimaryButton(
                label = if (renaming) "Renaming…" else "Rename",
                enabled = !renaming && normalizeTagName(renameDraft) != "",
                onClick = {
                    val (scopeWire, from) = renameTarget ?: return@PrimaryButton
                    val working = if (scopeWire == "household") household else pet
                    // Refused here (blank, too long, taken) before anything is sent.
                    val renamedList = try {
                        renameTag(working, from, renameDraft)
                    } catch (e: IllegalArgumentException) {
                        renameError = e.message
                        return@PrimaryButton
                    }
                    val storedList = if (scopeWire == "household") stored.household else stored.pet
                    if (storedList.none { normalizeTagName(it.name).equals(normalizeTagName(from), ignoreCase = true) }) {
                        // Added this visit and not saved yet: no record carries it.
                        if (scopeWire == "household") household = renamedList else pet = renamedList
                        pendingRename = null
                        return@PrimaryButton
                    }
                    val to = normalizeTagName(renameDraft)
                    renaming = true
                    renameError = null
                    renamedMessage = null
                    scope.launch {
                        when (val r = client.renameBusinessTag(scopeWire, from, to)) {
                            is WriteResult.Ok -> {
                                // Renamed on screen AND in the baseline, so Save does not
                                // read it as a remove and an add.
                                val done = r.value
                                stored = if (scopeWire == "household") {
                                    stored.copy(household = renameTag(stored.household, from, done.to))
                                } else {
                                    stored.copy(pet = renameTag(stored.pet, from, done.to))
                                }
                                if (scopeWire == "household") household = renameTag(household, from, done.to)
                                else pet = renameTag(pet, from, done.to)
                                renamedMessage = tagRenamedSummary(scopeWire, done.from, done.to, done.recordsTouched)
                                pendingRename = null
                            }
                            is WriteResult.Err -> renameError = r.message
                        }
                        renaming = false
                    }
                },
            )
        },
    ) {
        renameTarget?.let { (scopeWire, _) ->
            Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
                BottomBorderField(
                    value = renameDraft,
                    onValueChange = {
                        renameDraft = it
                        renameError = null
                    },
                    label = "New name",
                    enabled = !renaming,
                    modifier = Modifier.fillMaxWidth(),
                )
                renameError?.let { msg ->
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.error)
                }
                Text(tagRenameBody(scopeWire), style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
    }

    val target = pendingRemove
    AuntieDialog(
        visible = target != null,
        title = "Remove \"${target?.second ?: ""}\"?",
        onDismiss = { if (!removing) pendingRemove = null },
        maxWidth = 480.dp,
        footer = {
            GhostButton(label = "Cancel", enabled = !removing, onClick = { pendingRemove = null })
            PrimaryButton(
                label = if (removing) "Removing…" else "Remove everywhere",
                enabled = !removing,
                onClick = {
                    val (scopeWire, name) = target ?: return@PrimaryButton
                    removing = true
                    removeError = null
                    removedMessage = null
                    scope.launch {
                        when (val r = client.removeBusinessTag(scopeWire, name)) {
                            is WriteResult.Ok -> {
                                // Gone from the list on screen AND from the baseline, so
                                // Save is never armed with a change already made.
                                stored = if (scopeWire == "household") {
                                    stored.copy(household = removeTag(stored.household, name))
                                } else {
                                    stored.copy(pet = removeTag(stored.pet, name))
                                }
                                if (scopeWire == "household") household = removeTag(household, name)
                                else pet = removeTag(pet, name)
                                removedMessage = tagRemovedSummary(scopeWire, name, r.value)
                            }
                            is WriteResult.Err -> removeError = "Couldn't remove \"$name\": ${r.message}"
                        }
                        removing = false
                        pendingRemove = null
                    }
                },
            )
        },
    ) {
        target?.let { (scopeWire, name) ->
            Text(tagRemoveConfirmBody(scopeWire, name), style = AuntieTheme.typography.bodySmall, color = c.textDim)
        }
    }
}

/** One vocabulary list: the existing rows, each recolorable, plus the add form. */
@Composable
private fun TagVocabSection(
    title: String,
    subtitle: String,
    // Singular noun for the copy, e.g. "household" / "pet".
    scopeNoun: String,
    tags: List<TagDef>,
    onChange: (List<TagDef>) -> Unit,
    // #713: Remove asks the panel to run the server-side delete; it never hands
    // back a shortened list.
    onRequestRemove: (String) -> Unit,
    // #1990: Rename asks the panel to open its dialog, the same way.
    onRequestRename: (String) -> Unit,
    enabled: Boolean,
) {
    val c = AuntieTheme.colors
    var newName by remember { mutableStateOf("") }
    var newColor by remember { mutableStateOf(DEFAULT_TAG_COLOR) }
    var newIcon by remember { mutableStateOf("") }
    var addError by remember { mutableStateOf<String?>(null) }

    DenPanel(title = title, subtitle = subtitle) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            if (tags.isEmpty()) {
                Text(
                    "No $scopeNoun tags yet. Add one below.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textDim,
                )
            } else {
                tags.forEach { t ->
                    Column(
                        modifier = Modifier.fillMaxWidth(),
                        verticalArrangement = Arrangement.spacedBy(8.dp),
                    ) {
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            verticalAlignment = Alignment.CenterVertically,
                        ) {
                            // The row's own vocabulary is the resolution source, so
                            // the chip shows exactly what a profile will show.
                            TagChip(name = t.name, vocab = tags)
                            Spacer(Modifier.weight(1f))
                            GhostButton(
                                label = "Rename",
                                enabled = enabled,
                                onClick = { onRequestRename(t.name) },
                            )
                            Spacer(Modifier.width(8.dp))
                            GhostButton(
                                label = "Remove",
                                enabled = enabled,
                                onClick = { onRequestRemove(t.name) },
                            )
                        }
                        // editTag never touches the name: a rename goes through
                        // renameBusinessTag so every record carrying it follows.
                        TagColorPicker(
                            value = t.color,
                            enabled = enabled,
                            onChange = { picked -> onChange(editTag(tags, t.name, color = picked)) },
                        )
                        TagEmojiPicker(
                            value = t.icon,
                            enabled = enabled,
                            onChange = { icon -> onChange(editTag(tags, t.name, icon = icon)) },
                        )
                    }
                }
            }

            addError?.let { msg ->
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Couldn't add tag",
                    onDismiss = { addError = null },
                ) {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }

            BottomBorderField(
                value = newName,
                onValueChange = { newName = it },
                label = "New $scopeNoun tag name",
                placeholder = "e.g. VIP",
                enabled = enabled,
                modifier = Modifier.fillMaxWidth(),
            )
            TagColorPicker(value = newColor, enabled = enabled, onChange = { newColor = it })
            TagEmojiPicker(value = newIcon, enabled = enabled, onChange = { newIcon = it })
            PrimaryButton(
                label = "Add tag",
                enabled = enabled && normalizeTagName(newName) != "",
                onClick = {
                    // addTag fails loud with the exact copy the React admin shows
                    // (blank / too long / duplicate). Surface its message verbatim
                    // rather than inventing a second wording for the same rule.
                    try {
                        onChange(addTag(tags, TagDef(name = newName, color = newColor, icon = newIcon)))
                        newName = ""
                        newColor = DEFAULT_TAG_COLOR
                        newIcon = ""
                        addError = null
                    } catch (e: IllegalArgumentException) {
                        addError = e.message ?: "Could not add that tag."
                    }
                },
            )
        }
    }
}

/**
 * The seven palette swatches. Selection compares the TOKEN exactly (case-sensitive,
 * the React rule), never the css string. Painting goes through the same
 * [tagPaintRole] resolver the chips use, so the swatch you pick here is the color
 * you get on a profile.
 */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagColorPicker(value: TagColor, enabled: Boolean, onChange: (TagColor) -> Unit) {
    val c = AuntieTheme.colors
    FlowRow(
        horizontalArrangement = Arrangement.spacedBy(8.dp),
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        TAG_PALETTE.forEach { entry ->
            val selected = entry.token == value.token
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(6.dp)) {
                Box(
                    modifier = Modifier
                        .size(22.dp)
                        .clip(CircleShape)
                        .background(tagPaintRole(entry).color(c))
                        .border(
                            width = if (selected) 2.dp else 1.dp,
                            color = if (selected) c.textPrimary else c.border,
                            shape = CircleShape,
                        )
                        .clickable(
                            interactionSource = remember { MutableInteractionSource() },
                            indication = null,
                            enabled = enabled,
                        ) { onChange(entry) },
                )
                if (selected) {
                    Text(
                        tagColorLabel(entry.token),
                        style = AuntieTheme.typography.labelSmall,
                        color = c.textDim,
                    )
                }
            }
        }
    }
}

/** The curated emoji, a "None" clear, and a free-text field for anything else. */
@OptIn(ExperimentalLayoutApi::class)
@Composable
private fun TagEmojiPicker(value: String, enabled: Boolean, onChange: (String) -> Unit) {
    Column(verticalArrangement = Arrangement.spacedBy(8.dp)) {
        FlowRow(
            horizontalArrangement = Arrangement.spacedBy(6.dp),
            verticalArrangement = Arrangement.spacedBy(6.dp),
            modifier = Modifier.fillMaxWidth(),
        ) {
            AuntieChip(
                label = "None",
                selected = value == "",
                enabled = enabled,
                onClick = { onChange("") },
            )
            CURATED_TAG_EMOJI.forEach { emoji ->
                AuntieChip(
                    label = emoji,
                    selected = value == emoji,
                    enabled = enabled,
                    onClick = { onChange(emoji) },
                )
            }
        }
        BottomBorderField(
            value = value,
            onValueChange = { onChange(clampTagIcon(it)) },
            label = "Or type one",
            placeholder = "🐾",
            enabled = enabled,
            modifier = Modifier.width(180.dp),
        )
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Vet clinics (spec 29 item 8), shared vet_clinics catalog manager
// ─────────────────────────────────────────────────────────────────────────────

/** True when [draft]'s editable fields differ from [original] (ignores id/timestamps). Pure; tested. */
internal fun vetClinicFieldsChanged(original: VetClinic, draft: VetClinic): Boolean =
    original.name.trim()    != draft.name.trim() ||
    original.phone.trim()   != draft.phone.trim() ||
    original.address.trim() != draft.address.trim() ||
    original.website.trim() != draft.website.trim() ||
    original.hours.trim()   != draft.hours.trim() ||
    original.isEmergency    != draft.isEmergency ||
    original.notes.trim()   != draft.notes.trim()

/** A clinic edit is saveable only with a non-blank name AND a real change. Pure; tested. */
internal fun vetClinicSaveEnabled(original: VetClinic, draft: VetClinic): Boolean =
    draft.name.isNotBlank() && vetClinicFieldsChanged(original, draft)

/** Case-insensitive match across name / phone / address. Blank query matches all. Pure; tested. */
internal fun vetClinicMatchesQuery(clinic: VetClinic, query: String): Boolean {
    val q = query.trim().lowercase()
    if (q.isEmpty()) return true
    return clinic.name.lowercase().contains(q) ||
        clinic.phone.lowercase().contains(q) ||
        clinic.address.lowercase().contains(q)
}

internal fun filterVetClinics(all: List<VetClinic>, query: String): List<VetClinic> =
    all.filter { vetClinicMatchesQuery(it, query) }

/**
 * #998: Pending = a kinfolk submission awaiting operator approval (explicit
 * verified=false), and not yet retired. A rejected submission (archived=true)
 * moves to [archivedVetClinics] instead of staying in this queue forever.
 * Pure; tested.
 */
internal fun pendingVetClinics(all: List<VetClinic>): List<VetClinic> = all.filter { !it.verified && !it.archived }
/** Approved = everything visible to households: verified (incl. legacy defaults) and not retired. Pure; tested. */
internal fun approvedVetClinics(all: List<VetClinic>): List<VetClinic> = all.filter { it.verified && !it.archived }
/**
 * #998: retired rows, kept so a household already linked to one still resolves
 * it (`archiveVetClinic` never touches the household's own copy). Includes
 * both a retired catalog clinic and a rejected pending submission - archived is
 * archived either way. Pure; tested.
 */
internal fun archivedVetClinics(all: List<VetClinic>): List<VetClinic> = all.filter { it.archived }

/**
 * #6: how many households (kinfolk) currently list this clinic. Kinfolk link to a
 * clinic by name (Kinfolk.vetClinicName), so the count matches case-insensitively
 * on the trimmed name. A blank clinic name never matches. Pure; tested.
 */
internal fun vetClinicHouseholdCount(clinic: VetClinic, allKinfolk: List<Kinfolk>): Int {
    val name = clinic.name.trim()
    if (name.isEmpty()) return 0
    return allKinfolk.count { it.vetClinicName.trim().equals(name, ignoreCase = true) }
}

/** #6: two-letter monogram for a clinic's logo avatar (first letters of up to two words). */
internal fun vetClinicMonogram(name: String): String {
    val words = name.trim().split(Regex("\\s+")).filter { it.isNotBlank() }
    return when {
        words.isEmpty() -> "?"
        words.size == 1 -> words[0].take(2).uppercase()
        else -> "${words[0].first()}${words[1].first()}".uppercase()
    }
}

@Composable
private fun VetClinicsPanel(vm: SettingsViewModel) {
    val c = AuntieTheme.colors
    val client = remember { FirestoreClient() }
    val state by remember { vm.vetClinicsStream() }.collectAsState(initial = FirestoreResult.Loading)
    val kinfolkState by remember { client.kinfolkStream() }.collectAsState(initial = FirestoreResult.Loading)
    val allKinfolk = (kinfolkState as? FirestoreResult.Data)?.value ?: emptyList()
    val writeError by vm.vetClinicError.collectAsState()
    val busyIds by vm.vetClinicBusyIds.collectAsState()
    var query by remember { mutableStateOf("") }

    DenPanel(
        title = "Vet clinics",
        subtitle = "The shared vet bank every household can pick from. Approve clinics kinfolk submit, then add, edit, or tidy any entry here.",
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(16.dp)) {
            // #6: this is a shared admin surface; the count next to each clinic is how
            // many households currently list it.
            AuntieBanner(tone = AuntieBannerTone.Info, title = "Shared vet directory") {
                Text(
                    "Edits here apply to the bank every household picks from. The badge on each card shows how many households use that clinic.",
                    style = AuntieTheme.typography.bodySmall, color = c.textDim,
                )
            }
            // Fail loud: surface any add / save / retire / restore / approve failure, never swallow it.
            writeError?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Vet clinic action failed") {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            when (val s = state) {
                FirestoreResult.Loading ->
                    Text("Loading...", style = AuntieTheme.typography.bodySmall, color = c.textDim)

                is FirestoreResult.Error ->
                    AuntieBanner(tone = AuntieBannerTone.Error, title = "Couldn't load vet clinics") {
                        Text(s.message, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }

                is FirestoreResult.Data -> {
                    val all = s.value
                    val pending = pendingVetClinics(all)
                    val approved = filterVetClinics(approvedVetClinics(all), query)
                    // #998: retired clinics, matching admin web's third section.
                    val retired = filterVetClinics(archivedVetClinics(all), query)

                    // Pending-approval queue: kinfolk submissions awaiting a verdict.
                    if (pending.isNotEmpty()) {
                        Text(
                            "Pending approval (${pending.size})",
                            style = AuntieTheme.typography.titleSmall,
                            color = c.textPrimary,
                        )
                        Text(
                            "A household added these from its own record. Approving publishes a clinic to the shared bank. Rejecting retires it and keeps who submitted it on file.",
                            style = AuntieTheme.typography.bodySmall, color = c.textDim,
                        )
                        pending.forEach { clinic ->
                            PendingVetClinicCard(
                                clinic = clinic,
                                busy = clinic._id in busyIds,
                                onApprove = { vm.approveVetClinic(clinic) },
                                onReject = { vm.rejectVetClinic(clinic._id, clinic.name) },
                            )
                        }
                    }

                    // Search + count over the approved catalog.
                    Row(
                        verticalAlignment = Alignment.CenterVertically,
                        horizontalArrangement = Arrangement.spacedBy(12.dp),
                        modifier = Modifier.fillMaxWidth(),
                    ) {
                        BottomBorderField(
                            value = query,
                            onValueChange = { query = it },
                            label = "Search clinics by name, phone, or address",
                            modifier = Modifier.weight(1f),
                        )
                        AuntieStatusPill(label = "${approved.size} clinics", tone = AuntieStatusTone.Muted, mono = true)
                    }

                    if (all.isEmpty()) {
                        Text("No vet clinics yet. Add the first one below.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    } else if (approved.isEmpty() && query.isNotBlank()) {
                        Text("No clinics match \"$query\".", style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    // #6: responsive card grid (2-up on wide), each with a logo avatar
                    // + household-count badge, matching the vet-clinics mock.
                    approved.chunked(2).forEach { pair ->
                        Row(
                            modifier = Modifier.fillMaxWidth(),
                            horizontalArrangement = Arrangement.spacedBy(16.dp),
                        ) {
                            pair.forEach { clinic ->
                                Box(modifier = Modifier.weight(1f)) {
                                    VetClinicCard(
                                        clinic = clinic,
                                        householdCount = vetClinicHouseholdCount(clinic, allKinfolk),
                                        busy = clinic._id in busyIds,
                                        onSave = { loaded, updated -> vm.saveVetClinic(loaded, updated) },
                                        onRetire = { vm.retireVetClinic(clinic._id, clinic.name) },
                                    )
                                }
                            }
                            if (pair.size == 1) Spacer(modifier = Modifier.weight(1f))
                        }
                    }
                    AddVetClinicForm(
                        busy = SettingsViewModel.ADD_VET_CLINIC_BUSY_ID in busyIds,
                        onCreate = { draft -> vm.addVetClinicAwait(draft) },
                    )

                    // #998: retired section, matching admin web's "Retired" panel.
                    if (retired.isNotEmpty()) {
                        Text(
                            "Retired (${retired.size})",
                            style = AuntieTheme.typography.titleSmall,
                            color = c.textPrimary,
                        )
                        Text(
                            "Retired clinics are hidden from every picker and from the kinfolk portal. A household already linked to one keeps its name, phone and address. Restoring puts a clinic back in the bank.",
                            style = AuntieTheme.typography.bodySmall, color = c.textDim,
                        )
                        retired.forEach { clinic ->
                            RetiredVetClinicCard(
                                clinic = clinic,
                                busy = clinic._id in busyIds,
                                onRestore = { vm.restoreVetClinic(clinic._id, clinic.name) },
                            )
                        }
                    }
                }
            }
        }
    }
}

/** Soft card surface matching the Den vet-clinics mock (rounded, hairline border). */
@Composable
private fun VetCardSurface(content: @Composable ColumnScope.() -> Unit) {
    val c = AuntieTheme.colors
    Column(
        verticalArrangement = Arrangement.spacedBy(8.dp),
        modifier = Modifier
            .fillMaxWidth()
            .clip(RoundedCornerShape(16.dp))
            .border(AuntieTheme.dims.borderHairline, c.borderSoft, RoundedCornerShape(16.dp))
            .background(c.surface2)
            .padding(16.dp),
        content = content,
    )
}

/** One labelled detail line ("(512) 1-2345"), omitted entirely when [value] is blank. */
@Composable
private fun VetDetailLine(label: String, value: String) {
    if (value.isBlank()) return
    val c = AuntieTheme.colors
    Row(horizontalArrangement = Arrangement.spacedBy(8.dp)) {
        Text("$label:", style = AuntieTheme.typography.bodySmall, color = c.textDim)
        Text(value, style = AuntieTheme.typography.bodySmall, color = c.textPrimary)
    }
}

/**
 * #998: Reject now retires through `archiveVetClinic` instead of hard-deleting
 * (the row keeps its `submittedBy`, matching the reject-is-archive ruling), but
 * keeps its confirm step. Admin web has no confirm on Reject; Android does
 * (`Confirm reject`/`Cancel`, same as this card already had). Desktop follows
 * Android here rather than dropping a click-to-confirm guard that was already
 * in place, worth a note in review rather than a silent behavior change.
 */
@Composable
private fun PendingVetClinicCard(clinic: VetClinic, busy: Boolean, onApprove: () -> Unit, onReject: () -> Unit) {
    val c = AuntieTheme.colors
    var confirmingReject by remember(clinic) { mutableStateOf(false) }
    // #998: which of the two writes THIS card started, so busy (shared by both,
    // keyed on the clinic id) does not label Approve "Approving…" while a reject
    // is what's actually in flight, or vice versa. Cleared once busy drops,
    // whether the write succeeded or failed.
    var approving by remember(clinic) { mutableStateOf(false) }
    var rejecting by remember(clinic) { mutableStateOf(false) }
    LaunchedEffect(busy) {
        if (!busy) {
            approving = false
            rejecting = false
            confirmingReject = false
        }
    }
    VetCardSurface {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            Text(clinic.name, style = AuntieTheme.typography.titleSmall, color = c.textPrimary, modifier = Modifier.weight(1f))
            AuntieStatusPill(label = "Pending", tone = AuntieStatusTone.Warning, showDot = true)
        }
        VetDetailLine("Phone", clinic.phone)
        VetDetailLine("Address", clinic.address)
        VetDetailLine("Website", clinic.website)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            PrimaryButton(label = if (approving) "Approving…" else "Approve", enabled = !busy, onClick = { approving = true; onApprove() })
            if (confirmingReject) {
                GhostButton(label = if (rejecting) "Rejecting…" else "Confirm reject", enabled = !busy, onClick = { rejecting = true; onReject() })
                GhostButton(label = "Cancel", enabled = !busy, onClick = { confirmingReject = false })
            } else {
                GhostButton(label = "Reject", enabled = !busy, onClick = { confirmingReject = true })
            }
        }
    }
}

/**
 * #998: the trash-can "Delete" is now [onRetire] through `archiveVetClinic` (no
 * delete callable exists, and the operator ruling is that clinics are retired,
 * never deleted). Kept the archive glyph and "Retire" wording admin web uses,
 * and kept this card's existing confirm-click shape ("Confirm retire"), which
 * matches Android; web has no confirm step here (see [PendingVetClinicCard]).
 */
@Composable
private fun VetClinicCard(clinic: VetClinic, householdCount: Int, busy: Boolean, onSave: (loaded: VetClinic, edited: VetClinic) -> Unit, onRetire: () -> Unit) {
    val c = AuntieTheme.colors
    var editing by remember(clinic) { mutableStateOf(false) }
    var confirmingRetire by remember(clinic) { mutableStateOf(false) }
    // #998: set only by this card's own Confirm retire click, so the label
    // reads "Retiring…" while the write is in flight rather than sitting on
    // "Confirm retire" the whole time (busy alone can't tell a retire from a
    // save on the same clinic id, either). A save closes the edit form the
    // same way, through [saving] below.
    var retiring by remember(clinic) { mutableStateOf(false) }
    var saving by remember(clinic) { mutableStateOf(false) }
    LaunchedEffect(busy) {
        if (!busy) {
            retiring = false
            confirmingRetire = false
            if (saving) { saving = false; editing = false }
        }
    }

    VetCardSurface {
        // #6: logo avatar (monogram) + name + emergency pill.
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuntieAvatar(initials = vetClinicMonogram(clinic.name), size = 40.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(clinic.name, style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                Text("vet_clinics/${clinic._id}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            if (clinic.isEmergency) AuntieStatusPill(label = "24hr / ER", tone = AuntieStatusTone.Orange)
        }
        // #6: households-linked badge (how many kinfolk list this clinic).
        AuntieStatusPill(
            label = if (householdCount == 1) "1 household" else "$householdCount households",
            tone = if (householdCount > 0) AuntieStatusTone.Teal else AuntieStatusTone.Muted,
            mono = true,
        )

        if (!editing) {
            VetDetailLine("Phone", clinic.phone)
            VetDetailLine("Address", clinic.address)
            VetDetailLine("Website", clinic.website)
            VetDetailLine("Hours", clinic.hours)
            VetDetailLine("Notes", clinic.notes)
            // #6: icon actions (mock fidelity): Maps + Website deep-links + edit/retire.
            Row(horizontalArrangement = Arrangement.spacedBy(6.dp), verticalAlignment = Alignment.CenterVertically) {
                if (clinic.googleMapsUrl.isNotBlank()) {
                    AuntieIconButton(icon = Lucide.MapPin, contentDescription = "Open in Maps", onClick = { launchUri(clinic.googleMapsUrl) })
                }
                if (clinic.website.isNotBlank()) {
                    AuntieIconButton(icon = Lucide.ExternalLink, contentDescription = "Open website", onClick = { launchUri(clinic.website) })
                }
                AuntieIconButton(icon = Lucide.Pencil, contentDescription = "Edit clinic", enabled = !busy, onClick = { editing = true })
                if (confirmingRetire) {
                    GhostButton(label = if (retiring) "Retiring…" else "Confirm retire", enabled = !busy, onClick = { retiring = true; onRetire() })
                    GhostButton(label = "Cancel", enabled = !busy, onClick = { confirmingRetire = false })
                } else {
                    AuntieIconButton(icon = Lucide.Archive, contentDescription = "Retire clinic", destructive = true, enabled = !busy, onClick = { confirmingRetire = true })
                }
            }
        } else {
            // #994: the clinic the form was seeded from is the diff baseline.
            // The form closes once the save attempt finishes (`!busy`, via the
            // effect above), success or failure alike, same as retire above;
            // it does not stay open to preserve a failed edit.
            VetClinicEditFields(clinic = clinic, busy = busy, saving = saving, onSaved = { saving = true; onSave(clinic, it) }, onCancel = { editing = false })
        }
    }
}

/** Inline editor for an existing clinic (name/phone/address/website/emergency/notes). */
@Composable
private fun VetClinicEditFields(clinic: VetClinic, busy: Boolean, saving: Boolean, onSaved: (VetClinic) -> Unit, onCancel: () -> Unit) {
    var name        by remember(clinic) { mutableStateOf(clinic.name) }
    var phone       by remember(clinic) { mutableStateOf(clinic.phone) }
    var address     by remember(clinic) { mutableStateOf(clinic.address) }
    var website     by remember(clinic) { mutableStateOf(clinic.website) }
    var hours       by remember(clinic) { mutableStateOf(clinic.hours) }
    var notes       by remember(clinic) { mutableStateOf(clinic.notes) }
    var isEmergency by remember(clinic) { mutableStateOf(clinic.isEmergency) }

    val draft = clinic.copy(
        name = name, phone = phone, address = address,
        website = website, hours = hours, notes = notes, isEmergency = isEmergency,
    )
    val canSave = vetClinicSaveEnabled(clinic, draft) && !busy

    BottomBorderField(value = name, onValueChange = { name = it }, label = "Clinic name")
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
        BottomBorderField(value = phone, onValueChange = { phone = it }, label = "Phone", modifier = Modifier.weight(1f))
        BottomBorderField(value = address, onValueChange = { address = it }, label = "Address", modifier = Modifier.weight(2f))
    }
    BottomBorderField(value = website, onValueChange = { website = it }, label = "Website")
    BottomBorderField(value = hours, onValueChange = { hours = it }, label = "Hours")
    BottomBorderField(value = notes, onValueChange = { notes = it }, label = "Notes")
    Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
        AuntieToggle(checked = isEmergency, onCheckedChange = { isEmergency = it })
        Text("24hr / emergency clinic", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary)
    }
    Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
        PrimaryButton(
            label = if (saving) "Saving…" else "Save",
            enabled = canSave,
            onClick = { onSaved(draft.copy(name = name.trim(), phone = phone.trim(), address = address.trim(), website = website.trim(), hours = hours.trim(), notes = notes.trim())) },
        )
        GhostButton(label = "Cancel", enabled = !busy, onClick = onCancel)
    }
}

/**
 * #998: a retired clinic's card. Matches admin web's retired row: name, the
 * clinic's own details for reference, and Restore - no confirm step, since
 * restoring is reversible (both web and Android skip a confirm here too).
 */
@Composable
private fun RetiredVetClinicCard(clinic: VetClinic, busy: Boolean, onRestore: () -> Unit) {
    val c = AuntieTheme.colors
    VetCardSurface {
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuntieAvatar(initials = vetClinicMonogram(clinic.name), size = 40.dp)
            Column(modifier = Modifier.weight(1f)) {
                Text(clinic.name, style = AuntieTheme.typography.titleSmall, color = c.textPrimary)
                Text("vet_clinics/${clinic._id}", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            AuntieStatusPill(label = "Retired", tone = AuntieStatusTone.Muted, showDot = true)
        }
        VetDetailLine("Phone", clinic.phone)
        VetDetailLine("Address", clinic.address)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), verticalAlignment = Alignment.CenterVertically) {
            GhostButton(label = if (busy) "Restoring…" else "Restore", enabled = !busy, onClick = onRestore)
        }
    }
}

/**
 * #998: create now goes through `submitVetClinic`, which has no `notes` field
 * (admin web's own add card has no Notes input either, for the same reason -
 * see `VetClinics.tsx`'s `AddClinicCard`), so the field is gone here too rather
 * than left in place silently discarding whatever an operator typed into it.
 *
 * The form clears only on a successful create; a refusal (a name collision, a
 * dropped connection) leaves what was typed in place rather than eating it.
 * [VetClinicEditFields] does not get the same treatment: its form closes once
 * a save attempt finishes either way, which is the pre-existing shape kept
 * here rather than widened.
 */
@Composable
private fun AddVetClinicForm(busy: Boolean, onCreate: suspend (VetClinic) -> WriteResult<String>) {
    var name        by remember { mutableStateOf("") }
    var phone       by remember { mutableStateOf("") }
    var address     by remember { mutableStateOf("") }
    var website     by remember { mutableStateOf("") }
    var isEmergency by remember { mutableStateOf(false) }
    val scope = rememberCoroutineScope()

    Column(verticalArrangement = Arrangement.spacedBy(8.dp), modifier = Modifier.fillMaxWidth()) {
        Text("Add a clinic", style = AuntieTheme.typography.titleSmall, color = AuntieTheme.colors.textPrimary)
        BottomBorderField(value = name, onValueChange = { name = it }, label = "Clinic name", placeholder = "e.g. Creekside Animal Hospital", enabled = !busy)
        Row(horizontalArrangement = Arrangement.spacedBy(10.dp), modifier = Modifier.fillMaxWidth()) {
            BottomBorderField(value = phone, onValueChange = { phone = it }, label = "Phone", modifier = Modifier.weight(1f), enabled = !busy)
            BottomBorderField(value = address, onValueChange = { address = it }, label = "Address", modifier = Modifier.weight(2f), enabled = !busy)
        }
        BottomBorderField(value = website, onValueChange = { website = it }, label = "Website", enabled = !busy)
        Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(10.dp)) {
            AuntieToggle(checked = isEmergency, onCheckedChange = { isEmergency = it }, enabled = !busy)
            Text("24hr / emergency clinic", style = AuntieTheme.typography.bodySmall, color = AuntieTheme.colors.textPrimary)
        }
        PrimaryButton(
            label = if (busy) "Adding…" else "Add clinic",
            enabled = name.isNotBlank() && !busy,
            onClick = {
                // Admin-authored clinics are approved immediately (verified defaults true).
                val draft = VetClinic(name = name.trim(), phone = phone.trim(), address = address.trim(), website = website.trim(), isEmergency = isEmergency)
                scope.launch {
                    if (onCreate(draft) is WriteResult.Ok) {
                        name = ""; phone = ""; address = ""; website = ""; isEmergency = false
                    }
                }
            },
        )
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Integrations
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun IntegrationsPanel(settingsResult: FirestoreResult<BusinessSettings>) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    // Firestore is the one channel this console can probe cheaply + truthfully:
    // its read path is exactly the settings load already in flight, so we derive
    // its health from that result (no extra round-trip). n8n / FCM / Twilio are
    // server-side managed - a client ping from the admin console isn't meaningful
    // (FCM delivers to the mobile apps, not here), so they read CONFIGURED.
    val firestoreState = integrationHealthFromResult(settingsResult)
    DenPanel(
        title = "Integrations",
        subtitle = "What powers the Den, plus optional add-ons. Firestore is checked live; the rest are managed server-side.",
        trailing = {
            AuntieStatusPill(
                label = integrationPillLabel(firestoreState),
                tone = integrationPillTone(firestoreState),
                mono = true,
                showDot = true,
                glow = firestoreState == IntegrationHealthState.CHECKING,
            )
        },
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
            // #8: app infrastructure (what the Den needs to run) - real / configured health.
            Text("SYSTEM SERVICES", style = AuntieTheme.typography.labelSmall, color = c.textFaint)
            IntegrationRow("Firestore", "Read / Write", firestoreState)
            IntegrationRow("n8n Webhooks", "Generate + Update Profiles", IntegrationHealthState.CONFIGURED)
            IntegrationRow("FCM", "Push Notifications", IntegrationHealthState.CONFIGURED)
            IntegrationRow("Twilio Studio", "Voice + SMS", IntegrationHealthState.CONFIGURED)

            Spacer(Modifier.height(dims.space3))

            // #8: Payments (Stripe Connect). This is the ONE integration that is a named
            // external-secret defer: connecting it needs YOUR Stripe Connect client ID +
            // secret, which only the operator can provide. Shown honestly as "Needs your
            // keys" (never faked as connected); Manage activates once the keys are added.
            Text("PAYMENTS", style = AuntieTheme.typography.labelSmall, color = c.textFaint)
            IntegrationNeedsKeysRow(
                name = "Stripe Connect",
                detail = "Online payments, invoices, and payouts",
                hint = "Connecting needs your Stripe Connect client ID + secret (operator-provided). Add them and Manage turns on here.",
            )

            Spacer(Modifier.height(dims.space3))

            // #8: optional third-party ADD-ONS (Zapier, to-do apps, etc.). None are built
            // yet - shown honestly as "Coming soon", never faked as connected. Each will get
            // connect + settings + links here once the connect flow ships.
            Text("ADD-ONS", style = AuntieTheme.typography.labelSmall, color = c.textFaint)
            AddOnComingSoon("Zapier", "Automate workflows across thousands of apps")
            AddOnComingSoon("Make", "Visual multi-step automations")
            AddOnComingSoon("Google Tasks", "Push KinCare to-dos to your task list")
            Text(
                "Add-ons aren't available yet: connecting one needs an OAuth / connect flow that does not exist yet. The system services above power the Den.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

/**
 * #1759: an integration's name with what it is for in an info tip beside it, never a
 * line under it (2026-09-11 ruling, subtitles are tooltips), as web's `TitleWithTip`
 * and Android's `IntegrationCard` draw it. The name Text stays a node of its own, so a
 * screen reader hears the name alone and the tip's content description carries the
 * purpose. A blank purpose draws no tip.
 */
@Composable
private fun IntegrationNameWithTip(name: String, purpose: String, modifier: Modifier = Modifier) {
    val c = AuntieTheme.colors
    Row(modifier = modifier, verticalAlignment = Alignment.CenterVertically) {
        Text(
            name,
            style = AuntieTheme.typography.titleSmall,
            color = c.textPrimary,
            modifier = Modifier.weight(1f, fill = false),
        )
        if (purpose.isNotBlank()) {
            Spacer(Modifier.width(6.dp))
            AuntieInfoTip(purpose)
        }
    }
}

/**
 * #8: an integration that is a NAMED external-secret defer (Stripe Connect). It is
 * honestly shown as "Needs your keys" with the exact secret named, never faked as
 * connected and never a dead "Manage" button. Manage activates once the operator
 * supplies the keys (per the dev rule: the only legitimate defer is an external
 * secret, and it must be named).
 */
@Composable
internal fun IntegrationNeedsKeysRow(name: String, detail: String, hint: String) {
    val c = AuntieTheme.colors
    Column(modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp)) {
        Row(verticalAlignment = Alignment.CenterVertically, modifier = Modifier.fillMaxWidth()) {
            IntegrationNameWithTip(name, detail, Modifier.weight(1f))
            Box(
                modifier = Modifier
                    .clip(RoundedCornerShape(999.dp))
                    .border(AuntieTheme.dims.borderHairline, c.warning, RoundedCornerShape(999.dp))
                    .padding(horizontal = 10.dp, vertical = 4.dp),
            ) {
                Text("Needs your keys", style = AuntieTheme.typography.labelSmall, color = c.warning)
            }
        }
        Text(hint, style = AuntieTheme.typography.bodySmall, color = c.textDim, modifier = Modifier.padding(top = 2.dp))
    }
}

/**
 * #8: a third-party add-on row, shown honestly as "Coming soon" (none are built; never
 * faked as connected). When the connect flow ships, this becomes connect + settings + link.
 */
@Composable
internal fun AddOnComingSoon(name: String, detail: String) {
    val c = AuntieTheme.colors
    Row(
        modifier = Modifier.fillMaxWidth().padding(vertical = 4.dp),
        verticalAlignment = Alignment.CenterVertically,
    ) {
        IntegrationNameWithTip(name, detail, Modifier.weight(1f))
        Box(
            modifier = Modifier
                .clip(RoundedCornerShape(999.dp))
                .border(AuntieTheme.dims.borderHairline, c.border, RoundedCornerShape(999.dp))
                .padding(horizontal = 10.dp, vertical = 4.dp),
        ) {
            Text("Coming soon", style = AuntieTheme.typography.labelSmall, color = c.textFaint)
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Scheduling
// ─────────────────────────────────────────────────────────────────────────────

/**
 * The service account the admin must share the Google Calendar with. ADC resolves
 * this identity at runtime in the syncGoogleCalendarBusyEvents callable (exported
 * there as CALENDAR_SYNC_SA_EMAIL). Auth is service-account only: no OAuth, no
 * token entry. Kept in sync with the backend literal by hand.
 */
internal const val CALENDAR_SYNC_SA_EMAIL =
    "auntieos-admin-calendar-sync@auntieos-ttpc.iam.gserviceaccount.com"

/**
 * Save-bar enablement for the Google Calendar id field. The Calendar ID is dirty
 * when the trimmed edited value differs from what is loaded on BusinessSettings.
 * Pure; tested. Treats a null doc as an empty stored id.
 */
internal fun calendarSyncIdDirty(loaded: BusinessSettings?, edited: String): Boolean =
    edited.trim() != (loaded?.calendarSyncId ?: "").trim()

// ─────────────────────────────────────────────────────────────────────────────
// #7 restructure: the old "Scheduling" section is split. Google Calendar sync
// lives under Business Hours (GcalSyncPanel); booking behavior (auto-confirm,
// snap, and #517's busy-block rule) lives under Booking (BookingBehaviorPanel).
// The split's leftover SchedulingPanel -- unreachable, since SettingsSection has
// no Scheduling member -- is deleted; it was the only caller of four of the five
// dead placeholder rows #517 reported.
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun GcalSyncPanel(
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    vm: SettingsViewModel,
    scope: kotlinx.coroutines.CoroutineScope,
    saveError: String?,
) {
    val c = AuntieTheme.colors
    val client = remember { FirestoreClient() }
    var syncing by remember { mutableStateOf(false) }
    var syncError by remember { mutableStateOf<String?>(null) }
    var importedCount by remember { mutableStateOf<Int?>(null) }
    var calendarId by remember(settingsData) { mutableStateOf(settingsData?.calendarSyncId ?: "") }
    var savingCalendarId by remember { mutableStateOf(false) }
    val calendarIdDirty = calendarSyncIdDirty(settingsData, calendarId)

    DenPanel(
        title = "Google Calendar sync",
        subtitle = "Import your shared calendar's busy events as private blocks on the schedule.",
        collapsible = true,
        initiallyExpanded = false,
        trailing = { AuntieStatusPill(label = "Server sync", tone = AuntieStatusTone.Orange, mono = true) },
    ) {
        Column {
            Text(
                "Run a one-off import of your shared Google Calendar's busy events. They become private blocks on the booking schedule. Kinfolk only see unavailable time, never event details.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            Spacer(Modifier.height(14.dp))
            BottomBorderField(
                value = calendarId,
                onValueChange = { calendarId = it },
                label = "Google Calendar ID",
                placeholder = "name@group.calendar.google.com",
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(6.dp))
            Text(
                "Share the calendar with $CALENDAR_SYNC_SA_EMAIL at See only free/busy (hide details). The app imports busy blocks only, never event details.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            Spacer(Modifier.height(10.dp))
            saveError?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed") {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
                Spacer(Modifier.height(10.dp))
            }
            AuntieSaveBar(
                dirty = calendarIdDirty,
                saveEnabled = calendarIdDirty && !savingCalendarId && settingsLoaded,
                onCancel = { calendarId = settingsData?.calendarSyncId ?: "" },
                onSave = {
                    savingCalendarId = true
                    scope.launch {
                        vm.saveSettings(
                            (settingsData ?: BusinessSettings()).copy(calendarSyncId = calendarId.trim()),
                        )
                        savingCalendarId = false
                    }
                },
                dirtyLabel = "Unsaved Calendar ID",
                savedLabel = "Calendar ID saved",
            )
            Spacer(Modifier.height(16.dp))
            syncError?.let { msg ->
                AuntieBanner(
                    tone = AuntieBannerTone.Error,
                    title = "Calendar sync failed",
                    body = { Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim) },
                )
                Spacer(Modifier.height(12.dp))
            }
            importedCount?.let { n ->
                Text(
                    "Imported $n busy blocks.",
                    style = AuntieTheme.typography.bodySmall,
                    color = c.textPrimary,
                )
                Spacer(Modifier.height(12.dp))
            }
            PrimaryButton(
                label = "Run Sync",
                loading = syncing,
                enabled = !syncing,
                onClick = {
                    syncing = true
                    syncError = null
                    importedCount = null
                    scope.launch {
                        when (val r = client.syncGoogleCalendarBusyEvents()) {
                            is WriteResult.Ok -> importedCount = r.value
                            is WriteResult.Err -> syncError = r.message
                        }
                        syncing = false
                    }
                },
            )
            Spacer(Modifier.height(14.dp))
            // #517: what an imported busy block DOES to a new booking is one
            // switch, and it lives with the other two booking rules under
            // Booking rather than being restated here. This panel is the import;
            // that panel is the rule.
            Text(
                "Blocking new bookings on these imported blocks is a switch under Booking, in Booking behavior.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
        }
    }
}

@Composable
private fun BookingBehaviorPanel(
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    vm: SettingsViewModel,
) {
    val scope = rememberReportingScope()
    DenPanel(
        title = "Booking behavior",
        subtitle = "How new bookings are confirmed and adjusted.",
    ) {
        // #9 (2026-06-08): real persisted toggles. Each flip merges the change onto
        // the business_settings doc immediately (admin-writable; no callable). Disabled
        // until settings load so a flip can't clobber the doc with defaults.
        val s = settingsData
        Column {
            AuntieSettingRow(
                title = "Auto-confirm repeat kinfolk",
                description = "Kinfolk who have booked before skip the manual approval queue. New kinfolk still need approval.",
                leadingIcon = Lucide.CalendarClock,
                iconTone = AuntieStatusTone.Orange,
                showDivider = true,
                trailing = {
                    AuntieToggle(
                        checked = s?.autoConfirmRepeatKinfolk == true,
                        onCheckedChange = { next -> if (s != null) scope.launch { vm.saveSettings(s.copy(autoConfirmRepeatKinfolk = next)) } },
                        enabled = settingsLoaded,
                    )
                },
            )
            AuntieSettingRow(
                title = "Snap drag-to-reschedule to 15 min",
                description = "Visits align to quarter-hour slots when dragged on the schedule.",
                leadingIcon = Lucide.CalendarClock,
                iconTone = AuntieStatusTone.Orange,
                showDivider = true,
                trailing = {
                    AuntieToggle(
                        checked = s?.snapRescheduleTo15Min == true,
                        onCheckedChange = { next -> if (s != null) scope.launch { vm.saveSettings(s.copy(snapRescheduleTo15Min = next)) } },
                        enabled = settingsLoaded,
                    )
                },
            )
            // #517: was a permanently disabled placeholder row here and in the
            // Google Calendar panel. It writes `enableConflictDetection`, which
            // `guardBookingBusyConflict` reads server-side on every booking write
            // path, so turning it off really does let a visit land on an imported
            // block. Defaults ON, matching every model default.
            AuntieSettingRow(
                title = "Block bookings during busy events",
                description = "Refuse a new visit that lands on a busy block imported from Google Calendar.",
                leadingIcon = Lucide.CalendarClock,
                iconTone = AuntieStatusTone.Orange,
                showDivider = false,
                trailing = {
                    AuntieToggle(
                        checked = s?.enableConflictDetection != false,
                        onCheckedChange = { next -> if (s != null) scope.launch { vm.saveSettings(s.copy(enableConflictDetection = next)) } },
                        enabled = settingsLoaded,
                    )
                },
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Branding (17.2)
// ─────────────────────────────────────────────────────────────────────────────

/**
 * 17.2 Branding: operator-editable logo + app name/tagline + Home greeting.
 * All five fields live on the shared business_settings doc and persist through the
 * existing merge write (vm.saveSettings -> saveBusinessSettings); no backend. Each
 * field is blank-safe: an empty value keeps the shipped default, so the app reads
 * byte-identical until the operator customizes it. The logo reuses the proven
 * Cloudinary upload pipeline (admin-signed); the URL is staged in edit state and
 * committed by the Save bar together with the text fields. Fail-loud on both the
 * upload and the save.
 */
@Composable
private fun BrandingPanel(
    authUser: AuthUser,
    client: FirestoreClient,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    vm: SettingsViewModel,
    scope: kotlinx.coroutines.CoroutineScope,
    saveError: String?,
) {
    val c = AuntieTheme.colors

    // Edit state seeded from the loaded doc; re-seeds whenever the stream re-emits
    // (e.g. after a successful save the new doc flows back and clears the dirty pip).
    var logoUrl by remember(settingsData) { mutableStateOf(settingsData?.logoUrl ?: "") }
    var wordmark by remember(settingsData) { mutableStateOf(settingsData?.brandWordmark ?: "") }
    var tagline by remember(settingsData) { mutableStateOf(settingsData?.brandTagline ?: "") }
    var greeting by remember(settingsData) { mutableStateOf(settingsData?.homeGreeting ?: "") }
    var accentTail by remember(settingsData) { mutableStateOf(settingsData?.homeAccentTail ?: "") }

    var uploading by remember { mutableStateOf(false) }
    var uploadError by remember { mutableStateOf<String?>(null) }
    var saving by remember { mutableStateOf(false) }

    val loaded = settingsData ?: BusinessSettings()
    val dirty = brandingDirty(loaded, loaded.withBranding(logoUrl, wordmark, tagline, greeting, accentTail))

    DenPanel(
        title = "Branding",
        subtitle = "Your logo, app name, and Home greeting. Leave any field blank to keep the default.",
        trailing = { AuntieStatusPill(label = "This workspace", tone = AuntieStatusTone.Teal, mono = true) },
    ) {
        Column {
            // Logo: live preview + upload/replace/remove. The preview falls back to
            // the PawPrint glyph (matching the nav rail) when no logo is set.
            Row(
                verticalAlignment = Alignment.CenterVertically,
                horizontalArrangement = Arrangement.spacedBy(14.dp),
                modifier = Modifier.fillMaxWidth(),
            ) {
                AuntieAvatar(
                    imageUrl = logoUrl.ifBlank { null },
                    glyph = Lucide.PawPrint,
                    size = 56.dp,
                    shape = RoundedCornerShape(16.dp),
                    gradientSeed = "AuntieOS",
                )
                Column(modifier = Modifier.weight(1f)) {
                    GhostButton(
                        label = when {
                            uploading -> "Uploading logo"
                            logoUrl.isBlank() -> "Upload logo"
                            else -> "Replace logo"
                        },
                        enabled = !uploading,
                        onClick = {
                            uploading = true
                            uploadError = null
                            scope.launch {
                                when (val up = client.uploadMedia("business_settings", "BUSINESS", byteArrayOf(), "image/png")) {
                                    is WriteResult.Err -> uploadError = "Logo upload failed: ${up.message}"
                                    is WriteResult.Ok -> {
                                        val media = up.value
                                        // Blank id/url = the picker was cancelled. Never fake a success.
                                        if (media._id.isBlank() || media.storageUrl.isBlank()) {
                                            uploadError = "No logo selected"
                                        } else {
                                            logoUrl = media.storageUrl
                                        }
                                    }
                                }
                                uploading = false
                            }
                        },
                    )
                    if (logoUrl.isNotBlank()) {
                        Spacer(Modifier.height(8.dp))
                        GhostButton(label = "Remove logo", enabled = !uploading, onClick = { logoUrl = "" })
                    }
                }
            }
            uploadError?.let { msg ->
                Spacer(Modifier.height(10.dp))
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Logo upload failed") {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
            }
            Spacer(Modifier.height(18.dp))

            BottomBorderField(
                value = wordmark,
                onValueChange = { wordmark = it },
                label = "App name",
                placeholder = DEFAULT_BRAND_WORDMARK,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(14.dp))
            BottomBorderField(
                value = tagline,
                onValueChange = { tagline = it },
                label = "Tagline",
                placeholder = DEFAULT_BRAND_TAGLINE,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(14.dp))
            BottomBorderField(
                value = greeting,
                onValueChange = { greeting = it },
                label = "Home greeting",
                placeholder = "Defaults to the time of day (Good Morning)",
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(14.dp))
            BottomBorderField(
                value = accentTail,
                onValueChange = { accentTail = it },
                label = "Home accent word",
                placeholder = DEFAULT_HOME_ACCENT_TAIL,
                modifier = Modifier.fillMaxWidth(),
            )
            Spacer(Modifier.height(14.dp))

            saveError?.let { msg ->
                AuntieBanner(tone = AuntieBannerTone.Error, title = "Save failed") {
                    Text(msg, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                }
                Spacer(Modifier.height(10.dp))
            }

            AuntieSaveBar(
                dirty = dirty,
                saveEnabled = dirty && !saving && settingsLoaded,
                onCancel = {
                    logoUrl = loaded.logoUrl
                    wordmark = loaded.brandWordmark
                    tagline = loaded.brandTagline
                    greeting = loaded.homeGreeting
                    accentTail = loaded.homeAccentTail
                    uploadError = null
                },
                onSave = {
                    saving = true
                    scope.launch {
                        // Recompute from live state at click time (not a stale closure)
                        // and overlay onto the freshly-loaded doc so the merge write
                        // never clobbers a sibling field.
                        val toSave = (settingsData ?: BusinessSettings())
                            .withBranding(logoUrl, wordmark, tagline, greeting, accentTail)
                        vm.saveSettings(toSave)
                        saving = false
                    }
                },
                dirtyLabel = "Unsaved branding",
                savedLabel = "Branding saved",
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Appearance
// ─────────────────────────────────────────────────────────────────────────────

/** 17.1: the three personalization knobs + their fail-loud persist callbacks,
 *  bundled so the giant SectionPanel signature threads one value, not nine. */
internal class AppearanceControls(
    val personalization: ThemePersonalization,
    val onAccent: (AccentChoice) -> Unit,
    val onDensity: (DensityChoice) -> Unit,
    val onFontScale: (FontScaleChoice) -> Unit,
    val onThemePreset: (AuntieThemePreset) -> Unit,
    val error: String?,
    val dirty: Boolean,
    val saving: Boolean,
    val onSave: () -> Unit,
    val onDiscard: () -> Unit,
    /** #897: Save waits for the profile read; a failed read shows with a retry. */
    val profileLoad: ProfileLoad = ProfileLoad.Loaded(null),
    val onRetryProfile: () -> Unit = {},
    val retryingProfile: Boolean = false,
)

@Composable
private fun AppearancePanel(
    themeMode: ThemeMode,
    onThemeModeChange: (ThemeMode) -> Unit,
    themeError: String?,
    appearance: AppearanceControls,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    DenPanel(title = "Appearance", subtitle = "The look of your workspace. Your choices are saved to your profile and follow you back.") {
      Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {
        (appearance.profileLoad as? ProfileLoad.Failed)?.let {
            LoadErrorBanner(
                "Couldn't load your profile",
                it.message,
                onRetry = appearance.onRetryProfile,
                retrying = appearance.retryingProfile,
            )
        }
        if (themeError != null) {
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Theme not saved") {
                Text(themeError, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        if (appearance.error != null) {
            AuntieBanner(tone = AuntieBannerTone.Error, title = "Appearance not saved") {
                Text(appearance.error, style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
        }
        // ── Theme mode (existing 0A) ──
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Row(verticalAlignment = Alignment.CenterVertically, horizontalArrangement = Arrangement.spacedBy(dims.space3)) {
                AuntieIconTile(
                    icon = if (themeMode == ThemeMode.DARK) Lucide.Moon else Lucide.Sun,
                    tone = AuntieStatusTone.Orange,
                    size = 40.dp,
                )
                Column {
                    Text("Theme", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
                    Text(
                        text  = when (themeMode) {
                            ThemeMode.DARK   -> "Dark, Brand Navy base for late-night drafting"
                            ThemeMode.LIGHT  -> "Light, Brand Cream, the default day mode"
                            ThemeMode.SYSTEM -> "System, follows your OS setting"
                        },
                        style = AuntieTheme.typography.bodySmall,
                        color = c.textDim,
                    )
                }
            }
            SegmentedPicker(
                options  = listOf(ThemeMode.LIGHT, ThemeMode.DARK, ThemeMode.SYSTEM),
                selected = themeMode,
                onSelect = { onThemeModeChange(it) },
                label    = { it.name.lowercase().replaceFirstChar { ch -> ch.uppercaseChar() } },
            )
        }

        // ── Theme preset (named brand themes) ──
        Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
            Text("Theme preset", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
            Text(
                "A full brand-tuned look for your workspace. Midnight is a dark theme; the rest follow your light/dark setting.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            ThemePresetGrid(
                selected = appearance.personalization.themePreset,
                isDark = c.isDark,
                onSelect = { appearance.onThemePreset(it) },
            )
        }

        // ── Accent color (17.1) ──
        Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
            Text("Accent color", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
            Text("Tints buttons, links, and brand highlights.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            Row(horizontalArrangement = Arrangement.spacedBy(dims.space3)) {
                AccentChoice.entries.forEach { choice ->
                    val selected = choice == appearance.personalization.accent
                    val grad = choice.gradientColors(c)
                    Box(
                        modifier = Modifier
                            .size(32.dp)
                            .clip(RoundedCornerShape(999.dp))
                            .then(
                                if (grad != null) Modifier.background(androidx.compose.ui.graphics.Brush.horizontalGradient(grad))
                                else Modifier.background(choice.colorFor(c.isDark)),
                            )
                            .border(
                                width = if (selected) 2.5.dp else dims.borderHairline,
                                color = if (selected) c.textPrimary else c.border,
                                shape = RoundedCornerShape(999.dp),
                            )
                            .clickable { appearance.onAccent(choice) },
                    )
                }
            }
        }

        // ── Density (17.1) ──
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Density", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
                Text("How much breathing room between elements.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            SegmentedPicker(
                options  = DensityChoice.entries.toList(),
                selected = appearance.personalization.density,
                onSelect = { appearance.onDensity(it) },
                label    = { it.label },
            )
        }

        // ── Text size (17.1) ──
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Column(modifier = Modifier.weight(1f)) {
                Text("Text size", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
                Text("Scales every label and body text.", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            }
            SegmentedPicker(
                options  = FontScaleChoice.entries.toList(),
                selected = appearance.personalization.fontScale,
                onSelect = { appearance.onFontScale(it) },
                label    = { it.label },
            )
        }

        // ── Save / Discard (#10) ──
        // Knobs above update the live preview instantly; nothing is persisted until
        // Save. Discard reverts the preview to the last saved value.
        Row(
            modifier = Modifier.fillMaxWidth(),
            verticalAlignment = Alignment.CenterVertically,
            horizontalArrangement = Arrangement.SpaceBetween,
        ) {
            Text(
                text  = if (appearance.dirty) "Unsaved changes" else "All changes saved",
                style = AuntieTheme.typography.bodySmall,
                color = if (appearance.dirty) c.textPrimary else c.textDim,
            )
            Row(horizontalArrangement = Arrangement.spacedBy(dims.space3)) {
                GhostButton(
                    label   = "Discard",
                    enabled = appearance.dirty && !appearance.saving,
                    onClick = { appearance.onDiscard() },
                )
                PrimaryButton(
                    label   = when {
                        appearance.saving -> "Saving"
                        appearance.profileLoad is ProfileLoad.Loading -> "Loading profile…"
                        else -> "Save appearance"
                    },
                    enabled = appearance.dirty && !appearance.saving && appearance.profileLoad.isLoaded,
                    onClick = { appearance.onSave() },
                )
            }
        }
      }
    }
}

/** The nine AuntieOS staff-UI theme presets as selectable swatch cards. Drives the
 *  Appearance section's preset choice (separate from the portal's themeId). */
@OptIn(androidx.compose.foundation.layout.ExperimentalLayoutApi::class)
@Composable
private fun ThemePresetGrid(
    selected: AuntieThemePreset,
    isDark: Boolean,
    onSelect: (AuntieThemePreset) -> Unit,
) {
    androidx.compose.foundation.layout.FlowRow(
        horizontalArrangement = Arrangement.spacedBy(10.dp),
        verticalArrangement = Arrangement.spacedBy(10.dp),
        modifier = Modifier.fillMaxWidth(),
    ) {
        AuntieThemePreset.entries.forEach { preset ->
            val sw = preset.swatch(isDark)
            ThemeSwatchCard(
                label = preset.label,
                dominant = sw.dominant,
                accent = sw.accent,
                selected = preset == selected,
                blurb = preset.blurb,
                onClick = { onSelect(preset) },
            )
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Security
// ─────────────────────────────────────────────────────────────────────────────

@Composable
internal fun SecurityPanel(
    authUser: AuthUser,
    auth: AuthClient,
    scope: kotlinx.coroutines.CoroutineScope,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    val client = remember { FirestoreClient() }
    DenPanel(title = "Security", subtitle = "Keep your account safe.") {
        var toast by remember { mutableStateOf<Pair<String, ToastKind>?>(null) }

        // Login email (15.4): editable via verify-before-update. The email only
        // flips after the operator confirms via the link, so we never claim a fake
        // "changed" state.
        var newEmail by remember { mutableStateOf("") }
        var emailPw  by remember { mutableStateOf("") }
        var emailBusy by remember { mutableStateOf(false) }
        val emailLooksValid = newEmail.trim().let { it.contains("@") && it.substringAfterLast("@").contains(".") }
        val canChangeEmail = emailLooksValid && emailPw.isNotBlank() && !emailBusy && authUser.email != null

        // Change password in place (reauth with current password, then set new).
        var curPw     by remember { mutableStateOf("") }
        var newPw     by remember { mutableStateOf("") }
        var confirmPw by remember { mutableStateOf("") }
        var pwBusy    by remember { mutableStateOf(false) }
        val pwMismatch = newPw.isNotEmpty() && confirmPw.isNotEmpty() && newPw != confirmPw
        val canChangePw = curPw.isNotBlank() && newPw.length >= 6 && newPw == confirmPw && !pwBusy

        var resetSending by remember { mutableStateOf(false) }

        Column(verticalArrangement = Arrangement.spacedBy(dims.space2)) {
            Text("Login email", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
            Text(
                "Signed in as ${authUser.email ?: "(not signed in)"}. This is your account login, not your business contact email.",
                style = AuntieTheme.typography.bodySmall, color = c.textDim,
            )
            BottomBorderField(value = newEmail, onValueChange = { newEmail = it }, label = "New login email", placeholder = "you@example.com")
            AuntiePasswordField(value = emailPw, onValueChange = { emailPw = it }, label = "Current password")
            PrimaryButton(
                label = if (emailBusy) "Sending..." else "Send verification link",
                enabled = canChangeEmail,
                onClick = {
                    emailBusy = true
                    scope.launch {
                        when (val r = auth.updateLoginEmail(emailPw, newEmail.trim())) {
                            is AuthOpResult.Ok -> {
                                toast = "Verification link sent to ${newEmail.trim()}. Confirm there to finish the change." to ToastKind.Success
                                AuditLog.fire(scope, client, authUser.uid, "AUTH_EMAIL_CHANGE_REQUESTED", "Login email change requested to ${newEmail.trim()}")
                                newEmail = ""; emailPw = ""
                            }
                            is AuthOpResult.Failure -> toast = r.friendly to ToastKind.Error
                        }
                        emailBusy = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )

            Spacer(Modifier.height(dims.space3))
            Text("Change password", style = AuntieTheme.typography.titleMedium, color = c.textPrimary)
            AuntiePasswordField(value = curPw, onValueChange = { curPw = it }, label = "Current password")
            AuntiePasswordField(value = newPw, onValueChange = { newPw = it }, label = "New password")
            AuntiePasswordField(value = confirmPw, onValueChange = { confirmPw = it }, label = "Confirm new password")
            if (pwMismatch) Text("Passwords don't match.", style = AuntieTheme.typography.bodySmall, color = c.error)
            PrimaryButton(
                label = if (pwBusy) "Updating..." else "Update password",
                enabled = canChangePw,
                onClick = {
                    pwBusy = true
                    scope.launch {
                        when (val r = auth.updatePassword(curPw, newPw)) {
                            is AuthOpResult.Ok -> {
                                toast = "Password updated." to ToastKind.Success
                                AuditLog.fire(scope, client, authUser.uid, "AUTH_PASSWORD_CHANGED", "Login password changed")
                                curPw = ""; newPw = ""; confirmPw = ""
                            }
                            is AuthOpResult.Failure -> toast = r.friendly to ToastKind.Error
                        }
                        pwBusy = false
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )

            Spacer(Modifier.height(dims.space2))
            Text("Forgot your password?", style = AuntieTheme.typography.bodySmall, color = c.textDim)
            GhostButton(
                label = if (resetSending) "Sending" else "Send reset email",
                enabled = !resetSending && authUser.email != null,
                onClick = {
                    resetSending = true
                    scope.launch {
                        // #955: the `requestPasswordReset` callable, like admin web and Android.
                        try {
                            toast = when (val r = auth.sendPasswordReset(authUser.email!!)) {
                                is PasswordResetResult.Sent -> "Reset email sent to ${authUser.email}" to ToastKind.Success
                                is PasswordResetResult.Failed -> "Failed to send reset email: ${r.message}" to ToastKind.Error
                            }
                        } finally {
                            resetSending = false
                        }
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )

            toast?.let { (msg, kind) ->
                StatusToast(visible = true, message = msg, kind = kind, onDismiss = { toast = null })
            }
        }
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Time Off
// ─────────────────────────────────────────────────────────────────────────────

@OptIn(ExperimentalLayoutApi::class)
@Composable
internal fun TimeOffPanel(
    client: FirestoreClient,
    vm: SettingsViewModel,
    settingsData: BusinessSettings?,
    settingsLoaded: Boolean,
    scope: kotlinx.coroutines.CoroutineScope,
    businessName: String, businessEmail: String, businessPhone: String, businessAddress: String,
    businessHours: Map<String, String>,
    observedHolidays: Set<String>, onObservedHolidays: (Set<String>) -> Unit,
    companyHolidays: List<String>, onCompanyHolidays: (List<String>) -> Unit,
    newHolidayDate: String, onNewHolidayDate: (String) -> Unit,
    newHolidayName: String, onNewHolidayName: (String) -> Unit,
) {
    val c = AuntieTheme.colors
    val dims = AuntieTheme.dims
    // Special hours (15.5): modified operating hours for specific dates (short
    // days etc.), DISTINCT from full closures above. Self-contained local state
    // seeded from the real BusinessSettings.specialHours; folded into the Save
    // below. Other panels' saves preserve it (copy() leaves it untouched).
    var specialHours by remember(settingsData) {
        mutableStateOf<List<String>>(settingsData?.specialHours ?: emptyList())
    }
    var newSpecialDate  by remember(settingsData) { mutableStateOf("") }
    var newSpecialHours by remember(settingsData) { mutableStateOf("") }
    // #1593: "today" for the past-date check is the business's day, the one the
    // server compares against, not this computer's.
    val todayIso = businessTodayIso(settingsData?.timeZone)
    val closureProblems = closureAddProblems(newHolidayDate, newHolidayName, todayIso)
    // #2147: the yearly add row's picks (0 = not picked yet).
    var newHolidayRecurrence by remember(settingsData) { mutableStateOf(ClosureRecurrenceKind.ONCE) }
    var newHolidayMonth   by remember(settingsData) { mutableStateOf(0) }
    var newHolidayDay     by remember(settingsData) { mutableStateOf(0) }
    var newHolidayWeekday by remember(settingsData) { mutableStateOf(0) }
    var newHolidayNth     by remember(settingsData) { mutableStateOf(0) }
    DenPanel(
        title = "Time Off",
        subtitle = "Holidays the Den observes and your own closures.",
        collapsible = true,
        initiallyExpanded = false,
    ) {
        Column(verticalArrangement = Arrangement.spacedBy(dims.space4)) {
            Text(
                "US Holidays Observed",
                style = AuntieTheme.typography.labelSmall,
                color = c.textDim,
            )
            Column {
                US_OBSERVED_HOLIDAYS.forEachIndexed { idx, pair ->
                    val (id, name) = pair
                    val checked = id in observedHolidays
                    AuntieSettingRow(
                        title = name,
                        showDivider = idx < US_OBSERVED_HOLIDAYS.lastIndex,
                        trailing = {
                            AuntieToggle(
                                checked = checked,
                                onCheckedChange = { on ->
                                    onObservedHolidays(if (on) observedHolidays + id else observedHolidays - id)
                                },
                            )
                        },
                    )
                }
            }
            Spacer(Modifier.height(dims.space1))
            Text(
                "Company Holidays",
                style = AuntieTheme.typography.labelSmall,
                color = c.textDim,
            )
            // Next closure first (#1979). A yearly entry has no stored year,
            // so it sorts by its next date and reads as its rule
            // ("Every year, July 4"), never the stored tag. The stored list
            // keeps its order; Remove uses each row's stored index.
            companyHolidayRows(companyHolidays, todayIso).forEach { row ->
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(row.closure.name.ifBlank { "Holiday" }, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                        Text(describeClosureRecurrence(row.closure), style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    GhostButton(
                        label   = "Remove",
                        onClick = { onCompanyHolidays(companyHolidays.filterIndexed { i, _ -> i != row.index }) },
                    )
                }
            }
            // #2147: the eleven US holidays in one click each, as on web and
            // Android. Each already repeats every year; one already on the
            // list is not offered twice.
            Text("Add a US holiday", style = AuntieTheme.typography.labelSmall, color = c.textDim)
            FlowRow(
                modifier = Modifier.fillMaxWidth().testTag(TIME_OFF_PRESETS_TAG),
                horizontalArrangement = Arrangement.spacedBy(dims.space2),
                verticalArrangement = Arrangement.spacedBy(dims.space2),
            ) {
                US_HOLIDAY_PRESETS.forEach { preset ->
                    val wire = closurePresetWire(preset)
                    AuntieChip(
                        label = preset.name,
                        enabled = wire !in companyHolidays,
                        onClick = { onCompanyHolidays(companyHolidays + wire) },
                    )
                }
            }
            // #2147: one time, or every year on a date, an Nth weekday or the
            // last weekday of a month: the stored entries web and Android write.
            AuntieSelectField(
                label = "Recurrence",
                options = CLOSURE_RECURRENCE_OPTIONS.map { it.first },
                selected = newHolidayRecurrence,
                onSelect = { newHolidayRecurrence = it },
                optionLabel = { kind -> CLOSURE_RECURRENCE_OPTIONS.first { it.first == kind }.second },
                modifier = Modifier.fillMaxWidth(),
            )
            if (newHolidayRecurrence == ClosureRecurrenceKind.ONCE) {
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                    verticalAlignment = Alignment.Top,
                ) {
                    BottomBorderField(
                        value = newHolidayDate,
                        onValueChange = onNewHolidayDate,
                        label = "Date (YYYY-MM-DD)",
                        isError = closureProblems.first != null,
                        errorMessage = closureProblems.first,
                        modifier = Modifier.weight(1f),
                    )
                    BottomBorderField(
                        value = newHolidayName,
                        onValueChange = onNewHolidayName,
                        label = "Name",
                        isError = closureProblems.second != null,
                        errorMessage = closureProblems.second,
                        modifier = Modifier.weight(1f),
                    )
                    GhostButton(
                        label   = "Add",
                        enabled = closureProblems.ready,
                        onClick = {
                            onCompanyHolidays(companyHolidays + "${newHolidayDate.trim()}|${newHolidayName.trim()}")
                            onNewHolidayDate(""); onNewHolidayName("")
                        },
                    )
                }
            } else {
                val yearlyProblems = yearlyClosureAddProblems(
                    newHolidayRecurrence, newHolidayName, newHolidayMonth, newHolidayDay, newHolidayWeekday, newHolidayNth,
                )
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                    verticalAlignment = Alignment.Top,
                ) {
                    AuntieSelectField(
                        label = "Month",
                        options = (0..12).toList(),
                        selected = newHolidayMonth,
                        onSelect = { newHolidayMonth = it },
                        optionLabel = { if (it == 0) "Pick a month" else CLOSURE_MONTH_NAMES[it - 1] },
                        modifier = Modifier.weight(1f),
                    )
                    when (newHolidayRecurrence) {
                        ClosureRecurrenceKind.YEARLY_FIXED -> AuntieSelectField(
                            label = "Day",
                            options = (0..31).toList(),
                            selected = newHolidayDay,
                            onSelect = { newHolidayDay = it },
                            optionLabel = { if (it == 0) "Pick a day" else it.toString() },
                            modifier = Modifier.weight(1f),
                        )
                        else -> {
                            if (newHolidayRecurrence == ClosureRecurrenceKind.YEARLY_NTH_WEEKDAY) {
                                AuntieSelectField(
                                    label = "Week",
                                    options = (0..4).toList(),
                                    selected = newHolidayNth,
                                    onSelect = { newHolidayNth = it },
                                    optionLabel = { if (it == 0) "Pick which week" else CLOSURE_NTH_WORDS[it] },
                                    modifier = Modifier.weight(1f),
                                )
                            }
                            AuntieSelectField(
                                label = "Weekday",
                                options = (0..7).toList(),
                                selected = newHolidayWeekday,
                                onSelect = { newHolidayWeekday = it },
                                optionLabel = { if (it == 0) "Pick a weekday" else CLOSURE_WEEKDAY_NAMES[it - 1] },
                                modifier = Modifier.weight(1f),
                            )
                        }
                    }
                }
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                    verticalAlignment = Alignment.Top,
                ) {
                    BottomBorderField(
                        value = newHolidayName,
                        onValueChange = onNewHolidayName,
                        label = "Name",
                        isError = yearlyProblems["name"] != null && newHolidayName.isNotEmpty(),
                        errorMessage = yearlyProblems["name"]?.takeIf { newHolidayName.isNotEmpty() },
                        modifier = Modifier.weight(1f),
                    )
                    GhostButton(
                        label   = "Add",
                        enabled = yearlyProblems.isEmpty(),
                        onClick = {
                            val entry = ClosureEntry(
                                recurrence = newHolidayRecurrence,
                                name = newHolidayName.trim(),
                                month = newHolidayMonth,
                                day = if (newHolidayRecurrence == ClosureRecurrenceKind.YEARLY_FIXED) newHolidayDay else 0,
                                weekday = if (newHolidayRecurrence == ClosureRecurrenceKind.YEARLY_FIXED) 0 else newHolidayWeekday,
                                nth = if (newHolidayRecurrence == ClosureRecurrenceKind.YEARLY_NTH_WEEKDAY) newHolidayNth else 0,
                            )
                            onCompanyHolidays(companyHolidays + formatClosureEntry(entry))
                            onNewHolidayName("")
                            newHolidayMonth = 0; newHolidayDay = 0; newHolidayWeekday = 0; newHolidayNth = 0
                        },
                    )
                }
                // The picks still missing, in one line, once anything is picked.
                yearlyProblems.filterKeys { it != "name" }.values.firstOrNull()?.let { problem ->
                    if (newHolidayMonth != 0 || newHolidayDay != 0 || newHolidayWeekday != 0 || newHolidayNth != 0 || newHolidayName.isNotEmpty()) {
                        Text(problem, style = AuntieTheme.typography.bodySmall, color = c.error)
                    }
                }
            }

            // ── Special hours (15.5): modified hours on specific dates ──
            Spacer(Modifier.height(dims.space1))
            Text("Special Hours", style = AuntieTheme.typography.labelSmall, color = c.textDim)
            Text(
                "Modified operating hours for a specific date (a short day, late open). Not a full closure.",
                style = AuntieTheme.typography.bodySmall,
                color = c.textDim,
            )
            specialHours.forEachIndexed { idx, entry ->
                // Stored as "YYYY-MM-DD|hours". limit=2 keeps any pipe in hours intact.
                val parts = entry.split("|", limit = 2)
                Row(
                    modifier = Modifier.fillMaxWidth(),
                    verticalAlignment = Alignment.CenterVertically,
                    horizontalArrangement = Arrangement.spacedBy(dims.space2),
                ) {
                    Column(Modifier.weight(1f)) {
                        Text(parts.getOrElse(1) { "Special hours" }, style = AuntieTheme.typography.bodyMedium, color = c.textPrimary)
                        Text(parts.getOrElse(0) { "" }, style = AuntieTheme.typography.bodySmall, color = c.textDim)
                    }
                    GhostButton(
                        label   = "Remove",
                        onClick = { specialHours = specialHours.filterIndexed { i, _ -> i != idx } },
                    )
                }
            }
            SpecialHoursEditorRow(
                date = newSpecialDate,
                onDate = { newSpecialDate = it },
                hours = newSpecialHours,
                onHours = { newSpecialHours = it },
                todayIso = todayIso,
                onAdd = {
                    specialHours = specialHours + "${newSpecialDate.trim()}|${newSpecialHours.trim()}"
                    newSpecialDate = ""; newSpecialHours = ""
                },
            )

            PrimaryButton(
                label   = if (settingsLoaded) "Save Time Off Settings" else "Loading settings…",
                enabled = settingsLoaded,
                onClick = {
                    scope.launch {
                        // #1593: this panel's own fields only. The profile fields and
                        // the weekly hours have their own Save and their own checks;
                        // sending them from here would skip those checks.
                        val updated = (settingsData ?: BusinessSettings()).copy(
                            observedUsHolidays  = observedHolidays.toList(),
                            companyHolidays     = companyHolidays,
                            specialHours        = specialHours,
                        )
                        vm.saveSettings(updated)
                    }
                },
                modifier = Modifier.fillMaxWidth(),
            )
        }
    }
}

/**
 * #1593: what is wrong with a half-typed Add row, the date's sentence first and
 * the other field's second, and whether Add may run. A row with nothing typed
 * has nothing to say and Add stays off; a row with something typed says what
 * it still needs, so Add is never off with no reason on screen.
 */
internal data class AddRowProblems(val first: String?, val second: String?, val ready: Boolean)

/**
 * A new one-off closure: a real date, today or later in the business's zone
 * ([todayIso]), and a name. A pipe is left out of the name so the
 * "date|name" encoding keeps one meaning.
 */
internal fun closureAddProblems(date: String, name: String, todayIso: String): AddRowProblems {
    if (date.isBlank() && name.isBlank()) return AddRowProblems(null, null, ready = false)
    val dateProblem = SettingsChecks.newDateProblem(date, todayIso)
    val nameProblem = closureNameProblem(name)
    return AddRowProblems(dateProblem, nameProblem, ready = dateProblem == null && nameProblem == null)
}
/** #2147: test tag on the one-click US holiday row. */
internal const val TIME_OFF_PRESETS_TAG = "time-off-presets"
/** A closure's name: required, and no pipe, so the stored "date|name" keeps one meaning. */
internal fun closureNameProblem(name: String): String? = when {
    name.isBlank() -> SettingsChecks.CLOSURE_NAME_REQUIRED
    name.contains('|') -> CLOSURE_NAME_PIPE
    else -> null
}
/**
 * #2147: a new yearly closure's problems: the picks ([yearlyClosurePickProblems])
 * and the name, keyed by field ("month", "day", "weekday", "nth", "name").
 * Nothing is said before anything is typed or picked.
 */
internal fun yearlyClosureAddProblems(
    recurrence: ClosureRecurrenceKind,
    name: String,
    month: Int,
    day: Int,
    weekday: Int,
    nth: Int,
): Map<String, String> {
    val out = LinkedHashMap(yearlyClosurePickProblems(recurrence, month, day, weekday, nth))
    closureNameProblem(name)?.let { out["name"] = it }
    return out
}

internal const val CLOSURE_NAME_PIPE = "A name cannot contain |."

/**
 * A new special-hours entry (15.5): a real date, today or later in the
 * business's zone, and hours as HH:MM-HH:MM with the close after the open.
 */
internal fun specialHoursAddProblems(date: String, hours: String, todayIso: String): AddRowProblems {
    if (date.isBlank() && hours.isBlank()) return AddRowProblems(null, null, ready = false)
    val dateProblem = SettingsChecks.newDateProblem(date, todayIso)
    val hoursProblem = SettingsChecks.hoursRangeProblem(hours)
    return AddRowProblems(dateProblem, hoursProblem, ready = dateProblem == null && hoursProblem == null)
}

/** Whether a special-hours entry may be added. Pure; unit-tested. */
internal fun specialHoursAddEnabled(date: String, hours: String, todayIso: String): Boolean =
    specialHoursAddProblems(date, hours, todayIso).ready

/** Today in the business's zone as `YYYY-MM-DD`, the day the server's past-date check uses. */
@OptIn(kotlin.time.ExperimentalTime::class)
internal fun businessTodayIso(storedZone: String?): String =
    Clock.System.todayIn(NewBookingMath.businessTimeZone(storedZone)).toString()

/**
 * The special-hours add row (15.5): two fields + an "Add" GhostButton gated by
 * [specialHoursAddProblems], each field carrying its own sentence. Extracted to
 * an internal composable so the real widget + its gate can be rendered directly
 * by the desktop compose UI test.
 */
@Composable
internal fun SpecialHoursEditorRow(
    date: String,
    onDate: (String) -> Unit,
    hours: String,
    onHours: (String) -> Unit,
    todayIso: String,
    onAdd: () -> Unit,
) {
    val dims = AuntieTheme.dims
    val problems = specialHoursAddProblems(date, hours, todayIso)
    Row(
        modifier = Modifier.fillMaxWidth(),
        horizontalArrangement = Arrangement.spacedBy(dims.space2),
        verticalAlignment = Alignment.Top,
    ) {
        BottomBorderField(
            value = date,
            onValueChange = onDate,
            label = "Date (YYYY-MM-DD)",
            isError = problems.first != null,
            errorMessage = problems.first,
            modifier = Modifier.weight(1f),
        )
        BottomBorderField(
            value = hours,
            onValueChange = onHours,
            label = "Hours (e.g. 08:00-12:00)",
            isError = problems.second != null,
            errorMessage = problems.second,
            modifier = Modifier.weight(1f),
        )
        GhostButton(
            label   = "Add",
            enabled = problems.ready,
            onClick = onAdd,
        )
    }
}

// ─────────────────────────────────────────────────────────────────────────────
// Small shared row + tile composables
// ─────────────────────────────────────────────────────────────────────────────

@Composable
private fun EmptyHintLine(text: String, color: androidx.compose.ui.graphics.Color) {
    Text(text, style = AuntieTheme.typography.bodySmall, color = color)
}

/**
 * Integration row. The status is STATIC configuration in source, not a live health
 * check, so it is labelled "Configured" with no live glow (fail-loud: never present
 * fake live health).
 */
@Composable
private fun IntegrationRow(
    name: String,
    description: String,
    state: IntegrationHealthState,
) {
    val iconTone = when (name) {
        "Firestore"     -> AuntieStatusTone.Teal
        "n8n Webhooks"  -> AuntieStatusTone.Orange
        "FCM"           -> AuntieStatusTone.Purple
        "Twilio Studio" -> AuntieStatusTone.Success
        else            -> AuntieStatusTone.Neutral
    }
    AuntieSettingRow(
        title = name,
        description = description,
        leadingIcon = Lucide.LayoutGrid,
        iconTone = iconTone,
        showDivider = true,
        trailing = {
            AuntieStatusPill(
                label = integrationPillLabel(state),
                tone = integrationPillTone(state),
                showDot = true,
                glow = state == IntegrationHealthState.CHECKING,
                mono = true,
            )
        },
    )
}

/**
 * Profile avatar. When [uploadEnabled] (flags.settingsProfilePicUpload, ALWAYS_ON
 * in prod - see the module doc above), the whole avatar and its camera badge are
 * a real upload affordance: tapping either calls [onUpload], the same
 * pick -> upload-to-Cloudinary -> stamp pipeline the "Edit photo" button in
 * [ProfilePanel] triggers (parity with Android's ProfilePanel, which makes the
 * same avatar circle clickable). When the flag is off, the badge is inert and
 * says so honestly rather than claiming an upload happened.
 */
@Composable
internal fun ProfileAvatar(
    photoUrl: String,
    initials: String,
    uploadEnabled: Boolean,
    uploading: Boolean,
    onUpload: () -> Unit,
) {
    val c = AuntieTheme.colors
    val clickable = uploadEnabled && !uploading
    Box(
        modifier = Modifier
            .size(88.dp)
            .let { if (clickable) it.clickable(onClick = onUpload) else it },
        contentAlignment = Alignment.Center,
    ) {
        AuntieAvatar(
            imageUrl = photoUrl.takeIf { it.isNotBlank() },
            initials = initials.takeIf { it.isNotBlank() },
            glyph = if (initials.isBlank()) Lucide.User else null,
            size = 88.dp,
        )
        // Camera badge: the same tap target as the avatar above it (both call
        // onUpload); its label always matches what tapping it actually does.
        Box(
            modifier = Modifier
                .align(Alignment.BottomEnd)
                .size(28.dp)
                .clip(RoundedCornerShape(999.dp))
                .background(c.surface2),
            contentAlignment = Alignment.Center,
        ) {
            Icon(
                imageVector = Lucide.Camera,
                contentDescription = when {
                    !uploadEnabled -> "Profile photo upload disabled"
                    uploading -> "Uploading profile photo"
                    else -> "Upload profile photo"
                },
                tint = c.textFaint,
                modifier = Modifier.size(14.dp),
            )
        }
    }
}

private class FirestoreClientSettingsDataSource(
    private val client: FirestoreClient,
) : com.tribetails.auntieos.web.data.AuntieDataSource {
    override fun invoicesStream() = client.invoicesStream()
    override fun kinfolkStream()  = client.kinfolkStream()
    override fun sessionsStream() = client.sessionsStream()
    override fun paymentsStream() = client.paymentsStream()
    override suspend fun recordPayment(payment: com.tribetails.auntieos.web.data.Payment) = client.recordPayment(payment)
    override fun businessSettingsStream() = client.businessSettingsStream()
    override suspend fun saveBusinessSettings(settings: BusinessSettings) = client.saveBusinessSettings(settings)
    override suspend fun approveBooking(bookingId: String, visitId: String?) = client.approveBooking(bookingId, visitId)
    override suspend fun approveBookingOverriding(bookingId: String, visitId: String?, override: com.tribetails.auntieos.web.data.ScheduleOverride) =
        client.approveBooking(bookingId, visitId, override)
    override suspend fun rejectBooking(bookingId: String, visitId: String?)  = client.rejectBooking(bookingId, visitId)
    override suspend fun cancelBooking(bookingId: String, visitId: String?)  = client.cancelBooking(bookingId, visitId)
    override suspend fun cancelBookingNotice(bookingId: String, visitId: String?) = client.cancelBookingNotice(bookingId, visitId)
    override suspend fun createBooking(booking: com.tribetails.auntieos.web.data.KinCareSession) =
        client.createBookingRequest(booking)
    override fun mediaStream(entityId: String, entityType: String) = client.mediaStream(entityId, entityType)
    override suspend fun uploadMedia(entityId: String, entityType: String, bytes: ByteArray, mimeType: String) =
        client.uploadMedia(entityId, entityType, bytes, mimeType)
    override suspend fun deleteMedia(mediaId: String, entityId: String) = client.deleteMedia(mediaId, entityId)

    override fun reportForSessionStream(sessionId: String) = client.reportForSessionStream(sessionId)
    override suspend fun saveReport(loaded: com.tribetails.auntieos.web.data.KinCareReport, edited: com.tribetails.auntieos.web.data.KinCareReport) = client.saveReport(loaded, edited)
    override suspend fun sendReport(report: com.tribetails.auntieos.web.data.KinCareReport, session: com.tribetails.auntieos.web.data.KinCareSession, trainsVoices: List<String>?) = client.sendReport(report, session, trainsVoices)
    override suspend fun previewHouseholdNotice(familyId: String, key: String, sessionId: String?) = client.previewHouseholdNotice(familyId, key, sessionId)
    override fun trainingDocsStream() = client.trainingDocsStream()
    override fun vetClinicsStream() = client.vetClinicsStream()
    override suspend fun createVetClinic(clinic: com.tribetails.auntieos.web.data.VetClinic) = client.createVetClinic(clinic)
    override suspend fun updateVetClinic(loaded: com.tribetails.auntieos.web.data.VetClinic, edited: com.tribetails.auntieos.web.data.VetClinic): WriteResult<Unit> =
        client.updateVetClinic(loaded, edited).let { r -> if (r is WriteResult.Err) WriteResult.Err(r.message) else WriteResult.Ok(Unit) }
    override suspend fun archiveVetClinic(id: String, archived: Boolean) = client.archiveVetClinic(id, archived)
    override suspend fun logActivity(entry: com.tribetails.auntieos.web.data.ActivityLogEntry) = client.logActivity(entry)
    override fun bookingNotesStream(kinfolkId: String, bookingId: String) =
        client.bookingNotesStream(kinfolkId, bookingId, internal = false)
    override fun bookingInternalNotesStream(kinfolkId: String, bookingId: String) =
        client.bookingNotesStream(kinfolkId, bookingId, internal = true)
    override suspend fun addBookingNote(kinfolkId: String, bookingId: String, body: String) =
        client.addBookingNote(kinfolkId, bookingId, body, internal = false)
    override suspend fun addInternalBookingNote(kinfolkId: String, bookingId: String, body: String) =
        client.addBookingNote(kinfolkId, bookingId, body, internal = true)
    override fun kinTaleCommentsStream(taleId: String, kinfolkId: String) =
        client.kinTaleCommentsStream(taleId, kinfolkId)
    override suspend fun addKinTaleComment(taleId: String, kinfolkId: String, body: String, parentCommentId: String?, trainsVoices: List<String>?) =
        client.addKinTaleComment(taleId, kinfolkId, body, parentCommentId, trainsVoices)
}
