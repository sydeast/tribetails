package com.tribetails.auntieos.data.model

import androidx.annotation.Keep

import com.google.firebase.firestore.DocumentId
import com.google.firebase.firestore.GeoPoint

/**
 * Finalised GPS summary baked onto `kin_care_sessions/{sid}` when DEPARTED
 * fires. Mirrors the AuntieOS web shape so MyTribe + the future Departed-email
 * flow can render replay without re-reading the breadcrumb subcollection.
 * Down-sampled to ≤1000 points so the doc stays well under Firestore's 1MB
 * limit even for multi-hour overnights.
 */
@Keep
data class GpsSummary(
    var distanceMeters: Double = 0.0,
    var durationSeconds: Long = 0L,
    var startLat: Double = 0.0,
    var startLng: Double = 0.0,
    var endLat: Double = 0.0,
    var endLng: Double = 0.0,
    var route: List<GpsPoint> = emptyList(),
    var computedAt: String = "",
)

@Keep
data class GpsPoint(
    var lat: Double = 0.0,
    var lng: Double = 0.0,
    /** Epoch millis. 0 if unknown. */
    var t: Long = 0L,
)

// Location tracking models for kin care visits
@Keep
data class LocationPoint(
    val latitude: Double = 0.0,
    val longitude: Double = 0.0,
    val altitude: Double = 0.0,
    val accuracy: Float = 0.0f,
    val timestamp: Long = System.currentTimeMillis(),
    val speed: Float = 0.0f, // m/s
    val bearing: Float = 0.0f // degrees
) {
    fun toGeoPoint(): GeoPoint = GeoPoint(latitude, longitude)

    fun distanceTo(other: LocationPoint): Double {
        val earthRadius = 6371000.0 // meters
        val dLat = Math.toRadians(other.latitude - latitude)
        val dLon = Math.toRadians(other.longitude - longitude)
        val lat1 = Math.toRadians(latitude)
        val lat2 = Math.toRadians(other.latitude)

        val a = kotlin.math.sin(dLat / 2) * kotlin.math.sin(dLat / 2) +
                kotlin.math.sin(dLon / 2) * kotlin.math.sin(dLon / 2) * kotlin.math.cos(lat1) * kotlin.math.cos(lat2)
        val c = 2 * kotlin.math.atan2(kotlin.math.sqrt(a), kotlin.math.sqrt(1 - a))

        return earthRadius * c
    }
}

@Keep
data class VisitRoute(
    @DocumentId val id: String = "",
    var kinCareSessionId: String = "",
    var kinfolkId: String = "",
    var kinIds: List<String> = emptyList(),
    var startTime: String = "",
    var endTime: String = "",
    var totalDistance: Double = 0.0, // meters
    var totalDuration: Long = 0L, // milliseconds
    var averageSpeed: Double = 0.0, // m/s
    var maxSpeed: Double = 0.0, // m/s
    var visitVerified: Boolean = false,
    var arrivalTime: String = "",
    var departureTime: String = "",
    var homeLocation: LocationPoint? = null,
    var notes: String = "",
    var createdAt: String = "",
    var updatedAt: String = ""
)

@Keep
data class LocationCheckpoint(
    @DocumentId val id: String = "",
    var routeId: String = "",
    var location: LocationPoint = LocationPoint(),
    var checkpointType: CheckpointType = CheckpointType.WAYPOINT,
    var description: String = "",
    var photoUrl: String = "",
    var timestamp: String = "",
    var notes: String = ""
)

enum class CheckpointType {
    START,      // Visit start location
    ARRIVAL,    // Arrived at client's home
    WAYPOINT,   // Point during walk/visit
    PHOTO_STOP, // Location where photo was taken
    DEPARTURE,  // Left client's home
    END         // Visit end location
}

