package com.tribetails.auntieos.data.repository

import com.tribetails.auntieos.BuildConfig
import com.tribetails.auntieos.data.contracts.BatchUpdateBookingsArgs
import com.tribetails.auntieos.data.contracts.ManageBookingSeriesArgs
import com.tribetails.auntieos.data.contracts.decodeBatchUpdateBookingsResult
import com.tribetails.auntieos.data.contracts.decodeManageBookingSeriesResult
import com.tribetails.auntieos.domain.withSandboxScope
import com.tribetails.auntieos.domain.isOwnerClaims
import com.tribetails.auntieos.domain.sortVetClinics
import com.tribetails.auntieos.domain.RecentSend
import com.tribetails.auntieos.domain.decodeRecentSends

import com.google.firebase.firestore.FieldPath
import com.google.firebase.firestore.FieldValue
import com.google.firebase.firestore.FirebaseFirestore
import com.google.firebase.functions.FirebaseFunctions
import com.google.firebase.storage.FirebaseStorage
import com.google.firebase.functions.FirebaseFunctionsException
import com.google.firebase.auth.FirebaseAuth
import com.google.firebase.auth.FirebaseUser
import com.tribetails.auntieos.data.api.N8nApi
import com.tribetails.auntieos.data.model.*
import com.tribetails.auntieos.domain.TestMode
import com.tribetails.auntieos.domain.allowsKinfolkDoc
import com.tribetails.auntieos.domain.hasBlankKinfolkId
import com.tribetails.auntieos.domain.kinfolkScopeFilter
import com.tribetails.auntieos.domain.scopedKinfolkId
import com.tribetails.auntieos.ui.admin.scheduling.CalendarSyncRun
import com.tribetails.auntieos.ui.admin.scheduling.calendarSyncRunFrom
import com.tribetails.auntieos.ui.kintales.AskAuntieCopy
import com.tribetails.auntieos.ui.kintales.GenerateFailure
import com.tribetails.auntieos.ui.directory.householdCreateFields
import com.tribetails.auntieos.ui.directory.restoredKinfolkStatusFrom
import com.tribetails.auntieos.util.AuntieLog
import com.tribetails.auntieos.voice.VoiceAccessToken
import kotlinx.coroutines.async
import kotlinx.coroutines.CancellationException
import kotlinx.coroutines.CoroutineScope
import kotlinx.coroutines.SupervisorJob
import kotlinx.coroutines.channels.ProducerScope
import kotlinx.coroutines.channels.awaitClose
import kotlinx.coroutines.coroutineScope
import kotlinx.coroutines.Dispatchers
import kotlinx.coroutines.flow.Flow
import kotlinx.coroutines.flow.callbackFlow
import kotlinx.coroutines.flow.map
import kotlinx.coroutines.launch
import kotlinx.coroutines.sync.Mutex
import kotlinx.coroutines.sync.withLock
import kotlinx.coroutines.tasks.await
import kotlinx.coroutines.withContext
import java.util.*
import com.tribetails.auntieos.util.runCatchingCancellable

/**
 * See [AuntieRepository.kinfolkCreatePayload]. `createdAt` and `createdAtSource`
 * (#1953) are the callable's own stamps: it drops them from what a client sends,
 * and they are left out here too so a create never carries them at all.
 */
internal val KINFOLK_CREATE_EXCLUDED_FIELDS = setOf(
    "id",
    "emergencyContacts",
    "emergencyContactName",
    "emergencyContactPhone",
    "emergencyContactRelation",
    "createdAt",
    "createdAtSource",
)

/**
 * #890: what `createKinfolk` answered. [duplicateOf] is set when the server handed
 * back a household this operator created in the last 10 minutes with the same
 * phone or email; [kinfolk] then carries that household's id.
 */
data class KinfolkCreated(val kinfolk: Kinfolk, val duplicateOf: String?)

/**
 * #1563: how many `generated_drafts` the KinTales list reads. The same 50 the web
 * list reads (`GENERATED_DRAFTS_MAX` in `src/api/drafts.ts`).
 */
const val GENERATED_DRAFTS_LIST_MAX = 50
/** #2915: the cap of the waiting-drafts read, and of the visit KinTales still in draft. The web uses the same numbers. */
const val WAITING_DRAFTS_LIST_MAX = 500
const val KINTALE_DRAFT_REPORTS_MAX = 300
/** #2915: the statuses an unsent generated draft carries. Blank is a draft too ([Draft.isUnsent]). */
val WAITING_DRAFT_STATUSES: List<String> = listOf("generated", "pending", "")
/** #2915: the spellings a visit KinTale's draft status can be stored in. */
val KINTALE_DRAFT_REPORT_STATUSES: List<String> = listOf("DRAFT", "draft", "Draft")

/** #1880: how many Activity Log entries one read brings, the newest page and each older one. */
const val ACTIVITY_LOG_PAGE = 100

