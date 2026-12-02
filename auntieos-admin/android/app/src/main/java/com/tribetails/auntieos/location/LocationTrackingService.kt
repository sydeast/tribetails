package com.tribetails.auntieos.location

import android.Manifest
import android.app.*
import android.content.Context
import android.content.Intent
import android.content.pm.PackageManager
import android.location.Location
import android.os.*
import androidx.core.app.ActivityCompat
import androidx.core.app.NotificationCompat
import com.google.android.gms.location.*
import com.tribetails.auntieos.AuntieOSApp
import com.tribetails.auntieos.R
import com.tribetails.auntieos.config.MapboxConfig
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.data.repository.AuntieRepository
import com.tribetails.auntieos.data.repository.KinCareRepository
import com.tribetails.auntieos.util.AuntieLog
import kotlinx.coroutines.*
import kotlinx.coroutines.flow.MutableStateFlow
import kotlinx.coroutines.flow.StateFlow
import kotlinx.coroutines.flow.asStateFlow

class LocationTrackingService : Service() {

    companion object {
        const val ACTION_START_TRACKING = "START_TRACKING"
        const val ACTION_STOP_TRACKING = "STOP_TRACKING"
        const val ACTION_PAUSE_TRACKING = "PAUSE_TRACKING"
        const val ACTION_RESUME_TRACKING = "RESUME_TRACKING"
        /**
         * #2338: start again on a visit whose departure was undone, carrying
         * on its saved route ([UndoneDepartureTracking]).
         */
        const val ACTION_RESUME_ROUTE = "RESUME_ROUTE"

        const val EXTRA_SESSION_ID = "session_id"
        const val EXTRA_KINFOLK_ID = "kinfolk_id"
        const val EXTRA_HOME_LOCATION = "home_location"
        /** #2338: the `visit_routes` id the resumed route keeps. */
        const val EXTRA_ROUTE_ID = "route_id"

        private const val NOTIFICATION_ID = 2001
        private const val CHANNEL_ID = "location_tracking_channel"

        private val _currentRoute = MutableStateFlow<VisitRoute?>(null)
        val currentRoute: StateFlow<VisitRoute?> = _currentRoute.asStateFlow()

        private val _isTracking = MutableStateFlow(false)
        val isTracking: StateFlow<Boolean> = _isTracking.asStateFlow()
    }

    private lateinit var fusedLocationClient: FusedLocationProviderClient
    private lateinit var locationCallback: LocationCallback
    private lateinit var repository: AuntieRepository

    // W4-3: the visit's own lifecycle and GPS summary are KinCare domain; the
    // visit_routes and location_checkpoints writes this service also makes are
    // not, and stay on [repository] until the Location carve.
    private lateinit var kinCareRepository: KinCareRepository

    private var currentSessionId: String? = null
    // #2388: watches the visit so a Departed from another device stops this one.
    private var visitEndWatch: Job? = null
    // #2475: saves the last point again while the phone stays still.
    private var stillPingJob: Job? = null
    // #2388: set once the route is saved, so a second stop (this phone's own
    // Departed after another device's) does not save it again.
    private var stopped = false
    private var currentKinfolkId: String? = null
    private var homeLocation: LocationPoint? = null

    private val routePoints = mutableListOf<LocationPoint>()
    private var isCurrentlyTracking = false
    private var trackingStartTime = 0L
    private var businessSettings: BusinessSettings? = null

    private val serviceScope = CoroutineScope(SupervisorJob() + Dispatchers.IO)

    private val binder = LocationTrackingBinder()

    inner class LocationTrackingBinder : Binder() {
        fun getService(): LocationTrackingService = this@LocationTrackingService
    }