@Keep
data class VisitLocationSummary(
    val visitDuration: Long = 0L, // milliseconds at client location
    val walkDistance: Double = 0.0, // meters walked with pets
    val walkDuration: Long = 0L, // milliseconds walking
    val averageWalkingSpeed: Double = 0.0, // m/s
    val homeArrivalVerified: Boolean = false,
    val homeDepartureVerified: Boolean = false,
    val visitedLocations: List<String> = emptyList(), // Notable locations visited
    val photoLocations: Int = 0 // Number of photos taken during visit
)

// Enhanced KinCareSession with location tracking.
//
// The singular `kinId` this used to carry is GONE. It modelled a session
// belonging to ONE Kin, which is the exact thing operator ruling R1 forbids: a
// KinCare session covers every Kin in the household. It was also never read
// anywhere in the app (declared here, referenced nowhere), so it was a wrong
// model with no users. The plural roster lives on `KinCareSession.kinIds` /
// `kinNames`, which is what every reader actually uses.
@Keep
data class KinCareSessionWithLocation(
    @DocumentId val id: String = "",
    var kinfolkId: String = "",
    var startTime: String = "",
    var endTime: String = "",
    var serviceType: String = "",
    var notes: String = "",
    var status: String = "scheduled", // scheduled, active, completed, cancelled
    var routeId: String = "", // Reference to VisitRoute
    var locationSummary: VisitLocationSummary = VisitLocationSummary(),
    // Removed: isLocationTrackingEnabled (now controlled by BusinessSettings)
    var createdAt: String = "",
    var updatedAt: String = ""
)