class AuntieRepository(
    private val n8n: N8nApi,
    /**
     * W4-2: the shared sign-in gate and `testTribeId` claim source, no longer
     * this file's to own. Defaults to [AuthGate.shared] so the god-file and every
     * carved domain repo read the claim through ONE cache; a rebuilt repository
     * (base-url change) keeps that cache rather than silently dropping it.
     * `internal` so a test can assert the single-instance wiring, which is the
     * whole invariant; the gate itself is public either way.
     */
    internal val authGate: AuthGate = AuthGate.shared,
    /**
     * Test seam only. Production call sites never pass this, so `functions`
     * below still resolves `FirebaseFunctions.getInstance(...)` lazily on
     * first callable use, same as before. A test supplies a mocked
     * [FirebaseFunctions] here to exercise a real repository method (e.g.
     * [batchUpdateBookings]) without Firebase's static init, the same seam
     * [BookingRepository] and [KinCareRepository] already take as a
     * constructor param.
     */
    functionsOverride: FirebaseFunctions? = null,
    /**
     * Test seam only, the same shape [KinCareRepository], [InvoiceRepository]
     * and [KinTaleCommentsRepository] already take. Production call sites pass
     * nothing, so `firestore` below still resolves
     * `FirebaseFirestore.getInstance()` lazily on first use.
     */
    firestoreProvider: () -> FirebaseFirestore = { FirebaseFirestore.getInstance() },
    /**
     * Test seam only, the same lazy-provider shape [AuthGate] already takes.
     * Production call sites pass nothing, so `auth` below still resolves
     * `FirebaseAuth.getInstance()` lazily on first use. A sign-in test passes
     * the SAME mocked [FirebaseAuth] here and to its [AuthGate], because the
     * thing worth testing about a session ending is that the Firebase sign-out
     * and the claim cache move together.
     */
    authProvider: () -> FirebaseAuth = { FirebaseAuth.getInstance() },
    /**
     * #886: where a failed sign-in's `recordFailedLogin` report runs, detached
     * from the sign-in so the error reaches the screen without waiting on it.
     * Production shares [failedLoginReportScope], so a repository rebuilt on a
     * base-URL change never leaves an orphaned job; a test passes `Unconfined`.
     */
    private val reportScope: CoroutineScope = failedLoginReportScope,
) {
    /** Test seam: which scope reports run in. */
    internal val reportScopeForTest: CoroutineScope get() = reportScope

    private val firestore by lazy(firestoreProvider)
    private val storage by lazy { FirebaseStorage.getInstance() }
    private val auth by lazy(authProvider)
    private val functions by lazy { functionsOverride ?: FirebaseFunctions.getInstance("us-central1") }
    private val authMutex = Mutex()

    data class SessionUser(
        val uid: String,
        val email: String?,
    )

    fun authStateFlow(): Flow<SessionUser?> = callbackFlow {
        val listener = FirebaseAuth.AuthStateListener { firebaseAuth ->
            trySend(firebaseAuth.currentUser?.toSessionUser())
        }
        auth.addAuthStateListener(listener)
        trySend(auth.currentUser?.toSessionUser())
        awaitClose { auth.removeAuthStateListener(listener) }
    }

    suspend fun signInAdmin(email: String, password: String): Result<Unit> = runCatching {
        require(email.isNotBlank()) { "Email is required." }
        require(password.isNotBlank()) { "Password is required." }
        authMutex.withLock {
            try {
                auth.signInWithEmailAndPassword(email.trim(), password).await()
            } catch (c: CancellationException) {
                throw c
            } catch (t: Throwable) {
                // #886: count a guessed password toward the lockout, in the
                // background, and say "locked" plainly when beforeSignIn refused.
                if (isCredentialSignInFailure(t)) reportFailedLoginInBackground(email.trim())
                if (isAccountLockedFailure(t)) throw IllegalStateException(ACCOUNT_LOCKED_MSG, t)
                throw t
            }
            val token = auth.currentUser?.getIdToken(true)?.await()
            if (!isOwnerClaims(token?.claims)) {
                endSession()
                error("This account does not have admin access.")
            }
            AuntieLog.i("Admin sign-in successful: ${auth.currentUser?.uid}")
        }
        Unit
    }.onFailure { AuntieLog.e("Admin sign-in failed", it) }

    /** #886: fire and forget. Never throws into the sign-in that called it. */
    private fun reportFailedLoginInBackground(email: String) {
        try {
            reportScope.launch { reportFailedLogin(email) }
        } catch (t: Throwable) {
            AuntieLog.w("recordFailedLogin report could not start", t)
        }
    }

    /**
     * #886: tells `recordFailedLogin` a sign-in failed on a credential error.
     * Unauthenticated; the server answers `{ ok: true }` for every email, so
     * nothing reads the result. Swallows its own failures after logging them.
     */
    internal suspend fun reportFailedLogin(email: String) {
        try {
            functions.getHttpsCallable("recordFailedLogin").call(mapOf("email" to email)).awaitCallable()
        } catch (c: CancellationException) {
            throw c
        } catch (t: Throwable) {
            when (failedLoginReportLog(t)) {
                // The server refused the report (rate limit, 500). Not a defect: breadcrumb only.
                FailedLoginReportLog.Breadcrumb ->
                    AuntieLog.i("recordFailedLogin report refused: ${t.javaClass.simpleName}: ${t.message}")
                FailedLoginReportLog.Warning -> AuntieLog.w("recordFailedLogin report failed", t)
            }
        }
    }

    /**
     * Sends the reset through our own `requestPasswordReset` callable, not
     * Firebase's `sendPasswordResetEmail`. Firebase's reset email uses a console
     * template this project cannot edit; the server sends the link through the
     * operator's `auth.password.reset` template instead.
     *
     * Only the address goes up. The server picks where the link continues:
     * staff (owner or auntie claim) go back to https://auntie.tribetails.com/signin,
     * which is what #892 used to pass from here as ActionCodeSettings.
     *
     * The callable answers `{ ok: true }` for every address, so success says
     * nothing about the account. A refusal is about the request itself, and
     * [passwordResetFailure] turns it into a sentence both callers can show.
     */
    suspend fun sendPasswordReset(email: String): Result<Unit> = runCatching {
        require(email.isNotBlank()) { "Email is required." }
        try {
            functions.getHttpsCallable("requestPasswordReset")
                .call(mapOf("email" to email.trim()))
                .awaitCallable()
        } catch (c: CancellationException) {
            throw c
        } catch (e: FirebaseFunctionsException) {
            throw passwordResetFailure(e)
        }
        Unit
    }.onFailure { AuntieLog.e("Password reset failed", it) }

    /**
     * Reauthenticate with [currentPassword], then send a verify-before-update link
     * to [newEmail] (spec 29 item 15.4). The login email only flips after the
     * operator confirms via the link, so we never report a fake "changed" state.
     */
    suspend fun updateLoginEmail(currentPassword: String, newEmail: String): Result<Unit> = runCatching {
        val user = auth.currentUser ?: error("Not signed in.")
        val em = user.email ?: error("Current account has no email.")
        require(newEmail.isNotBlank()) { "New email is required." }
        user.reauthenticate(com.google.firebase.auth.EmailAuthProvider.getCredential(em, currentPassword)).await()
        user.verifyBeforeUpdateEmail(newEmail.trim()).await()
        logActivity(
            com.tribetails.auntieos.data.admin.ActivityLogEntry(
                actionType = "AUTH_EMAIL_CHANGE_REQUESTED",
                description = "Login email change requested to ${newEmail.trim()}",
                status = "SUCCESS", actorId = user.uid,
            )
        )
        Unit
    }.onFailure { AuntieLog.e("Login email change failed", it) }

    /** Reauthenticate with [currentPassword], then set [newPassword]. */
    suspend fun updateLoginPassword(currentPassword: String, newPassword: String): Result<Unit> = runCatching {
        val user = auth.currentUser ?: error("Not signed in.")
        val em = user.email ?: error("Current account has no email.")
        require(newPassword.length >= 6) { "Password must be at least 6 characters." }
        user.reauthenticate(com.google.firebase.auth.EmailAuthProvider.getCredential(em, currentPassword)).await()
        user.updatePassword(newPassword).await()
        logActivity(
            com.tribetails.auntieos.data.admin.ActivityLogEntry(
                actionType = "AUTH_PASSWORD_CHANGED",
                description = "Login password changed", status = "SUCCESS", actorId = user.uid,
            )
        )
        Unit
    }.onFailure { AuntieLog.e("Password change failed", it) }

    suspend fun signOut(): Result<Unit> = runCatching {
        endSession()
        Unit
    }.onFailure { AuntieLog.e("Sign-out failed", it) }

    /**
     * How a session ends here, whatever ended it: the operator tapping Sign out,
     * or [signInAdmin] refusing an account that turned out not to be an admin.
     * Both of those really do sign a Firebase user out, so both owe the same
     * teardown.
     *
     * The two steps are one step. Signing out of Firebase while leaving the
     * [AuthGate] claim cache populated keeps the finished session's
     * `testTribeId` live for whoever signs in next, and a sandbox scope is what
     * decides which business's records a query is allowed to see. The refusal
     * path used to call `auth.signOut()` directly and skip the cache, which is
     * precisely that leak.
     *
     * The pair now lives in [endLocalSession] rather than here, because #573
     * added a THIRD way for a session to end — the backend refusing a callable
     * from a revoked or disabled account — and that path reaches no repository.
     * Two copies of a two-step teardown is how the leak above came back.
     */
    private fun endSession() = endLocalSession(auth, authGate)

    /**
     * Whether an admin is signed in right now, by the same test [AuthGate]
     * applies. `VoiceTokenManager` asks this before every mint attempt so a
     * signed-out app waits for auth instead of minting into a refusal (#1066).
     */
    fun isSignedIn(): Boolean = runCatching { authGate.ensureAuthenticated() }.isSuccess

    suspend fun currentAdminIdToken(forceRefresh: Boolean = false): Result<String> = runCatching {
        authGate.ensureAuthenticated()
        val user = auth.currentUser ?: error("Admin sign-in required before requesting an ID token.")
        val token = user.getIdToken(forceRefresh).await().token
        if (token.isNullOrBlank()) error("No Firebase ID token available.")
        token
    }.onFailure { AuntieLog.e("Failed to fetch Firebase ID token", it) }

    /** Reads the owner claim from current user's ID token. Forces refresh so server-side
     *  changes (e.g. setAdminClaim Cloud Function) are picked up without app restart.
     *  The owner gate matches the web role rule ([isOwnerClaims]). */
    suspend fun isCurrentUserAdmin(): Result<Boolean> = runCatching {
        authGate.ensureAuthenticated()
        val token = auth.currentUser?.getIdToken(true)?.await()
        val isAdmin = isOwnerClaims(token?.claims)
        AuntieLog.d("isCurrentUserAdmin uid=${auth.currentUser?.uid} → $isAdmin")
        isAdmin
    }.onFailure {
        logFailureUnlessSignedOut("Failed to read admin claim", it)
        // #1066: `AuntieNavHost` runs this first on a cold start, against the
        // cached user. A credential Firebase will no longer refresh ends the
        // session here, so the operator lands on the sign-in screen with a
        // notice rather than on "Admin access required".
        RevokedSessionGuard.shared.react(it)
    }

    /**
     * #2161: is this sign-in the owner? The `admin` claim, and NOT the Auntie
     * role, the same subtraction the rules (`isOwner()`) and the server gate
     * make. Used to keep owner-only controls (Archive / Restore of a household)
     * off a screen the server would refuse them on.
     */
    suspend fun isCurrentUserOwner(): Result<Boolean> = runCatching {
        authGate.ensureAuthenticated()
        val claims = auth.currentUser?.getIdToken(false)?.await()?.claims.orEmpty()
        com.tribetails.auntieos.ui.directory.isOwnerFromClaims(claims)
    }.onFailure { logFailureUnlessSignedOut("Failed to read the owner claim", it) }

    /**
     * Is this sign-in the Auntie ([com.tribetails.auntieos.domain.isAuntieClaims])?
     * Home keeps the owner's money cards and the revenue tile off her board, as
     * admin web does. Callers treat a failed read as not the Auntie, as web
     * treats claims it could not read.
     */
    /** The signed-in uid, or null when nobody is signed in. */
    fun currentUid(): String? = auth.currentUser?.uid
    suspend fun isCurrentUserAuntie(): Result<Boolean> = runCatching {
        authGate.ensureAuthenticated()
        val claims = auth.currentUser?.getIdToken(false)?.await()?.claims.orEmpty()
        com.tribetails.auntieos.domain.isAuntieClaims(claims)
    }.onFailure { logFailureUnlessSignedOut("Failed to read the Auntie role", it) }

    /** Defense-in-depth: forces an ID-token refresh and throws if the admin
     *  claim is missing. Use before any destructive admin action so that
     *  client-side state can't be tampered to bypass Firestore rules. */
    private suspend fun requireAdminClaim() {
        authGate.ensureAuthenticated()
        val isAdmin = isCurrentUserAdmin().getOrDefault(false)
        if (!isAdmin) {
            throw SecurityException("Admin claim required for this action")
        }
    }

    // ───────────────────────────────────────────────────────────────────────
    // Stage 0I test-admin sandbox. A test admin signs in as a normal Firebase
    // user carrying the custom claim `testTribeId` (string) and does NOT carry
    // `admin: true`. Firestore rules HARD-restrict it to docs where
    // kinfolkId == testTribeId, so the broad collection reads the normal-admin
    // path uses would be permission-denied. Every kinfolk-scoped read below
    // therefore adds `whereEqualTo("kinfolkId", testTribeId)` when active, and
    // every kinfolk-scoped create stamps kinfolkId = testTribeId. The
    // normal-admin path (no claim) is UNCHANGED. Decision logic is the pure,
    // unit-tested [TestMode] in the domain package.
    // ───────────────────────────────────────────────────────────────────────

    /**
     * Reads the `testTribeId` custom claim and returns [TestMode]. W4-2: the read
     * and its cache moved to [AuthGate], so this is now a pass-through kept for
     * the screens that already ask the repository (Navigation, the scheduling
     * ViewModels). Moving those callers onto the gate is the Auth domain carve,
     * not this PR.
     */
    suspend fun getTestMode(forceRefresh: Boolean = false): Result<TestMode> =
        authGate.testMode(forceRefresh)

    /**
     * True iff a Stage-0I test admin is signed in. Plain-Boolean wrapper around
     * [getTestMode] (defaults to false if the claim can't be read) so a caller — e.g.
     * a ViewModel deciding whether to suppress a cross-tenant permission banner — can
     * ask without unpacking a value-class `Result`. (Value-class returns also trip up
     * mockk-relaxed test doubles, so the plain Boolean keeps those green by default.)
     */
    suspend fun isTestAdminActive(): Boolean = getTestMode().getOrNull()?.active == true

    /**
     * The Stage-0I seam: every kinfolk-scoped read/count/query below goes
     * through [ScopedFirestore], which holds the mode source itself and applies
     * the sandbox constraint before any call-site code runs - so a new read
     * cannot forget it. Mode resolution is [AuthGate.requireTestMode] (cached,
     * fail-loud), exactly what the old hand-inlined forks used.
     *
     * The two seams meet here and only here: the gate SOURCES the mode, this
     * seam APPLIES it to a query shape. W4-1 had to widen `requireTestMode` on
     * this class so [InvoiceRepository] could borrow it; it now takes the gate
     * directly and this file has nothing left to lend.
     */
    private val scoped by lazy { ScopedFirestore(firestore, authGate::requireTestMode) }

    suspend fun getKinfolk(): Result<List<Kinfolk>> = runCatchingCancellable {
        AuntieLog.d("Fetching kinfolk list")
        authGate.ensureAuthenticated()
        scoped.scopedRead(
            "kinfolk",
            // Test admin: the only reachable kinfolk doc is the one whose id ==
            // testTribeId. A broad collection read would be permission-denied, so
            // collapse to a single doc fetch (fail-loud: errors propagate).
            sandbox = { doc ->
                val k = doc.toObject(Kinfolk::class.java)
                listOfNotNull(k).filter { allowsKinfolkDoc(it.id) }
            },
            unscoped = { col ->
                col.get().await().toObjects(Kinfolk::class.java).also {
                    AuntieLog.d("Fetched ${it.size} kinfolk")
                }
            },
        )
    }.onFailure { AuntieLog.e("Failed to get kinfolk", it) }

    suspend fun findKinfolkByPhone(phone: String): Result<Kinfolk?> = runCatchingCancellable {
        AuntieLog.d("Searching kinfolk by phone: ${AuntieLog.redactPhone(phone)}")
        authGate.ensureAuthenticated()
        scoped.scopedRead(
            "kinfolk",
            // Test admin can only reach kinfolk/{testTribeId}; a phone query across
            // the collection would be denied. Fetch the sandbox doc and match locally.
            sandbox = { doc ->
                doc.toObject(Kinfolk::class.java)?.takeIf { it.phoneNumber == phone }
            },
            unscoped = { col ->
                col.whereEqualTo("phoneNumber", phone)
                    .get().await()
                    .documents.firstOrNull()?.toObject(Kinfolk::class.java).also {
                        if (it != null) AuntieLog.d("Found kinfolk id=${it.id}")
                        else AuntieLog.d("No kinfolk found for phone ${AuntieLog.redactPhone(phone)}")
                    }
            },
        )
    }.onFailure { AuntieLog.e("Error finding kinfolk by phone", it) }

    /**
     * #829 Fix round 1. The whole-object create writers below used to hand
     * `.add()` the raw [Kinfolk] POJO, which wrote `emergencyContacts: null`
     * and the three flat Emergency Contact keys blank on every new
     * household - a write no client may make, even an "empty" one (the plan's
     * Global Constraints: no client writes `kinfolk.emergencyContacts` or the
     * flat fields directly, ever).
     *
     * Reflects the model's own declared fields (the same technique
     * `DirectoryFieldChangesTest`'s drift guard uses against [Kinfolk]) into a
     * plain map, dropping the four Emergency Contact keys and the document id
     * (never part of the document's own content; `@DocumentId` fields are
     * never serialised, and a hand-built map has to drop it explicitly to
     * match). Every OTHER field the create writes today rides along exactly
     * as it did through the POJO, because this reads the same fields the POJO
     * would have serialised.
     */
    private fun kinfolkCreatePayload(kinfolk: Kinfolk): Map<String, Any?> =
        Kinfolk::class.java.declaredFields
            .filter {
                !java.lang.reflect.Modifier.isStatic(it.modifiers) &&
                    !it.isSynthetic &&
                    it.name !in KINFOLK_CREATE_EXCLUDED_FIELDS
            }
            .associate { field ->
                field.isAccessible = true
                field.name to field.get(kinfolk)
            }

    /**
     * #890: a value the callable wire can carry. Firestore's `add` serialised a
     * nested model (`contactOverride`) on its own; the callable encoder takes only
     * maps, lists and primitives, so a nested model goes across as its field map.
     */
    private fun callableValue(v: Any?): Any? = when (v) {
        null, is String, is Number, is Boolean -> v
        is Map<*, *> -> v.entries.associate { (k, x) -> k.toString() to callableValue(x) }
        is List<*> -> v.map { callableValue(it) }
        else -> v.javaClass.declaredFields
            .filter { !java.lang.reflect.Modifier.isStatic(it.modifiers) && !it.isSynthetic }
            .associate { f ->
                f.isAccessible = true
                f.name to callableValue(f.get(v))
            }
    }

    /**
     * #890: through the `createKinfolk` callable, not a direct `add`. The server
     * hands back the household this operator created in the last 10 minutes with
     * the same phone or email (`duplicateOf`) instead of creating a second one. The
     * returned [KinfolkCreated.kinfolk] then carries THAT id, so Add Kinfolk carries
     * on and saves the Emergency Contact onto the existing household, and
     * [KinfolkCreated.duplicateOf] tells the caller this is a household added
     * earlier, not a new one. The CREATE_KINFOLK audit is the server's (#909):
     * the callable writes it once for a created household and never for a
     * duplicateOf answer, so no Android code logs a create.
     */
    //
    // [ignoreDuplicateOf] (#907 review item 1a): the household the operator just
    // Discarded, so the server's duplicate check skips it. No default on purpose:
    // every caller says whether there is one.
    //
    // [emergencyContactPhones] (#2237): the phones Add Kinfolk saves as the
    // Emergency Contact next. The server checks them with the contact save's own
    // rule and refuses the create when one would be refused, so nothing is
    // created until the whole form passes. Checked, never written here.
    suspend fun createKinfolkComplete(
        kinfolk: Kinfolk,
        ignoreDuplicateOf: String?,
        emergencyContactPhones: List<String> = emptyList(),
    ): Result<KinfolkCreated> = runCatchingCancellable {
        AuntieLog.i("Creating kinfolk complete phone=${AuntieLog.redactPhone(kinfolk.phoneNumber)}")
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any> {
            put("kinfolk", kinfolkCreatePayload(kinfolk).mapValues { (_, v) -> callableValue(v) })
            ignoreDuplicateOf?.trim()?.takeIf { it.isNotEmpty() }?.let { put("ignoreDuplicateOf", it) }
            emergencyContactPhones.map { it.trim() }.filter { it.isNotEmpty() }
                .takeIf { it.isNotEmpty() }?.let { put("emergencyContactPhones", it) }
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("createKinfolk").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("createKinfolk: non-map payload")
        val id = (raw["kinfolkId"] as? String)?.takeIf { it.isNotBlank() }
            ?: error("createKinfolk returned no household id")
        val duplicateOf = raw["duplicateOf"] as? String
        if (duplicateOf != null) {
            AuntieLog.i("createKinfolk: continuing kinfolk id=$duplicateOf, added minutes ago with the same phone or email")
        }
        KinfolkCreated(kinfolk.copy(id = id), duplicateOf).also {
            AuntieLog.i("Created kinfolk id=${it.kinfolk.id}")
        }
    }.onFailure { AuntieLog.e("Failed to create complete kinfolk", it) }

    /**
     * Writes ONLY the `kinfolk` fields that actually changed, plus the stamp.
     *
     * THIS REPLACED A WHOLE-MODEL `updateKinfolk(kinfolk)`. That one wrote
     * `kinfolk.copy(updatedAt = serverTimestamp())` under `SetOptions.merge()`,
     * and merge protects fields OUTSIDE the written map while doing NOTHING
     * about stale ones inside it. So every field the phone read went back at the
     * phone's value, reverting whatever had changed in between - including
     * `preferredContactMethod` and `bestTimeToContact`, which
     * `firestore.rules#onlyAllowedKinfolkFields` lets the KINFOLK edit from the
     * MyTribe portal. The React admin reached this conclusion first and names
     * this very function as the clobbering writer
     * (`auntieos-admin/src/api/kinfolkProfileWrite.ts:17-60`).
     *
     * Worse, the edit screen rebuilt `Kinfolk` from form state, so fields the
     * form did not carry were written at their Kotlin DEFAULTS: `uid` (the
     * MyTribe login linkage) blanked, `contactOverride` nulled, the `archived*`
     * audit trail blanked. [com.tribetails.auntieos.ui.directory.KINFOLK_DIFF_FIELDS]
     * names what this client may write; everything else is left to its owner.
     *
     * MERGE IS STILL RIGHT, for the reason the old function documented and this
     * one inherits: a bare `set()` would delete every field the backend writes
     * and no client models - `myTribeLinkedAt` (revokeKinfolkClaim.ts),
     * `isTestData` (the sandbox marker, familyProvision.ts), `businessName`
     * (read by getMyHome.ts). A named-field map plus merge cannot touch either
     * class of field.
     *
     * `updatedAt` is STAMPED here, never round-tripped, so it cannot freeze and
     * lie about when the record last changed. `serverTimestamp()` matches what
     * the React admin writes (api/directoryWrite.ts) so both clients produce a
     * Firestore Timestamp; an ISO String here would reintroduce type drift.
     *
     * An empty [changes] is a caller bug, not a no-op to absorb: such a write
     * could only move the stamp, claiming a change that never happened.
     */
    suspend fun updateKinfolkFields(
        documentId: String,
        changes: Map<String, Any>,
    ): Result<Unit> = runCatchingCancellable {
        require(documentId.isNotBlank()) { "updateKinfolkFields needs a kinfolk document id" }
        require(changes.isNotEmpty()) { "updateKinfolkFields called with no changed fields" }
        AuntieLog.i("Updating kinfolk id=$documentId: ${changes.keys.joinToString()}")
        authGate.ensureAuthenticated()
        val payload: Map<String, Any> = changes + mapOf("updatedAt" to FieldValue.serverTimestamp())
        firestore.collection("kinfolk").document(documentId)
            .set(payload, com.google.firebase.firestore.SetOptions.merge()).await()
        AuntieLog.d("Update successful for kinfolk id=$documentId")
        Unit
    }.onFailure { AuntieLog.e("Failed to update kinfolk $documentId", it) }

    suspend fun deleteKinfolk(kinfolkId: String): Result<Unit> = runCatchingCancellable {
        AuntieLog.w("Deleting kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        firestore.collection("kinfolk").document(kinfolkId).delete().await()
        AuntieLog.i("Deleted kinfolk: $kinfolkId")
        Unit
    }.onFailure { AuntieLog.e("Failed to delete kinfolk $kinfolkId", it) }

    /**
     * Archive: reversible (matches web ArchiveBlock semantics). The document
     * stays in Firestore; lists filter status="archived" to hide it.
     *
     * #2161: through the owner-only `setKinfolkArchived` callable, never a
     * direct write. The server sets status, archivedAt, archivedReason and
     * archivedBy (the caller's uid), and writes the ARCHIVE_KINFOLK Activity Log
     * line, so the client writes none of its own. The rules refuse a direct
     * change to those fields.
     */
    suspend fun archiveKinfolk(kinfolkId: String, reason: String): Result<Unit> = runCatchingCancellable {
        AuntieLog.i("Archiving kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        require(kinfolkId.isNotBlank()) { "archiveKinfolk needs a kinfolk document id" }
        functions.getHttpsCallable("setKinfolkArchived")
            .call(mapOf("kinfolkId" to kinfolkId.trim(), "archived" to true, "reason" to reason.trim()))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to archive kinfolk $kinfolkId", it) }

    // Activity log writer. As of 2026-05-26 routes through the server
    // `logActivity` callable rather than writing to Firestore directly so the
    // SHA-256 hash chain in writeAuditEntry seals every client-origin entry
    // too (closes C-A residual chain hole). The callable is admin-gated; the
    // server uses req.auth.uid as the actual actor and re-runs all validation.
    suspend fun logActivity(entry: com.tribetails.auntieos.data.admin.ActivityLogEntry): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val request = logActivityRequest(entry, signedInUid = auth.currentUser?.uid.orEmpty())
        functions.getHttpsCallable("logActivity").call(request).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to write activity_log entry", it) }

    /**
     * #14 (2026-06-08): invite an existing kinfolk to the kinfolk portal. Calls the
     * admin-gated inviteKinfolkToPortal callable. Returns the status string:
     * "sent" | "already_active" | "no_email". Fail-loud via Result.
     */
    suspend fun inviteKinfolkToPortal(kinfolkId: String): Result<String> = runCatchingCancellable {
        AuntieLog.i("inviteKinfolkToPortal: $kinfolkId")
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("inviteKinfolkToPortal")
            .call(mapOf("kinfolkId" to kinfolkId)).awaitCallable().data as? Map<String, Any?>
            ?: error("inviteKinfolkToPortal: non-map payload")
        raw["status"] as? String ?: error("inviteKinfolkToPortal: missing status")
    }.onFailure { AuntieLog.e("inviteKinfolkToPortal failed", it) }

    /**
     * #829: current Emergency Contacts, plus whether the caller may edit them
     * (`home_access`) and whether the household is still on the flat legacy
     * triple. Fail-loud: a missing `contacts` array is an error, never "none".
     */
    suspend fun listEmergencyContacts(kinfolkId: String): Result<EmergencyContactsResult> = runCatchingCancellable {
        require(kinfolkId.isNotBlank()) { "listEmergencyContacts requires a household id" }
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listEmergencyContacts")
            .call(mapOf("kinfolkId" to kinfolkId)).awaitCallable().data as? Map<String, Any?>
            ?: error("listEmergencyContacts: non-map payload")
        EmergencyContactsResult(decodeEmergencyContacts(raw), raw["canEdit"] == true, raw["legacy"] == true)
    }.onFailure { AuntieLog.e("AuntieRepository.listEmergencyContacts failed", it) }

    /**
     * #829: the only path that may write `kinfolk.emergencyContacts` (or the
     * legacy flat triple). Server refuses a blank list and a contact who is
     * actually a household member; see `EMERGENCY_CONTACT_REQUIRED` /
     * `EMERGENCY_CONTACT_OUTSIDE`.
     */
    suspend fun saveEmergencyContacts(kinfolkId: String, drafts: List<EmergencyContactDraft>): Result<List<EmergencyContact>> = runCatchingCancellable {
        require(kinfolkId.isNotBlank()) { "saveEmergencyContacts requires a household id" }
        authGate.ensureAuthenticated()
        val contacts = drafts.map {
            mapOf("name" to it.name.trim(), "phone" to it.phone.trim(), "relationship" to it.relationship.trim().ifBlank { null })
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("saveEmergencyContacts")
            .call(mapOf("kinfolkId" to kinfolkId, "contacts" to contacts)).awaitCallable().data as? Map<String, Any?>
            ?: error("saveEmergencyContacts: non-map payload")
        decodeEmergencyContacts(raw)
    }.onFailure { AuntieLog.e("AuntieRepository.saveEmergencyContacts failed", it) }

    /**
     * Restore an archived household, the archive fields cleared. #2161: through
     * the same owner-only callable, which writes the RESTORE_KINFOLK Activity
     * Log line. #1958: returns the status the household came back as, the one it
     * held before the archive (`active` for one archived before that was kept).
     */
    suspend fun unarchiveKinfolk(kinfolkId: String): Result<String> = runCatchingCancellable {
        AuntieLog.i("Unarchiving kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        require(kinfolkId.isNotBlank()) { "unarchiveKinfolk needs a kinfolk document id" }
        val raw = functions.getHttpsCallable("setKinfolkArchived")
            .call(mapOf("kinfolkId" to kinfolkId.trim(), "archived" to false))
            .awaitCallable().data as? Map<*, *>
        restoredKinfolkStatusFrom(raw)
    }.onFailure { AuntieLog.e("Failed to unarchive kinfolk $kinfolkId", it) }

    suspend fun getKinfolkById(kinfolkId: String): Result<Kinfolk?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("kinfolk").document(kinfolkId).get().await()
        snapshot.toObject(Kinfolk::class.java)
    }.onFailure { AuntieLog.e("Failed to get kinfolk $kinfolkId", it) }

    suspend fun getKin(kinfolkId: String): Result<List<Kin>> = runCatchingCancellable {
        AuntieLog.d("Fetching kin for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("kin")
            .whereEqualTo("kinfolkId", kinfolkId)
            .get().await()
        snapshot.toObjects(Kin::class.java).also {
            AuntieLog.d("Fetched ${it.size} kin for $kinfolkId")
        }
    }.onFailure { AuntieLog.e("Failed to get kin for $kinfolkId", it) }

    suspend fun createKin(kin: Kin): Result<Kin> = runCatchingCancellable {
        // Write stamp, not a query: in test mode the create is forced into the
        // sandbox scope; scopedKinfolkId passes the caller's own kinfolkId
        // through for the normal admin, so no mode fork is needed here.
        val mode = authGate.requireTestMode()
        val kin = kin.copy(kinfolkId = mode.scopedKinfolkId(kin.kinfolkId))
        AuntieLog.i("Creating kin: ${kin.name} for kinfolk: ${kin.kinfolkId}")
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("kin").add(kin).await()
        // #2290: NO link is written here. `familyKinPath`, the link to the
        // household's copy of this Kin, is the server's to set: `onFlatKinWrite`
        // ties a new Kin to the copy the household already has (stamped with
        // this record, or an unlinked Kin of the same name) and only makes a
        // copy when there is none. This used to follow the add with a write of
        // `families/{kinfolkId}/kin/{this id}`, a copy nobody had made. That
        // raced the server's name match and won either way: the household got a
        // second copy of a Kin it already had.
        kin.copy(id = docRef.id).also {
            AuntieLog.i("Created kin with ID: ${it.id}")
        }
    }.onFailure { AuntieLog.e("Failed to create kin", it) }

    suspend fun getAllKin(): Result<List<Kin>> = runCatchingCancellable {
        AuntieLog.d("Fetching all kin (directory index)")
        authGate.ensureAuthenticated()
        scoped.scopedQuery("kin").toObjects(Kin::class.java)
    }.onFailure { AuntieLog.e("Failed to get all kin", it) }

    /**
     * Writes ONLY the `kin` fields that actually changed, plus the stamp.
     *
     * Same fix, same reasoning, same collection pair as [updateKinfolkFields]:
     * this replaced a whole-model `updateKin(kin)` whose `SetOptions.merge()`
     * guarded fields outside the written map and wrote every stale field inside
     * it straight back over the React admin's edits (`api/directoryWrite.ts`
     * patches `kin` field-level for exactly this reason).
     *
     * The edit screen's from-scratch `Kin(...)` rebuild made it destructive as
     * well as stale: `tags` went back null - wiping the pet tag assignment the
     * model comment claims declaring the field had already fixed - `photos` went
     * back empty, `ownerEmail` / `ownerPhone` blank, and `status` was hardcoded
     * to "active", quietly un-archiving an archived pet.
     * [com.tribetails.auntieos.ui.directory.KIN_DIFF_FIELDS] names what may be
     * written.
     *
     * #2115, #2290: the link to the household's copy (`familyKinPath`) is
     * NEVER written from here. It used to be re-stamped on every save as
     * `families/{kinfolkId}/kin/{this id}` (#2115), then only when the loaded
     * Kin had none. Both were wrong for the same reason: this client cannot
     * know which household copy is the Kin's. A Kin just made here is held with
     * a blank link while the server ties it to the copy the household already
     * has, and a save from that stale copy pointed the record back at a copy
     * that does not exist. The server sets the link (`onFlatKinWrite`), on this
     * very write when the Kin has none.
     */
    suspend fun updateKinFields(
        documentId: String,
        changes: Map<String, Any>,
    ): Result<Unit> = runCatchingCancellable {
        require(documentId.isNotBlank()) { "updateKinFields needs a kin document id" }
        require(changes.isNotEmpty()) { "updateKinFields called with no changed fields" }
        AuntieLog.i("Updating kin: $documentId: ${changes.keys.joinToString()}")
        authGate.ensureAuthenticated()
        val payload: Map<String, Any> = changes + mapOf("updatedAt" to FieldValue.serverTimestamp())
        firestore.collection("kin").document(documentId)
            .set(payload, com.google.firebase.firestore.SetOptions.merge()).await()
        AuntieLog.d("Update successful for kin: $documentId")
        Unit
    }.onFailure { AuntieLog.e("Failed to update kin $documentId", it) }

    /**
     * #1492. Archive or restore a pet through the `setKinArchived` callable,
     * which writes BOTH copies of the Kin in one transaction: this flat
     * `kin/{id}` doc and the household's `families/{kinfolkId}/kin/{kinId}`
     * copy the portal roster reads. A direct write of `status` here (the old
     * path, through [updateKinFields]) never reached the household, because
     * status does not travel flat to family. Owner-only on the server.
     *
     * Returns the status now on the flat doc (`archived`, `active`, or
     * `inactive` when a restore puts a household's memorial back).
     */
    suspend fun setKinArchived(kinId: String, archived: Boolean): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(kinId.isNotBlank()) { "setKinArchived needs a kin document id" }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("setKinArchived")
            .call(mapOf("kinId" to kinId.trim(), "archived" to archived))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("setKinArchived: non-map payload")
        raw["flatStatus"] as? String ?: if (archived) "archived" else "active"
    }.onFailure { AuntieLog.e("Failed to set kin $kinId archived=$archived", it) }
    suspend fun getDossier(kinfolkId: String): Result<Dossier?> = runCatchingCancellable {
        AuntieLog.d("Fetching dossier for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("dossiers")
            .whereEqualTo("kinfolkId", kinfolkId)
            .get().await()
        snapshot.documents.firstOrNull()?.toObject(Dossier::class.java).also {
            AuntieLog.d("Dossier found: ${it != null}")
        }
    }.onFailure { AuntieLog.e("Failed to get dossier for $kinfolkId", it) }

    /**
     * The household's bank (issue #461), read the same way [getDossier] reads a
     * dossier: a field query rather than a point read, so a legacy auto-id doc is
     * still found. A household with nothing household-targeted on file yet has no
     * bank, and null is the honest answer for it, not an error.
     */
    suspend fun getHouseholdBank(householdId: String): Result<HouseholdBank?> = runCatchingCancellable {
        AuntieLog.d("Fetching household bank for household: $householdId")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("household_bank")
            .whereEqualTo("householdId", householdId)
            .get().await()
        snapshot.documents.firstOrNull()?.toObject(HouseholdBank::class.java).also {
            AuntieLog.d("Household bank found: ${it != null}")
        }
    }.onFailure { AuntieLog.e("Failed to get household bank for $householdId", it) }

    suspend fun get411ForKin(kinId: String): Result<Kin411?> = runCatchingCancellable {
        AuntieLog.d("Fetching 411 for kin: $kinId")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("the_411")
            .whereEqualTo("kinId", kinId)
            .get().await()
        snapshot.documents.firstOrNull()?.toObject(Kin411::class.java).also {
            if (it != null) AuntieLog.d("411 found")
            else AuntieLog.d("411 not found")
        }
    }.onFailure { AuntieLog.e("Failed to get 411 for $kinId", it) }

    suspend fun get411ByKinIds(kinIds: List<String>): Result<Map<String, Kin411>> = runCatchingCancellable {
        val cleaned = kinIds.filter { it.isNotBlank() }.distinct()
        if (cleaned.isEmpty()) return@runCatchingCancellable emptyMap()
        authGate.ensureAuthenticated()
        // Firestore whereIn caps at 30; chunk for safety even though sessions rarely exceed a few kin.
        val out = mutableMapOf<String, Kin411>()
        cleaned.chunked(30).forEach { chunk ->
            val snap = firestore.collection("the_411")
                .whereIn("kinId", chunk)
                .get().await()
            snap.documents.forEach { doc ->
                val rec = doc.toObject(Kin411::class.java) ?: return@forEach
                if (rec.kinId.isNotBlank()) out[rec.kinId] = rec
            }
        }
        out
    }.onFailure { AuntieLog.e("Failed bulk 411 lookup", it) }

    /**
     * #2538: which household card ids safely name which admin record, from the
     * household's cards (`families/{kinfolkId}/kin`) and its whole record set
     * (`domain/KinCardId.kt#confirmedCardLinks`). The record's `familyKinPath`
     * alone is not proof: a crossing points it at the newer Kin's card. Staff
     * read both collections.
     */
    suspend fun getCardLinks(kinfolkId: String): Result<Map<String, String>> = runCatchingCancellable {
        if (kinfolkId.isBlank()) return@runCatchingCancellable emptyMap()
        authGate.ensureAuthenticated()
        val cards = firestore.collection("families").document(kinfolkId).collection("kin").get().await()
        val records = firestore.collection("kin").whereEqualTo("kinfolkId", kinfolkId).get().await()
        com.tribetails.auntieos.domain.confirmedCardLinks(
            kinfolkId,
            cards.documents.map { d ->
                com.tribetails.auntieos.domain.HouseholdCard(
                    d.id,
                    d.getString("legacyKinId").orEmpty(),
                    d.getString("status").orEmpty(),
                )
            },
            records.documents.map { d ->
                com.tribetails.auntieos.domain.HouseholdRecord(
                    d.id,
                    d.getString("familyKinPath").orEmpty(),
                    d.getString("status").orEmpty(),
                )
            },
        )
    }.onFailure { AuntieLog.e("Failed household card link read", it) }

    /** #2538: [getCardLinks] for several households, merged. A failed household links nothing. */
    suspend fun getCardLinksFor(kinfolkIds: List<String>): Map<String, String> =
        kinfolkIds.filter { it.isNotBlank() }.distinct()
            .flatMap { getCardLinks(it).getOrDefault(emptyMap()).entries }
            .associate { it.key to it.value }

    /**
     * #2538: the Kin each household card id owns, keyed by the card id. Only
     * links the household's cards confirm ([getCardLinks]); a crossed pair, or a
     * card no record belongs to, is left out. Each Kin keeps its record's own id.
     */
    suspend fun getKinByCardIds(kinfolkId: String, cardIds: List<String>): Result<Map<String, Kin>> = runCatchingCancellable {
        val cleaned = cardIds.filter { it.isNotBlank() }.distinct()
        if (kinfolkId.isBlank() || cleaned.isEmpty()) return@runCatchingCancellable emptyMap()
        val links = getCardLinks(kinfolkId).getOrThrow().filterKeys { it in cleaned }
        if (links.isEmpty()) return@runCatchingCancellable emptyMap()
        val records = getKinByIds(links.values.distinct()).getOrThrow()
        links.mapNotNull { (card, recordId) -> records[recordId]?.let { card to it } }.toMap()
    }.onFailure { AuntieLog.e("Failed kin lookup by card id", it) }

    suspend fun getKinByIds(kinIds: List<String>): Result<Map<String, Kin>> = runCatchingCancellable {
        val cleaned = kinIds.filter { it.isNotBlank() }.distinct()
        if (cleaned.isEmpty()) return@runCatchingCancellable emptyMap()
        authGate.ensureAuthenticated()
        val out = mutableMapOf<String, Kin>()
        cleaned.chunked(30).forEach { chunk ->
            val snap = firestore.collection("kin")
                .whereIn(com.google.firebase.firestore.FieldPath.documentId(), chunk)
                .get().await()
            snap.documents.forEach { doc ->
                val rec = doc.toObject(Kin::class.java) ?: return@forEach
                if (rec.id.isNotBlank()) out[rec.id] = rec
            }
        }
        out
    }.onFailure { AuntieLog.e("Failed bulk kin lookup", it) }

    suspend fun generate(request: GenerateRequest, useFunction: Boolean = true): Result<GenerateResponse> = runCatchingCancellable {
        AuntieLog.i("Generating content for recipient: ${request.recipient} (useFunction=$useFunction)")
        withContext(Dispatchers.IO) {
            // generate runs admin-only via the Firebase `generate` Function. The n8n
            // webhook fallback is retired, so there is no alternate backend. The
            // `useFunction` param is retained for call-site compatibility (it will be
            // removed together with the communicateGenerateViaFunction flag in a
            // separate flag de-gating pass) and no longer selects a backend.
            val idToken = auth.currentUser?.getIdToken(false)?.await()?.token
                ?: throw GenerateFailure(AskAuntieCopy.SIGN_IN)
            val resp = n8n.generateViaFunction("Bearer $idToken", request)
            if (!resp.isSuccessful) {
                // The function returns a byte-compatible GenerateResponse even on error
                // (error field set); Retrofit puts a non-2xx body in errorBody(), so dig
                // out the error field for a clean fail-loud message.
                val raw = resp.errorBody()?.string().orEmpty()
                val parsedError = runCatching {
                    com.google.gson.Gson().fromJson(raw, GenerateResponse::class.java)?.error
                }.getOrNull()
                // #2052: the raw body and the status go to the log. The screen
                // gets the server's own plain sentence, or one of ours.
                AuntieLog.e("generate failed with code ${resp.code()}: ${raw.take(220)}")
                throw GenerateFailure(AskAuntieCopy.plain(parsedError, resp.code()))
            }
            val body = resp.body() ?: throw GenerateFailure(AskAuntieCopy.FAILED)
            if (body.generatedCopy.isBlank()) {
                throw GenerateFailure(AskAuntieCopy.plain(body.error))
            }
            // #2725: a draft asked of LAINA is hers only when the generator says so.
            com.tribetails.auntieos.ui.communicate.voiceMismatch(
                com.tribetails.auntieos.ui.communicate.WritingVoice.fromWire(request.voice),
                body.voice,
            )?.let { throw GenerateFailure(it) }
            body
        }
    }.onFailure { AuntieLog.e("Error during generation", it) }

    @Suppress("UNUSED_PARAMETER")
    suspend fun approveDraft(
        draftId: String,
        editedCopy: String,
        kinfolkId: String?, // kinfolkId retained for call-site contract; profile refresh now owned by reconcile
    ): Result<Unit> = runCatchingCancellable {
        AuntieLog.i("Approving draft: $draftId")
        authGate.ensureAuthenticated()
        firestore.collection("generated_drafts").document(draftId).update(
            mapOf(
                "status" to "approved",
                "generatedCopy" to editedCopy,
                "approvedAt" to getCurrentTimestamp(),
                "approvedBy" to (auth.currentUser?.uid ?: "")
            )
        ).await()
        Unit
    }.onFailure { AuntieLog.e("Failed to approve draft $draftId", it) }

    suspend fun sendMessage(request: SendMessageRequest): Result<String> = runCatchingCancellable {
        AuntieLog.i("Sending message to: ${AuntieLog.redactPhone(request.recipient_phone)}")
        authGate.ensureAuthenticated()
        withContext(Dispatchers.IO) {
            val idToken = auth.currentUser?.getIdToken(false)?.await()?.token
                ?: error("No Firebase ID token available for sendMessage")
            val resp = n8n.sendMessage("Bearer $idToken", request)
            if (!resp.isSuccessful) {
                val errorMsg = "Send message failed: ${resp.errorBody()?.string()}"
                AuntieLog.e(errorMsg)
                error(errorMsg)
            }
            resp.body()?.receiptId ?: ""
        }
    }.onFailure { AuntieLog.e("Failed to send message", it) }

    suspend fun synthesizeProfile(kinfolkId: String): Result<Unit> = runCatchingCancellable {
        AuntieLog.i("Synthesizing profile for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        withContext(Dispatchers.IO) {
            functions.getHttpsCallable("synthesize_kinfolk_profile")
                .call(mapOf("kinfolkId" to kinfolkId))
                .awaitCallable()
        }
        Unit
    }.onFailure { AuntieLog.e("Failed to synthesize profile for $kinfolkId", it) }

    suspend fun clearDossierHouseholdNotes(kinfolkId: String): Result<Unit> = runCatchingCancellable {
        AuntieLog.i("Clearing dossier household notes for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        withContext(Dispatchers.IO) {
            functions.getHttpsCallable("clear_dossier_household_notes")
                .call(mapOf("kinfolkId" to kinfolkId))
                .awaitCallable()
        }
        Unit
    }.onFailure { AuntieLog.e("Failed to clear dossier household notes for $kinfolkId", it) }

    /**
     * Stage 2 step 5 (Communicate external send). Sends a one-off email or SMS to an
     * arbitrary recipient via the deployed sendExternalMessage callable (validation +
     * consent gate + provider send + audit, all server-side). Subject is required for
     * email and omitted for SMS by the caller. Returns the channel, the provider
     * message id, and the server-REDACTED recipient (we never echo the plaintext
     * contact back). Fail-loud: a suppressed recipient surfaces as the verbatim
     * server message 'recipient_opted_out', and provider failures surface the
     * provider error. */
    suspend fun sendExternalMessage(
        channel: String,
        to: String,
        subject: String?,
        body: String,
        transactional: Boolean = false,
        mirrorToChannel: Boolean = false,
        /** #2725: the writing voices this message teaches. Null or empty leaves it out (Auntie). */
        trainsVoices: List<String>? = null,
    ): Result<ExternalSendResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = externalSendPayload(channel, to, subject, body, transactional, mirrorToChannel, trainsVoices)
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("sendExternalMessage")
            .call(payload)
            .awaitCallable().data as? Map<String, Any?>
        decodeExternalSendResult(raw, channel)
    }.onFailure { AuntieLog.e("sendExternalMessage failed (channel=$channel)", it) }
    /**
     * #2428: approves and sends a Communicate Email or Text draft through the
     * `sendGeneratedDraft` callable. The server claims the draft, sends it to
     * the address on the household's own record and stamps the draft sent, so
     * there is no address here and no approve write before it. A repeat for a
     * draft that went out answers `already_sent` and sends nothing.
     */
    suspend fun sendGeneratedDraft(
        draftId: String,
        kinfolkId: String,
        body: String,
        subject: String?,
        trainsVoices: List<String>? = null,
    ): Result<com.tribetails.auntieos.ui.communicate.DraftSendResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(draftId.isNotBlank()) { "draftId required" }
        val payload = buildMap<String, Any> {
            put("draftId", draftId)
            put("kinfolkId", kinfolkId)
            put("body", body.trim())
            if (!subject.isNullOrBlank()) put("subject", subject.trim())
            putDraftVoices(trainsVoices)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = try {
            functions.getHttpsCallable("sendGeneratedDraft")
                .call(payload)
                .awaitCallable().data as? Map<String, Any?>
        } catch (e: FirebaseFunctionsException) {
            // #2452: a send that got no answer is told by the refusal's code.
            throw com.tribetails.auntieos.ui.communicate.draftSendFailure(conflictCodeFrom(e.details), e)
        }
        com.tribetails.auntieos.ui.communicate.decodeDraftSendResult(raw)
    }.onFailure { AuntieLog.e("sendGeneratedDraft failed for draft $draftId", it) }
    /**
     * #2061: pushes an approved Communicate "Push" draft to its household via
     * the `sendHouseholdPush` callable. The server applies the household send
     * gate and the household's own settings and says what happened; nothing
     * here predicts a send. Once per draft on the server, so a retry is safe.
     */
    suspend fun sendHouseholdPush(
        kinfolkId: String,
        draftId: String,
        body: String,
        trainsVoices: List<String>? = null,
    ): Result<com.tribetails.auntieos.ui.communicate.HouseholdPushResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any> {
            put("kinfolkId", kinfolkId)
            put("draftId", draftId)
            put("body", body.trim())
            putDraftVoices(trainsVoices)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("sendHouseholdPush")
            .call(payload)
            .awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeHouseholdPushResult(raw)
    }.onFailure { AuntieLog.e("sendHouseholdPush failed", it) }

    /**
     * Stage 2 step 5: records an opt-out for a recipient via the deployed
     * suppressExternalRecipient callable so future sendExternalMessage calls to this
     * recipient are blocked at the source by the server consent gate. Returns the
     * channel and the server-REDACTED recipient. */
    suspend fun suppressExternalRecipient(
        channel: String,
        to: String,
    ): Result<ExternalSuppressResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("suppressExternalRecipient")
            .call(mapOf("channel" to channel, "to" to to))
            .awaitCallable().data as? Map<String, Any?>
        decodeExternalSuppressResult(raw, channel)
    }.onFailure { AuntieLog.e("suppressExternalRecipient failed (channel=$channel)", it) }

    /**
     * Communicate "Recent": recent external sends + engagement counts via the
     * admin-gated listRecentSends callable (external_messages has no client read
     * rule). Counts are bumped by the SendGrid/Twilio webhooks. Fail-loud on error.
     */
    suspend fun listRecentSends(): Result<List<RecentSend>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listRecentSends")
            .call(emptyMap<String, Any?>())
            .awaitCallable().data as? Map<String, Any?>
        decodeRecentSends(raw)
    }.onFailure { AuntieLog.e("listRecentSends failed", it) }

    /**
     * #713: delete one tag from a business_settings vocabulary AND strip it off
     * every record carrying it, through the admin-gated `removeBusinessTag`
     * callable. [scope] is the wire value from [TagScope] ("household" or
     * "pet"), which decides whether the cascade rewrites `kinfolk` or `kin`.
     *
     * Operator ruling: "IF THE TAG IS DELETED THEN IT GOES AWAY COMPLETELY."
     * The vocabulary edit used to be a local list filter saved with the rest of
     * settings, which left every household and pet still carrying the name. It
     * has to be one server-side pass: a fan-out driven from a handset that loses
     * signal halfway leaves the directory in a state the editor cannot describe.
     *
     * Returns how many records were touched, so the screen can say what
     * happened rather than implying it only tidied a list. Fail-loud via
     * Result: the callable strips assignments before it drops the vocabulary
     * row, so a failed call leaves the row on screen and a retry finishes it.
     */
    suspend fun removeBusinessTag(scope: String, name: String): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("removeBusinessTag")
            .call(mapOf("scope" to scope, "name" to name))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("removeBusinessTag: non-map payload")
        (raw["recordsTouched"] as? Number)?.toInt() ?: 0
    }.onFailure { AuntieLog.e("removeBusinessTag failed (scope=$scope)", it) }

    /**
     * #1990: rename one tag on its list (colour and emoji kept) AND on every
     * household (`kinfolk`) or Kin (`kin`) carrying it, through the owner-only
     * `renameBusinessTag` callable. [scope] is the [TagScope] wire value.
     * Answers with the name as stored and how many records were rewritten. A
     * refusal (a name another tag has, an old name gone) is the server's plain
     * sentence; a failure partway is finished by calling again.
     */
    suspend fun renameBusinessTag(scope: String, from: String, to: String): Result<RenamedTag> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("renameBusinessTag")
            .call(mapOf("scope" to scope, "from" to from, "to" to to))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("The rename may have landed. Reload the tags to see.")
        RenamedTag(
            from = raw["from"] as? String ?: from,
            to = raw["to"] as? String ?: to,
            recordsTouched = (raw["recordsTouched"] as? Number)?.toInt() ?: 0,
        )
    }.onFailure { AuntieLog.e("renameBusinessTag failed (scope=$scope)", it) }
    /**
     * #2204 / #2205: add or recolour tags one named tag at a time, through the
     * owner-only `changeBusinessTags` callable, which applies each change to the
     * list AS STORED inside one transaction. This phone's copy of the list is
     * never sent, so a tag added elsewhere is kept, a deleted one stays deleted,
     * and an add made before the list loaded cannot replace it.
     *
     * A refusal (a name already on the list, or a recolour of a tag deleted
     * elsewhere) comes back as the server's plain sentence. Answers with both
     * lists as stored after the write, decoded through the same gate as a read.
     */
    suspend fun changeBusinessTags(changes: List<TagChange>): Result<TagListsAfterChange> = runCatchingCancellable {
        require(changes.isNotEmpty()) { "changeBusinessTags called with no changes" }
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("changeBusinessTags")
            .call(mapOf("changes" to changes.map { it.toWire() }))
            .awaitCallable().data as? Map<String, Any?>
            // The write may have landed: say so in plain words, never the function name.
            ?: error(TAG_LISTS_NOT_RETURNED)
        TagListsAfterChange(
            household = decodeTagDefs(raw["householdTags"]),
            pet = decodeTagDefs(raw["petTags"]),
        )
    }.onFailure { AuntieLog.e("changeBusinessTags failed", it) }

    /**
     * Run-4 #6: dog + cat breed name banks for the Kin breed dropdown, from the
     * `getBreeds` callable (reads the seeded dog_breeds / cat_breeds collections).
     * Fail-loud: a failure propagates via Result so the UI falls back to free-text
     * rather than showing a silent empty dropdown. Mirrors web FirestoreClient.breeds().
     */
    suspend fun getBreeds(): Result<BreedBank> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getBreeds")
            .call(emptyMap<String, Any?>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getBreeds: non-map payload")
        BreedBank(
            dogBreeds = (raw["dogBreeds"] as? List<*>).orEmpty().mapNotNull { it as? String },
            catBreeds = (raw["catBreeds"] as? List<*>).orEmpty().mapNotNull { it as? String },
        )
    }.onFailure { AuntieLog.e("getBreeds failed", it) }

    /**
     * A8 W16/W17: local forecast for the Home weather widgets via the keyless-NWS-backed
     * getLocalWeather callable. Fail-loud via Result so the widget shows a real reason
     * (e.g. "business_address_not_set"), never fake weather. Numbers arrive as Double
     * from the callable. Mirrors web FirestoreClient.getLocalWeather.
     */
    suspend fun getLocalWeather(): Result<com.tribetails.auntieos.data.model.LocalWeather> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getLocalWeather")
            .call(emptyMap<String, Any?>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getLocalWeather: non-map payload")
        val alerts = (raw["alerts"] as? List<*>).orEmpty().mapNotNull { el ->
            val m = el as? Map<*, *> ?: return@mapNotNull null
            val event = m["event"] as? String ?: return@mapNotNull null
            com.tribetails.auntieos.data.model.WeatherAlert(
                event = event,
                severity = m["severity"] as? String ?: "",
                headline = m["headline"] as? String ?: "",
            )
        }
        com.tribetails.auntieos.data.model.LocalWeather(
            city = raw["city"] as? String ?: "",
            state = raw["state"] as? String ?: "",
            tempF = (raw["tempF"] as? Number)?.toInt(),
            humidityPct = (raw["humidityPct"] as? Number)?.toInt(),
            shortForecast = raw["shortForecast"] as? String ?: "",
            isDaytime = raw["isDaytime"] as? Boolean ?: true,
            alerts = alerts,
            observedAtMs = (raw["observedAtMs"] as? Number)?.toLong() ?: 0L,
            cached = raw["cached"] as? Boolean ?: false,
        )
    }.onFailure { AuntieLog.e("getLocalWeather failed", it) }

    /**
     * Run-4 #7b: shared bank of common KinTale checklist items (defaults union the
     * admin-saved `checklist_bank`). Fail-loud via Result so the editor surfaces an
     * error rather than a silent-empty picker. Mirrors web FirestoreClient.listChecklistBank().
     */
    suspend fun getChecklistBank(): Result<List<ChecklistBankItem>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listChecklistBank")
            .call(emptyMap<String, Any?>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("listChecklistBank: non-map payload")
        (raw["items"] as? List<*>).orEmpty().mapNotNull { el ->
            val m = el as? Map<*, *> ?: return@mapNotNull null
            val text = (m["text"] as? String)?.takeIf { it.isNotBlank() } ?: return@mapNotNull null
            ChecklistBankItem(
                id = m["id"] as? String ?: "",
                text = text,
                scope = if (m["scope"] == "PER_VISIT") "PER_VISIT" else "PER_PET",
            )
        }
    }.onFailure { AuntieLog.e("getChecklistBank failed", it) }

    /** Run-4 #7b: persist a custom checklist item to the shared bank ("Save to bank"). */
    suspend fun saveChecklistBankItem(text: String, scope: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        functions.getHttpsCallable("saveChecklistBankItem")
            .call(mapOf("text" to text, "scope" to scope))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("saveChecklistBankItem failed", it) }

    // ── Stage 2 step 6 (Communicate broadcast) ──────────────────────────────
    // Saved audience segments + a multichannel broadcast, all via admin-gated
    // callables (MyTribe functions/src/admin/{audienceSegments,broadcastMessage}).
    // Fail-loud: the no_recipients / broadcast_all_failed sentinels and provider
    // errors surface verbatim through the Result failure.

    suspend fun listAudienceSegments(): Result<List<com.tribetails.auntieos.ui.communicate.AudienceSegment>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listAudienceSegments")
            .call(emptyMap<String, Any?>())
            .awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeSegments(raw)
    }.onFailure { AuntieLog.e("listAudienceSegments failed", it) }

    suspend fun saveAudienceSegment(
        id: String?,
        name: String,
        criteria: com.tribetails.auntieos.ui.communicate.BroadcastCriteria,
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            if (!id.isNullOrBlank()) put("id", id)
            put("name", name)
            put("criteria", criteria.toPayload())
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("saveAudienceSegment").call(payload).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeSavedSegmentId(raw)
    }.onFailure { AuntieLog.e("saveAudienceSegment failed", it) }

    suspend fun deleteAudienceSegment(id: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        functions.getHttpsCallable("deleteAudienceSegment").call(mapOf("id" to id)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("deleteAudienceSegment failed", it) }

    /**
     * Sends one admin-authored message to a whole audience, now.
     *
     * [idempotencyKey] (#814) is minted once per SUBMISSION by
     * `mintBroadcastIdempotencyKey` and held across every attempt at it. It is
     * what makes the single retry in [invokeSend] safe: without it, a retry
     * after a dropped reply puts a second email and a second text in front of
     * every household the segment matched, and neither can be recalled.
     * Optional, so a caller that has not adopted it behaves exactly as it did
     * before, server-minted id, no dedupe, and no retry.
     */
    /** #1610: how many households a broadcast audience reaches, before the send. Writes nothing. */
    suspend fun previewBroadcastAudience(
        segmentId: String?,
        criteria: com.tribetails.auntieos.ui.communicate.BroadcastCriteria?,
    ): Result<com.tribetails.auntieos.ui.communicate.BroadcastAudiencePreview> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            if (!segmentId.isNullOrBlank()) put("segmentId", segmentId)
            if (criteria != null) put("criteria", criteria.toPayload())
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("previewBroadcastAudience").call(payload).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeBroadcastAudiencePreview(raw)
            ?: error("previewBroadcastAudience returned no count")
    }.onFailure { AuntieLog.e("previewBroadcastAudience failed", it) }

    suspend fun broadcastMessage(
        segmentId: String?,
        criteria: com.tribetails.auntieos.ui.communicate.BroadcastCriteria?,
        channels: List<com.tribetails.auntieos.ui.communicate.BroadcastChannel>,
        subject: String?,
        body: String,
        idempotencyKey: String? = null,
        /** #2725: the writing voices this broadcast teaches. Null or empty leaves it out (Auntie). */
        trainsVoices: List<String>? = null,
    ): Result<com.tribetails.auntieos.ui.communicate.BroadcastResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = broadcastPayload(segmentId, criteria, channels, subject, body, idempotencyKey, trainsVoices)
        @Suppress("UNCHECKED_CAST")
        val raw = invokeSend(
            name = "broadcastMessage",
            payload = payload,
            retryOnInternal = !idempotencyKey.isNullOrBlank(),
        ) as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeBroadcastResult(raw)
    }.onFailure { AuntieLog.e("broadcastMessage failed", it) }

    /**
     * #814 / #630: one retry, on INTERNAL only, and only for a keyed send.
     *
     * `INTERNAL` is what the SDK reports for a transport failure, so this client
     * cannot tell "the request never reached the container" from "the fan-out
     * ran and the reply was lost". Retrying repairs the first and double-sends
     * the second, unless the payload carries an `idempotencyKey`, which is what
     * lets the server recognise the second attempt as the same send and answer
     * from the row the first one claimed.
     *
     * So `retryOnInternal` is not a tuning knob. It is false whenever the key is
     * absent, because without the key the retry IS the duplicate. Once, not
     * until it works: a service that is genuinely down should surface as a
     * failure the operator can see rather than as a client that keeps trying.
     * Every other code is rethrown untouched, a deadline included. Mirrors
     * `BookingRepository.invokeCreateMultiDate`, which #646 built for the same
     * reason.
     */
    private suspend fun invokeSend(
        name: String,
        payload: Map<String, Any?>,
        retryOnInternal: Boolean,
    ): Any? {
        try {
            return functions.getHttpsCallable(name).call(payload).awaitCallable().data
        } catch (e: com.google.firebase.functions.FirebaseFunctionsException) {
            if (!retryOnInternal ||
                e.code != com.google.firebase.functions.FirebaseFunctionsException.Code.INTERNAL
            ) {
                throw e
            }
            AuntieLog.w("$name dropped (INTERNAL); retrying once with the same key")
        }
        // The IDENTICAL payload, key included. A retry that re-minted the key
        // would be a brand new send as far as the server is concerned.
        return functions.getHttpsCallable(name).call(payload).awaitCallable().data
    }

    // ── Marketing blasts (scheduled campaigns) ────────────────────────────────
    // Four admin-gated callables in MyTribe
    // (functions/src/admin/{scheduleMarketingBlast,marketingBlasts}.ts). The
    // audience is the SAME CriteriaSchema a broadcast speaks, plus an explicit
    // account-id path; exactly one goes on the wire and the server refuses two.
    // Fail-loud: no_recipients / audience_too_large / already_fired surface
    // verbatim through the Result failure for blastErrorText to render.

    /** Who a blast would reach, without writing anything. */
    suspend fun previewMarketingBlastAudience(
        key: com.tribetails.auntieos.ui.marketing.MarketingKey,
        audience: com.tribetails.auntieos.ui.marketing.BlastAudience,
    ): Result<com.tribetails.auntieos.ui.marketing.BlastReach> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            put("key", key.wire)
            putAll(audience.toPayload())
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("previewMarketingBlastAudience")
            .call(payload).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.marketing.decodeBlastReach(raw)
    }.onFailure { AuntieLog.e("previewMarketingBlastAudience failed", it) }

    /**
     * What a campaign's email will say, rendered the way the send renders it
     * (#1587): the subject, the body, and every merge field the template names with
     * whether something supplies it. Writes nothing and needs no audience.
     */
    suspend fun previewMarketingBlastCopy(
        key: com.tribetails.auntieos.ui.marketing.MarketingKey,
        data: Map<String, Any?>,
    ): Result<com.tribetails.auntieos.ui.marketing.BlastCopyPreview> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("previewMarketingBlastCopy")
            .call(mapOf("key" to key.wire, "data" to data)).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.marketing.decodeBlastCopy(raw)
    }.onFailure { AuntieLog.e("previewMarketingBlastCopy failed", it) }
    /**
     * Schedules a campaign. [data] is the merge context the operator's template
     * for [key] is rendered against, not the message copy itself; [title] is the
     * operator's own name for the campaign and is omitted when blank, because
     * the server's zod requires min(1) when the field is present.
     */
    suspend fun scheduleMarketingBlast(
        key: com.tribetails.auntieos.ui.marketing.MarketingKey,
        fireAtMs: Long,
        audience: com.tribetails.auntieos.ui.marketing.BlastAudience,
        data: Map<String, Any?>,
        title: String?,
        idempotencyKey: String? = null,
    ): Result<com.tribetails.auntieos.ui.marketing.ScheduleBlastResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            put("key", key.wire)
            put("fireAtMs", fireAtMs)
            putAll(audience.toPayload())
            put("data", data)
            if (!title.isNullOrBlank()) put("title", title.trim())
            // #814: becomes the `marketingBlasts/{id}` document id, so a second
            // attempt at this campaign is answered from the blast the first one
            // made rather than queueing a second set of marketing emails.
            if (!idempotencyKey.isNullOrBlank()) put("idempotencyKey", idempotencyKey)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = invokeSend(
            name = "scheduleMarketingBlast",
            payload = payload,
            retryOnInternal = !idempotencyKey.isNullOrBlank(),
        ) as? Map<String, Any?>
        com.tribetails.auntieos.ui.marketing.decodeScheduleResult(raw)
    }.onFailure { AuntieLog.e("scheduleMarketingBlast failed", it) }

    /** Scheduled and sent campaigns, newest fire time first. */
    suspend fun listMarketingBlasts(): Result<List<com.tribetails.auntieos.ui.marketing.MarketingBlastRow>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listMarketingBlasts")
            .call(emptyMap<String, Any?>()).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.marketing.decodeBlasts(raw)
    }.onFailure { AuntieLog.e("listMarketingBlasts failed", it) }

    /**
     * Calls a queued campaign back.
     *
     * #823: the reply says whether the fan-out was PROVEN to have stopped. A
     * cancel that lands while the campaign is still being queued can only ask,
     * and the sweep confirms it within a minute, so this carries that through
     * rather than flattening it to a count the screen would announce as final.
     */
    suspend fun cancelMarketingBlast(
        blastId: String,
    ): Result<com.tribetails.auntieos.ui.marketing.CancelBlastResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("cancelMarketingBlast")
            .call(mapOf("blastId" to blastId)).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.marketing.decodeCancelResult(raw)
    }.onFailure { AuntieLog.e("cancelMarketingBlast failed", it) }
    // ── #823: watching and stopping a broadcast whose fan-out outlived its call
    // `broadcastMessage` sends for fifteen seconds and a cron sweep carries the
    // rest, so a send to a large segment keeps going after the reply. These two
    // are what make that a state the operator can act on rather than only reach.
    /** How far a broadcast has got. One id, not a list: there is no history screen. */
    suspend fun getBroadcastProgress(
        broadcastId: String,
    ): Result<com.tribetails.auntieos.ui.communicate.BroadcastProgress> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getBroadcastProgress")
            .call(mapOf("broadcastId" to broadcastId)).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeBroadcastProgress(broadcastId, raw)
    }.onFailure { AuntieLog.e("getBroadcastProgress failed", it) }
    /**
     * Stops the REMAINDER of a broadcast that is still going.
     *
     * It stops nothing already sent: email and SMS cannot be recalled, and this
     * does not pretend they can. That is the difference from a blast's cancel,
     * which really can take a campaign back because its copies sit in
     * `scheduledNotifications` until their fire time.
     */
    suspend fun stopBroadcast(
        broadcastId: String,
    ): Result<com.tribetails.auntieos.ui.communicate.StopBroadcastResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("stopBroadcast")
            .call(mapOf("broadcastId" to broadcastId)).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.communicate.decodeStopBroadcastResult(raw)
    }.onFailure { AuntieLog.e("stopBroadcast failed", it) }

    // ── Stage 2 step 7 (Inbox conversations / Message Auntie 16.4) ────────────
    // Two-way kinfolk<->auntie threads via admin-gated callables. Fail-loud:
    // errors surface verbatim through the Result failure.

    suspend fun listConversations(): Result<List<com.tribetails.auntieos.ui.inbox.ConversationSummary>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listConversations").call(emptyMap<String, Any?>()).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.inbox.decodeConversations(raw)
    }.onFailure { AuntieLog.e("listConversations failed", it) }

    suspend fun getConversationThread(kinfolkId: String): Result<List<com.tribetails.auntieos.ui.inbox.ThreadMessage>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getConversationThread").call(mapOf("kinfolkId" to kinfolkId)).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.inbox.decodeThread(raw)
    }.onFailure { AuntieLog.e("getConversationThread failed", it) }

    /** [trainsVoices] (#2932): the writing voices this reply teaches; null leaves it to the server (Auntie). */
    suspend fun replyToConversation(kinfolkId: String, body: String, trainsVoices: List<String>? = null): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("replyToConversation").call(
            buildMap<String, Any> {
                put("kinfolkId", kinfolkId)
                put("body", body)
                if (trainsVoices != null) put("trainsVoices", trainsVoices)
            },
        ).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.inbox.decodeReplyMessageId(raw)
    }.onFailure { AuntieLog.e("replyToConversation failed", it) }

    suspend fun markConversationRead(kinfolkId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        functions.getHttpsCallable("markConversationRead").call(mapOf("kinfolkId" to kinfolkId)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("markConversationRead failed", it) }
    /** #1611: puts one thread back in the unread pile (admin flag only; read receipts stay). */
    suspend fun markConversationUnread(kinfolkId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        functions.getHttpsCallable("markConversationUnread").call(mapOf("kinfolkId" to kinfolkId)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("markConversationUnread failed", it) }

    /**
     * Clears the admin-side unread flag on EVERY thread waiting on a reply and
     * returns how many the server actually cleared.
     *
     * The count is the server's own, never a local guess: the callable bounds
     * one call, so a long backlog can leave threads still unread, and the caller
     * re-reads the list rather than assuming an empty inbox. A response with no
     * `cleared` field fails the Result instead of degrading to zero.
     */
    suspend fun markAllThreadsRead(): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("markAllThreadsRead").call(emptyMap<String, Any?>()).awaitCallable().data as? Map<String, Any?>
        com.tribetails.auntieos.ui.inbox.decodeClearedCount(raw)
            ?: error("markAllThreadsRead returned no count")
    }.onFailure { AuntieLog.e("markAllThreadsRead failed", it) }

    /**
     * The audio behind a voicemail or call recording (#1573). Twilio's stored
     * link needs the account's credentials, so the `getRecordingAudio` callable
     * fetches it server-side and returns the bytes; the app plays those. A
     * response with nothing playable fails the Result with the reason instead of
     * handing the player an empty file.
     */
    suspend fun getRecordingAudio(kind: String, id: String): Result<com.tribetails.auntieos.ui.inbox.RecordingAudio> =
        runCatchingCancellable {
            authGate.ensureAuthenticated()
            @Suppress("UNCHECKED_CAST")
            val raw = functions.getHttpsCallable("getRecordingAudio")
                .call(mapOf("kind" to kind, "id" to id)).awaitCallable().data as? Map<String, Any?>
            com.tribetails.auntieos.ui.inbox.decodeRecordingAudio(raw)
                ?: error("This recording has no audio to play.")
        }.onFailure { AuntieLog.e("getRecordingAudio failed for $kind/$id", it) }
    // ── Dashboard widget callables (AO-35/39/40/41) ──────────────────────────
    // Admin-gated MyTribe callables backing the hidden-by-default Home widgets.
    // Fail-loud: every failure (missing Mapbox key, missing supply, etc) rides the
    // Result.failure so the widget surfaces a real reason, never a fake value.

    /**
     * AO-35: optimize [dateYmd]'s (YYYY-MM-DD) route via the optimizeRoute callable.
     * Returns ordered stops + totals, and the fail-loud `unroutable` households that
     * have no serviceAddress. A missing Mapbox key surfaces as the callable's error.
     */
    suspend fun optimizeRoute(dateYmd: String): Result<RouteResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("optimizeRoute")
            .call(mapOf("date" to dateYmd)).awaitCallable().data as? Map<String, Any?>
            ?: error("optimizeRoute: non-map payload")
        decodeRouteResult(raw)
    }.onFailure { AuntieLog.e("optimizeRoute failed", it) }

    /** AO-40: recent expenses + server week/month totals via listExpenses (default last 30 days). */
    suspend fun listExpenses(sinceIso: String? = null): Result<ExpenseSummary> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> { if (!sinceIso.isNullOrBlank()) put("sinceIso", sinceIso) }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listExpenses")
            .call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("listExpenses: non-map payload")
        decodeExpenseSummary(raw)
    }.onFailure { AuntieLog.e("listExpenses failed", it) }

    /** AO-40: quick-log an expense via logExpense; returns the new doc id. occurredAt defaults server-side to now. */
    suspend fun logExpense(
        kind: String,
        amountCents: Int,
        note: String? = null,
        occurredAt: String? = null,
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            put("kind", kind)
            put("amountCents", amountCents)
            if (!note.isNullOrBlank()) put("note", note)
            if (!occurredAt.isNullOrBlank()) put("occurredAt", occurredAt)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("logExpense").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("logExpense: non-map payload")
        raw["id"] as? String ?: error("logExpense: missing id")
    }.onFailure { AuntieLog.e("logExpense failed", it) }

    /** AO-41: supplies + low count (onHand <= par) via listSupplies. */
    suspend fun listSupplies(): Result<SuppliesResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listSupplies")
            .call(emptyMap<String, Any?>()).awaitCallable().data as? Map<String, Any?>
            ?: error(HOME_CARD_UNREADABLE)
        decodeSuppliesResult(raw)
    }.onFailure { AuntieLog.e("listSupplies failed", it) }

    /** AO-41: bump a supply's on-hand by [delta] via adjustSupply (server clamps at 0); returns the new onHand. */
    suspend fun adjustSupply(supplyId: String, delta: Int): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("adjustSupply")
            .call(mapOf("supplyId" to supplyId, "delta" to delta)).awaitCallable().data as? Map<String, Any?>
            ?: error(HOME_CARD_UNREADABLE)
        (raw["onHand"] as? Number)?.toInt() ?: error(HOME_CARD_UNREADABLE)
    }.onFailure { AuntieLog.e("adjustSupply failed", it) }

    /**
     * #2285: add (null [supplyId]) or edit a supply via upsertSupply; returns its id.
     * The owner or an Auntie (ruling 2026-11-14). A supply carries no money field.
     */
    suspend fun upsertSupply(
        supplyId: String?,
        name: String,
        unit: String,
        onHand: Int,
        par: Int,
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            if (!supplyId.isNullOrBlank()) put("supplyId", supplyId)
            put("name", name)
            put("unit", unit)
            put("onHand", onHand)
            put("par", par)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("upsertSupply")
            .call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error(HOME_CARD_UNREADABLE)
        raw["id"] as? String ?: error(HOME_CARD_UNREADABLE)
    }.onFailure { AuntieLog.e("upsertSupply failed", it) }

    /**
     * #2285: add (null [expirationId]) or edit an expiration via upsertExpiration;
     * returns its id. [kinfolkId] is always sent, "" for no household: the server
     * stores what it is given, so an edit that left it out would clear a household.
     */
    suspend fun upsertExpiration(
        expirationId: String?,
        label: String,
        dateIso: String,
        kind: String,
        kinfolkId: String,
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = buildMap<String, Any?> {
            if (!expirationId.isNullOrBlank()) put("expirationId", expirationId)
            put("label", label)
            put("dateIso", dateIso)
            put("kind", kind)
            put("kinfolkId", kinfolkId)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("upsertExpiration")
            .call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error(HOME_CARD_UNREADABLE)
        raw["id"] as? String ?: error(HOME_CARD_UNREADABLE)
    }.onFailure { AuntieLog.e("upsertExpiration failed", it) }

    /** AO-39: upcoming expirations via listExpirations (server sorts by dateIso asc). */
    suspend fun listExpirations(): Result<List<ExpirationItem>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listExpirations")
            .call(emptyMap<String, Any?>()).awaitCallable().data as? Map<String, Any?>
            ?: error(HOME_CARD_UNREADABLE)
        decodeExpirations(raw)
    }.onFailure { AuntieLog.e("listExpirations failed", it) }

    private fun decodeExpirations(raw: Map<String, Any?>): List<ExpirationItem> =
        (raw["expirations"] as? List<*>).orEmpty().mapNotNull { el ->
            val m = el as? Map<*, *> ?: return@mapNotNull null
            ExpirationItem(
                id = (m["_id"] ?: m["id"]) as? String ?: "",
                label = m["label"] as? String ?: "",
                dateIso = m["dateIso"] as? String ?: "",
                kinfolkId = m["kinfolkId"] as? String ?: "",
                kind = m["kind"] as? String ?: "",
            )
        }

    private fun decodeExpense(m: Map<*, *>): Expense = Expense(
        id = (m["_id"] ?: m["id"]) as? String ?: "",
        kind = m["kind"] as? String ?: "",
        amountCents = (m["amountCents"] as? Number)?.toInt() ?: 0,
        note = m["note"] as? String ?: "",
        occurredAt = m["occurredAt"] as? String ?: "",
    )

    private fun decodeExpenseSummary(raw: Map<String, Any?>): ExpenseSummary = ExpenseSummary(
        expenses = (raw["expenses"] as? List<*>).orEmpty().mapNotNull { (it as? Map<*, *>)?.let(::decodeExpense) },
        weekTotalCents = (raw["weekTotalCents"] as? Number)?.toInt() ?: 0,
        monthTotalCents = (raw["monthTotalCents"] as? Number)?.toInt() ?: 0,
    )

    private fun decodeSupply(m: Map<*, *>): Supply = Supply(
        id = (m["_id"] ?: m["id"]) as? String ?: "",
        name = m["name"] as? String ?: "",
        onHand = (m["onHand"] as? Number)?.toInt() ?: 0,
        par = (m["par"] as? Number)?.toInt() ?: 0,
        unit = m["unit"] as? String ?: "",
    )

    private fun decodeSuppliesResult(raw: Map<String, Any?>): SuppliesResult = SuppliesResult(
        supplies = (raw["supplies"] as? List<*>).orEmpty().mapNotNull { (it as? Map<*, *>)?.let(::decodeSupply) },
        lowCount = (raw["lowCount"] as? Number)?.toInt() ?: 0,
    )

    private fun decodeRouteResult(raw: Map<String, Any?>): RouteResult = RouteResult(
        stops = (raw["stops"] as? List<*>).orEmpty().mapNotNull { el ->
            val m = el as? Map<*, *> ?: return@mapNotNull null
            RouteStop(
                order = (m["order"] as? Number)?.toInt() ?: 0,
                sessionId = m["sessionId"] as? String ?: "",
                kinfolkId = m["kinfolkId"] as? String ?: "",
                household = m["household"] as? String ?: "",
                address = m["address"] as? String ?: "",
                arrivalEta = m["arrivalEta"] as? String ?: "",
            )
        },
        totalMiles = (raw["totalMiles"] as? Number)?.toDouble() ?: 0.0,
        totalMinutes = (raw["totalMinutes"] as? Number)?.toInt() ?: 0,
        unroutable = (raw["unroutable"] as? List<*>).orEmpty().mapNotNull { el ->
            val m = el as? Map<*, *> ?: return@mapNotNull null
            UnroutableStop(
                sessionId = m["sessionId"] as? String ?: "",
                household = m["household"] as? String ?: "",
                reason = m["reason"] as? String ?: "",
            )
        },
    )

    /**
     * Home's "KinTales pending": the three newest drafts still waiting on a
     * decision. #1563: an approved or already-sent draft is not pending, and the
     * panel's rows and its "Review & send" button now open what they list, so
     * listing one would open a draft there is nothing left to do with. #1850:
     * the same read as the count, so a run of decided drafts cannot leave the
     * list at "Newest 0 of 12".
     */
    suspend fun getRecentDrafts(): Result<List<Draft>> = getWaitingDrafts()
        // #1629: the same rule as the count beside it (pendingDraftCountOf), so a
        // content-less shell is neither a row nor counted.
        // #1999: KinTale drafts only, as the count.
        .map { drafts -> drafts.filter { it.isKinTaleDraft && it.isUnsent && it.generatedCopy.isNotBlank() }.take(3) }
        .onFailure { AuntieLog.e("Failed to get recent drafts", it) }
    /**
     * #1563: the newest [limit] `generated_drafts` docs that have NOT been sent,
     * decoded from both spellings ([draftFromFields]). Home's "KinTales pending"
     * reads three; the KinTales list reads [GENERATED_DRAFTS_LIST_MAX], the same
     * cap the web list uses.
     *
     * A draft already sent as a KinTale (`publishedReportId` set) is dropped: the
     * household has the report, and the KinTales list shows that instead.
     */
    suspend fun getGeneratedDrafts(limit: Int = GENERATED_DRAFTS_LIST_MAX): Result<List<Draft>> = runCatchingCancellable {
        AuntieLog.d("Fetching generated drafts (limit $limit)")
        authGate.ensureAuthenticated()
        scoped.scopedQuery(
            "generated_drafts",
            field = "kinfolk_id",
            // Stage-0I sandbox: rules DENY an unfiltered list of generated_drafts, so
            // constrain to this tribe's own drafts (the doc's snake_case `kinfolk_id`
            // field == testScope; see generate.js). Sort + cap client-side to avoid a
            // composite (kinfolk_id, createdOn) index; the sandbox draft set is tiny.
            sandbox = { q ->
                q.get().await().documents
                    .map { draftFromFields(it.id, it.data.orEmpty()) }
                    .filterNot { it.isPublished }
                    .sortedByDescending { it.createdOn }
                    .take(limit)
            },
            unscoped = { col ->
                col.orderBy("createdOn", com.google.firebase.firestore.Query.Direction.DESCENDING)
                    .limit(limit.toLong())
                    .get().await().documents
                    .map { draftFromFields(it.id, it.data.orEmpty()) }
                    .filterNot { it.isPublished }
            },
        )
    }.onFailure { AuntieLog.e("Failed to get generated drafts", it) }
    /** #1563: one `generated_drafts` doc by id, both spellings, or null when it is gone. */
    suspend fun getGeneratedDraft(draftId: String): Result<Draft?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(draftId.isNotBlank()) { "draftId required" }
        val snap = firestore.collection("generated_drafts").document(draftId).get().await()
        if (snap.exists()) draftFromFields(snap.id, snap.data.orEmpty()) else null
    }.onFailure { AuntieLog.e("Failed to read draft $draftId", it) }
    /**
     * #1563: send a generated KinTale draft to its household. The
     * `publishGeneratedDraft` callable writes the SENT `kin_care_reports` doc the
     * portal lists and marks the draft sent, in one transaction, and answers a
     * repeat with the first report's id. Returns that report id.
     */
    suspend fun publishGeneratedDraft(
        draftId: String,
        bodyCopy: String,
        title: String,
        trainsVoices: List<String>? = null,
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(draftId.isNotBlank()) { "draftId required" }
        val payload = buildMap<String, Any> {
            put("draftId", draftId)
            put("bodyCopy", bodyCopy)
            if (title.isNotBlank()) put("title", title.trim())
            putDraftVoices(trainsVoices)
        }
        val raw = functions.getHttpsCallable("publishGeneratedDraft").call(payload).awaitCallable().data as? Map<*, *>
        (raw?.get("reportId") as? String)?.takeIf { it.isNotBlank() }
            ?: error("publishGeneratedDraft returned no reportId")
    }.onFailure { AuntieLog.e("Failed to send draft $draftId", it) }
    /** #1563: delete an unsent generated draft. The server refuses one already sent. */
    suspend fun deleteGeneratedDraft(draftId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(draftId.isNotBlank()) { "draftId required" }
        functions.getHttpsCallable("deleteGeneratedDraft").call(mapOf("draftId" to draftId)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete draft $draftId", it) }

    suspend fun getKinfolkCount(): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedRead(
            "kinfolk",
            // Only kinfolk/{testTribeId} is reachable; count is 0 or 1.
            sandbox = { doc -> if (doc.exists()) 1 else 0 },
            unscoped = { col -> col.get().await().size() },
        )
    }.onFailure { AuntieLog.e("Failed to get kinfolk count", it) }

    suspend fun getKinCount(): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedCount("kin")
    }.onFailure { AuntieLog.e("Failed to get kin count", it) }

    /**
     * Home's "KinTales to review". #1629: counted from the same read and the same
     * rule as the "KinTales pending" rows ([pendingDraftCountOf]), the way the
     * web stat row does. It used to be a server-side count of
     * `status == "pending"`, so a generate.js draft (`generated`, snake_case
     * copy) could never be counted.
     */
    suspend fun getPendingDraftCount(): Result<Int> = getWaitingDrafts()
        .mapCatching { pendingDraftCountOf(it) + getDraftReportCount().getOrThrow() }
        .onFailure { AuntieLog.e("Failed to get pending draft count", it) }
    /**
     * #2915: every generated draft still waiting to be sent, read by its status
     * and not out of the newest [GENERATED_DRAFTS_LIST_MAX] of every kind, so a
     * draft behind fifty newer ones is still counted. Newest first. A read that
     * hits [WAITING_DRAFTS_LIST_MAX] returns that many; Home's count is then a
     * floor, which the web says out loud.
     */
    suspend fun getWaitingDrafts(): Result<List<Draft>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedQuery(
            "generated_drafts",
            field = "kinfolk_id",
            sandbox = { q ->
                q.get().await().documents
                    .map { draftFromFields(it.id, it.data.orEmpty()) }
                    .filter { it.isUnsent }
                    .sortedByDescending { it.createdOn }
            },
            unscoped = { col ->
                col.whereIn("status", WAITING_DRAFT_STATUSES)
                    .limit(WAITING_DRAFTS_LIST_MAX.toLong())
                    .get().await().documents
                    .map { draftFromFields(it.id, it.data.orEmpty()) }
                    .filter { it.isUnsent }
                    .sortedByDescending { it.createdOn }
            },
        )
    }.onFailure { AuntieLog.e("Failed to get waiting drafts", it) }
    /**
     * #2915: how many visit KinTales are still in DRAFT, whatever their date.
     * They are KinTale drafts waiting to be sent like a generated one, and the
     * KinTales list shows them under Drafts, so Home's count includes them.
     */
    suspend fun getDraftReportCount(): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedCount(
            "kin_care_reports",
            sandbox = { snap -> snap.documents.count { (it.getString("status") ?: "").trim().equals("DRAFT", ignoreCase = true) } },
            unscoped = { whereIn("status", KINTALE_DRAFT_REPORT_STATUSES).limit(KINTALE_DRAFT_REPORTS_MAX.toLong()) },
        )
    }.onFailure { AuntieLog.e("Failed to count draft KinTales", it) }

    // Business/Operational Settings
    suspend fun getBusinessSettings(): Result<BusinessSettings> = runCatchingCancellable {
        AuntieLog.d("Fetching business settings")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("business_settings")
            .document("business_settings")
            .get()
            .await()

        if (snapshot.exists()) {
            snapshot.toObject(BusinessSettings::class.java) ?: BusinessSettings()
        } else {
            AuntieLog.i("Business settings document not found, returning defaults")
            BusinessSettings()
        }
    }.onFailure { AuntieLog.e("Failed to get business settings", it) }

    /**
     * ISSUE #1608: is "Verify arrival and departure" on, read the way the server
     * reads it? Off the RAW snapshot rather than [BusinessSettings], because the
     * model defaults the field to `true` for the Settings editor while the
     * server treats an absent key as off (`arrivalVerification.ts`). Reading
     * the model would refuse a Complete the server would accept.
     */
    suspend fun getArrivalRuleRequired(): Result<Boolean> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("business_settings")
            .document("business_settings")
            .get()
            .await()
        com.tribetails.auntieos.domain.arrivalRuleRequired(
            if (snapshot.exists()) snapshot.get("requireArrivalDepartureVerification") else null,
        )
    }.onFailure { AuntieLog.e("Failed to read the arrival rule", it) }

    /**
     * The Google Calendar sync's last-run receipt, read straight off the same
     * business_settings doc. Null when no sync has ever been stamped.
     *
     * Read from the RAW snapshot rather than through [BusinessSettings], on
     * purpose: a receipt field living on that model could be rewritten from
     * stale in-memory state, silently replacing a newer stamp. That used to be
     * the immediate hazard, because settings saves wrote the model as a whole
     * object; [updateBusinessSettingsFields] now writes only changed fields, and
     * only fields `BUSINESS_SETTINGS_DIFF_FIELDS` names. Keeping the receipt off
     * the model therefore still holds, and now holds by construction rather than
     * by everyone remembering. Only `syncGoogleCalendarBusyEvents` writes these
     * four fields. See `mytribe/functions/CALLABLE_CONTRACT.md`.
     */
    suspend fun getCalendarSyncRun(): Result<CalendarSyncRun?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("business_settings")
            .document("business_settings")
            .get()
            .await()
        calendarSyncRunFrom(
            ranAt = snapshot.getString("calendarSyncLastRunAt"),
            status = snapshot.getString("calendarSyncLastStatus"),
            imported = snapshot.getLong("calendarSyncLastImported")?.toInt(),
            error = snapshot.getString("calendarSyncLastError"),
        )
    }.onFailure { AuntieLog.e("Failed to read calendar sync receipt", it) }

    /**
     * Saves ONLY the settings fields that actually changed, through the
     * `saveBusinessSettings` callable (#1593).
     *
     * THE CALLABLE IS THE ONLY WAY IN. `firestore.rules` denies
     * `business_settings/business_settings` to every client, and the server
     * checks every field (`mytribe/functions/src/lib/businessSettingsChecks.ts`)
     * before it writes anything. A refusal comes back as a
     * [com.google.firebase.functions.FirebaseFunctionsException] whose message
     * is the operator's sentence and whose `details` carry
     * `{ code: "settings_refused", field, refusals }`; it reaches the caller
     * intact ([com.tribetails.auntieos.ui.admin.settingsRefusalOf] reads it).
     *
     * WHY A DIFF AND NOT THE MODEL is unchanged since this replaced a whole-model
     * `.set(settings, merge())`: a screen that loaded
     * the doc an hour ago would write every field back at the value it read,
     * reverting whatever changed since. [businessSettingsFieldChanges] builds the
     * map; each caller diffs against the copy it loaded and advances that
     * baseline only after a save the server accepted.
     *
     * The SERVER stamps `updatedAt` / `updatedBy` and owns the write shape
     * (nested maps merge key by key, the KinCare rate card replaces whole); this
     * client sends neither stamp. [updatedBy] only labels the log line.
     *
     * [businessSettingsWireChanges] turns each value into what the callable
     * serializer can carry, under the field names Firestore used.
     *
     * An empty [changes] is a caller bug, not a no-op to absorb: the server
     * refuses it, and every caller skips the call outright when the diff is
     * empty.
     *
     * The calendar-sync receipt fields stay unreachable from here: a write can
     * only name a field `BUSINESS_SETTINGS_DIFF_FIELDS` names, and the server
     * refuses them by name besides.
     */
    suspend fun updateBusinessSettingsFields(
        changes: Map<String, Any?>,
        updatedBy: String = "admin",
    ): Result<Unit> = runCatchingCancellable {
        require(changes.isNotEmpty()) { "updateBusinessSettingsFields called with no changed fields" }
        AuntieLog.i("Updating business settings by $updatedBy: ${changes.keys.joinToString()}")
        authGate.ensureAuthenticated()
        val wire = businessSettingsWireChanges(changes)
        functions.getHttpsCallable("saveBusinessSettings")
            .call(mapOf("changes" to wire))
            .awaitCallable()
        AuntieLog.d("Business settings saved successfully")
        Unit
    }.onFailure { AuntieLog.e("Failed to save business settings", it) }

    // Coverage Package Builder config (visit menu + coverage rules). Single doc
    // coverage_package_config/config, same posture as business_settings: direct
    // client SDK get/set gated by firestore.rules (write: isAuntie). A missing
    // doc (or an empty menu) resolves to the shipped defaults via withDefaults().
    suspend fun getCoveragePackageConfig(): Result<CoveragePackageConfig> = runCatchingCancellable {
        AuntieLog.d("Fetching coverage package config")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("coverage_package_config")
            .document("config")
            .get()
            .await()

        if (snapshot.exists()) {
            (snapshot.toObject(CoveragePackageConfig::class.java) ?: CoveragePackageConfig()).withDefaults()
        } else {
            AuntieLog.i("Coverage package config not found, returning defaults")
            CoveragePackageConfig().withDefaults()
        }
    }.onFailure { AuntieLog.e("Failed to get coverage package config", it) }

    /**
     * Writes ONLY the coverage-config fields that actually changed, plus the stamp.
     *
     * This replaced a whole-model `saveCoveragePackageConfig(config)` whose
     * `.set(config, merge())` carried the whole [CoveragePackageConfig] on every
     * save — the shape [updateHouseholdFields], [updateKinfolkFields] and
     * [updateBusinessSettingsFields] each removed from their own collection.
     * `CoveragePackageConfigDiff.kt` says which fields exist, why the blast radius
     * on THIS document was small, and which two losses the diff actually closes.
     *
     * `updatedAt` is STAMPED here, never round-tripped from the value that was
     * read. ISO-8601 String rather than `serverTimestamp()`, because
     * `CoveragePackageConfig.updatedAt` is a `String` and the React admin parses it
     * as one (`auntieos-admin/src/api/coveragePackage.ts`).
     *
     * MERGE STAYS, and now earns its comment. It is what leaves the legacy `rules`
     * field on an old document alone — neither client models it, so neither can
     * name it, and only merge preserves a field the client cannot name. It was
     * never what made a whole-model write safe.
     *
     * An empty [changes] is a caller bug, not a no-op to absorb: such a write could
     * only move the stamp, claiming a change that never happened. The ViewModel
     * skips the call outright when the diff is empty.
     */
    suspend fun updateCoveragePackageConfigFields(
        changes: Map<String, Any?>,
        updatedBy: String = "admin",
    ): Result<Unit> = runCatchingCancellable {
        require(changes.isNotEmpty()) { "updateCoveragePackageConfigFields called with no changed fields" }
        AuntieLog.i("Updating coverage package config by $updatedBy: ${changes.keys.joinToString()}")
        authGate.ensureAuthenticated()
        val payload: Map<String, Any?> = changes + mapOf(
            "updatedAt" to getCurrentTimestamp(),
            "updatedBy" to updatedBy,
        )
        firestore.collection("coverage_package_config")
            .document("config")
            .set(payload, com.google.firebase.firestore.SetOptions.merge())
            .await()
        AuntieLog.d("Coverage package config saved successfully")
        Unit
    }.onFailure { AuntieLog.e("Failed to save coverage package config", it) }

    private fun getCurrentTimestamp(): String {
        return java.time.Instant.now().toString()
    }

    // --- Media Storage Management ---

    suspend fun getMediaFiles(entityId: String, entityType: MediaEntityType): Result<List<MediaFile>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("media_files")
            .whereEqualTo("entityId", entityId)
            .whereEqualTo("entityType", entityType.name)
            .orderBy("uploadedAt", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .get()
            .await()
        snapshot.toObjects(MediaFile::class.java)
    }.onFailure { AuntieLog.e("Failed to get media files", it) }

    /** #13 Gallery: ALL business media (every entity). Test-admin sandbox: scoped to the
     *  test kinfolk's media via [ScopedFirestore.scopedQuery]; the operator gets the full collection. */
    suspend fun getAllMedia(): Result<List<MediaFile>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedQuery("media_files").toObjects(MediaFile::class.java)
    }.onFailure { AuntieLog.e("Failed to get all media", it) }

    /**
     * #13 Gallery / #447: set the kin tagged in a media file.
     *
     * SERVER-BOUND since #447. This used to be a bare
     * `.update("taggedKinIds", ids)` straight onto the document, which meant
     * nothing checked that a tagged kin existed, or even belonged to the
     * household whose photo it is, and no audit entry was written. The
     * `saveMediaTags` callable enforces both, `firestore.rules` now REFUSES any
     * client update that touches the key, and the React admin's tag dialog
     * calls the same callable with the same payload, so the two clients cannot
     * drift apart again.
     *
     * The payload is the COMPLETE list after the edit, never a delta; an empty
     * list clears every tag. Returns the list AS STORED (the server
     * de-duplicates), so the caller reflects what actually landed rather than
     * what it hoped to send.
     */
    suspend fun updateMediaTags(mediaFileId: String, taggedKinIds: List<String>): Result<List<String>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val raw = functions.getHttpsCallable("saveMediaTags")
            .call(mapOf("mediaFileId" to mediaFileId, "taggedKinIds" to taggedKinIds))
            .awaitCallable().data as? Map<*, *>
        // Fall back to the sent list rather than to EMPTY on an unreadable
        // response: the write succeeded (no exception reached here), and
        // reporting "no tags" would repaint the grid as though it had failed.
        (raw?.get("taggedKinIds") as? List<*>)?.mapNotNull { it as? String } ?: taggedKinIds
    }.onFailure { AuntieLog.e("Failed to update media tags", it) }

    suspend fun saveMediaFile(mediaFile: MediaFile): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val mode = authGate.requireTestMode()
        val docRef = firestore.collection("media_files").document()
        // Stage 0I: a test admin must stamp kinfolkId == testTribeId so the sandbox
        // rules (testOwnsIncoming) allow the write; the operator writes no scope.
        // kinfolkId is now a typed MediaFile field, so a single set() carries it
        // (replaces the prior second SetOptions.merge write from before the field existed).
        val newMediaFile = mediaFile
            .copy(id = docRef.id, uploadedAt = getCurrentTimestamp())
            .withSandboxScope(mode.kinfolkScopeFilter())
        docRef.set(newMediaFile).await()
        // Operator ruling 2026-07-31: Kinfolk do not "own" media, so a KIN/BUSINESS/
        // ... upload's kinfolkId must be ABSENT, never blank. MediaFile#kinfolkId is
        // a non-nullable `var kinfolkId: String = ""`, so the set() above always
        // WRITES the key -- a data class field cannot omit itself. Delete it right
        // after create when blank (hasBlankKinfolkId, domain/MediaScope.kt) rather
        // than leave "": that is the exact equality-on-empty-string Firestore trap
        // HANDOFF_2026-07-25 documents for invoiceId (a doc stamped "" and one that
        // never had the field read as two different things to a future query).
        // Never fires for a sandbox test-admin write: withSandboxScope above always
        // stamps a real, non-blank testTribeId when that mode is active.
        // #593 folds its own blank-field cleanup into the same update. The
        // gpsStrip* fields describe an ASYNCHRONOUS step that only applies to
        // video; on an image there is no such step, and `MediaFile` is a data
        // class, so `set()` above always writes the keys. Leaving `""` behind
        // would make every photo indistinguishable from a video whose strip
        // state was lost -- the same equality-on-empty-string trap kinfolkId
        // documents. Deleted, a blank means "no async strip applies here".
        val blankFields = mutableMapOf<String, Any>()
        if (newMediaFile.hasBlankKinfolkId()) {
            blankFields["kinfolkId"] = FieldValue.delete()
        }
        if (newMediaFile.gpsStripStatus.isBlank()) {
            blankFields["gpsStripStatus"] = FieldValue.delete()
            blankFields["gpsStripAttempts"] = FieldValue.delete()
            blankFields["gpsStripError"] = FieldValue.delete()
        }
        if (blankFields.isNotEmpty()) {
            docRef.update(blankFields).await()
        }
        docRef.id
    }.onFailure { AuntieLog.e("Failed to save media file", it) }

    /**
     * #397 S2: server-bound delete, the destructive twin of setMediaProfilePhoto.
     *
     * This used to be a raw `document(mediaFileId).delete()`, and that left a
     * DANGLING PROFILE PHOTO: setMediaProfilePhoto stamps kinfolk/kin
     * .profilePictureUrl (or users/{uid}.photoUrl) with this doc's storageUrl,
     * so dropping the row alone left the profile rendering a photo the gallery
     * had forgotten, with nothing left in the app able to clear it. The callable
     * deletes the row and clears that field in one atomic batch, and only when
     * it actually points at this file. It also writes the audit entry a client
     * delete never could, which matters more here than anywhere, because the
     * deleted row is otherwise the only record that the file existed.
     *
     * The Cloudinary asset itself is deliberately left in place; see the
     * function's own header for why.
     */
    suspend fun deleteMediaFile(mediaFileId: String, entityId: String = ""): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val args = mutableMapOf<String, Any>("mediaFileId" to mediaFileId)
        // Sent only when the caller is entity-scoped. Blank would fail the
        // server's own min(1) validation, so it is omitted rather than padded.
        if (entityId.isNotBlank()) args["entityId"] = entityId
        functions.getHttpsCallable("deleteMediaFile").call(args).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete media file", it) }

    /**
     * #397 S3: rewrite one media file's caption.
     *
     * NEITHER CLIENT COULD DO THIS BEFORE. `description` was written once, at
     * upload, and never again, so a typo or the wrong pet's name was permanent.
     *
     * A TARGETED SINGLE-FIELD UPDATE, never a `set(mediaFile)` rebuilt from
     * screen state. That is the trap this codebase has hit repeatedly: an edit
     * screen rebuilds the model from the fields it renders and silently blanks
     * every field it has no control for. `media_files` docs carry width/height/
     * cloudinaryPublicId/tags/taggedKinIds that no caption editor shows, and
     * `taggedKinIds` is server-bound, so a whole-document write would be REFUSED
     * by firestore.rules outright.
     *
     * No callable: the rules already allow an isAuntie() update on every key
     * except taggedKinIds, and a caption has no cross-collection consequence
     * (unlike delete and set-profile, which do, and therefore are callables).
     * The web client writes the identical single-key update.
     */
    suspend fun updateMediaFileDescription(mediaFileId: String, description: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("media_files").document(mediaFileId)
            .update("description", description.trim())
            .await()
        Unit
    }.onFailure { AuntieLog.e("Failed to update media caption for $mediaFileId", it) }

    // --- Location Tracking Management ---

    suspend fun saveVisitRoute(route: VisitRoute): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        // Respect caller-supplied id so the route shell persisted at startTracking
        // becomes the same doc updated at saveRoute end-of-visit. Prevents orphan
        // LocationCheckpoint rows whose routeId references a route id that didn't
        // yet exist when the checkpoint was written.
        val docRef = if (route.id.isNotBlank()) {
            firestore.collection("visit_routes").document(route.id)
        } else {
            firestore.collection("visit_routes").document()
        }
        val newRoute = route.copy(
            id = docRef.id,
            createdAt = if (route.createdAt.isBlank()) getCurrentTimestamp() else route.createdAt,
            updatedAt = getCurrentTimestamp()
        )
        docRef.set(newRoute).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to save visit route", it) }

    suspend fun getVisitRoute(routeId: String): Result<VisitRoute?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("visit_routes").document(routeId).get().await()
        snapshot.toObject(VisitRoute::class.java)
    }.onFailure { AuntieLog.e("Failed to get visit route", it) }

    suspend fun getVisitRoutesForKinfolk(kinfolkId: String): Result<List<VisitRoute>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("visit_routes")
            .whereEqualTo("kinfolkId", kinfolkId)
            .orderBy("startTime", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .get()
            .await()
        snapshot.toObjects(VisitRoute::class.java)
    }.onFailure { AuntieLog.e("Failed to get visit routes", it) }

    suspend fun saveLocationCheckpoint(checkpoint: LocationCheckpoint): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("location_checkpoints").document()
        val newCheckpoint = checkpoint.copy(
            id = docRef.id,
            timestamp = if (checkpoint.timestamp.isBlank()) getCurrentTimestamp() else checkpoint.timestamp
        )
        docRef.set(newCheckpoint).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to save location checkpoint", it) }

    suspend fun getCheckpointsForRoute(routeId: String): Result<List<LocationCheckpoint>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("location_checkpoints")
            .whereEqualTo("routeId", routeId)
            .orderBy("timestamp")
            .get()
            .await()
        snapshot.toObjects(LocationCheckpoint::class.java)
    }.onFailure { AuntieLog.e("Failed to get checkpoints", it) }

    suspend fun getLocationSharingPreferences(kinfolkId: String): Result<LocationSharingPreferences?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("location_sharing_preferences")
            .whereEqualTo("kinfolkId", kinfolkId)
            .get()
            .await()
        snapshot.toObjects(LocationSharingPreferences::class.java).firstOrNull()
    }.onFailure { AuntieLog.e("Failed to get location sharing preferences", it) }

    suspend fun saveLocationSharingPreferences(preferences: LocationSharingPreferences): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val timestamp = getCurrentTimestamp()

        if (preferences.id.isBlank()) {
            val docRef = firestore.collection("location_sharing_preferences").document()
            val newPrefs = preferences.copy(
                id = docRef.id,
                updatedAt = timestamp
            )
            docRef.set(newPrefs).await()
        } else {
            val updatedPrefs = preferences.copy(
                updatedAt = timestamp
            )
            firestore.collection("location_sharing_preferences").document(preferences.id).set(updatedPrefs).await()
        }
        Unit
    }.onFailure { AuntieLog.e("Failed to save location sharing preferences", it) }

    suspend fun getVisitRoutesForSession(sessionId: String): Result<List<VisitRoute>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("visit_routes")
            .whereEqualTo("kinCareSessionId", sessionId)
            .orderBy("startTime", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .get()
            .await()
        snapshot.toObjects(VisitRoute::class.java)
    }.onFailure { AuntieLog.e("Failed to get visit routes for session $sessionId", it) }

    // --- Household Data ---

    /**
     * Every household record, for the vet clinics manager's per-clinic usage
     * badge. Bounded at 500, the same cap the other admin catalogs use.
     *
     * KNOWN LIMIT, logged as follow-up rather than papered over: this is a
     * full-collection scan and the cap silently under-reports once a tribe
     * passes it, on the one screen whose job is saying how far a correction
     * travels. A server-side count is the real answer; a bigger cap would be
     * the same defect further away.
     */
    suspend fun getAllHouseholdData(): Result<List<HouseholdData>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("household_data").limit(500).get().await()
            .toObjects(HouseholdData::class.java)
    }.onFailure { AuntieLog.e("Failed to read household data", it) }
    suspend fun getHouseholdData(kinfolkId: String): Result<HouseholdData?> = runCatchingCancellable {
        AuntieLog.d("Fetching household data for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("household_data")
            .whereEqualTo("kinfolkId", kinfolkId)
            .limit(1)
            .get()
            .await()
        snapshot.documents.firstOrNull()?.toObject(HouseholdData::class.java)
    }.onFailure { AuntieLog.e("Failed to get household data for $kinfolkId", it) }

    /**
     * CREATES the household's first record, at `household_data/{kinfolkId}`
     * (#2289): ONE record per household. The portal's vet pick makes its record
     * at that same id (`writeHouseholdVetClinicId`), and this used to mint an
     * auto id, so a save from a screen that loaded with no record, after the
     * household had picked a vet, made a second record and the two sides read
     * different ones. `firestore.rules` refuses a create at any other id.
     *
     * A MERGE of what the operator filled in ([householdCreateFields]), inside a
     * transaction that reads the document first. A whole-model write here would
     * put `primaryVetClinicId = ""` over the vet the household just picked.
     * `toObject(HouseholdData::class.java)` and the React reader both read a
     * missing field as blank.
     *
     * EDITING an existing record goes through [updateHouseholdFields]. This used
     * to take that path too, `.set(loadedModel.copy(updatedAt = now), merge())`,
     * and that whole-model write is what silently reverted concurrent web edits.
     * The non-blank id now fails loud rather than quietly re-opening it.
     *
     * RETURNS THE DOCUMENT ID, and that return value is load-bearing. It used
     * to be `Result<Unit>`, so the caller's in-memory record kept a blank id and
     * a second press of Save took this create branch AGAIN. Handing the id back
     * is what lets the caller switch to the edit path on the second save.
     */
    suspend fun saveHouseholdData(data: HouseholdData): Result<String> = runCatchingCancellable {
        require(data.id.isBlank()) {
            "saveHouseholdData creates; edit ${data.id} through updateHouseholdFields"
        }
        require(data.kinfolkId.isNotBlank()) { "saveHouseholdData needs the household's id" }
        authGate.ensureAuthenticated()
        val timestamp = getCurrentTimestamp()
        val docRef = firestore.collection("household_data").document(data.kinfolkId)
        firestore.runTransaction { txn ->
            val recordExists = txn.get(docRef).exists()
            txn.set(
                docRef,
                householdCreateFields(data, timestamp, recordExists),
                com.google.firebase.firestore.SetOptions.merge(),
            )
        }.await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to save household data for ${data.kinfolkId}", it) }

    /**
     * Writes ONLY the household fields that actually changed, plus the stamp.
     *
     * `SetOptions.merge()` protects fields OUTSIDE the written map and does
     * NOTHING about stale fields inside it, so handing it a model read minutes
     * ago writes every one of those fields back at its old value. That silently
     * reverted whatever the React admin changed in between - including
     * `primaryVetClinicId`, the clinic a sitter phones in an emergency. React
     * reached the same conclusion first and says why
     * (`auntieos-admin/src/api/householdData.ts:110-127`, citing the 2026-07-20
     * `familyKinPath` loss). [householdFieldChanges] builds the map.
     *
     * `updatedAt` is STAMPED here, never round-tripped from the value that was
     * read, so it cannot freeze and lie about when the record last changed (the
     * rule [updateKinfolk] documents). It stays an ISO-8601 String rather than
     * `serverTimestamp()`: `HouseholdData.updatedAt` is a `String` and the React
     * port parses it as one, so a Timestamp here would be type drift, not a fix.
     *
     * An empty [changes] is a caller bug, not a no-op to absorb: such a write
     * could only move the stamp, claiming a change that never happened. The
     * ViewModel skips the call outright when nothing was edited.
     */
    suspend fun updateHouseholdFields(
        documentId: String,
        changes: Map<String, String>,
    ): Result<Unit> = runCatchingCancellable {
        require(documentId.isNotBlank()) { "updateHouseholdFields needs a household_data document id" }
        require(changes.isNotEmpty()) { "updateHouseholdFields called with no changed fields" }
        authGate.ensureAuthenticated()
        val payload: Map<String, Any> = changes + mapOf("updatedAt" to getCurrentTimestamp())
        firestore.collection("household_data").document(documentId)
            .set(payload, com.google.firebase.firestore.SetOptions.merge())
            .await()
        AuntieLog.d("Household $documentId updated: ${changes.keys.joinToString()}")
        Unit
    }.onFailure { AuntieLog.e("Failed to update household data $documentId", it) }

    // --- Media Albums ---

    suspend fun getMediaAlbums(entityId: String, entityType: MediaEntityType): Result<List<MediaAlbum>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("media_albums")
            .whereEqualTo("entityId", entityId)
            .whereEqualTo("entityType", entityType.name)
            .orderBy("sortOrder")
            .get()
            .await()
        snapshot.toObjects(MediaAlbum::class.java)
    }.onFailure { AuntieLog.e("Failed to get media albums", it) }

    // --- Dynamic Field Definitions ---

    suspend fun getFieldDefinitions(targetEntity: TargetEntity? = null): Result<List<FieldDefinition>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val base = firestore.collection("field_definitions")
            .whereEqualTo("isActive", true)
        val query = if (targetEntity != null) {
            base.whereEqualTo("targetEntity", targetEntity.name)
        } else {
            base
        }
        val snapshot = query.get().await()
        snapshot.toObjects(FieldDefinition::class.java).sortedBy { it.sortOrder }
    }.onFailure { AuntieLog.e("Failed to get field definitions", it) }

    suspend fun createFieldDefinition(field: FieldDefinition): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("field_definitions").document()
        val timestamp = getCurrentTimestamp()
        docRef.set(field.copy(
            id = docRef.id,
            createdAt = timestamp,
            updatedAt = timestamp
        )).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to create field definition", it) }

    suspend fun updateFieldDefinition(field: FieldDefinition): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("field_definitions").document(field.id)
            .set(field.copy(updatedAt = getCurrentTimestamp()))
            .await()
        Unit
    }.onFailure { AuntieLog.e("Failed to update field definition ${field.id}", it) }

    suspend fun deleteFieldDefinition(fieldId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("field_definitions").document(fieldId).delete().await()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete field definition $fieldId", it) }

    // --- Dynamic Field Values ---

    suspend fun getDynamicFieldValues(entityId: String, entityType: TargetEntity): Result<List<DynamicFieldValue>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("dynamic_field_values")
            .whereEqualTo("entityId", entityId)
            .whereEqualTo("entityType", entityType.name)
            .get()
            .await()
        snapshot.toObjects(DynamicFieldValue::class.java)
    }.onFailure { AuntieLog.e("Failed to get dynamic field values", it) }

    suspend fun saveDynamicFieldValue(value: DynamicFieldValue): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val timestamp = getCurrentTimestamp()
        if (value.id.isBlank()) {
            val docRef = firestore.collection("dynamic_field_values").document()
            docRef.set(value.copy(
                id = docRef.id,
                createdAt = timestamp,
                updatedAt = timestamp
            )).await()
            docRef.id
        } else {
            firestore.collection("dynamic_field_values").document(value.id)
                .set(value.copy(updatedAt = timestamp))
                .await()
            value.id
        }
    }.onFailure { AuntieLog.e("Failed to save dynamic field value", it) }

    /**
     * Stage 2 tail: apply ONE booking transition (APPROVE/REJECT/CANCEL) to many
     * individual visit ids at once via the batchUpdateBookings callable. Returns the
     * updated count + per-id failures. Fail-loud: per-id failures are surfaced in
     * [BatchBookingResult.failed] so callers can show updated/failed honestly.
     */
    suspend fun batchUpdateBookings(ids: List<String>, action: String): Result<BatchBookingResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val args = BatchUpdateBookingsArgs(ids = ids, action = action)
        val raw = functions.getHttpsCallable("batchUpdateBookings").call(args.toPayload()).awaitCallable().data
        @Suppress("UNCHECKED_CAST")
        decodeBatchBookingResult(raw as? Map<String, Any?>, action)
    }.onFailure { AuntieLog.e("batchUpdateBookings ($action) failed for ${ids.size} id(s)", it) }

    /**
     * Stage 2 tail: mark MANY notifications read at once via the
     * bulkMarkNotificationsRead callable. Returns the number actually marked (ids
     * not owned/missing are skipped server-side).
     */
    suspend fun bulkMarkNotificationsRead(ids: List<String>): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("bulkMarkNotificationsRead")
            .call(mapOf("ids" to ids))
            .awaitCallable().data as? Map<String, Any?>
        decodeMarkedCount(raw)
    }.onFailure { AuntieLog.e("bulkMarkNotificationsRead failed for ${ids.size} id(s)", it) }

    /**
     * Step 4 quick-action: mark ONE notification read via the markNotificationRead
     * callable (writes a readAt server timestamp). Fail-loud: server preconditions
     * (not-found / not-your-notification) surface verbatim.
     */
    suspend fun markNotificationRead(id: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "markNotificationRead requires a notification id" }
        functions.getHttpsCallable("markNotificationRead")
            .call(mapOf("notificationId" to id))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("markNotificationRead failed for $id", it) }

    /**
     * Step 4 quick-action: clear ONE notification's read markers via the
     * markNotificationUnread callable (inverse of markNotificationRead).
     */
    suspend fun markNotificationUnread(id: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "markNotificationUnread requires a notification id" }
        functions.getHttpsCallable("markNotificationUnread")
            .call(mapOf("notificationId" to id))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("markNotificationUnread failed for $id", it) }

    /**
     * Step 4 quick-action: archive ONE notification out of the active inbox via the
     * archiveNotification callable (writes an archivedAt server timestamp; nothing
     * is deleted). Returns the number actually archived (0 when the id is stale or
     * not the caller's). Fail-loud.
     */
    suspend fun archiveNotification(id: String): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "archiveNotification requires a notification id" }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("archiveNotification")
            .call(mapOf("id" to id))
            .awaitCallable().data as? Map<String, Any?>
        decodeArchivedCount(raw)
    }.onFailure { AuntieLog.e("archiveNotification failed for $id", it) }

    /**
     * Step 4 quick-action: archive MANY notifications at once via the
     * bulkArchiveNotifications callable. Returns the number actually archived (ids
     * not owned/missing are skipped server-side).
     */
    suspend fun bulkArchiveNotifications(ids: List<String>): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(ids.isNotEmpty()) { "bulkArchiveNotifications requires at least one id" }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("bulkArchiveNotifications")
            .call(mapOf("ids" to ids))
            .awaitCallable().data as? Map<String, Any?>
        decodeArchivedCount(raw)
    }.onFailure { AuntieLog.e("bulkArchiveNotifications failed for ${ids.size} id(s)", it) }

    // --- Visit Logs ---

    suspend fun getVisitLogs(): Result<List<VisitLog>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        scoped.scopedQuery("visit_logs").toObjects(VisitLog::class.java)
    }.onFailure { AuntieLog.e("Failed to get visit logs", it) }

    suspend fun getVisitLogsForKinfolk(kinfolkId: String): Result<List<VisitLog>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("visit_logs")
            .whereEqualTo("kinfolkId", kinfolkId)
            .get()
            .await()
        snapshot.toObjects(VisitLog::class.java)
    }.onFailure { AuntieLog.e("Failed to get visit logs for $kinfolkId", it) }

    suspend fun createVisitLog(log: VisitLog): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("visit_logs").document()
        val timestamp = getCurrentTimestamp()
        docRef.set(log.copy(
            id = docRef.id,
            submitted = if (log.submitted.isBlank()) timestamp else log.submitted
        )).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to create visit log", it) }

    // --- Training Documents ---

    suspend fun getTrainingDocuments(): Result<List<TrainingDocument>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("training_documents").get().await()
        snapshot.toObjects(TrainingDocument::class.java)
    }.onFailure { AuntieLog.e("Failed to get training documents", it) }

    private fun trainingDocAttachmentMaps(attachments: List<TrainingDocAttachment>): List<Map<String, Any?>> =
        attachments.map { a ->
            mapOf(
                "storageUrl" to a.storageUrl,
                "cloudinaryPublicId" to a.cloudinaryPublicId,
                "fileType" to a.fileType,
                "mimeType" to a.mimeType,
                "fileName" to a.fileName,
            )
        }

    /**
     * Spec 23: create a Tribal Intel note via the server-bound createTrainingDocument
     * callable (admin claim enforced + audit sealed server-side; replaces the old
     * client-side Firestore write). Queues the doc for the nightly reconcile pipeline.
     */
    suspend fun createTrainingDocument(
        title: String,
        content: String,
        notes: String,
        targetType: String,
        targetKinfolkId: String,
        targetKinId: String?,
        attachments: List<TrainingDocAttachment>,
        communicationType: String = "note",
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(targetKinfolkId.isNotBlank()) { "targetKinfolkId required" }
        val payload = mutableMapOf<String, Any?>(
            "title" to title,
            "content" to content,
            "notes" to notes,
            "communicationType" to communicationType,
            "targetType" to targetType,
            "targetKinfolkId" to targetKinfolkId,
            "attachments" to trainingDocAttachmentMaps(attachments),
        )
        if (targetType == "KIN" && !targetKinId.isNullOrBlank()) payload["targetKinId"] = targetKinId
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("createTrainingDocument").call(payload).awaitCallable().data as? Map<String, Any?>
            ?: error("createTrainingDocument: non-map payload")
        raw["docId"] as? String ?: error("createTrainingDocument: missing docId")
    }.onFailure { AuntieLog.e("Failed to create training document", it) }

    /** Spec 23: edit a Tribal Intel note. Re-queues it for the next reconcile pass. */
    suspend fun updateTrainingDocument(
        docId: String,
        title: String,
        content: String,
        notes: String,
        targetType: String,
        targetKinfolkId: String,
        targetKinId: String?,
        attachments: List<TrainingDocAttachment>,
        communicationType: String = "note",
    ): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(docId.isNotBlank()) { "docId required" }
        require(targetKinfolkId.isNotBlank()) { "targetKinfolkId required" }
        val payload = mutableMapOf<String, Any?>(
            "docId" to docId,
            "title" to title,
            "content" to content,
            "notes" to notes,
            "communicationType" to communicationType,
            "targetType" to targetType,
            "targetKinfolkId" to targetKinfolkId,
            "attachments" to trainingDocAttachmentMaps(attachments),
        )
        if (targetType == "KIN" && !targetKinId.isNullOrBlank()) payload["targetKinId"] = targetKinId
        functions.getHttpsCallable("updateTrainingDocument").call(payload).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to update training document $docId", it) }

    /** Spec 23: delete a Tribal Intel note. Does NOT unmerge already-folded dossier/411 text. */
    suspend fun deleteTrainingDocument(docId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(docId.isNotBlank()) { "docId required" }
        functions.getHttpsCallable("deleteTrainingDocument").call(mapOf("docId" to docId)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete training document $docId", it) }

    // --- FCM Device Token ---

    /**
     * Register this device for push via the `registerFcmToken` callable, the same
     * path the MyTribe kinfolk app uses.
     *
     * This used to write `fcm_tokens/{uid}` directly, which was broken three ways
     * at once and silent about all of them:
     *  - firestore.rules declared `fcmTokens` (camelCase), a collection nothing
     *    uses, so the real one was default-deny and every save was rejected;
     *  - the document carried no `uid` field, while `pushChannel` and
     *    `broadcastMessage` both resolve devices with `.where('uid','==',...)`,
     *    so the device would have stayed invisible even once the rule was fixed;
     *  - it keyed the doc by uid, while the server keys by token, so the two
     *    writers disagreed and a second device would clobber the first.
     *
     * The callable owns all three (token as doc id, deduped, with `uid` stamped),
     * so the collection is now closed to clients entirely.
     */
    suspend fun saveDeviceToken(token: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val payload = hashMapOf(
            "token" to token,
            "platform" to "android",
            "appVersion" to BuildConfig.VERSION_NAME,
        )
        functions.getHttpsCallable("registerFcmToken").call(payload).awaitCallable()
        AuntieLog.i("FCM token registered via callable")
        Unit
    }.onFailure { AuntieLog.e("Failed to register FCM device token", it) }

    /**
     * #2247: [saveDeviceToken] only after this account passes the owner check
     * ([isCurrentUserAdmin]). For a token that changes outside the signed-in
     * screens (`onNewToken`); the launch path registers from `AuntieNavHost`.
     */
    suspend fun saveDeviceTokenIfOwner(token: String): Boolean =
        com.tribetails.auntieos.fcm.PushRegistration.registerIfOwner(
            token,
            isOwner = { isCurrentUserAdmin() },
            register = { saveDeviceToken(it) },
        )

    // --- Twilio Voice access token ---

    /**
     * Mint a Twilio Voice SDK access token for this signed-in admin.
     *
     * Replaces a Retrofit GET against `https://tribetailsattendant-8587.twil.io/get-token`,
     * which was PUBLIC (no arguments, no check, a token granting `incomingAllow`
     * for the `auntie` identity to anyone who knew the URL) and which 404s today.
     * The `mintVoiceAccessToken` callable is admin gated and derives the identity
     * server side, so neither the caller nor this method can name one.
     *
     * NO PAYLOAD ON PURPOSE. Everything the server needs is the caller's own auth
     * context. Sending an identity here is the hole the callable exists to close,
     * so this is the no-argument `call()` overload and must stay that way.
     *
     * The failure stays a raw `FirebaseFunctionsException` rather than being
     * flattened to a message: the callable throws `failed-precondition` with
     * `details.secret` naming the Twilio secret that is missing or malformed, and
     * `VoiceTokenManager.classifyTokenFailure` turns that into a banner naming
     * it. A message-only failure would throw that away.
     */
    suspend fun mintVoiceAccessToken(): Result<VoiceAccessToken> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val raw = functions.getHttpsCallable("mintVoiceAccessToken").call().awaitCallable().data
        val data = raw as? Map<*, *>
            ?: throw IllegalStateException("mintVoiceAccessToken returned no data")
        // Every field is required and none is guessed. A token assembled out of a
        // half-read response fails later, at Twilio registration, where the cause
        // is no longer visible.
        val token = (data["token"] as? String)?.takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("mintVoiceAccessToken returned no token")
        val identity = (data["identity"] as? String)?.takeIf { it.isNotBlank() }
            ?: throw IllegalStateException("mintVoiceAccessToken returned no identity")
        // Read as Number, not as Long: the callable wire hands small integers back
        // as Integer, so `as Long` would ClassCastException on a 3600 second TTL.
        val expiresInSeconds = (data["expiresInSeconds"] as? Number)?.toLong()
            ?: throw IllegalStateException("mintVoiceAccessToken returned no expiresInSeconds")
        VoiceAccessToken(token = token, identity = identity, expiresInSeconds = expiresInSeconds)
    }.onFailure { logFailureUnlessSignedOut("Failed to mint a Twilio Voice access token", it) }

    // --- Firestore streams for comms history (survives app restart) ---

    fun observeCalls(limit: Long = 200): Flow<List<CallLog>> = callbackFlow {
        if (!checkAuthOrCloseFlow("observeCalls")) return@callbackFlow
        val reg = firestore.collection("calls_log")
            .orderBy("timestamp", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                trySend(snapshot?.toObjects(CallLog::class.java).orEmpty())
            }
        awaitClose { reg.remove() }
    }

    fun observeVoicemails(limit: Long = 200): Flow<List<VoicemailLog>> = callbackFlow {
        if (!checkAuthOrCloseFlow("observeVoicemails")) return@callbackFlow
        val reg = firestore.collection("voicemails")
            .orderBy("timestamp", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                trySend(snapshot?.toObjects(VoicemailLog::class.java).orEmpty())
            }
        awaitClose { reg.remove() }
    }

    fun observeSmsMessages(limit: Long = 300): Flow<List<SmsMessage>> = callbackFlow {
        if (!checkAuthOrCloseFlow("observeSmsMessages")) return@callbackFlow
        val reg = firestore.collection("sms_messages")
            .orderBy("timestamp", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                trySend(snapshot?.toObjects(SmsMessage::class.java).orEmpty())
            }
        awaitClose { reg.remove() }
    }

    /**
     * Email, as a bounded live stream, matching its three sibling channels.
     *
     * Replaces the Inbox's use of [getEmails], which was an UNBOUNDED
     * `collection("emails").get()`: no orderBy, no limit, the whole collection
     * on every screen open. That is the AO-29 shape the other three channels
     * were already written away from, and it was also the reason email was the
     * one channel that did not update until the screen was reopened.
     *
     * Ordered on `timestamp` DESCENDING, an ISO-8601 STRING on this collection
     * (see `EmailMessage.timestamp` and the Twilio inbound writers), so the sort
     * is lexical. A Firestore Timestamp bound against this field would match
     * nothing and would NOT error. Note also that ORDER BY skips documents that
     * lack the field entirely, so a writer that forgets `timestamp` makes its
     * rows invisible here rather than raising; every current writer sets it.
     *
     * [getEmails] stays for callers that genuinely want one shot; the Inbox is
     * not one of them.
     */
    fun observeEmails(limit: Long = 200): Flow<List<EmailMessage>> = callbackFlow {
        if (!checkAuthOrCloseFlow("observeEmails")) return@callbackFlow
        val reg = firestore.collection("emails")
            .orderBy("timestamp", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(limit)
            .addSnapshotListener { snapshot, error ->
                if (error != null) {
                    close(error)
                    return@addSnapshotListener
                }
                trySend(snapshot?.toObjects(EmailMessage::class.java).orEmpty())
            }
        awaitClose { reg.remove() }
    }

    /**
     * Defense-in-depth auth gate for callbackFlow-based listeners.
     * Returns true (listener may attach) when a user is signed in.
     * Returns false and closes the flow with an error when unauthenticated —
     * so callers see an immediate failure instead of silently attaching an
     * unauthenticated Firestore listener. Server rules are the authoritative
     * gate; this is a client-side short-circuit for fast failure.
     */
    private fun ProducerScope<*>.checkAuthOrCloseFlow(caller: String): Boolean {
        if (auth.currentUser != null) return true
        val err = IllegalStateException("$caller: no authenticated user, admin sign-in required")
        AuntieLog.e("$caller: attaching Firestore listener without auth", err)
        close(err)
        return false
    }

    // --- Comms log writes used by notifications/inbox actions ---

    /**
     * Records an inbound call from the FCM push that raised the incoming-call
     * screen, onto the document Twilio's webhook also writes.
     *
     * TWO WRITERS, ONE DOCUMENT. `mytribe/functions/src/twilio/twilioInbound.ts`
     * (`twilioInboundCallHandler`) merge-upserts `calls_log/{CallSid}` with the
     * call's `recordingUrl`, `durationSec`, `status` and the
     * `kinfolkId`/`kinfolkName` it resolved from the caller's number. This client
     * knows none of those. It knows who called, what the push transcribed, and
     * the popup link.
     *
     * IT IS ONE TRANSACTION, not a read and then a write. The old shape read the
     * document with a plain `get()`, rebuilt the whole [CallLog] from it and
     * bare-`set()` that back, so a webhook landing in the gap was fully REVERTED
     * - recording, duration, status and the kinfolk match all snapped back to
     * what the phone had read a moment earlier. A transaction closes that gap
     * rather than narrowing it: Firestore re-runs the block if the document
     * changed underneath it.
     *
     * THE RECORDING URL IS WRITTEN ONLY WHEN THE PUSH CARRIES ONE. It used to be
     * assigned unconditionally (`recordingUrl = popupUrl`), so a push without a
     * popup link wrote a blank straight over the recording URL Twilio had
     * already stored. There is no second copy of that link on this system, so
     * losing it loses the way back to the recording.
     *
     * `status` and `timestamp` are written only when the stored document does not
     * already carry them. Restating a value read a moment ago is how the other
     * writer's work gets undone, and inside a transaction there is nothing to be
     * gained by it.
     */
    suspend fun upsertInboundCallLog(
        callSid: String,
        callerNumber: String,
        transcript: String,
        popupUrl: String = ""
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val id = callSid.ifBlank { UUID.randomUUID().toString() }
        val doc = firestore.collection("calls_log").document(id)
        val now = getCurrentTimestamp()
        firestore.runTransaction { txn ->
            val snapshot = txn.get(doc)
            val existing = if (snapshot.exists()) snapshot.toObject(CallLog::class.java) else null
            val payload = linkedMapOf<String, Any?>(
                "counterpartNumber" to callerNumber,
                "direction" to "inbound",
                "transcript" to transcript,
                "twilioCallSid" to callSid,
            )
            if (popupUrl.isNotBlank()) payload["recordingUrl"] = popupUrl
            if (existing?.status.isNullOrBlank()) payload["status"] = "ringing"
            if (existing?.timestamp.isNullOrBlank()) payload["timestamp"] = now
            txn.set(doc, payload, com.google.firebase.firestore.SetOptions.merge())
        }.await()
        id
    }.onFailure { AuntieLog.e("Failed to upsert inbound call", it) }

    suspend fun createInboundVoicemailLog(
        callerNumber: String,
        transcript: String,
        audioUrl: String
    ): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("voicemails").document()
        val log = VoicemailLog(
            id = docRef.id,
            callerNumber = callerNumber,
            transcript = transcript,
            audioUrl = audioUrl,
            direction = "inbound",
            timestamp = getCurrentTimestamp(),
            replyStatus = "unread"
        )
        docRef.set(log).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to create inbound voicemail", it) }

    suspend fun createInboundSmsLog(from: String, body: String): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("sms_messages").document()
        val msg = SmsMessage(
            id = docRef.id,
            counterpartNumber = from,
            direction = "inbound",
            subType = "sms",
            body = body,
            timestamp = getCurrentTimestamp(),
            status = "received"
        )
        docRef.set(msg).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to create inbound SMS", it) }

    /**
     * Marks a voicemail READ: the operator listened to it and is not replying
     * right now. Parity with the web admin's `markVoicemail` (React
     * `src/api/inboxChannelsWrite.ts`), which writes the same three keys.
     *
     * `repliedAt` is cleared rather than stamped, because reading is not
     * replying and a reply timestamp on a merely-heard voicemail would make the
     * field a lie. Without this action the only way off `unread` was to send a
     * text, so a voicemail that needed no answer stayed in the waiting count
     * forever.
     */
    suspend fun markVoicemailRead(voicemailId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("voicemails").document(voicemailId).update(
            mapOf(
                "replyStatus" to "read",
                "repliedAt" to "",
                "replyLogId" to ""
            )
        ).await()
        Unit
    }.onFailure { AuntieLog.e("Failed to mark voicemail read $voicemailId", it) }

    /**
     * Marks a voicemail DISMISSED: it never needed an answer from anyone. A
     * robocall, a misdial, ten seconds of somebody's pocket.
     *
     * `dismissed` has been in `VoicemailLog.replyStatus` and in every reader on
     * both clients since launch, and until now no client could write it, so the
     * only way to clear one of these off the waiting count was to call it
     * `read` — which quietly redefines that word as "seen and ignored" for
     * every other row too. Same three keys as `markVoicemailRead`, and the same
     * blank `repliedAt`: dismissing is not replying either.
     *
     * Parity with the web admin's `markVoicemail({ status: 'dismissed' })`
     * (React `src/api/inboxChannelsWrite.ts`) and the wasm admin's
     * `FirestoreClient.markVoicemailDismissed`.
     */
    suspend fun markVoicemailDismissed(voicemailId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("voicemails").document(voicemailId).update(
            mapOf(
                "replyStatus" to "dismissed",
                "repliedAt" to "",
                "replyLogId" to ""
            )
        ).await()
        Unit
    }.onFailure { AuntieLog.e("Failed to dismiss voicemail $voicemailId", it) }

    suspend fun markVoicemailReplied(voicemailId: String, replyLogId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("voicemails").document(voicemailId).update(
            mapOf(
                "replyStatus" to "replied",
                "repliedAt" to getCurrentTimestamp(),
                "replyLogId" to replyLogId
            )
        ).await()
        Unit
    }.onFailure { AuntieLog.e("Failed to mark voicemail replied $voicemailId", it) }

    // --- Comms log reads (one collection per channel; consumed by InboxScreen) ---

    suspend fun getVoicemails(): Result<List<VoicemailLog>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("voicemails").get().await()
            .toObjects(VoicemailLog::class.java)
    }.onFailure { AuntieLog.e("Failed to get voicemails", it) }

    suspend fun getCalls(): Result<List<CallLog>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("calls_log").get().await()
            .toObjects(CallLog::class.java)
    }.onFailure { AuntieLog.e("Failed to get calls", it) }

    suspend fun getSmsMessages(): Result<List<SmsMessage>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("sms_messages").get().await()
            .toObjects(SmsMessage::class.java)
    }.onFailure { AuntieLog.e("Failed to get SMS messages", it) }

    suspend fun getEmails(): Result<List<EmailMessage>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("emails").get().await()
            .toObjects(EmailMessage::class.java)
    }.onFailure { AuntieLog.e("Failed to get emails", it) }

    // --- Activity log (audit trail) ---

    suspend fun getActivityLog(): Result<List<com.tribetails.auntieos.data.admin.ActivityLogEntry>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        // WARNING-10: bound the read to the 100 most recent entries ordered by seq
        // (the hash-chain sequence number written by writeAuditEntry). Chain integrity
        // is verified server-side via verifyActivityLogChain; the client only needs the
        // recent tail for display. Older entries remain in Firestore untouched.
        firestore.collection("activity_log")
            .orderBy("seq", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(ACTIVITY_LOG_PAGE.toLong())
            .get().await()
            .toObjects(com.tribetails.auntieos.data.admin.ActivityLogEntry::class.java)
    }.onFailure { AuntieLog.e("Failed to get activity log", it) }

    /**
     * #1880: the page of entries just below [beforeSeq], newest first. The log
     * read stops at the newest page, and nothing could reach the rest of the
     * chain. A one-shot read: older entries are sealed and never change. The
     * range and the order are on the same field, so no composite index is needed.
     */
    suspend fun getOlderActivityLog(
        beforeSeq: Long,
        pageSize: Int = ACTIVITY_LOG_PAGE,
    ): Result<List<com.tribetails.auntieos.data.admin.ActivityLogEntry>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("activity_log")
            .whereLessThan("seq", beforeSeq)
            .orderBy("seq", com.google.firebase.firestore.Query.Direction.DESCENDING)
            .limit(pageSize.toLong())
            .get().await()
            .toObjects(com.tribetails.auntieos.data.admin.ActivityLogEntry::class.java)
    }.onFailure { AuntieLog.e("Failed to get older activity log", it) }

    /**
     * Catalog-dispatched notifications for the signed-in operator. Firestore
     * rules scope reads to recipientUid == auth.uid; this helper filters
     * server-side so we don't pull other admins' dispatches.
     */
    suspend fun getNotifications(): Result<List<com.tribetails.auntieos.data.admin.NotificationEntry>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val uid = auth.currentUser?.uid
            ?: throw IllegalStateException("getNotifications called without auth uid")
        val docs = firestore.collection("notifications")
            .whereEqualTo("recipientUid", uid)
            .get().await()
            .documents
        // #1065: decoded by hand, not toObjects(). createdAt/readAt/archivedAt are
        // server Timestamps on the String model, and toObjects() threw on the first
        // doc, failing the whole inbox (AUNTIEOS-ADMIN-1N). One bad doc now drops
        // or degrades only itself.
        com.tribetails.auntieos.data.admin.decodeNotificationDocs(
            docs.map { it.id to it.data },
        ) { id, cause -> AuntieLog.w("Dropped notification $id", cause) }
            // Step 4: archived notifications are hidden from the default inbox. The
            // dispatcher writes no archivedAt, so absence => active. Filtered client
            // side (a where-clause would require a composite index for the common case).
            .filter { it.archivedAt.isNullOrBlank() }
    }.onFailure { AuntieLog.e("Failed to get notifications", it) }

    // --- KinTale Templates ---

    suspend fun getKinTaleTemplates(): Result<List<KinTaleTemplate>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("kintale_templates").get().await()
        snapshot.toObjects(KinTaleTemplate::class.java)
    }.onFailure { AuntieLog.e("Failed to get KinTale templates", it) }

    suspend fun getKinTaleTemplate(templateId: String): Result<KinTaleTemplate?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("kintale_templates").document(templateId).get().await()
        snapshot.toObject(KinTaleTemplate::class.java)
    }.onFailure { AuntieLog.e("Failed to get KinTale template $templateId", it) }

    suspend fun createKinTaleTemplate(template: KinTaleTemplate): Result<String> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val docRef = firestore.collection("kintale_templates").document()
        val ts = getCurrentTimestamp()
        docRef.set(template.copy(id = docRef.id, createdAt = ts, updatedAt = ts)).await()
        docRef.id
    }.onFailure { AuntieLog.e("Failed to create KinTale template", it) }

    /**
     * Writes ONLY the template fields that actually changed, plus the stamp.
     *
     * This replaced a whole-model `updateKinTaleTemplate(template)` whose BARE
     * `.set()` - no merge option at all - REPLACED the document. This collection
     * has already paid for that shape: `ChecklistItem.required` was stripped
     * from every template for as long as the field was missing from the Kotlin
     * model. `KinTaleTemplateDiff.kt` names the fields, their other writers, and
     * what each loss costs a person.
     *
     * MERGE IS THE LOAD-BEARING PART HERE, not the diff. Merge is the only thing
     * that can preserve a field this client cannot name, and the desktop admin's
     * `deleted` soft-delete flag is exactly that. The diff is what stops the
     * secondary loss: the React admin is a concurrent writer of the fields this
     * model DOES own, and `mytribe/functions/src/portal/getMyKinTales.ts` reads
     * `checklistItems` server-side to label the rows a kinfolk sees, so putting
     * a stale copy back deletes rows from a family's visit recap.
     *
     * `updatedAt` is STAMPED here, never round-tripped from the value that was
     * read, so it cannot freeze and lie about when the template last changed.
     *
     * An empty [changes] is a caller bug, not a no-op to absorb: such a write
     * could only move the stamp, claiming a change that never happened. The
     * ViewModel skips the call outright when the diff is empty.
     */
    suspend fun updateKinTaleTemplateFields(
        templateId: String,
        changes: Map<String, Any?>,
    ): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(templateId.isNotBlank()) { "updateKinTaleTemplateFields needs a kintale_templates document id" }
        require(changes.isNotEmpty()) { "updateKinTaleTemplateFields called with no changed fields" }
        val payload: Map<String, Any?> = changes + mapOf("updatedAt" to getCurrentTimestamp())
        firestore.collection("kintale_templates").document(templateId)
            .set(payload, com.google.firebase.firestore.SetOptions.merge())
            .await()
        Unit
    }.onFailure { AuntieLog.e("Failed to update KinTale template $templateId", it) }

    private suspend fun deleteKinTaleTemplate(templateId: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        firestore.collection("kintale_templates").document(templateId).delete().await()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete KinTale template $templateId", it) }

    /**
     * #1591: the one entry point that archives, restores or deletes a KinTale
     * template (operator ruling 2026-11-05: "both"). ARCHIVE keeps the doc and
     * sets `archived`; RESTORE clears it, and drops `isDefault` when
     * [clearDefault] says another template took the default meanwhile; DELETE
     * removes the doc, which `firestore.rules` allows only for an archived one.
     */
    suspend fun removeKinTaleTemplate(
        templateId: String,
        mode: com.tribetails.auntieos.data.model.KinTaleTemplateRemoval,
        clearDefault: Boolean = false,
        now: () -> String = { java.time.Instant.now().toString() },
    ): Result<Unit> = when (mode) {
        com.tribetails.auntieos.data.model.KinTaleTemplateRemoval.DELETE -> deleteKinTaleTemplate(templateId)
        com.tribetails.auntieos.data.model.KinTaleTemplateRemoval.ARCHIVE -> updateTemplateArchive(
            templateId,
            mapOf("archived" to true, "archivedAt" to now(), "updatedAt" to now()),
        )
        com.tribetails.auntieos.data.model.KinTaleTemplateRemoval.RESTORE -> updateTemplateArchive(
            templateId,
            buildMap {
                put("archived", false)
                put("archivedAt", "")
                put("updatedAt", now())
                if (clearDefault) put("isDefault", false)
            },
        )
    }

    private suspend fun updateTemplateArchive(templateId: String, fields: Map<String, Any>): Result<Unit> =
        runCatchingCancellable {
            authGate.ensureAuthenticated()
            require(templateId.isNotBlank()) { "templateId required" }
            firestore.collection("kintale_templates").document(templateId).update(fields).await()
            Unit
        }.onFailure { AuntieLog.e("Failed to change archive state of KinTale template $templateId", it) }
    /** #1591: what uses this template, for a confirm that names what breaks. Owner-only on the server. */
    suspend fun getKinTaleTemplateUsage(
        templateId: String,
    ): Result<com.tribetails.auntieos.data.model.KinTaleTemplateUsage> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getKinTaleTemplateUsage")
            .call(mapOf("templateId" to templateId)).awaitCallable().data as? Map<String, Any?>
            ?: error("getKinTaleTemplateUsage: non-map payload")
        com.tribetails.auntieos.data.model.parseKinTaleTemplateUsage(raw)
    }.onFailure { AuntieLog.e("Failed to read usage of KinTale template $templateId", it) }

    /** Pick the best template for a service type. Falls back to the default template if no match. */
    suspend fun getActiveTemplateForService(serviceType: String): Result<KinTaleTemplate?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val snapshot = firestore.collection("kintale_templates")
            .whereEqualTo("isActive", true)
            .get().await()
        // #1591: an archived template is never picked for a new KinTale.
        val templates = snapshot.toObjects(KinTaleTemplate::class.java).filterNot { it.archived }
        val needle = serviceType.lowercase().trim()
        val match = templates.firstOrNull { tpl ->
            tpl.serviceTypeKeys.any { it.lowercase().trim() == needle }
        }
        match ?: templates.firstOrNull { it.isDefault }
    }.onFailure { AuntieLog.e("Failed to resolve KinTale template for service $serviceType", it) }

    private fun FirebaseUser.toSessionUser(): SessionUser = SessionUser(
        uid = uid,
        email = email,
    )

    // ---- User profile (single doc per Firebase Auth uid in `users` collection) ----

    /**
     * #897: [observeUserProfile] for a screen that SAVES the profile. A listener
     * error arrives as a failure instead of null, because null means "no
     * document", and [saveUserProfile] treats a null baseline as a create: a
     * whole-model write. Folding a failed read into null let a failed load
     * followed by Save write a blank profile over the real one.
     */
    fun observeUserProfileResult(uid: String): Flow<Result<UserProfile?>> = callbackFlow {
        if (uid.isBlank()) {
            trySend(Result.failure(IllegalStateException("No signed-in user"))); awaitClose { }; return@callbackFlow
        }
        val reg = firestore.collection("users").document(uid)
            .addSnapshotListener { snap, err ->
                if (err != null) {
                    AuntieLog.e("observeUserProfileResult($uid) failed", err)
                    trySend(Result.failure(err))
                    return@addSnapshotListener
                }
                trySend(runCatching { snap?.toObject(UserProfile::class.java) })
            }
        awaitClose { reg.remove() }
    }

    fun observeUserProfile(uid: String): Flow<UserProfile?> = callbackFlow {
        if (uid.isBlank()) {
            trySend(null); awaitClose { }; return@callbackFlow
        }
        val reg = firestore.collection("users").document(uid)
            .addSnapshotListener { snap, err ->
                if (err != null) {
                    AuntieLog.e("observeUserProfile($uid) failed", err)
                    trySend(null)
                    return@addSnapshotListener
                }
                trySend(snap?.toObject(UserProfile::class.java))
            }
        awaitClose { reg.remove() }
    }

    /**
     * One-shot fetch of the signed-in admin's UserProfile (users/{uid}). Used by
     * the booking-envelope write-back to stamp auntieDisplayName/auntieAvatarUrl
     * onto the kinCare doc. Returns null inside a successful Result when the
     * profile doc doesn't exist yet.
     */
    suspend fun getCurrentUserProfile(): Result<UserProfile?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val uid = auth.currentUser?.uid
            ?: throw IllegalStateException("getCurrentUserProfile called without auth uid")
        firestore.collection("users").document(uid).get().await()
            .toObject(UserProfile::class.java)
    }.onFailure { AuntieLog.e("Failed to get current user profile", it) }

    // ---- Vet clinics shared catalog (matches web `vet_clinics` collection) ----

    /**
     * Paged/capped exactly like the web `VET_CLINICS_QUERY` (document id, 500).
     * NOT `orderBy("name")`: Firestore drops a document missing the ordered field
     * (#1565). Callers sort A to Z with [sortVetClinics].
     */
    private fun vetClinicsQuery() = firestore.collection("vet_clinics").orderBy(FieldPath.documentId()).limit(500)

    fun observeVetClinics(): Flow<List<VetClinic>> = observeVetClinicsOrFail().map { it.clinics }

    /**
     * One-shot catalog read, for callers that need a clinic's details once
     * rather than a live listener. Household Data uses it to resolve the
     * OPENING HOURS of the clinic a household is linked to: hours live on the
     * clinic, so the household record alone cannot answer for them.
     */
    suspend fun getVetClinicsOnce(): Result<List<VetClinic>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        sortVetClinics(vetClinicsQuery().get().await().toObjects(VetClinic::class.java))
    }.onFailure { AuntieLog.e("Failed to read vet clinics", it) }

    /**
     * Same underlying `vet_clinics` listener as [observeVetClinics], but keeps a
     * load FAILURE distinguishable from a genuinely empty catalog -- exactly the
     * distinction [observeVetClinics] collapses (both become `emptyList()`),
     * which is fine for [com.tribetails.auntieos.ui.admin.VetClinicsViewModel]'s
     * settings screen (there is no household vet field there for a network blip
     * to look like it blanked). The Kinfolk edit screen's picker has that field,
     * so it uses this instead: an operator who cannot tell "no clinics on file"
     * from "the read is broken" may save a household believing there truly is no
     * vet on file, when the truth is the catalog never loaded.
     */
    fun observeVetClinicsOrFail(): Flow<VetClinicsSnapshot> = callbackFlow {
        val reg = vetClinicsQuery()
            .addSnapshotListener { snap, err ->
                if (err != null) {
                    AuntieLog.e("observeVetClinicsOrFail failed", err)
                    trySend(VetClinicsSnapshot(failed = true))
                    return@addSnapshotListener
                }
                trySend(VetClinicsSnapshot(clinics = sortVetClinics(snap?.toObjects(VetClinic::class.java).orEmpty())))
            }
        awaitClose { reg.remove() }
    }

    /**
     * Add a clinic to the shared catalog through the deployed `submitVetClinic`
     * callable rather than a direct `vet_clinics` write.
     *
     * The rules would permit the direct write (`write: if isAuntie()`), and this
     * used to do exactly that. The callable is preferred because it already owns
     * the piece a client cannot: it dedupes on a NORMALIZED clinic name and
     * returns the EXISTING id on a match, which is what keeps three spellings of
     * one hospital out of a bank shared with the kinfolk portal. A direct write
     * reimplements that check on the client, where it races and drifts. Kinfolk
     * submissions already flow through this callable; sending the admin's
     * through it too means one dedupe rule for the whole product.
     *
     * A staff caller lands `verified: true` server-side (RULING O-6 `isStaff`),
     * so a clinic the operator adds is live for households immediately rather
     * than queued for the operator's own approval.
     *
     * Returns the clinic id, whether newly created or matched.
     */
    suspend fun submitVetClinic(clinic: VetClinic): Result<String> =
        submitVetClinicDetailed(clinic).map { it.clinicId }

    /**
     * Same call as [submitVetClinic], but keeps the whole callable response.
     *
     * A NEAR MATCH IS A CHOICE, NOT A SUBSTITUTION (operator ruling
     * 2026-08-01). The callable used to return the id of a clinic already in
     * the bank; it now returns `status: "needs_choice"` with `candidates` and
     * writes NOTHING, so the caller must show them and let the user decide.
     *
     * [acknowledgedMatchIds] echoes back the ids the caller was just shown, and
     * is what authorizes creating over the top of a match. It is deliberately
     * not a boolean: a boolean could be sent by a client that rendered nothing,
     * whereas these ids can only have come from the previous response.
     */
    suspend fun submitVetClinicDetailed(
        clinic: VetClinic,
        acknowledgedMatchIds: List<String> = emptyList(),
    ): Result<SubmitVetClinicResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("submitVetClinic")
            .call(
                mapOf(
                    "name" to clinic.name.trim(),
                    "phone" to clinic.phone.trim(),
                    "address" to clinic.address.trim(),
                    "website" to clinic.website.trim(),
                    "isEmergency" to clinic.isEmergency,
                    "acknowledgedMatchIds" to acknowledgedMatchIds,
                )
            )
            .awaitCallable().data as? Map<String, Any?>
            ?: error("submitVetClinic: non-map payload")
        val status = (raw["status"] as? String).orEmpty()
        @Suppress("UNCHECKED_CAST")
        val candidates = (raw["candidates"] as? List<Map<String, Any?>>).orEmpty().map { c ->
            VetClinicCandidate(
                id = (c["id"] as? String).orEmpty(),
                name = (c["name"] as? String).orEmpty(),
                address = (c["address"] as? String).orEmpty(),
                phone = (c["phone"] as? String).orEmpty(),
                isEmergency = c["isEmergency"] as? Boolean ?: false,
                verified = c["verified"] as? Boolean ?: true,
            )
        }
        if (status == "needs_choice") {
            // No id, and that is correct: nothing was written. Erroring on the
            // blank id here (as the old parser did) would turn a question into
            // a failure and hide the choice from the operator entirely.
            return@runCatchingCancellable SubmitVetClinicResult(
                clinicId = "",
                created = false,
                pending = false,
                needsChoice = true,
                candidates = candidates,
            )
        }
        val clinicId = (raw["clinicId"] as? String).orEmpty().ifBlank { error("submitVetClinic: no clinicId") }
        SubmitVetClinicResult(
            clinicId = clinicId,
            created = raw["created"] as? Boolean ?: true,
            pending = raw["pending"] as? Boolean ?: false,
            needsChoice = false,
            candidates = emptyList(),
        )
    }.onFailure { AuntieLog.e("Failed to submit vet clinic", it) }

    // ---- Mapbox Search Box, proxied (no Mapbox key ships in this app) ----

    /**
     * Address suggestions via the deployed `mapboxSearch` callable, which holds
     * MAPBOX_ACCESS_TOKEN as a Functions secret. See [MapboxClient] for the
     * session-token billing rule callers must honor.
     */
    suspend fun mapboxSuggest(
        query: String,
        sessionToken: String,
        limit: Int = 5,
    ): Result<List<com.tribetails.auntieos.data.api.MapboxSuggestion>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("mapboxSearch")
            .call(
                mapOf(
                    "query" to query,
                    "sessionToken" to sessionToken,
                    "limit" to limit,
                    // One metro. Unfiltered results put a same-named street in
                    // another country at the top of the list.
                    "country" to "us",
                )
            )
            .awaitCallable().data as? Map<String, Any?>
            ?: error("mapboxSearch: non-map payload")
        (raw["suggestions"] as? List<*>).orEmpty().mapNotNull { row ->
            val o = row as? Map<*, *> ?: return@mapNotNull null
            com.tribetails.auntieos.data.api.MapboxSuggestion(
                name = (o["name"] as? String).orEmpty(),
                fullAddress = (o["full_address"] as? String).orEmpty(),
                mapboxId = (o["mapbox_id"] as? String).orEmpty(),
                placeFormatted = (o["place_formatted"] as? String).orEmpty(),
            )
        }
    }.onFailure { AuntieLog.e("mapboxSearch failed", it) }

    /**
     * Resolve a picked suggestion via `mapboxRetrieve`. Must carry the SAME
     * session token the suggests used, or Mapbox bills a second session.
     *
     * A feature with no usable address FAILS rather than resolving to blank:
     * writing an empty string back would erase the address the operator typed.
     */
    suspend fun mapboxRetrieve(
        mapboxId: String,
        sessionToken: String,
    ): Result<com.tribetails.auntieos.data.api.MapboxFeature> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("mapboxRetrieve")
            .call(mapOf("mapboxId" to mapboxId, "sessionToken" to sessionToken))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("mapboxRetrieve: non-map payload")
        val feature = raw["feature"] as? Map<*, *> ?: error("No address came back for that suggestion. Pick another or type the address.")
        val props = feature["properties"] as? Map<*, *>
        val geometry = feature["geometry"] as? Map<*, *>
        val coords = geometry?.get("coordinates") as? List<*>
        val parsed = com.tribetails.auntieos.data.api.MapboxFeature(
            name = (props?.get("name") as? String).orEmpty(),
            fullAddress = (props?.get("full_address") as? String).orEmpty(),
            placeFormatted = (props?.get("place_formatted") as? String).orEmpty(),
            longitude = (coords?.getOrNull(0) as? Number)?.toDouble() ?: 0.0,
            latitude = (coords?.getOrNull(1) as? Number)?.toDouble() ?: 0.0,
        )
        if (parsed.resolvedAddress.isBlank()) error("No address came back for that suggestion. Pick another or type the address.")
        parsed
    }.onFailure { AuntieLog.e("mapboxRetrieve failed", it) }

    /**
     * Walk the activity_log SHA-256 hash chain server-side via the deployed
     * `verifyActivityLogChain` admin callable and return the integrity verdict
     * (parity with web FirestoreClient.verifyActivityLogChain). Result `.data` is
     * a Map; numbers may arrive as Int/Long/Double, so reads go through Number.
     */
    suspend fun verifyActivityLogChain(): Result<com.tribetails.auntieos.data.admin.ChainVerifyResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val res = functions.getHttpsCallable("verifyActivityLogChain").call(emptyMap<String, Any?>()).awaitCallable()
        @Suppress("UNCHECKED_CAST")
        val data = res.data as? Map<String, Any?> ?: emptyMap()
        val anomaly = data["anomaly"] as? Map<*, *>
        fun intOrNull(v: Any?): Int? = (v as? Number)?.toInt()
        com.tribetails.auntieos.data.admin.ChainVerifyResult(
            ok = data["ok"] as? Boolean ?: false,
            scanned = intOrNull(data["scanned"]) ?: 0,
            firstSeq = intOrNull(data["firstSeq"]),
            lastSeq = intOrNull(data["lastSeq"]),
            unchainedCount = intOrNull(data["unchainedCount"]) ?: 0,
            anomalyCode = anomaly?.get("code") as? String,
            anomalySeq = intOrNull(anomaly?.get("seq")),
        )
    }.onFailure { AuntieLog.e("verifyActivityLogChain failed", it) }

    /**
     * Correct a clinic in the shared catalog, through the `updateVetClinic`
     * callable (punchlist B4).
     *
     * This WAS a direct `firestore.collection("vet_clinics").set(clinic)`. That
     * write is now refused by `firestore.rules` (`allow write: if false`), and
     * closing it was the point: the direct path had no validation, no check
     * against the normalized-name dedupe that `submitVetClinic` enforces on
     * create, and no audit entry, on a catalog shared with the kinfolk portal.
     *
     * It also could not do the thing that makes correcting a clinic worth
     * anything. A household stores the clinic's name, phone and address
     * denormalized beside `vetClinicId`, so fixing the catalog row alone left
     * every household still holding the wrong number. The callable rewrites
     * those copies in the same call and returns how many it reached, which is
     * why this returns a count rather than Unit.
     *
     * WHOLE-RECORD SAVE: an omitted field is CLEARED server-side. The panel
     * seeds its form from the current row and sends every field back, so
     * clearing a wrong address works.
     */
    suspend fun updateVetClinic(clinic: VetClinic): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(clinic.id.isNotBlank()) { "VetClinic.id is required to update." }
        val payload = mutableMapOf<String, Any?>(
            "clinicId" to clinic.id.trim(),
            "name" to clinic.name.trim(),
            "phone" to clinic.phone.trim(),
            "address" to clinic.address.trim(),
            "website" to clinic.website.trim(),
            "hours" to clinic.hours.trim(),
            "notes" to clinic.notes.trim(),
            "isEmergency" to clinic.isEmergency,
        )
        // `verified` is sent ONLY when approving. Omitted leaves the stored
        // approval state alone, so an ordinary edit of a pending row cannot
        // silently publish it to every household.
        if (clinic.verified) payload["verified"] = true
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("updateVetClinic")
            .call(payload)
            .awaitCallable().data as? Map<String, Any?>
            ?: error("updateVetClinic: non-map payload")
        (raw["householdsUpdated"] as? Number)?.toInt() ?: 0
    }.onFailure { AuntieLog.e("Failed to update vet clinic", it) }

    /**
     * Retire a clinic from the shared catalog, or restore it, through the
     * `archiveVetClinic` callable.
     *
     * REPLACES A HARD DELETE. This was `.document(id).delete()`. Households
     * point at a clinic by id, Firestore has no referential integrity, and
     * nothing in this repo sweeps for orphans, so deleting the row (1) dropped
     * those households out of `updateVetClinic`'s fan-out permanently, so their
     * vet could never be corrected in bulk again, and (2) destroyed the record
     * of what households had been told to dial.
     *
     * Archiving touches no household. Their stored name, phone and address stay
     * exactly as they were, so tidying the catalog never blanks a number at a
     * doorstep. Returns how many households still reference the clinic.
     */
    suspend fun archiveVetClinic(id: String, archived: Boolean): Result<Int> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "VetClinic id is required to archive." }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("archiveVetClinic")
            .call(mapOf("clinicId" to id.trim(), "archived" to archived))
            .awaitCallable().data as? Map<String, Any?>
            ?: error("archiveVetClinic: non-map payload")
        (raw["householdCount"] as? Number)?.toInt() ?: 0
    }.onFailure { AuntieLog.e("Failed to archive vet clinic", it) }

    /**
     * Saves the operator's own `users/{uid}` profile.
     *
     * [loaded] is the document as Firestore handed it over, or null when there
     * is none yet, and that distinction picks the write:
     *
     * NULL, so the document does not exist: a whole-model write is correct, and
     * correct only here. There is nothing to clobber and none of
     * [USER_PROFILE_SERVER_WRITTEN] exists to delete.
     *
     * NON-NULL: writes ONLY the fields that changed, plus the stamp, under
     * merge. This replaced a BARE `.set(profile)` - no merge option, so the
     * write REPLACED the document and deleted `dashboardWidgetsUpdatedAt`, which
     * the `saveDashboardLayout` callable stamps and this model has never
     * declared. `UserProfileDiff.kt` names the three writers of this document
     * and what the whole-model write cost each of them.
     *
     * Merge is the load-bearing half: it is the only thing that can preserve a
     * field the client cannot name. The diff closes the second loss, the one
     * `merge()` alone would leave open: the profile this screen read minutes ago
     * carries a stale `dashboardWidgets` and stale display fields, and writing
     * them back reverted the layout the operator arranged on the web and the
     * six fields the React account editor patches.
     *
     * `updatedAt` is STAMPED here, never round-tripped from the value that was
     * read (the rule [updateHouseholdFields] and [updateBusinessSettingsFields]
     * follow). ISO-8601 String, matching what this app has always written;
     * `setMediaProfilePhoto` merges a `serverTimestamp` into the same field,
     * which is why [UserProfile.updatedAt] is held raw and read through
     * `updatedAtIso()`.
     *
     * Nothing changed means nothing is written, not even the stamp: such a write
     * could only claim an edit that never happened. That is reported as success,
     * because from the caller's side the profile does now hold what they asked
     * for - unlike the diff-empty cases elsewhere, this one is reachable by an
     * operator pressing Save on an untouched form rather than only by a bug.
     */
    suspend fun saveUserProfile(loaded: UserProfile?, edited: UserProfile): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(edited.uid.isNotBlank()) { "UserProfile.uid is required to save." }
        val ts = getCurrentTimestamp()
        val docRef = firestore.collection("users").document(edited.uid)

        if (loaded == null) {
            docRef.set(
                edited.copy(
                    id = edited.uid,
                    updatedAt = ts,
                    createdAt = edited.createdAtIso().ifBlank { ts },
                )
            ).await()
            AuntieLog.d("Created user profile ${edited.uid}")
            return@runCatchingCancellable
        }

        val changes = userProfileFieldChanges(loaded, edited)
        if (changes.isEmpty()) {
            AuntieLog.d("User profile ${edited.uid} unchanged; nothing written")
            return@runCatchingCancellable
        }
        val payload: Map<String, Any?> = changes + mapOf("updatedAt" to ts)
        docRef.set(payload, com.google.firebase.firestore.SetOptions.merge()).await()
        AuntieLog.d("User profile ${edited.uid} updated: ${changes.keys.joinToString()}")
    }.onFailure { AuntieLog.e("Failed to save user profile ${edited.uid}", it) }

    /**
     * 17.3 Dashboard: persist THIS operator's Home widget layout, and nothing else.
     *
     * Deliberately not [saveUserProfile]. That writes the WHOLE users/{uid} document,
     * so a caller has to re-read the profile first and hope no other screen saved a
     * theme or nav pref in the gap. The saveDashboardLayout callable writes the one
     * field it owns with merge, validates the token shape server-side, and takes the
     * uid from req.auth, so there is no read before the write and nothing to clobber.
     * Same callable and same field the React admin writes, so a board arranged here
     * opens arranged there (mytribe/functions/src/admin/saveDashboardLayout.ts).
     *
     * Returns the tokens the SERVER stored so the caller can reconcile the board
     * against what actually landed instead of trusting its own optimistic copy. A
     * reply without them is a failure: a save that cannot be confirmed is not a save.
     */
    suspend fun saveDashboardLayout(tokens: List<String>): Result<List<String>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("saveDashboardLayout")
            .call(mapOf("tokens" to tokens)).awaitCallable().data as? Map<String, Any?>
            ?: error("saveDashboardLayout: non-map payload")
        val stored = raw["tokens"] as? List<*>
            ?: error("saveDashboardLayout answered without the stored layout, so the save cannot be confirmed.")
        stored.mapNotNull { it as? String }
    }.onFailure { AuntieLog.e("saveDashboardLayout failed", it) }

    // ───────────────────────────────────────────────────────────────────────
    // FormSchemas - admin authoring surface for kinfolk-facing dynamic forms.
    // Backed by `saveFormSchema | listFormSchemas | deleteFormSchema` callables
    // and the `formSchemas/{schemaId}` Firestore collection. Server gates auth
    // via `isAuntieOperator`; client validation lives in FormSchemaValidator.
    // ───────────────────────────────────────────────────────────────────────

    suspend fun listFormSchemas(): Result<List<FormSchemaSummary>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listFormSchemas")
            .call(emptyMap<String, Any>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("listFormSchemas: non-map payload")
        val list = (raw["schemas"] as? List<*>).orEmpty()
        list.mapNotNull { item ->
            val m = item as? Map<*, *> ?: return@mapNotNull null
            FormSchemaSummary(
                id        = m["id"] as? String ?: return@mapNotNull null,
                name      = m["name"] as? String ?: "",
                appliesTo = (m["appliesTo"] as? String)?.ifBlank { null } ?: FormSchemaAppliesTo.NONE,
                version   = (m["version"] as? Number)?.toInt() ?: 0,
                updatedAt = m["updatedAt"] as? String ?: "",
                updatedBy = m["updatedBy"] as? String ?: "",
            )
        }
    }.onFailure { AuntieLog.e("Failed to list form schemas", it) }

    // ───────────────────────────────────────────────────────────────────────
    // Feature flags (0D-android). Shares the central `business_settings/feature_flags`
    // doc with web via the same `getFeatureFlags`/`setFeatureFlags` callables. setFeatureFlags
    // is admin-gated server-side. Response shape: { flags: { "<key>": <bool>, ... } }.
    // ───────────────────────────────────────────────────────────────────────

    suspend fun getFeatureFlags(): Result<Map<String, Boolean>> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getFeatureFlags")
            .call(emptyMap<String, Any>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getFeatureFlags: non-map payload")
        val flags = (raw["flags"] as? Map<*, *>).orEmpty()
        flags.entries.mapNotNull { (k, v) ->
            val key = k as? String ?: return@mapNotNull null
            val b = v as? Boolean ?: return@mapNotNull null
            key to b
        }.toMap()
    }.onFailure { AuntieLog.e("Failed to get feature flags", it) }

    suspend fun setFeatureFlags(flags: Map<String, Boolean>): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(flags.isNotEmpty()) { "setFeatureFlags: empty flag map" }
        functions.getHttpsCallable("setFeatureFlags")
            .call(mapOf("flags" to flags))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to set feature flags", it) }

    // ───────────────────────────────────────────────────────────────────────
    // Phase 15.2 - business notification overrides (type x channel matrix).
    // Shares the businessSettings/notifications doc + catalog with web via the
    // getBusinessNotificationOverrides / save / delete callables (admin-gated).
    // ───────────────────────────────────────────────────────────────────────

    suspend fun getBusinessNotificationOverrides(): Result<NotificationMatrix> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getBusinessNotificationOverrides")
            .call(emptyMap<String, Any>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getBusinessNotificationOverrides: non-map payload")
        // Parsing (incl. audiences + per-stream gates + lockReason) lives in pure,
        // unit-tested functions in NotificationMatrix.kt.
        val catalog = (raw["catalog"] as? List<*>).orEmpty().mapNotNull { item ->
            notificationCatalogEntryFromMap(item as? Map<*, *> ?: return@mapNotNull null)
        }
        val overrides = (raw["overrides"] as? Map<*, *>).orEmpty().entries.mapNotNull { (k, v) ->
            val key = k as? String ?: return@mapNotNull null
            val o = v as? Map<*, *> ?: return@mapNotNull null
            key to notificationOverrideFromMap(o)
        }.toMap()
        NotificationMatrix(
            catalog = catalog,
            overrides = overrides,
            // #396: who receives it, what fires it, which template renders it,
            // and the mail this gate does NOT govern. Every field defaults to
            // empty, so a build talking to functions that predate the
            // projection still parses and simply shows nothing.
            ungated = ungatedSendsFromRaw(raw["ungated"]),
            businessAdminCount = (raw["businessAdminCount"] as? Number)?.toInt(),
            businessAdminRosterPath = raw["businessAdminRosterPath"] as? String ?: "",
            updatedAtMs = (raw["updatedAtMs"] as? Number)?.toLong(),
        )
    }.onFailure { AuntieLog.e("Failed to load notification overrides", it) }
    /**
     * #396: the last few real sends of one catalog key, or of every key when
     * [key] is null.
     *
     * The first reader `notificationDispatch` has ever had on this client. It
     * reports what the pipeline recorded and nothing more: "sent" means a
     * provider accepted the message, not that it arrived, because no webhook in
     * the platform writes a receipt back to a notification's channel subdoc.
     */
    suspend fun listNotificationDeliveries(
        key: String? = null,
        limit: Int = 10,
    ): Result<NotificationDeliveryEvidence> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val args = buildMap<String, Any> {
            key?.takeIf { it.isNotBlank() }?.let { put("key", it) }
            put("limit", limit)
        }
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listNotificationDeliveries")
            .call(args)
            .awaitCallable().data as? Map<String, Any?>
            ?: error("listNotificationDeliveries: non-map payload")
        notificationDeliveryEvidenceFromMap(raw)
    }.onFailure { AuntieLog.e("Failed to load notification deliveries", it) }

    /**
     * WHO "every business admin" is, by name (issue #450).
     *
     * Loaded per opened gate row rather than with the matrix: it is one extra
     * read, and it is only worth making for a row that actually reaches
     * business admins and that somebody opened.
     *
     * The callable is READ ONLY. It walks the server's recipient order without
     * the dispatch path's self-heal write, so opening the gate cannot change
     * who receives business mail. Editing the roster is `setBusinessAdmins`.
     */
    suspend fun listBusinessAdmins(): Result<BusinessAdminRoster> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("listBusinessAdmins")
            .call(emptyMap<String, Any>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("listBusinessAdmins: non-map payload")
        businessAdminRosterFromMap(raw)
    }.onFailure { AuntieLog.e("Failed to load the business admin roster", it) }
    suspend fun saveBusinessNotificationOverride(key: String, override: NotificationOverride): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(key.isNotBlank()) { "notification override key required" }
        // Serialization contract (only-true locks, per-stream gates, lockReason
        // empty-string-clears) lives in NotificationOverride.toCallablePayload().
        val payload = mapOf("key" to key, "override" to override.toCallablePayload())
        functions.getHttpsCallable("saveBusinessNotificationOverride").call(payload).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to save notification override", it) }

    suspend fun deleteBusinessNotificationOverride(key: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(key.isNotBlank()) { "notification override key required" }
        functions.getHttpsCallable("deleteBusinessNotificationOverride").call(mapOf("key" to key)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to delete notification override", it) }

    // ───────────────────────────────────────────────────────────────────────
    // The ADMIN's OWN notification receive-prefs (staff/{uid}.notificationPrefs).
    // Mirrors the kinfolk portal prefs but for the operator; backs the admin
    // notification settings screen. getMyAdminNotificationPrefs /
    // saveMyAdminNotificationPrefs callables (admin-gated in MyTribe functions).
    // ───────────────────────────────────────────────────────────────────────

    suspend fun getMyAdminNotificationPrefs(): Result<AdminNotificationPrefs> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("getMyAdminNotificationPrefs")
            .call(emptyMap<String, Any>())
            .awaitCallable().data as? Map<String, Any?>
            ?: error("getMyAdminNotificationPrefs: non-map payload")
        val prefs = (raw["prefs"] as? Map<*, *>).orEmpty()
        AdminNotificationPrefs(
            byKey = parseChannelMaps(prefs["byKey"]),
            byCategory = parseChannelMaps(prefs["byCategory"]),
            marketingOptIn = (prefs["marketingOptIn"] as? Map<*, *>).orEmpty().entries.mapNotNull { (k, v) ->
                val kk = k as? String ?: return@mapNotNull null
                kk to (v as? Boolean ?: false)
            }.toMap(),
            reach = com.tribetails.auntieos.data.model.staffReachFromMap(raw["reach"]),
        )
    }.onFailure { AuntieLog.e("Failed to load admin notification prefs", it) }

    suspend fun saveMyAdminNotificationPrefs(prefs: AdminNotificationPrefs): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        // All three maps, always, empty ones as {}. The handler writes this subtree
        // with mergeFields (functions/src/notifications/prefsSchema.ts), so a top-level
        // map left OUT here is DELETED on the server rather than left alone the way it
        // was under merge. Omitting an empty byCategory would wipe whatever another
        // device had put there.
        val prefsMap = mapOf<String, Any>(
            "byKey" to prefs.byKey,
            "byCategory" to prefs.byCategory,
            "marketingOptIn" to prefs.marketingOptIn,
        )
        functions.getHttpsCallable("saveMyAdminNotificationPrefs").call(mapOf("prefs" to prefsMap)).awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("Failed to save admin notification prefs", it) }

    /** Parses a Firestore `{ key -> { email?, sms?, push? } }` map into typed Kotlin. */
    private fun parseChannelMaps(raw: Any?): Map<String, Map<String, Boolean>> =
        (raw as? Map<*, *>).orEmpty().entries.mapNotNull { (k, v) ->
            val key = k as? String ?: return@mapNotNull null
            val channels = (v as? Map<*, *>).orEmpty().entries.mapNotNull { (ck, cv) ->
                val cks = ck as? String ?: return@mapNotNull null
                val cvb = cv as? Boolean ?: return@mapNotNull null
                cks to cvb
            }.toMap()
            key to channels
        }.toMap()

    suspend fun getFormSchema(id: String): Result<FormSchema?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "FormSchema id required" }
        val snap = firestore.collection("formSchemas").document(id).get().await()
        if (!snap.exists()) return@runCatchingCancellable null
        val data = snap.data ?: return@runCatchingCancellable null
        formSchemaFromMap(snap.id, data)
    }.onFailure { AuntieLog.e("Failed to get form schema $id", it) }

    suspend fun saveFormSchema(schema: FormSchema): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(schema.id.isNotBlank()) { "FormSchema.id required" }
        val payload = mapOf("schema" to formSchemaToMap(schema))
        functions.getHttpsCallable("saveFormSchema").call(payload).awaitCallable()
        // No line from here (#2162): the `saveFormSchema` callable writes the
        // SAVE_FORM_SCHEMA line itself, inside the same request, and the server
        // refuses a client copy of that kind.
        Unit
    }.onFailure { AuntieLog.e("Failed to save form schema ${schema.id}", it) }

    suspend fun deleteFormSchema(id: String): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        require(id.isNotBlank()) { "FormSchema id required" }
        functions.getHttpsCallable("deleteFormSchema")
            .call(mapOf("id" to id))
            .awaitCallable()
        // No line from here (#2162): `deleteFormSchema` writes the
        // DELETE_FORM_SCHEMA line itself.
        Unit
    }.onFailure { AuntieLog.e("Failed to delete form schema $id", it) }

    /**
     * Slice 7: server-bound "Set as profile photo". Flips MediaFile.isProfilePhoto
     * on the chosen media_files doc, clears it on siblings of the same entity, and
     * stamps the owning entity's photo URL field (kinfolk/kin.profilePictureUrl or
     * users/{uid}.photoUrl) in one atomic admin batch. The Cloud Function reads the
     * doc's own entity as the source of truth, so a cross-entity flip fails loud.
     */
    suspend fun setMediaProfilePhoto(
        mediaFileId: String,
        entityType: MediaEntityType,
        entityId: String,
    ): Result<Unit> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        functions.getHttpsCallable("setMediaProfilePhoto")
            .call(mapOf(
                "mediaFileId" to mediaFileId,
                "entityType" to entityType.name,
                "entityId" to entityId,
            ))
            .awaitCallable()
        Unit
    }.onFailure { AuntieLog.e("setMediaProfilePhoto failed for $mediaFileId", it) }

    /**
     * 1G: approve/cancel a whole booking series (parent envelope + all child
     * visits). Returns the full [ManageSeriesResult] so the caller can fail loud
     * on a partial failure (failedVisits > 0).
     *
     * DRIFT FIX (ADR-0003 follow-up): `ok`, `action` and `batchId` used to be
     * decoded off the raw map and then never looked at again; this used to
     * also throw specifically when `affectedVisits` was absent. Both are
     * replaced by the generated fail-soft decoder plus explicit checks below,
     * the same posture every other generated decoder in this app takes (see
     * ADR-0001): `ok` is checked (`false` fails the call, same as
     * [KinCareRepository.rescheduleBooking]); `action`/`batchId` are verified
     * to echo what was sent, since that echo is the only thing that tells this
     * repository a response belongs to the request it just made. The server's
     * OWN `Result` schema still requires `affectedVisits`
     * (`admin/manageBookingSeries.ts`) and logs+alerts server-side
     * (`callable.response.contractViolation`) on any response that ships
     * without it, so a client-side throw on that one field bought nothing a
     * write that already committed needed.
     */
    suspend fun manageBookingSeries(
        action: String,
        kinfolkId: String,
        batchId: String,
        /**
         * #1098: the operator's start for each visit awaiting one (an Overnight
         * requested as a night), by visit id, epoch ms. Null for every request
         * with no such visit, which keeps the payload exactly what it was.
         */
        startTimes: Map<String, Long>? = null,
        /** #1098: the knowing "Approve anyway" after a `booking_busy_conflict` refusal. */
        overrideBusyConflict: Boolean = false,
        /** #1098: the knowing "Approve anyway" after a `visit_overlap_conflict` refusal. */
        overrideVisitConflict: Boolean = false,
        /**
         * #2030: the operator's note for the household, on an approval or a
         * decline. The server stamps it where the household's booking page reads
         * it and puts it on the answer's notice. Blank or null sends none.
         */
        note: String? = null,
    ): Result<ManageSeriesResult> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val args = ManageBookingSeriesArgs(
            action = action,
            kinfolkId = kinfolkId,
            batchId = batchId,
            note = note?.trim()?.takeIf { it.isNotEmpty() },
            startTimes = startTimes,
            // Omitted rather than sent as `false`, as `rescheduleBooking` does:
            // the server audits each override it is given.
            overrideBusyConflict = overrideBusyConflict.takeIf { it },
            overrideVisitConflict = overrideVisitConflict.takeIf { it },
        )
        val raw = try {
            functions.getHttpsCallable("manageBookingSeries").call(args.toPayload()).awaitCallable().data
        } catch (e: FirebaseFunctionsException) {
            // Translated at the boundary, outside the `awaitCallable` seam, the
            // way `KinCareRepository.rescheduleBooking` does it: the screen
            // branches on `details.code` (a busy or visit clash it may override,
            // a missing start time it may not), never on the sentence.
            throw BookingRequestRefusedException(
                code = conflictCodeFrom(e.details),
                message = e.message ?: "That request could not be answered.",
            )
        }
        @Suppress("UNCHECKED_CAST")
        val result = decodeManageBookingSeriesResult(raw as? Map<String, Any?>)
        check(result.ok) { "manageBookingSeries did not confirm the $action (ok=false) for series $batchId" }
        check(result.action == action) {
            "manageBookingSeries confirmed action '${result.action}' but '$action' was requested"
        }
        check(result.batchId == batchId) {
            "manageBookingSeries confirmed a different series (${result.batchId}) than requested ($batchId)"
        }
        ManageSeriesResult(
            affectedVisits = result.affectedVisits.toInt(),
            failedVisits = result.failedVisits.toInt(),
            sessionsCreated = result.sessionsCreated.toInt(),
            // #536: what the household actually heard, carried through rather
            // than inferred from a clean result. See ManageSeriesResult.
            householdNotified = result.householdNotified,
            notice = result.notice,
            newlyConfirmed = result.newlyConfirmed.toInt(),
        )
    }.onFailure { AuntieLog.e("manageBookingSeries failed", it) }

    private fun formSchemaToMap(schema: FormSchema): Map<String, Any?> = mapOf(
        "id"          to schema.id,
        "name"        to schema.name,
        "description" to schema.description,
        "appliesTo"   to schema.appliesTo,
        "version"     to schema.version,
        "sections"    to schema.sections.map { section ->
            mapOf(
                "title"       to section.title,
                "description" to section.description,
                "fields"      to section.fields.map { field ->
                    mapOf(
                        "key"          to field.key,
                        "label"        to field.label,
                        "type"         to field.type,
                        "required"     to field.required,
                        "helperText"   to field.helperText,
                        "placeholder"  to field.placeholder,
                        "options"      to field.options,
                        "defaultValue" to field.defaultValue,
                        "group"        to field.group,
                    )
                },
            )
        },
    )

    private fun formSchemaFromMap(id: String, m: Map<String, Any?>): FormSchema {
        val sectionsRaw = (m["sections"] as? List<*>).orEmpty()
        val sections = sectionsRaw.mapNotNull { item ->
            val s = item as? Map<*, *> ?: return@mapNotNull null
            val fieldsRaw = (s["fields"] as? List<*>).orEmpty()
            FormSchemaSection(
                title       = s["title"] as? String ?: "",
                description = s["description"] as? String,
                fields      = fieldsRaw.mapNotNull { fi ->
                    val f = fi as? Map<*, *> ?: return@mapNotNull null
                    @Suppress("UNCHECKED_CAST")
                    val opts = (f["options"] as? List<*>)?.mapNotNull { it as? String }
                    FormSchemaField(
                        key          = f["key"] as? String ?: "",
                        label        = f["label"] as? String ?: "",
                        type         = f["type"] as? String ?: FormSchemaFieldType.TEXT.wire,
                        required     = f["required"] as? Boolean ?: false,
                        helperText   = f["helperText"] as? String,
                        placeholder  = f["placeholder"] as? String,
                        options      = opts,
                        defaultValue = f["defaultValue"] as? String,
                        group        = f["group"] as? String,
                    )
                },
            )
        }
        return FormSchema(
            id          = id,
            name        = m["name"] as? String ?: "",
            description = m["description"] as? String ?: "",
            appliesTo   = (m["appliesTo"] as? String)?.ifBlank { null } ?: FormSchemaAppliesTo.NONE,
            version     = (m["version"] as? Number)?.toInt() ?: 0,
            sections    = sections,
            createdAt   = m["createdAt"] as? String ?: "",
            updatedAt   = m["updatedAt"] as? String ?: "",
            updatedBy   = m["updatedBy"] as? String ?: "",
        )
    }

    // ── Phase 1: Communicate recipient-context comms reads ────────────────────

    /**
     * Recent comms for a kinfolk across all four channels: SMS, email, calls, voicemails.
     * Four concurrent one-shot Firestore reads, each limited to [perCollectionLimit] docs
     * ordered server-side by natural insertion order (no composite index needed for simple
     * whereEqualTo+limit). Fail-loud: any error from any channel surfaces through Result.
     */
    suspend fun recentCommsForKinfolk(
        kinfolkId: String,
        perCollectionLimit: Long = 25,
    ): Result<RecentComms> = runCatchingCancellable {
        AuntieLog.d("Fetching recent comms for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        coroutineScope {
            val smsDeferred = async {
                firestore.collection("sms_messages")
                    .whereEqualTo("kinfolkId", kinfolkId)
                    .limit(perCollectionLimit)
                    .get().await()
                    .toObjects(SmsMessage::class.java)
            }
            val emailsDeferred = async {
                firestore.collection("emails")
                    .whereEqualTo("kinfolkId", kinfolkId)
                    .limit(perCollectionLimit)
                    .get().await()
                    .toObjects(EmailMessage::class.java)
            }
            val callsDeferred = async {
                firestore.collection("calls_log")
                    .whereEqualTo("kinfolkId", kinfolkId)
                    .limit(perCollectionLimit)
                    .get().await()
                    .toObjects(CallLog::class.java)
            }
            val voicemailsDeferred = async {
                firestore.collection("voicemails")
                    .whereEqualTo("kinfolkId", kinfolkId)
                    .limit(perCollectionLimit)
                    .get().await()
                    .toObjects(VoicemailLog::class.java)
            }
            RecentComms(
                sms        = smsDeferred.await(),
                emails     = emailsDeferred.await(),
                calls      = callsDeferred.await(),
                voicemails = voicemailsDeferred.await(),
            )
        }
    }.onFailure { AuntieLog.e("recentCommsForKinfolk failed for $kinfolkId", it) }

    /**
     * #1878: the newest message of the household's thread with the office, or null
     * when there is no thread. Read-only: `getConversationThread` would mark the
     * thread read, and choosing a recipient is not opening it.
     */
    suspend fun latestThreadMessage(kinfolkId: String): Result<com.tribetails.auntieos.ui.communicate.LatestThreadMessage?> = runCatchingCancellable {
        authGate.ensureAuthenticated()
        val raw = functions.getHttpsCallable("getLatestConversationMessage")
            .call(mapOf("kinfolkId" to kinfolkId))
            .awaitCallable().data as? Map<*, *>
        val message = raw?.get("message") as? Map<*, *>
        val at = (message?.get("createdAtMs") as? Number)?.toLong() ?: 0L
        if (message == null || at <= 0L) {
            null
        } else {
            com.tribetails.auntieos.ui.communicate.LatestThreadMessage(message["preview"] as? String ?: "", at)
        }
    }.onFailure { AuntieLog.e("latestThreadMessage failed for $kinfolkId", it) }

    /**
     * AI-generated recap of the most recent communications for a kinfolk, via the
     * admin-gated `recap_recent_comms` callable. Returns a [CommsRecap] with a short
     * prose summary, the ISO-8601 timestamp of the most recent source, and the number
     * of source documents considered. Fail-loud: errors surface through Result.
     */
    suspend fun recapRecentComms(kinfolkId: String): Result<CommsRecap> = runCatchingCancellable {
        AuntieLog.i("Recapping recent comms for kinfolk: $kinfolkId")
        authGate.ensureAuthenticated()
        @Suppress("UNCHECKED_CAST")
        val raw = functions.getHttpsCallable("recap_recent_comms")
            .call(mapOf("kinfolkId" to kinfolkId))
            .awaitCallable().data as? Map<*, *>
        decodeCommsRecap(raw)
    }.onFailure { AuntieLog.e("recapRecentComms failed for $kinfolkId", it) }
}