    override fun onCreate() {
        super.onCreate()
        AuntieLog.d("LocationTrackingService onCreate")
        fusedLocationClient = LocationServices.getFusedLocationProviderClient(this)
        repository = AuntieOSApp.instance.repository
        kinCareRepository = AuntieOSApp.instance.kinCareRepository

        createNotificationChannel()
        setupLocationCallback()
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        AuntieLog.d("LocationTrackingService onStartCommand: ${intent?.action}")
        when (intent?.action) {
            ACTION_START_TRACKING -> {
                val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: return START_NOT_STICKY
                val kinfolkId = intent.getStringExtra(EXTRA_KINFOLK_ID) ?: return START_NOT_STICKY
                // AGP 9 deprecation: legacy getParcelableExtra(String) replaced
                // with type-safe getParcelableExtra(String, Class) on API 33+.
                val homeLocationData = if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
                    intent.getParcelableExtra(EXTRA_HOME_LOCATION, Bundle::class.java)
                } else {
                    @Suppress("DEPRECATION")
                    intent.getParcelableExtra<Bundle>(EXTRA_HOME_LOCATION)
                }

                startTracking(sessionId, kinfolkId, homeLocationData?.let {
                    LocationPoint(
                        latitude = it.getDouble("lat"),
                        longitude = it.getDouble("lng")
                    )
                })
            }
            ACTION_RESUME_ROUTE -> {
                val sessionId = intent.getStringExtra(EXTRA_SESSION_ID) ?: return START_NOT_STICKY
                val kinfolkId = intent.getStringExtra(EXTRA_KINFOLK_ID).orEmpty()
                resumeRoute(sessionId, kinfolkId, intent.getStringExtra(EXTRA_ROUTE_ID).orEmpty())
            }
            ACTION_STOP_TRACKING -> stopTracking()
            ACTION_PAUSE_TRACKING -> pauseTracking()
            ACTION_RESUME_TRACKING -> resumeTracking()
        }