// Business/Operational settings - only service provider can control.
//
// UNIFIED settings model (2026-06-05 unification, see
// docs/2026-06-05-settings-unification-design.md). This is the ONE canonical
// settings doc `business_settings/business_settings`. It absorbs the former
// `admin_settings/admin_settings` doc (booking config + timeBlocks + business
// profile) so web + android share a single union. Field names below are the
// Firestore wire names.
//
// SAVES GO THROUGH AuntieRepository.updateBusinessSettingsFields, which writes
// only the fields that CHANGED against the copy the screen loaded (the map is
// built by BusinessSettingsDiff.kt). It used to be a whole-object
// SetOptions.merge write, described here as "so no sibling field is ever
// clobbered" - true of deletion and false of everything else, since every field
// below sat inside the written map and went back at whatever the phone had read.
// A field added below must be added to BUSINESS_SETTINGS_DIFF_FIELDS or it will
// silently stop saving; the drift guard in BusinessSettingsDiffTest fails if it
// is not.
@Keep
data class BusinessSettings(
    @DocumentId val id: String = "business_settings", // Single document
    // --- Business profile (migrated from admin_settings) ---
    var businessName: String = "",
    var businessEmail: String = "",
    var businessPhone: String = "",
    var businessAddress: String = "",
    // #1410: the operator's privacy policy link, blank until one is set. Blank
    // or a plain https URL within PRIVACY_POLICY_URL_MAX_LENGTH
    // (PrivacyPolicyUrl.kt); firestore.rules refuses anything else.
    var privacyPolicyUrl: String = "",
    // Blank means "never set" (#1109). Readers resolve it through
    // [resolveBusinessTimeZone], the same America/Chicago the server uses, and the
    // Booking rules panel flags it as something to fix.
    var timeZone: String = "",
    var serviceRates: Map<String, String> = emptyMap(),
    // name -> minutes as a string. SPARSE: only the types whose length the
    // operator stated outright in Settings. Everything else falls back to the
    // duration parsed out of the name (see ServiceTypeSort.kt), which is where
    // every type's length came from before this field existed.
    var serviceDurations: Map<String, String> = emptyMap(),
    // ISSUE #1092: the KinCare types kinfolk book at a START TIME instead of in
    // a time block (an overnight can begin at 21:00 or 07:00), keyed by the
    // same name. Only `true` means flagged: the server honours exactly `true`,
    // the editor seeds a row from `== true`, and the diff writes true entries
    // only, so a stray `false` decoded here never goes back out.
    var serviceStartTimeBooking: Map<String, Boolean> = emptyMap(),
    var businessHours: Map<String, String> = emptyMap(), // day -> "HH:MM-HH:MM" or ""
    // #1978: day -> the hours a Closed day had when it was last open. READ ONLY:
    // the `saveBusinessSettings` callable writes it when a save closes a day and
    // drops the entry when a save opens one, and refuses a client that sends it
    // (BUSINESS_SETTINGS_SERVER_OWNED). The hours editors read it to fill a
    // reopened day's two times; see ui/admin/BusinessHoursHelpers.kt.
    var closedDayHours: Map<String, String> = emptyMap(),
    // --- GPS / tracking ---
    var enableGPSTrackingForAllVisits: Boolean = true, // Master GPS tracking switch
    var enablePhotoLocationTagging: Boolean = true,
    // #1620: absent means OFF, the server's reading (`=== true` in
    // functions/src/lib/arrivalVerification.ts). A default of true showed the
    // switch on while Complete went through.
    var requireArrivalDepartureVerification: Boolean = false,
    // #2123: "KinTale required". ABSENT MEANS OFF (operator ruling
    // 2026-11-13, "Start it off"), the server's reading (`=== true` in
    // functions/src/lib/kinTaleRequirement.ts). When on, a visit completed
    // with no KinTale sent becomes a "Send the KinTale" task on Auntie Time
    // until it is sent. It never blocks completion.
    var kinTaleRequired: Boolean = false,
    // #1966: Settings > Invoices > Payment terms, the terms every new invoice
    // starts on, as the wire code. Absent reads as due on receipt; read it
    // through `paymentTermsSettingOf` (domain/InvoiceTerms.kt), which also reads
    // any value that is not one of the options as due on receipt, as the server does.
    var invoicePaymentTerms: String = "due_on_receipt",
    // ISSUE #582: how close to the household counts as arrived, in metres. The
    // threshold under the switch above, not a second switch — there is no "off"
    // value here, that is what the switch is for. 150 m matches
    // ARRIVAL_RADIUS_DEFAULT_METERS on the server, which is what a settings
    // document with no key falls back to; the two must stay in step or a save
    // from this phone silently changes the rule for every surface.
    var arrivalRadiusMeters: Int = 150,
    var autoStartTrackingOnVisitStart: Boolean = true,
    var trackingAccuracy: TrackingAccuracy = TrackingAccuracy.HIGH,
    var saveRoutesForDays: Int = 90, // Legal/liability retention
    var allowClientLocationSharing: Boolean = true, // Whether clients can see any location data
    // "On My Way" defaults - surfaced as a dropdown on the visit card
    var defaultEtaMinutes: Int = 15,
    var etaMinuteOptions: List<Int> = listOf(5, 10, 15, 20, 30, 45, 60),
    // KinTale draft retention. Unsent drafts older than this are deleted nightly by
    // `purgeOldDrafts` (mytribe/functions), dated from `updatedAt`. #519 built that job;
    // before it, this comment described an auto-purge that did not exist.
    var draftRetentionDays: Int = 30,
    var draftRetentionOptions: List<Int> = listOf(30, 60, 90),
    // Time Off - observed US federal holidays + custom company holidays.
    // observedUsHolidays: list of US_HOLIDAY ids (see UsHolidays). companyHolidays:
    // freeform "YYYY-MM-DD|Name" entries.
    var observedUsHolidays: List<String> = emptyList(),
    var companyHolidays: List<String> = emptyList(),
    // specialHours (15.5): modified operating hours for a specific date (short day,
    // late open), freeform "YYYY-MM-DD|hours". Distinct from a full closure above.
    // Parity with web BusinessSettings.specialHours.
    var specialHours: List<String> = emptyList(),
    // observeUsHolidays: android scheduling toggle (distinct from the
    // observedUsHolidays list above). Migrated from admin_settings.
    var observeUsHolidays: Boolean = false,
    // --- Booking / scheduling config (migrated from admin_settings) ---
    // defaultBookingMode is a wire String ("SPECIFIC_TIME"|"TIME_BLOCK") matching
    // the BookingMode enum names; use [defaultBookingModeEnum] for the typed value.
    var defaultBookingMode: String = "SPECIFIC_TIME",
    var defaultCalendarView: String = "MONTH",
    var allowTimeBlockBooking: Boolean = true,
    var allowSpecificTimeBooking: Boolean = true,
    var enableConflictDetection: Boolean = true,
    // ISSUE #519 flipped this from `false`. `kincareReminderCron` has always
    // enqueued the 24-hour `kincare.upcoming.reminder` for every confirmed
    // booking, unconditionally, so `false` never described what the product
    // did. The cron reads the field now (mytribe/functions/src/lib/
    // autoReminder.ts) and treats an absent key as ON, which is what this
    // default now says out loud.
    var enableAutoReminder24h: Boolean = true,
    var defaultTimeBlockDurationHours: Int = 4, // Default 4-hour blocks
    var travelBufferMinutes: Int = 30,
    // timeBlocks: booking time-block definitions. Element key `active` matches prod
    // (Firestore strips the `is` prefix so TimeBlockDefinition.isActive -> "active").
    // #2222: no stored blocks reads as no blocks, as the server reads it
    // (`resolveBookingPolicy` serves Exact times). A Midday block shown here was
    // never stored, so picking Time Blocks was refused with a block on screen.
    var timeBlocks: List<TimeBlockDefinition> = emptyList(),
    // Google Calendar sync id (front-facing setup). The admin enters the shared
    // calendar id here; the syncGoogleCalendarBusyEvents Cloud Function reads this
    // doc field first and only falls back to the GOOGLE_CALENDAR_ID secret when it
    // is empty. Auth stays a pinned service account the admin shares the calendar
    // with (no OAuth, no token storage). Parity with web BusinessSettings.calendarSyncId.
    var calendarSyncId: String = "",
    // --- Booking behavior (#9, 2026-06-08) ---
    // Real persisted toggles (admin-writable; no callable). Parity with web.
    // autoConfirmRepeatKinfolk is consumed server-side by requestBooking (a repeat
    // kinfolk's request is confirmed immediately). snapRescheduleTo15Min snaps the
    // schedule drag to quarter-hours. Both default false (behavior unchanged).
    var autoConfirmRepeatKinfolk: Boolean = false,
    var snapRescheduleTo15Min: Boolean = false,
    // --- Notification schedule ---
    // householdNotificationsLive is the pre-launch send gate (PR #943): nothing
    // reaches a household while it is false, and the server opens it only on the
    // literal boolean true. It shipped with no control on any client, so opening
    // the product meant editing Firestore by hand; NotificationSchedulePanel is
    // its first switch here.
    //
    // The two hours are when the daily jobs run, on the business's own clock.
    // NULLABLE, and null is the answer rather than a value gone missing: operator
    // ruling 2026-09-22 is that no job runs until it is switched on from this UI
    // and the cadence is decided then, so there is no default hour to fall back
    // to. A sentinel like -1 would be a second spelling of the same answer and
    // the two would drift. Firestore's mapper narrows a stored Long to Int for a
    // nullable Int and a missing key leaves the default, so neither needs a
    // decode branch. See mytribe/functions/src/lib/notificationSchedule.ts.
    var householdNotificationsLive: Boolean = false,
    var householdNotificationHour: Int? = null,
    var scheduleDigestHour: Int? = null,
    // --- Branding (17.2) ---
    // Operator-editable brand identity, persisted on this same business_settings doc
    // via the existing merge write (rule: write if isAuntie()); no backend. Each is
    // blank-safe: an empty value keeps the shipped default so the app reads identical
    // until customized. Wire names match web BusinessSettings byte-for-byte. Resolved
    // for display by the pure helpers in ui/branding/Branding.kt.
    var logoUrl: String = "",        // nav/home brand mark image (Cloudinary URL); blank -> PawPrint glyph
    // ISO instant of the last time an operator CLEARED logoUrl, or "" when one is
    // set or was never set. `logoUrl == ""` alone cannot tell "I removed this"
    // from "never configured", and those want different words on screen. Written
    // here by saveBranding and server-side by the `confirmBrandAssetUpload`
    // callable the React admin uses; both mean the same thing, and the web
    // Settings screen renders both through `logoStateLabel`.
    var logoRemovedAt: String = "",
    var brandWordmark: String = "",  // app name; blank -> "AuntieOS"
    var brandTagline: String = "",   // tagline; blank -> "Tribe Tails Care"
    var homeGreeting: String = "",   // Home heading salutation; blank -> time-aware greetingForHour()
    var homeAccentTail: String = "", // Home heading accent word; blank -> "Auntie."
    // --- Payment options (A8 Payments, switches since #409, Android editor #1177) ---
    // Operator-entered handles for the peer-to-peer apps clients pay through; rendered
    // in the invoice "How to pay" section and on the invoice PDF. Whether a method is
    // OFFERED is its switch in [paymentOptions], not whether its handle is blank.
    var venmoHandle: String = "",
    var paypalHandle: String = "",
    var cashappHandle: String = "",
    // Method id -> `{ enabled, instructions }`, SPARSE (an absent entry resolves to
    // the method's default). Held raw (Class A, same posture as [mytribePortal]) so a
    // malformed entry the web or the console wrote can never fail the whole settings
    // read, and so a save carries forward any key this client does not model. Read
    // through [decodePaymentOptions] / [paymentDraftOf], write through
    // [withPaymentDraft] (PaymentMethods.kt).
    var paymentOptions: Any? = null,
    // --- Weather area (W16/W17) ---
    // Service-AREA place name (city / metro / ZIP) the Home weather widgets forecast for.
    // NOT the street address: operator picks coverage area (e.g. "Austin, TX"). Blank ->
    // widgets show a fail-loud "set your weather area" prompt. Parity with web.
    var weatherLocation: String = "",
    // --- Tag vocabularies (2026-07-19 Tags port) ---
    // The two operator-managed vocabularies: householdTags label `kinfolk` docs,
    // petTags label `kin` docs. Each is an array of
    // `{ name, color: { token, css }, icon }` maps on the wire, authored in the
    // React admin's Tags panel. Held raw (Class A pattern) so a legacy doc that
    // omits them, a stored null, or a single half-written row can never take
    // down the whole settings read the way a typed `List<TagDef>` setter would.
    // Read through [householdTagDefs] / [petTagDefs], which port React's
    // decodeTagDefs drop rules; write through [withHouseholdTagDefs] /
    // [withPetTagDefs] so the color `css` string round-trips unchanged.
    var householdTags: Any? = null,
    var petTags: Any? = null,
    // --- MyTribe portal (issue #397 M10: Home layout only) ---
    // The shared kinfolk-portal config wire object. Held raw (Class A, same
    // posture as [householdTags]/[petTags] above): this client models only the
    // `home.sections` sub-field it edits ([homeSections]/[withHomeSections] in
    // Models.kt), never `logoUrl`/`themeId`/`banner`/`chat`, which have no
    // editor here. Holding the whole thing raw is what lets a save patch just
    // `home.sections` without needing to know, or disturb, those sibling keys.
    var mytribePortal: Any? = null,
    var updatedAt: String = "",
    var updatedBy: String = "" // Admin user who made the change
) {
    /** Typed view of the [defaultBookingMode] wire string. Unknown strings fall back to SPECIFIC_TIME. */
    val defaultBookingModeEnum: BookingMode
        get() = runCatching { BookingMode.valueOf(defaultBookingMode) }.getOrDefault(BookingMode.SPECIFIC_TIME)

    /** The household tag vocabulary, malformed rows dropped. Never throws. */
    fun householdTagDefs(): List<TagDef> = decodeTagDefs(householdTags)

    /** The pet tag vocabulary, malformed rows dropped. Never throws. */
    fun petTagDefs(): List<TagDef> = decodeTagDefs(petTags)

    /**
     * The kinfolk portal Home layout, malformed/missing rows dropped. Never throws.
     * #1987: a stored layout equal to the default reads as the default (the
     * empty list), so it shows as "Default layout" and is not a change to save.
     */
    fun homeSections(): List<PortalHomeSection> = normalizeHomeSections(decodeHomeSections(mytribePortal))
}