// ── Phase 1: Communicate recipient-context data classes ──────────────────────────

/**
 * Recent communications for a single kinfolk fetched concurrently from all four
 * Firestore comms collections. Produced by [AuntieRepository.recentCommsForKinfolk].
 */
data class RecentComms(
    val sms: List<SmsMessage> = emptyList(),
    val emails: List<EmailMessage> = emptyList(),
    val calls: List<CallLog> = emptyList(),
    val voicemails: List<VoicemailLog> = emptyList(),
)

/**
 * AI-generated recap of recent communications for a kinfolk, returned by the
 * `recap_recent_comms` callable and decoded by [decodeCommsRecap].
 */
data class CommsRecap(
    val recap: String = "",        // short prose summary from the AI
    val lastAt: String = "",       // ISO-8601 timestamp of the most recent source doc
    val sourceCount: Int = 0,      // number of comms docs considered
)

/**
 * Pure decode of the `recap_recent_comms` callable payload into [CommsRecap].
 * Tolerant of a missing/short payload — all fields default to safe empty values.
 * Pure; unit-tested.
 */
internal fun decodeCommsRecap(raw: Map<*, *>?): CommsRecap = CommsRecap(
    recap       = (raw?.get("recap") as? String).orEmpty(),
    lastAt      = (raw?.get("lastAt") as? String).orEmpty(),
    sourceCount = (raw?.get("sourceCount") as? Number)?.toInt() ?: 0,
)