        return START_STICKY
    }

    override fun onBind(intent: Intent?): IBinder = binder

    private fun createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            val channel = NotificationChannel(
                CHANNEL_ID,
                "Location Tracking",
                NotificationManager.IMPORTANCE_LOW
            ).apply {
                description = "Tracks your location during kin care visits"
                setShowBadge(false)
            }

            val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
            manager.createNotificationChannel(channel)
        }
    }

    private fun setupLocationCallback() {
        locationCallback = object : LocationCallback() {
            override fun onLocationResult(locationResult: LocationResult) {
                super.onLocationResult(locationResult)

                if (!isCurrentlyTracking) return

                locationResult.lastLocation?.let { location ->
                    addLocationPoint(location)
                }
            }
        }
    }

    private fun startTracking(sessionId: String, kinfolkId: String, homeLocation: LocationPoint?) {
        AuntieLog.i("Starting location tracking session: $sessionId")
        serviceScope.launch {
            repository.getBusinessSettings().fold(
                onSuccess = { settings ->
                    businessSettings = settings

                    if (!settings.enableGPSTrackingForAllVisits) {
                        AuntieLog.w("GPS tracking is disabled in business settings")
                        stopSelf()
                        return@launch
                    }

                    if (!hasLocationPermissions()) {
                        AuntieLog.e("Location permissions missing for tracking")
                        stopSelf()
                        return@launch
                    }

                    currentSessionId = sessionId
                    currentKinfolkId = kinfolkId
                    this@LocationTrackingService.homeLocation = homeLocation

                    isCurrentlyTracking = true
                    stopped = false
                    trackingStartTime = System.currentTimeMillis()
                    routePoints.clear()

                    _isTracking.value = true
                    watchForVisitEnd(sessionId)

                    startForeground(NOTIFICATION_ID, createTrackingNotification())
                    startLocationUpdates()

                    val shell = VisitRoute(
                        kinCareSessionId = sessionId,
                        kinfolkId = kinfolkId,
                        startTime = getCurrentTimestamp(),
                        homeLocation = homeLocation
                    )
                    // Persist the route shell FIRST so the assigned id is available to
                    // every subsequent ARRIVAL/DEPARTURE checkpoint. Without this,
                    // checkpoints save with routeId="" and RouteViewerScreen returns
                    // zero results when querying whereEqualTo("routeId", id).
                    val savedId = repository.saveVisitRoute(shell).getOrElse { e ->
                        AuntieLog.e("Failed to persist route shell at startTracking - checkpoints may be orphaned", e)
                        ""
                    }
                    _currentRoute.value = shell.copy(id = savedId)
                },
                onFailure = { e ->
                    AuntieLog.e("Failed to get business settings for tracking", e)
                    stopSelf()
                }
            )
        }
    }

    /**
     * #2338: the visit's departure was undone and this phone was its tracker.
     * Unlike [startTracking], the route's first part is kept: the points are
     * read back from the breadcrumbs this service wrote, and the saved
     * `visit_routes` document is carried on, so the next Departed saves one
     * route and one `gpsSummary` for the whole visit.
     */
    private fun resumeRoute(sessionId: String, kinfolkId: String, routeId: String) {
        AuntieLog.i("Resuming location tracking after Undo departed: $sessionId")
        // Inside the five seconds the platform allows a foreground service, and
        // before any stopSelf: a service started with startForegroundService
        // that stops without it is a crash. Android 14 refuses a location
        // foreground service without the permission, so the refusal is caught.
        val foreground = runCatching { startForeground(NOTIFICATION_ID, createTrackingNotification()) }
        if (foreground.isFailure || !hasLocationPermissions()) {
            AuntieLog.w("Not resuming tracking on $sessionId: no location permission")
            if (!isCurrentlyTracking && !_isTracking.value) {
                if (foreground.isSuccess) stopForeground(Service.STOP_FOREGROUND_REMOVE)
                stopSelf()
            }
            return
        }
        // Already tracking: this visit (nothing to resume) or the next one the
        // Auntie clocked into inside the undo window, whose route a resume would
        // wipe. Either way the running route is left exactly as it is.
        if (isCurrentlyTracking || _isTracking.value) {
            AuntieLog.w("Not resuming tracking on $sessionId: already tracking $currentSessionId")
            return
        }
        serviceScope.launch {
            val settings = repository.getBusinessSettings().getOrNull()
            if (settings == null || !settings.enableGPSTrackingForAllVisits) {
                AuntieLog.w("Not resuming tracking on $sessionId: GPS tracking is off in settings")
                stopForeground(Service.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return@launch
            }
            businessSettings = settings
            // Without the first part the next Departed would save a summary of
            // the second part only (#2338), so an unreadable route is not resumed.
            val earlier = kinCareRepository.getBreadcrumbs(sessionId).getOrElse { e ->
                AuntieLog.e("Not resuming tracking on $sessionId: its breadcrumbs could not be read", e)
                stopForeground(Service.STOP_FOREGROUND_REMOVE)
                stopSelf()
                return@launch
            }
            val saved = if (routeId.isNotBlank()) repository.getVisitRoute(routeId).getOrNull() else null
            val route = UndoneDepartureTracking.resumedRoute(saved, sessionId, kinfolkId, getCurrentTimestamp(), routeId)
            currentSessionId = sessionId
            currentKinfolkId = route.kinfolkId.ifBlank { kinfolkId }
            homeLocation = route.homeLocation
            routePoints.clear()
            routePoints.addAll(UndoneDepartureTracking.seedPoints(earlier, MapboxConfig.MAX_ROUTE_POINTS))
            isCurrentlyTracking = true
            stopped = false
            trackingStartTime = System.currentTimeMillis()
            _isTracking.value = true
            startLocationUpdates()
            watchForVisitEnd(sessionId)
            val id = if (route.id.isNotBlank()) {
                route.id
            } else {
                repository.saveVisitRoute(route).getOrElse { e ->
                    AuntieLog.e("Failed to persist route shell on resume", e)
                    ""
                }
            }
            _currentRoute.value = route.copy(id = id)
        }
    }
    /**
     * #2388: stop and save the route once the visit reads Departed, Completed
     * or Cancelled, whichever device wrote it. The phone's own Departed still
     * stops it the usual way; [stopped] keeps the second stop from saving twice.
     */
    private fun watchForVisitEnd(sessionId: String) {
        visitEndWatch?.cancel()
        visitEndWatch = serviceScope.launch {
            val watch = RemoteVisitEnd.Watch()
            kinCareRepository.observeUndoDeparted(sessionId).collect { (status, _) ->
                if (watch.onStatus(status) && currentSessionId == sessionId && !stopped) {
                    AuntieLog.i("Visit $sessionId reads $status: stopping its tracking")
                    withContext(Dispatchers.Main) { stopTracking() }
                }
            }
        }
    }

    private fun stopTracking() {
        visitEndWatch?.cancel()
        visitEndWatch = null
        if (stopped) {
            // #2388: already stopped and saved (another device ended the visit first).
            stopSelf()
            return
        }
        stopped = true
        AuntieLog.i("Stopping location tracking session: $currentSessionId")
        isCurrentlyTracking = false
        _isTracking.value = false

        stopLocationUpdates()

        serviceScope.launch {
            saveRoute()
        }

        _currentRoute.value = null
        // stopForeground(true) → STOP_FOREGROUND_REMOVE: semantically equivalent
        // (removes the foreground notification on stop). AGP 9 deprecation fix.
        stopForeground(Service.STOP_FOREGROUND_REMOVE)
        stopSelf()
    }

    private fun pauseTracking() {
        AuntieLog.d("Pausing location tracking")
        isCurrentlyTracking = false
        stopLocationUpdates()
        updateNotification("Tracking Paused")
    }

    private fun resumeTracking() {
        AuntieLog.d("Resuming location tracking")
        if (!hasLocationPermissions()) {
            AuntieLog.e("Cannot resume tracking: permissions lost")
            return
        }

        isCurrentlyTracking = true
        startLocationUpdates()
        updateNotification("Tracking Active")
    }

    private fun startLocationUpdates() {
        if (ActivityCompat.checkSelfPermission(
                this,
                Manifest.permission.ACCESS_FINE_LOCATION
            ) != PackageManager.PERMISSION_GRANTED
        ) {
            return
        }

        val priority = when (businessSettings?.trackingAccuracy) {
            TrackingAccuracy.HIGH -> Priority.PRIORITY_HIGH_ACCURACY
            TrackingAccuracy.MEDIUM -> Priority.PRIORITY_BALANCED_POWER_ACCURACY
            TrackingAccuracy.LOW -> Priority.PRIORITY_LOW_POWER
            null -> Priority.PRIORITY_HIGH_ACCURACY
        }

        val locationRequest = LocationRequest.Builder(
            priority,
            MapboxConfig.LOCATION_UPDATE_INTERVAL
        ).apply {
            setMinUpdateDistanceMeters(MapboxConfig.MIN_DISTANCE_FOR_UPDATE)
            setMinUpdateIntervalMillis(MapboxConfig.LOCATION_FASTEST_INTERVAL)
        }.build()

        AuntieLog.d("Requesting location updates with priority $priority")
        fusedLocationClient.requestLocationUpdates(
            locationRequest,
            locationCallback,
            Looper.getMainLooper()
        )
        startStillPings()
    }

    private fun stopLocationUpdates() {
        AuntieLog.d("Removing location updates")
        fusedLocationClient.removeLocationUpdates(locationCallback)
        stillPingJob?.cancel()
        stillPingJob = null
    }

    /**
     * #2475: the platform delivers no fix while the phone stays within
     * [MapboxConfig.MIN_DISTANCE_FOR_UPDATE] of the last one, so an Auntie
     * sitting with a Kin saved nothing and every other device's card dropped
     * from "live" to "last ping". While updates are on, the last saved point
     * is saved again ([stillPhonePing]) once none has been saved for
     * [MapboxConfig.STILL_PING_INTERVAL_MS]. Runs on the main thread, where the
     * location callback adds points too.
     */
    private fun startStillPings() {
        stillPingJob?.cancel()
        stillPingJob = serviceScope.launch(Dispatchers.Main) {
            while (isActive) {
                delay(MapboxConfig.STILL_PING_INTERVAL_MS)
                stillPhonePing(routePoints.lastOrNull(), System.currentTimeMillis())?.let { savePoint(it) }
            }
        }
    }

    private fun addLocationPoint(location: Location) {
        val locationPoint = LocationPoint(
            latitude = location.latitude,
            longitude = location.longitude,
            altitude = location.altitude,
            accuracy = location.accuracy,
            timestamp = location.time,
            speed = location.speed,
            bearing = location.bearing
        )

        val lastPoint = routePoints.lastOrNull()
        if (lastPoint == null || lastPoint.distanceTo(locationPoint) >= MapboxConfig.MIN_DISTANCE_FOR_UPDATE) {
            savePoint(locationPoint)
            checkLocationEvents(locationPoint)
        }
    }

    /** Saves one route point: its breadcrumb, the in-memory route and the route's stats. */
    private fun savePoint(locationPoint: LocationPoint) {
        routePoints.add(locationPoint)

        // GPS subcollection write - canonical storage per
        // [[bug-sprint-architecture-decisions]]. Routed through the app-scoped
        // BreadcrumbDispatcher which guarantees sequential drain, bounded buffer with
        // DROP_OLDEST overflow, and survival across service teardown. Drop count
        // surfaces via dispatcher.snapshotDroppedCount() for diagnostics.
        val sessionId = currentSessionId
        if (!sessionId.isNullOrBlank()) {
            AuntieOSApp.instance.breadcrumbDispatcher
                .send(sessionId, locationPoint)
        }

        if (routePoints.size > MapboxConfig.MAX_ROUTE_POINTS) {
            val filtered = routePoints.filterIndexed { index, _ -> index % 2 == 0 }
            routePoints.clear()
            routePoints.addAll(filtered)
        }

        val currentRoute = _currentRoute.value
        if (currentRoute != null) {
            val stats = computeVisitRouteStats(routePoints)
            val updatedRoute = currentRoute.copy(
                endTime         = getCurrentTimestamp(),
                totalDistance   = stats.totalDistanceMeters,
                totalDuration   = stats.totalDurationMs,
                averageSpeed    = stats.averageSpeed,
                maxSpeed        = stats.maxSpeed,
            )
            _currentRoute.value = updatedRoute
        }
    }

    private fun checkLocationEvents(currentLocation: LocationPoint) {
        val home = homeLocation ?: return
        val distanceToHome = currentLocation.distanceTo(home)

        val currentRoute = _currentRoute.value ?: return

        if (distanceToHome <= MapboxConfig.ARRIVAL_DETECTION_RADIUS && currentRoute.arrivalTime.isBlank()) {
            AuntieLog.i("Arrival detected at client home")
            val updatedRoute = currentRoute.copy(
                arrivalTime = getCurrentTimestamp(),
                visitVerified = true
            )
            _currentRoute.value = updatedRoute

            serviceScope.launch {
                saveCheckpoint(currentLocation, CheckpointType.ARRIVAL, "Arrived at the household's home")
            }
        }

        if (distanceToHome > MapboxConfig.DEPARTURE_DETECTION_RADIUS &&
            currentRoute.arrivalTime.isNotBlank() &&
            currentRoute.departureTime.isBlank()) {

            AuntieLog.i("Departure detected from client home")
            val updatedRoute = currentRoute.copy(
                departureTime = getCurrentTimestamp()
            )
            _currentRoute.value = updatedRoute

            serviceScope.launch {
                saveCheckpoint(currentLocation, CheckpointType.DEPARTURE, "Left the household's home")
            }
        }
    }

    private suspend fun saveRoute() {
        val route = _currentRoute.value ?: return
        val sessionId = currentSessionId
        AuntieLog.d("Saving final route data")

        val stats = computeVisitRouteStats(routePoints)
        val finalRoute = route.copy(
            endTime         = getCurrentTimestamp(),
            totalDistance   = stats.totalDistanceMeters,
            totalDuration   = stats.totalDurationMs,
            averageSpeed    = stats.averageSpeed,
            maxSpeed        = stats.maxSpeed,
        )

        repository.saveVisitRoute(finalRoute).fold(
            onSuccess = { routeId ->
                AuntieLog.i("Visit route saved: $routeId")
                if (!sessionId.isNullOrBlank()) {
                    kinCareRepository.patchKinCareSession(
                        sessionId,
                        mapOf("visitRouteId" to routeId)
                    ).onFailure { e ->
                        AuntieLog.e("Failed to backfill visitRouteId on session $sessionId", e)
                    }
                    // Bake the canonical GpsSummary onto the session doc - same shape
                    // the web side writes via saveSessionGpsSummary. MyTribe getMyVisits
                    // reads this so kinfolks get visit replay regardless of which client
                    // (Android vs web) drove the session.
                    kinCareRepository.saveSessionGpsSummary(sessionId, buildGpsSummary(finalRoute, routePoints))
                        .onFailure { e ->
                            AuntieLog.e("Failed to save session gpsSummary on $sessionId", e)
                        }
                }
            },
            onFailure = { e ->
                AuntieLog.e("Failed to save visit route", e)
            }
        )
    }

    /** Builds the AuntieOS-canonical GpsSummary from a VisitRoute. Down-samples
     *  the polyline to ≤1000 points to fit Firestore's per-doc 1MB cap. */
    private fun buildGpsSummary(route: VisitRoute, points: List<LocationPoint>): GpsSummary {
        if (points.isEmpty()) {
            return GpsSummary(computedAt = getCurrentTimestamp())
        }
        val first = points.first()
        val last = points.last()
        return GpsSummary(
            distanceMeters  = route.totalDistance,
            durationSeconds = route.totalDuration / 1000L,
            startLat        = first.latitude,
            startLng        = first.longitude,
            endLat          = last.latitude,
            endLng          = last.longitude,
            route           = downsamplePoints(points, 1000),
            computedAt      = getCurrentTimestamp(),
        )
    }

    private fun downsamplePoints(pts: List<LocationPoint>, target: Int): List<GpsPoint> {
        if (pts.size <= target) {
            return pts.map { GpsPoint(lat = it.latitude, lng = it.longitude, t = it.timestamp) }
        }
        val step = pts.size.toDouble() / target.toDouble()
        val out = ArrayList<GpsPoint>(target)
        var i = 0.0
        while (out.size < target && i.toInt() < pts.size) {
            val p = pts[i.toInt()]
            out.add(GpsPoint(lat = p.latitude, lng = p.longitude, t = p.timestamp))
            i += step
        }
        // Always include the last point so the polyline ends where Auntie finished.
        val tail = pts.last()
        if (out.lastOrNull()?.t != tail.timestamp) {
            out.add(GpsPoint(lat = tail.latitude, lng = tail.longitude, t = tail.timestamp))
        }
        return out
    }

    private suspend fun saveCheckpoint(location: LocationPoint, type: CheckpointType, description: String) {
        val checkpoint = LocationCheckpoint(
            routeId = _currentRoute.value?.id ?: "",
            location = location,
            checkpointType = type,
            description = description,
            timestamp = getCurrentTimestamp()
        )

        repository.saveLocationCheckpoint(checkpoint).onFailure { e ->
            AuntieLog.e("Failed to save location checkpoint", e)
        }
    }

    private fun createTrackingNotification(): Notification {
        val stopIntent = Intent(this, LocationTrackingService::class.java).apply {
            action = ACTION_STOP_TRACKING
        }
        val stopPendingIntent = PendingIntent.getService(
            this, 0, stopIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        val pauseIntent = Intent(this, LocationTrackingService::class.java).apply {
            action = ACTION_PAUSE_TRACKING
        }
        val pausePendingIntent = PendingIntent.getService(
            this, 1, pauseIntent, PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE
        )

        return NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("Tracking KinCare Visit")
            .setContentText("Recording the route for the household")
            .setSmallIcon(R.drawable.ic_location_on)
            .setOngoing(true)
            .setForegroundServiceBehavior(NotificationCompat.FOREGROUND_SERVICE_IMMEDIATE)
            .addAction(R.drawable.ic_pause, "Pause", pausePendingIntent)
            .addAction(R.drawable.ic_stop, "Stop", stopPendingIntent)
            .build()
    }

    private fun updateNotification(text: String) {
        val notification = createTrackingNotification()
        val manager = getSystemService(Context.NOTIFICATION_SERVICE) as NotificationManager
        manager.notify(NOTIFICATION_ID, notification)
    }

    private fun hasLocationPermissions(): Boolean {
        return ActivityCompat.checkSelfPermission(
            this,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED
    }

    private fun getCurrentTimestamp(): String {
        return java.time.Instant.now().toString()
    }

    override fun onDestroy() {
        AuntieLog.d("LocationTrackingService onDestroy")
        super.onDestroy()
        stopLocationUpdates()
        serviceScope.cancel()
    }
}