/** Copy [BusinessSettings] replacing the household tag vocabulary. */
fun BusinessSettings.withHouseholdTagDefs(defs: List<TagDef>): BusinessSettings =
    this.copy(householdTags = encodeTagDefs(defs))

/** Copy [BusinessSettings] replacing the pet tag vocabulary. */
fun BusinessSettings.withPetTagDefs(defs: List<TagDef>): BusinessSettings =
    this.copy(petTags = encodeTagDefs(defs))

/**
 * Copy [BusinessSettings] replacing the Home layout, leaving every other
 * `mytribePortal` key (`logoUrl`, `themeId`, `banner`, `chat`) exactly as this
 * copy already held it. See [encodeHomeSections] for why this is a patch, not
 * a rebuild.
 */
fun BusinessSettings.withHomeSections(sections: List<PortalHomeSection>): BusinessSettings =
    this.copy(mytribePortal = encodeHomeSections(mytribePortal, sections))

/**
 * Copy [BusinessSettings] onto the ONE Time Blocks | Exact times mode (#1863)
 * from a typed [BookingMode]: `defaultBookingMode` and both allow switches in
 * step, the only shape `saveBusinessSettings` accepts.
 */
fun BusinessSettings.withBookingMode(mode: BookingMode): BusinessSettings =
    this.copy(
        defaultBookingMode = mode.name,
        allowTimeBlockBooking = mode == BookingMode.TIME_BLOCK,
        allowSpecificTimeBooking = mode == BookingMode.SPECIFIC_TIME,
    )