// ── Stage-2-tail callable decode helpers + result model (pure; unit-tested) ──────

/**
 * Result of the batchUpdateBookings callable: the applied action, how many visits
 * were updated, and the per-id failures. Mirrors the web BatchBookingResult so the
 * updated/failed summary reads identically across platforms.
 */
data class BatchBookingResult(
    val action: String,
    val updated: Int,
    val failed: List<BatchBookingFailure>,
    /** #2283: what each household was told on a CANCEL, by the id sent. Empty from an older server. */
    val notices: List<Pair<String, com.tribetails.auntieos.data.contracts.HouseholdNoticeDto>> = emptyList(),
) {
    val failedCount: Int get() = failed.size
}

data class BatchBookingFailure(val id: String, val error: String)

// ── Communicate external-send callable decode helpers + result models (pure; unit-tested) ──

/**
 * Result of the sendExternalMessage callable: the channel actually sent on, the
 * provider message id, and the server-REDACTED recipient (e.g. `j***@example.com`
 * or `+1******7890`). The plaintext recipient is never echoed back.
 */
data class ExternalSendResult(
    val channel: String,
    val providerMessageId: String,
    val recipientRedacted: String,
    /**
     * True only when the server really wrote an outbound row into `sms_messages`,
     * so the Inbox thread now shows this reply. Requesting the mirror does not
     * make it true: the server refuses unless the number is already a known
     * channel counterpart, because that row holds the number in the clear while
     * everything else this callable writes holds it redacted. Defaults false,
     * which is also how an older deployed function that omits the field reads.
     */
    val mirrored: Boolean = false,
    /**
     * Why no row was written: `not_requested`, `no_existing_thread` or
     * `write_failed`. Empty when [mirrored] is true. A code, never message text,
     * so a caller branches on it rather than on wording.
     */
    val mirrorSkippedReason: String = "",
)