enum class TrackingAccuracy {
    LOW,    // Battery-friendly, less precise
    MEDIUM, // Balanced
    HIGH    // Most precise for liability protection
}

// Location sharing preferences for kinfolk - VIEWING ONLY, not tracking control
@Keep
data class LocationSharingPreferences(
    @DocumentId val id: String = "",
    var kinfolkId: String = "",
    // Removed: enableRouteTracking, enableLiveTracking (now business decisions)
    var shareDetailedRoute: Boolean = true,
    var sharePhotoLocations: Boolean = true,
    var shareArrivalDepartureTimes: Boolean = true,
    var notifyOnArrival: Boolean = true,
    var notifyOnDeparture: Boolean = true,
    var updatedAt: String = ""
)
/**
 * Operator ruling 2026-08-11: the business runs on America/Chicago. The zone a
 * missing or unreadable `business_settings.timeZone` means, matching
 * `FALLBACK_BUSINESS_TIME_ZONE` on the server and `DEFAULT_BUSINESS_TIME_ZONE`
 * on the admin web (#1109). Change all of them together or none.
 */
const val DEFAULT_BUSINESS_TIME_ZONE = "America/Chicago"
/** The zone the server reads times in: [stored] when this device can read it, else the default. */
fun resolveBusinessTimeZone(stored: String?): String {
    val trimmed = stored?.trim().orEmpty()
    return if (trimmed.isNotEmpty() && runCatching { java.time.ZoneId.of(trimmed) }.isSuccess) trimmed else DEFAULT_BUSINESS_TIME_ZONE
}
/**
 * [resolveBusinessTimeZone] as a [java.time.ZoneId]. The ONE place the app turns a stored
 * `business_settings.timeZone` into a zone, so every read of a bare wall-clock visit time
 * (the closed-day guard, the busy-import guard, the incoming-night screens) agrees on it.
 */
fun businessZone(stored: String?): java.time.ZoneId = java.time.ZoneId.of(resolveBusinessTimeZone(stored))