/** Result of the suppressExternalRecipient callable: channel + server-REDACTED recipient. */
data class ExternalSuppressResult(
    val channel: String,
    val recipientRedacted: String,
)

/**
 * Pure decode of the sendExternalMessage callable payload into [ExternalSendResult].
 * The echoed channel falls back to the requested [requestedChannel]; the provider id
 * and redacted recipient default to empty when the server omits them (the call still
 * succeeded). Pure; unit-tested.
 */
internal fun decodeExternalSendResult(raw: Map<String, Any?>?, requestedChannel: String): ExternalSendResult {
    val channel = (raw?.get("channel") as? String)?.ifBlank { requestedChannel } ?: requestedChannel
    val providerMessageId = (raw?.get("providerMessageId") as? String).orEmpty()
    val recipientRedacted = (raw?.get("recipientRedacted") as? String).orEmpty()
    // Believed only on a literal `true`. Anything else, including the field being
    // absent because the deployed function predates it, means no row was written,
    // and the UI must keep telling the operator the reply is not in the list.
    val mirrored = raw?.get("mirrored") == true
    val mirrorSkippedReason = if (mirrored) "" else (raw?.get("mirrorSkippedReason") as? String).orEmpty()
    return ExternalSendResult(
        channel = channel,
        providerMessageId = providerMessageId,
        recipientRedacted = recipientRedacted,
        mirrored = mirrored,
        mirrorSkippedReason = mirrorSkippedReason,
    )
}

/**
 * Pure decode of the suppressExternalRecipient callable payload into
 * [ExternalSuppressResult]. Echoed channel falls back to [requestedChannel]; the
 * redacted recipient defaults to empty when omitted. Pure; unit-tested.
 */
internal fun decodeExternalSuppressResult(raw: Map<String, Any?>?, requestedChannel: String): ExternalSuppressResult {
    val channel = (raw?.get("channel") as? String)?.ifBlank { requestedChannel } ?: requestedChannel
    val recipientRedacted = (raw?.get("recipientRedacted") as? String).orEmpty()
    return ExternalSuppressResult(channel = channel, recipientRedacted = recipientRedacted)
}

/** Pure decode of the bulkMarkNotificationsRead callable's "marked" count. Pure; unit-tested. */
internal fun decodeMarkedCount(raw: Map<String, Any?>?): Int =
    (raw?.get("marked") as? Number)?.toInt() ?: 0

/**
 * Pure decode of the archiveNotification / bulkArchiveNotifications callable's
 * "archived" count. Tolerant of a missing/short payload (defaults to 0). Pure; unit-tested.
 */
internal fun decodeArchivedCount(raw: Map<String, Any?>?): Int =
    (raw?.get("archived") as? Number)?.toInt() ?: 0

/**
 * Decode of the batchUpdateBookings callable payload into [BatchBookingResult],
 * delegating to the generated `decodeBatchUpdateBookingsResult`
 * (ADR-0003 follow-up) rather than re-parsing the raw map by hand. [BatchBookingResult]
 * stays a distinct, app-facing type (its `failedCount` convenience getter has
 * callers this generated type does not need to know about), but nothing here
 * re-derives a cast or a fallback the generated decoder already gets right.
 *
 * Two things this wrapper still does that the generated decoder alone would
 * not: the echoed `action` falls back to the requested [requestedAction] when
 * the server's is blank (a resilience carve predating the generated decoder,
 * kept because REJECT/CANCEL currently share one stored status server-side and
 * a caller branching on `action` needs its own request echoed if the server
 * ever regresses on this), and a failure entry with no `id` is dropped rather
 * than kept as an empty string, because an id the operator never sees is an id
 * they cannot act on.
 */
internal fun decodeBatchBookingResult(raw: Map<String, Any?>?, requestedAction: String): BatchBookingResult {
    val generated = decodeBatchUpdateBookingsResult(raw)
    val action = generated.action.ifBlank { requestedAction }
    val failed = generated.failed
        .filter { it.id.isNotBlank() }
        .map { BatchBookingFailure(id = it.id, error = it.error) }
    val notices = generated.notices.orEmpty().filter { it.id.isNotBlank() }.map { it.id to it.notice }
    return BatchBookingResult(action = action, updated = generated.updated.toInt(), failed = failed, notices = notices)
}

/**
 * The body of one `logActivity` call. Pure, so it is tested directly.
 *
 * #1820: NO ROLE IS SENT. [com.tribetails.auntieos.data.admin.ActivityLogEntry]
 * is also the model the Activity Log reads, so it carries `actorRole`,
 * `severity` and the chain fields; none of them is copied here. The server
 * works out who the caller is from the sign-in. `payload` carries the facts
 * behind the sentence, with the client named so a line can be traced to it.
 */
internal fun logActivityRequest(
    entry: com.tribetails.auntieos.data.admin.ActivityLogEntry,
    signedInUid: String,
): Map<String, Any> = buildMap {
    put("actionType", entry.actionType)
    if (entry.description.isNotBlank()) put("description", entry.description)
    if (entry.status.isNotBlank()) put("status", entry.status)
    val actor = entry.actorId.ifBlank { signedInUid }
    if (actor.isNotBlank()) put("actorId", actor)
    if (entry.targetId.isNotBlank()) put("targetId", entry.targetId)
    if (entry.targetCollection.isNotBlank()) put("targetCollection", entry.targetCollection)
    // #1747: the household, now that the description no longer carries its id.
    if (entry.familyId.isNotBlank()) put("familyId", entry.familyId)
    val facts = buildMap<String, Any> {
        entry.payload.forEach { (key, value) ->
            // The server stamps these two itself and refuses them from a client.
            if (value != null && key != "admin" && key != "staffRole") put(key, value)
        }
        put("source", "android")
    }
    put("payload", facts)
}

/**
 * #2288: what the Supplies and Expiration cards say when the server's answer
 * cannot be read. Shown on screen, so plain words and no function name.
 */
internal const val HOME_CARD_UNREADABLE = "The server's answer could not be read. Try again in a moment."

/**
 * The `sendExternalMessage` payload. `subject` goes only on an email with one;
 * `mirrorToChannel` only when asked AND only on sms: the server REJECTS that
 * flag on the email channel with invalid-argument rather than ignoring it, so
 * passing it there would fail a send that would otherwise work.
 *
 * #2725: `trainsVoices` is the writing voices the message teaches. An empty
 * list is None (ruling 2026-12-03) and is sent as is. Null leaves it out, and
 * the server decides from the recipient: Auntie for a household on the roster,
 * none for anyone else.
 */
internal fun externalSendPayload(
    channel: String,
    to: String,
    subject: String?,
    body: String,
    transactional: Boolean,
    mirrorToChannel: Boolean,
    trainsVoices: List<String>?,
): Map<String, Any?> = buildMap {
    put("channel", channel)
    put("to", to)
    put("body", body)
    if (channel == "email" && !subject.isNullOrBlank()) put("subject", subject)
    put("transactional", transactional)
    if (mirrorToChannel && channel == "sms") put("mirrorToChannel", true)
    if (trainsVoices != null) put("trainsVoices", trainsVoices.distinct())
}

/**
 * The `broadcastMessage` payload. #2725: `trainsVoices` is sent only when there
 * are some: a broadcast goes to households, and the server refuses an empty list.
 */
internal fun broadcastPayload(
    segmentId: String?,
    criteria: com.tribetails.auntieos.ui.communicate.BroadcastCriteria?,
    channels: List<com.tribetails.auntieos.ui.communicate.BroadcastChannel>,
    subject: String?,
    body: String,
    idempotencyKey: String?,
    trainsVoices: List<String>?,
): Map<String, Any?> = buildMap {
    if (!segmentId.isNullOrBlank()) put("segmentId", segmentId)
    if (criteria != null) put("criteria", criteria.toPayload())
    put("channels", channels.distinct().map { it.wire })
    if (!subject.isNullOrBlank()) put("subject", subject)
    put("body", body)
    if (!idempotencyKey.isNullOrBlank()) put("idempotencyKey", idempotencyKey)
    if (!trainsVoices.isNullOrEmpty()) put("trainsVoices", trainsVoices.distinct())
}
/**
 * #2913: the voices the owner's edits to an AI draft teach, on the three draft
 * sends. Never an empty list: the server refuses one, and a household send
 * always teaches a voice.
 */
internal fun MutableMap<String, Any>.putDraftVoices(trainsVoices: List<String>?) {
    if (!trainsVoices.isNullOrEmpty()) put("trainsVoices", trainsVoices.distinct())
}
